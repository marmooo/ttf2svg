// COLR/CPAL color glyphs: COLRv0 layers and the COLRv1 paint
// graph, rendered as SVG paths/gradients/clips.
//
// opentype.js 2.0 parses only the COLRv0 records and CPAL
// (font.tables.colr/cpal, and it warns on COLRv1 fonts); the v1
// paint graph is not exposed, so like cmap format 14 it is read
// from the raw font bytes (options.buffer, set by the ttf2svg*
// APIs). Without raw bytes (direct font-object calls, WOFF) only
// COLRv0 layers from font.tables are available.
//
// Rendering notes:
// - PaintGlyph with a solid/linear/radial paint becomes one path
//   with a fill; anything else is clipped to the glyph outline.
// - Sweep gradients have no SVG equivalent, so they are
//   approximated by flat-colored wedges clipped to the glyph.
// - Composite blend modes map to CSS mix-blend-mode; Porter-Duff
//   modes are built from alpha masks. Unknown modes and
//   unsupported/malformed paints warn and degrade (src-over, or
//   the plain outline for a wholly unsupported glyph).
// - Variable paints (PaintVar*) render at their default values;
//   variation deltas are not applied (warned when a variation
//   instance is selected).

import type { Font } from "./types.ts";

export interface ColorStop {
  offset: number;
  paletteIndex: number;
  alpha: number;
}

export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

export type Paint =
  | { kind: "layers"; paints: Paint[] }
  | { kind: "solid"; paletteIndex: number; alpha: number; variable?: boolean }
  | {
    kind: "linear";
    extend: number;
    stops: ColorStop[];
    p0: [number, number];
    p1: [number, number];
    p2: [number, number];
    variable?: boolean;
  }
  | {
    kind: "radial";
    extend: number;
    stops: ColorStop[];
    c0: [number, number];
    r0: number;
    c1: [number, number];
    r1: number;
    variable?: boolean;
  }
  | {
    kind: "sweep";
    extend: number;
    stops: ColorStop[];
    center: [number, number];
    // Degrees, counter-clockwise from the positive x axis.
    startAngle: number;
    endAngle: number;
    variable?: boolean;
  }
  | { kind: "glyph"; paint: Paint; glyphID: number }
  | { kind: "colrGlyph"; glyphID: number }
  | {
    kind: "transform";
    paint: Paint;
    // SVG matrix(a b c d e f) in font coordinates (y up):
    // x' = a*x + c*y + e, y' = b*x + d*y + f.
    matrix: [number, number, number, number, number, number];
    variable?: boolean;
  }
  | { kind: "composite"; mode: number; source: Paint; backdrop: Paint }
  | { kind: "unsupported"; format: number };

export interface ClipBox {
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
  variable?: boolean;
}

interface PaletteSource {
  count: number;
  entries: number;
  records: Rgba[];
  firsts: number[];
}

interface ClipRange {
  start: number;
  end: number;
  box: ClipBox;
}

interface V0Layer {
  glyphID: number;
  paletteIndex: number;
}

export class ColrInfo {
  version: number;
  paletteCount: number;
  #v0: Map<number, { first: number; count: number }>;
  #layers: V0Layer[];
  #v1: Map<number, Paint>;
  #clips: ClipRange[];
  #clipIndex: (ClipBox | null)[] | null = null;
  #referencedCache = new Map<number, Set<number>>();
  #palettes: PaletteSource;

  constructor(
    version: number,
    palettes: PaletteSource,
    v0: Map<number, { first: number; count: number }>,
    layers: V0Layer[],
    v1: Map<number, Paint>,
    clips: ClipRange[],
  ) {
    this.version = version;
    this.#palettes = palettes;
    this.paletteCount = palettes.count;
    this.#v0 = v0;
    this.#layers = layers;
    this.#v1 = v1;
    this.#clips = clips;
  }

  hasColor(glyphID: number): boolean {
    return this.#v1.has(glyphID) || this.#v0.has(glyphID);
  }

  paintFor(glyphID: number): Paint | null {
    return this.#v1.get(glyphID) ?? null;
  }

  layersFor(glyphID: number): V0Layer[] | null {
    const range = this.#v0.get(glyphID);
    if (!range) return null;
    return this.#layers.slice(range.first, range.first + range.count);
  }

  clipBoxFor(glyphID: number): ClipBox | null {
    // Last record wins. A linear scan per glyph is quadratic
    // when both the clip list and the color glyph count are
    // large (measured: 100k records x 1000 lookups = 0.4 s,
    // and a full conversion looks up every color glyph), so a
    // long list is indexed once over the u16 glyph ID domain.
    // The index is built last-record-first with a union-find
    // "next unassigned glyph" skip, so each glyph is assigned
    // once however wide or overlapping the ranges are: the
    // build stays O(records + 65536), never records x range.
    if (this.#clips.length > 1024) {
      this.#clipIndex ??= this.#buildClipIndex();
      return this.#clipIndex[glyphID] ?? null;
    }
    for (let i = this.#clips.length - 1; i >= 0; i--) {
      const range = this.#clips[i];
      if (glyphID >= range.start && glyphID <= range.end) return range.box;
    }
    return null;
  }

  #buildClipIndex(): (ClipBox | null)[] {
    const index: (ClipBox | null)[] = new Array(65536).fill(null);
    const parent = new Int32Array(65537);
    for (let i = 0; i <= 65536; i++) parent[i] = i;
    const find = (x: number): number => {
      let root = x;
      while (parent[root] !== root) root = parent[root];
      while (parent[x] !== root) {
        const next = parent[x];
        parent[x] = root;
        x = next;
      }
      return root;
    };
    for (let i = this.#clips.length - 1; i >= 0; i--) {
      const range = this.#clips[i];
      const end = Math.min(range.end, 65535);
      for (
        let glyphID = find(Math.max(range.start, 0));
        glyphID <= end;
        glyphID = find(glyphID)
      ) {
        index[glyphID] = range.box;
        parent[glyphID] = glyphID + 1; // assigned; skip next time
      }
    }
    return index;
  }

  // Palette color, "currentColor" for the foreground index
  // 0xFFFF, or null when the index is out of range. Palettes are
  // resolved lazily: materializing palettes x entries is
  // quadratic in two u16 header fields.
  color(palette: number, index: number): Rgba | "currentColor" | null {
    if (index === 0xffff) return "currentColor";
    const source = this.#palettes;
    if (palette >= source.count || index >= source.entries) return null;
    return source.records[source.firsts[palette] + index] ?? null;
  }

  // Glyph IDs whose outlines rendering this glyph needs (layer
  // glyphs and PaintGlyph targets, through PaintColrGlyph).
  // Iterative with visited sets: shared subtrees (DAG paints)
  // and long PaintColrGlyph chains otherwise expand
  // exponentially or overflow the stack.
  referencedGlyphs(glyphID: number): Set<number> {
    // Cached per glyph: a full conversion asks once per color
    // glyph, and thousands of glyphs can share one paint
    // subtree through PaintColrGlyph, which would otherwise be
    // re-walked for every one of them. Only completed results
    // are cached (a glyph still being walked is not), and
    // callers get a copy so they cannot poison the cache.
    const cached = this.#referencedCache.get(glyphID);
    if (cached) return new Set(cached);
    const result = new Set<number>();
    const seenGlyphs = new Set<number>();
    const seenPaints = new Set<Paint>();
    const glyphStack = [glyphID];
    const paintStack: Paint[] = [];
    while (glyphStack.length || paintStack.length) {
      while (paintStack.length) {
        const paint = paintStack.pop()!;
        if (seenPaints.has(paint)) continue;
        seenPaints.add(paint);
        switch (paint.kind) {
          case "layers":
            paintStack.push(...paint.paints);
            break;
          case "glyph":
            result.add(paint.glyphID);
            paintStack.push(paint.paint);
            break;
          case "colrGlyph":
            glyphStack.push(paint.glyphID);
            break;
          case "transform":
            paintStack.push(paint.paint);
            break;
          case "composite":
            paintStack.push(paint.source, paint.backdrop);
            break;
          default:
            break;
        }
      }
      const id = glyphStack.pop();
      if (id === undefined || seenGlyphs.has(id)) continue;
      seenGlyphs.add(id);
      const hit = id === glyphID ? undefined : this.#referencedCache.get(id);
      if (hit) {
        for (const referenced of hit) result.add(referenced);
        continue;
      }
      const paint = this.#v1.get(id);
      if (paint) {
        paintStack.push(paint);
      } else {
        const range = this.#v0.get(id);
        if (range) {
          for (
            const layer of this.#layers.slice(
              range.first,
              range.first + range.count,
            )
          ) result.add(layer.glyphID);
        }
      }
    }
    this.#referencedCache.set(glyphID, result);
    return new Set(result);
  }
}

class Reader {
  view: DataView;
  base: number;
  length: number;
  constructor(view: DataView, base: number, length: number) {
    this.view = view;
    this.base = base;
    this.length = length;
  }
  check(offset: number, size: number): void {
    if (offset < 0 || offset + size > this.length) {
      throw new Error("COLR table is truncated or corrupt");
    }
  }
  u8(offset: number): number {
    this.check(offset, 1);
    return this.view.getUint8(this.base + offset);
  }
  u16(offset: number): number {
    this.check(offset, 2);
    return this.view.getUint16(this.base + offset, false);
  }
  i16(offset: number): number {
    this.check(offset, 2);
    return this.view.getInt16(this.base + offset, false);
  }
  u24(offset: number): number {
    this.check(offset, 3);
    return (this.view.getUint8(this.base + offset) << 16) |
      (this.view.getUint8(this.base + offset + 1) << 8) |
      this.view.getUint8(this.base + offset + 2);
  }
  u32(offset: number): number {
    this.check(offset, 4);
    return this.view.getUint32(this.base + offset, false);
  }
  f2dot14(offset: number): number {
    return this.i16(offset) / 16384;
  }
  fixed(offset: number): number {
    this.check(offset, 4);
    return this.view.getInt32(this.base + offset, false) / 65536;
  }
}

function tableDirectory(
  buf: Uint8Array,
): Map<string, { offset: number; length: number }> | null {
  if (buf.length < 12) return null;
  const magic = String.fromCharCode(...buf.subarray(0, 4));
  if (magic === "wOFF" || magic === "wOF2" || magic === "ttcf") return null;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const numTables = view.getUint16(4, false);
  const tables = new Map<string, { offset: number; length: number }>();
  for (let i = 0; i < numTables; i++) {
    const record = 12 + i * 16;
    if (record + 16 > buf.length) break;
    const tag = String.fromCharCode(
      view.getUint8(record),
      view.getUint8(record + 1),
      view.getUint8(record + 2),
      view.getUint8(record + 3),
    );
    tables.set(tag, {
      offset: view.getUint32(record + 8, false),
      length: view.getUint32(record + 12, false),
    });
  }
  return tables;
}

function parseCpalBuffer(
  view: DataView,
  offset: number,
  length: number,
): PaletteSource {
  const r = new Reader(view, offset, length);
  const numEntries = r.u16(2);
  const numPalettes = r.u16(4);
  const numRecords = r.u16(6);
  const recordsOffset = r.u32(8);
  const records: Rgba[] = [];
  for (let i = 0; i < numRecords; i++) {
    const o = recordsOffset + i * 4;
    r.check(o, 4);
    records.push({
      b: view.getUint8(offset + o),
      g: view.getUint8(offset + o + 1),
      r: view.getUint8(offset + o + 2),
      a: view.getUint8(offset + o + 3) / 255,
    });
  }
  const firsts: number[] = [];
  for (let p = 0; p < numPalettes; p++) firsts.push(r.u16(12 + p * 2));
  return { count: numPalettes, entries: numEntries, records, firsts };
}

function palettesFromTables(font: Font): PaletteSource {
  const cpal = font.tables.cpal;
  if (!cpal) return { count: 0, entries: 0, records: [], firsts: [] };
  const records = cpal.colorRecords.map((value) => ({
    b: (value >>> 24) & 0xff,
    g: (value >>> 16) & 0xff,
    r: (value >>> 8) & 0xff,
    a: (value & 0xff) / 255,
  }));
  return {
    count: cpal.colorRecordIndices.length,
    entries: cpal.numPaletteEntries,
    records,
    firsts: cpal.colorRecordIndices,
  };
}

const MAX_PAINT_DEPTH = 64;

// Shared paint offsets are memoized once the layer list is
// parsed (PaintColrLayers resolution depends on it), and a node
// budget caps amplification from crafted sharing: a 2.5 KB font
// otherwise expands to millions of paint objects.
const MAX_PAINT_NODES = 1_000_000;

class PaintParser {
  #r: Reader;
  #layerPaints: Paint[] = [];
  #memo = new Map<number, Paint>();
  #memoize = false;
  #nodes = 0;
  constructor(reader: Reader) {
    this.#r = reader;
  }

  parseLayerList(offset: number): void {
    if (offset === 0) {
      this.#memoize = true;
      return;
    }
    const count = this.#r.u32(offset);
    for (let i = 0; i < count; i++) {
      const paintOffset = this.#r.u32(offset + 4 + i * 4);
      this.#layerPaints.push(
        paintOffset === 0
          ? { kind: "unsupported", format: -1 }
          : this.parsePaint(offset + paintOffset, 0),
      );
    }
    this.#memoize = true;
  }

  #colorLine(offset: number, variable: boolean): {
    extend: number;
    stops: ColorStop[];
  } {
    const extend = this.#r.u8(offset);
    const count = this.#r.u16(offset + 1);
    this.#nodes += count;
    if (this.#nodes > MAX_PAINT_NODES) {
      throw new Error("COLR paint graph is too large");
    }
    const stops: ColorStop[] = [];
    // VarColorStop adds a varIndexBase (u32) per stop.
    const stride = variable ? 10 : 6;
    for (let i = 0; i < count; i++) {
      const o = offset + 3 + i * stride;
      stops.push({
        offset: this.#r.f2dot14(o),
        paletteIndex: this.#r.u16(o + 2),
        alpha: this.#r.f2dot14(o + 4),
      });
    }
    stops.sort((a, b) => a.offset - b.offset);
    return { extend, stops };
  }

  parsePaint(offset: number, depth: number): Paint {
    if (depth > MAX_PAINT_DEPTH) {
      throw new Error("COLR paint graph is nested too deeply");
    }
    if (this.#memoize) {
      const hit = this.#memo.get(offset);
      if (hit) return hit;
    }
    if (++this.#nodes > MAX_PAINT_NODES) {
      throw new Error("COLR paint graph is too large");
    }
    const paint = this.#parsePaint(offset, depth);
    if (this.#memoize) this.#memo.set(offset, paint);
    return paint;
  }

  #parsePaint(offset: number, depth: number): Paint {
    const r = this.#r;
    const format = r.u8(offset);
    const child = (rel: number) =>
      rel === 0
        ? { kind: "unsupported", format: -1 } as Paint
        : this.parsePaint(offset + rel, depth + 1);
    const variable = format % 2 === 1 && format >= 3 && format <= 31;
    switch (format) {
      case 1: { // PaintColrLayers
        const numLayers = r.u8(offset + 1);
        const first = r.u32(offset + 2);
        const paints: Paint[] = [];
        for (let i = 0; i < numLayers; i++) {
          paints.push(
            this.#layerPaints[first + i] ??
              { kind: "unsupported", format: -1 },
          );
        }
        return { kind: "layers", paints };
      }
      case 2:
      case 3: // Paint[Var]Solid
        return {
          kind: "solid",
          paletteIndex: r.u16(offset + 1),
          alpha: r.f2dot14(offset + 3),
          variable: format === 3,
        };
      case 4:
      case 5: { // Paint[Var]LinearGradient
        const line = this.#colorLine(offset + r.u24(offset + 1), format === 5);
        return {
          kind: "linear",
          ...line,
          p0: [r.i16(offset + 4), r.i16(offset + 6)],
          p1: [r.i16(offset + 8), r.i16(offset + 10)],
          p2: [r.i16(offset + 12), r.i16(offset + 14)],
          variable: format === 5,
        };
      }
      case 6:
      case 7: { // Paint[Var]RadialGradient
        const line = this.#colorLine(offset + r.u24(offset + 1), format === 7);
        return {
          kind: "radial",
          ...line,
          c0: [r.i16(offset + 4), r.i16(offset + 6)],
          r0: r.u16(offset + 8),
          c1: [r.i16(offset + 10), r.i16(offset + 12)],
          r1: r.u16(offset + 14),
          variable: format === 7,
        };
      }
      case 8:
      case 9: { // Paint[Var]SweepGradient; angles are biased:
        // stored = degrees / 180 - 1, counter-clockwise from +x.
        const line = this.#colorLine(offset + r.u24(offset + 1), format === 9);
        return {
          kind: "sweep",
          ...line,
          center: [r.i16(offset + 4), r.i16(offset + 6)],
          startAngle: (r.f2dot14(offset + 8) + 1) * 180,
          endAngle: (r.f2dot14(offset + 10) + 1) * 180,
          variable: format === 9,
        };
      }
      case 10: // PaintGlyph
        return {
          kind: "glyph",
          paint: child(r.u24(offset + 1)),
          glyphID: r.u16(offset + 4),
        };
      case 11: // PaintColrGlyph
        return { kind: "colrGlyph", glyphID: r.u16(offset + 1) };
      case 12:
      case 13: { // Paint[Var]Transform
        const paint = child(r.u24(offset + 1));
        const t = offset + r.u24(offset + 4);
        return {
          kind: "transform",
          paint,
          matrix: [
            r.fixed(t),
            r.fixed(t + 4),
            r.fixed(t + 8),
            r.fixed(t + 12),
            r.fixed(t + 16),
            r.fixed(t + 20),
          ],
          variable: format === 13,
        };
      }
      case 14:
      case 15: // Paint[Var]Translate
        return {
          kind: "transform",
          paint: child(r.u24(offset + 1)),
          matrix: [1, 0, 0, 1, r.i16(offset + 4), r.i16(offset + 6)],
          variable: format === 15,
        };
      case 16:
      case 17:
      case 18:
      case 19:
      case 20:
      case 21:
      case 22:
      case 23: { // Paint[Var]Scale[Uniform][AroundCenter]
        const paint = child(r.u24(offset + 1));
        const uniform = format >= 20;
        const aroundCenter = format === 18 || format === 19 ||
          format === 22 || format === 23;
        const sx = r.f2dot14(offset + 4);
        const sy = uniform ? sx : r.f2dot14(offset + 6);
        const centerAt = offset + (uniform ? 6 : 8);
        const cx = aroundCenter ? r.i16(centerAt) : 0;
        const cy = aroundCenter ? r.i16(centerAt + 2) : 0;
        return {
          kind: "transform",
          paint,
          matrix: [sx, 0, 0, sy, cx - sx * cx, cy - sy * cy],
          variable,
        };
      }
      case 24:
      case 25:
      case 26:
      case 27: { // Paint[Var]Rotate[AroundCenter], 1.0 = 180deg CCW
        const paint = child(r.u24(offset + 1));
        const angle = r.f2dot14(offset + 4) * Math.PI;
        const aroundCenter = format >= 26;
        const cx = aroundCenter ? r.i16(offset + 6) : 0;
        const cy = aroundCenter ? r.i16(offset + 8) : 0;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        return {
          kind: "transform",
          paint,
          matrix: [
            cos,
            sin,
            -sin,
            cos,
            cx - (cos * cx - sin * cy),
            cy - (sin * cx + cos * cy),
          ],
          variable,
        };
      }
      case 28:
      case 29:
      case 30:
      case 31: { // Paint[Var]Skew[AroundCenter], 1.0 = 180deg
        const paint = child(r.u24(offset + 1));
        const kx = Math.tan(r.f2dot14(offset + 4) * Math.PI);
        const ky = Math.tan(r.f2dot14(offset + 6) * Math.PI);
        const aroundCenter = format >= 30;
        const cx = aroundCenter ? r.i16(offset + 8) : 0;
        const cy = aroundCenter ? r.i16(offset + 10) : 0;
        return {
          kind: "transform",
          paint,
          matrix: [1, ky, -kx, 1, kx * cy, -ky * cx],
          variable,
        };
      }
      case 32: // PaintComposite
        return {
          kind: "composite",
          source: child(r.u24(offset + 1)),
          mode: r.u8(offset + 4),
          backdrop: child(r.u24(offset + 5)),
        };
      default:
        return { kind: "unsupported", format };
    }
  }
}

function parseColrBuffer(
  buf: Uint8Array,
  tables: Map<string, { offset: number; length: number }>,
): ColrInfo | null {
  const colrTable = tables.get("COLR");
  if (!colrTable) return null;
  for (const tag of ["COLR", "CPAL"]) {
    const table = tables.get(tag);
    if (table && table.offset + table.length > buf.length) {
      throw new Error("COLR table is truncated or corrupt");
    }
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const r = new Reader(view, colrTable.offset, colrTable.length);
  const version = r.u16(0);
  const numBaseRecords = r.u16(2);
  const baseRecordsOffset = r.u32(4);
  const layerRecordsOffset = r.u32(8);
  const numLayerRecords = r.u16(12);
  const v0 = new Map<number, { first: number; count: number }>();
  const layers: V0Layer[] = [];
  if (numBaseRecords > 0 && baseRecordsOffset !== 0) {
    for (let i = 0; i < numLayerRecords; i++) {
      const o = layerRecordsOffset + i * 4;
      layers.push({ glyphID: r.u16(o), paletteIndex: r.u16(o + 2) });
    }
    for (let i = 0; i < numBaseRecords; i++) {
      const o = baseRecordsOffset + i * 6;
      // Store the range only: slicing per record is quadratic
      // in crafted base/layer counts.
      v0.set(r.u16(o), { first: r.u16(o + 2), count: r.u16(o + 4) });
    }
  }
  const v1 = new Map<number, Paint>();
  const clips: ClipRange[] = [];
  if (version >= 1) {
    const baseGlyphListOffset = r.u32(14);
    const layerListOffset = r.u32(18);
    const clipListOffset = r.u32(22);
    const parser = new PaintParser(r);
    parser.parseLayerList(layerListOffset);
    if (baseGlyphListOffset !== 0) {
      const count = r.u32(baseGlyphListOffset);
      for (let i = 0; i < count; i++) {
        const o = baseGlyphListOffset + 4 + i * 6;
        const glyphID = r.u16(o);
        const paintOffset = r.u32(o + 2);
        if (paintOffset !== 0) {
          v1.set(
            glyphID,
            parser.parsePaint(baseGlyphListOffset + paintOffset, 0),
          );
        }
      }
    }
    if (clipListOffset !== 0) {
      const count = r.u32(clipListOffset + 1);
      for (let i = 0; i < count; i++) {
        const o = clipListOffset + 5 + i * 7;
        const start = r.u16(o);
        const end = r.u16(o + 2);
        const boxOffset = r.u24(o + 4);
        if (boxOffset === 0) continue;
        const b = clipListOffset + boxOffset;
        const box: ClipBox = {
          xMin: r.i16(b + 1),
          yMin: r.i16(b + 3),
          xMax: r.i16(b + 5),
          yMax: r.i16(b + 7),
          // ClipBox format 2 is the variable form (varIndexBase
          // follows the box; default values are read here).
          variable: r.u8(b) === 2,
        };
        if (start <= end) clips.push({ start, end, box });
      }
    }
  }
  const cpalTable = tables.get("CPAL");
  const palettes = cpalTable
    ? parseCpalBuffer(view, cpalTable.offset, cpalTable.length)
    : { count: 0, entries: 0, records: [], firsts: [] };
  if (v0.size === 0 && v1.size === 0) return null;
  return new ColrInfo(version, palettes, v0, layers, v1, clips);
}

// Color information for a font, or null when it has no COLR
// glyphs. Raw bytes give the full COLRv1 paint graph; without
// them (or for WOFF, whose tables are compressed) only the
// COLRv0 records opentype.js parsed are available.
export function parseColr(font: Font, buffer?: Uint8Array): ColrInfo | null {
  if (buffer) {
    const tables = tableDirectory(buffer);
    if (tables) {
      try {
        return parseColrBuffer(buffer, tables);
      } catch (error) {
        throw new Error(
          `Failed to parse COLR table: ${
            error instanceof Error ? error.message : error
          }`,
        );
      }
    }
  }
  const colr = font.tables.colr;
  if (!colr || colr.baseGlyphRecords.length === 0) return null;
  const v0 = new Map<number, { first: number; count: number }>();
  for (const record of colr.baseGlyphRecords) {
    v0.set(record.glyphID, {
      first: record.firstLayerIndex,
      count: record.numLayers,
    });
  }
  return new ColrInfo(
    colr.version,
    palettesFromTables(font),
    v0,
    colr.layerRecords,
    new Map(),
    [],
  );
}

function fmt(value: number): string {
  // Small values keep 6 decimals (a 0.0004 F2DOT14 scale must
  // not round to 0); ordinary values stay at 3 so alphas read
  // as 0.8, not 0.799988.
  const places = value !== 0 && Math.abs(value) < 0.01 ? 1e6 : 1000;
  const rounded = Math.round(value * places) / places;
  return String(rounded === 0 ? 0 : rounded);
}

function clampAlpha(alpha: number): number {
  return Math.min(1, Math.max(0, alpha));
}

function hexColor(color: Rgba): string {
  const part = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${part(color.r)}${part(color.g)}${part(color.b)}`;
}

const BLEND_MODES: Record<number, string> = {
  13: "screen",
  14: "overlay",
  15: "darken",
  16: "lighten",
  17: "color-dodge",
  18: "color-burn",
  19: "hard-light",
  20: "soft-light",
  21: "difference",
  22: "exclusion",
  23: "multiply",
  24: "hue",
  25: "saturation",
  26: "color",
  27: "luminosity",
};

export interface ColorRendererOptions {
  palette?: number;
  unitsPerEm: number;
  // Outline path data (font coordinates, y up) for a glyph ID,
  // "" for a blank glyph.
  pathForGlyph: (glyphID: number) => string;
  warn?: (message: string) => void;
  // A variation instance is selected: variable paints still
  // render at default values, with a warning.
  variationActive?: boolean;
}

// Ids are unique across conversions too, so separately
// generated single SVGs can be inlined into one page.
let nextId = 0;

export class ColorRenderer {
  #info: ColrInfo;
  #palette: number;
  #unitsPerEm: number;
  #pathForGlyph: (glyphID: number) => string;
  #warn: (message: string) => void;
  #variationActive: boolean;
  #renderNodes = 0;
  #defs: string[] = [];

  constructor(info: ColrInfo, options: ColorRendererOptions) {
    this.#info = info;
    this.#palette = options.palette ?? 0;
    this.#unitsPerEm = options.unitsPerEm;
    this.#pathForGlyph = options.pathForGlyph;
    this.#warn = options.warn ?? ((message) => console.warn(message));
    this.#variationActive = options.variationActive ?? false;
  }

  #id(prefix: string): string {
    return `${prefix}${nextId++}`;
  }

  get #extent(): number {
    // Solid/gradient/sweep paints are infinite planes until
    // clipped; the finite proxy must survive shrinking
    // transforms and far-off centers.
    return Math.max(this.#unitsPerEm * 64, 1 << 20);
  }

  // SVG fragment for one color glyph in font coordinates, or
  // null when the glyph has no color paint or it is wholly
  // unsupported (caller falls back to the plain outline).
  render(glyphID: number): string | null {
    if (!this.#info.hasColor(glyphID)) return null;
    // Validated here, not in the constructor: plain glyphs of a
    // color font must not fail on palette selection, and a COLR
    // font without CPAL (foreground-only paints) still renders.
    if (
      this.#info.paletteCount > 0 &&
      this.#palette >= this.#info.paletteCount
    ) {
      throw new Error(
        `palette ${this.#palette} out of range: font has ${this.#info.paletteCount} palette(s)`,
      );
    }
    this.#defs = [];
    this.#renderNodes = 0;
    const body = this.#renderGlyph(glyphID, new Set());
    if (body === null) return null;
    const defs = this.#defs.length ? `<defs>${this.#defs.join("")}</defs>` : "";
    return defs + body;
  }

  #renderGlyph(glyphID: number, stack: Set<number>): string | null {
    if (stack.size > 512) {
      this.#warn("COLR glyph reference chain too deep; skipped");
      return "";
    }
    if (stack.has(glyphID)) {
      this.#warn(`COLR glyph ${glyphID} references itself; skipped`);
      return "";
    }
    stack.add(glyphID);
    let body: string | null;
    const paint = this.#info.paintFor(glyphID);
    if (paint) {
      if (paint.kind === "unsupported") {
        this.#warn(
          `Unsupported COLR paint format ${paint.format}; using outline`,
        );
        stack.delete(glyphID);
        return null;
      }
      body = this.#renderPaint(paint, stack, 0);
    } else {
      const layers = this.#info.layersFor(glyphID) ?? [];
      this.#charge(layers.length);
      body = layers.map((layer) => {
        const d = this.#pathForGlyph(layer.glyphID);
        if (!d) return "";
        return `<path d="${d}"${this.#fillAttrs(layer.paletteIndex, 1)}/>`;
      }).join("");
    }
    stack.delete(glyphID);
    const clip = this.#info.clipBoxFor(glyphID);
    if (clip?.variable && this.#variationActive) {
      this.#warn(
        "Variable COLR clip box rendered at default values; " +
          "variation deltas are not applied",
      );
    }
    if (clip && body) {
      const id = this.#id("clip");
      this.#defs.push(
        `<clipPath id="${id}"><rect x="${clip.xMin}" y="${clip.yMin}" ` +
          `width="${Math.max(0, clip.xMax - clip.xMin)}" height="${
            Math.max(0, clip.yMax - clip.yMin)
          }"/></clipPath>`,
      );
      body = `<g clip-path="url(#${id})">${body}</g>`;
    }
    return body;
  }

  // fill / fill-opacity attributes for a palette color.
  #fillAttrs(paletteIndex: number, alpha: number): string {
    const color = this.#info.color(this.#palette, paletteIndex);
    if (color === null) {
      this.#warn(
        `COLR palette index ${paletteIndex} out of range; using black`,
      );
      return ` fill="#000000"${
        clampAlpha(alpha) < 1 ? ` fill-opacity="${fmt(clampAlpha(alpha))}"` : ""
      }`;
    }
    if (color === "currentColor") {
      return ` fill="currentColor"${
        clampAlpha(alpha) < 1 ? ` fill-opacity="${fmt(clampAlpha(alpha))}"` : ""
      }`;
    }
    const total = color.a * clampAlpha(alpha);
    return ` fill="${hexColor(color)}"${
      total < 1 ? ` fill-opacity="${fmt(total)}"` : ""
    }`;
  }

  #stopAttrs(stop: ColorStop): string {
    const color = this.#info.color(this.#palette, stop.paletteIndex);
    if (color === "currentColor") {
      return `stop-color="currentColor"${
        clampAlpha(stop.alpha) < 1
          ? ` stop-opacity="${fmt(clampAlpha(stop.alpha))}"`
          : ""
      }`;
    }
    if (color === null) {
      this.#warn(
        `COLR palette index ${stop.paletteIndex} out of range; using black`,
      );
      return `stop-color="#000000"${
        clampAlpha(stop.alpha) < 1
          ? ` stop-opacity="${fmt(clampAlpha(stop.alpha))}"`
          : ""
      }`;
    }
    const total = color.a * clampAlpha(stop.alpha);
    return `stop-color="${hexColor(color)}"${
      total < 1 ? ` stop-opacity="${fmt(total)}"` : ""
    }`;
  }

  // Stops remapped to [0, 1] plus the original offset range, so
  // SVG stop offsets (clamped to [0, 1]) keep repeat/reflect
  // extend modes aligned with the color line.
  #normalizedStops(stops: ColorStop[]): {
    stops: ColorStop[];
    first: number;
    last: number;
  } {
    if (stops.length === 0) return { stops, first: 0, last: 1 };
    const first = stops[0].offset;
    const last = stops[stops.length - 1].offset;
    if (last <= first) {
      // Hard edge at the shared offset: keep a unit span around
      // it so gradient endpoints do not coincide (which renders
      // as a degenerate gradient, not an edge).
      return {
        stops: stops.map((stop) => ({ ...stop, offset: 0.5 })),
        first: first - 0.5,
        last: first + 0.5,
      };
    }
    return {
      stops: stops.map((stop) => ({
        ...stop,
        offset: (stop.offset - first) / (last - first),
      })),
      first,
      last,
    };
  }

  #spread(extend: number): string {
    return extend === 1 ? "repeat" : extend === 2 ? "reflect" : "pad";
  }

  #gradientFill(
    paint: Extract<Paint, { kind: "linear" | "radial" }>,
  ): string {
    if (paint.stops.length === 0) {
      this.#warn("COLR gradient with no color stops; using black");
      return ` fill="#000000"`;
    }
    if (paint.stops.length === 1) {
      // One stop colors the entire color line.
      return this.#solidFillAttrs(paint.stops[0]);
    }
    const id = this.#id("grad");
    const { stops, first, last } = this.#normalizedStops(paint.stops);
    const stopTags = stops.map((stop) =>
      `<stop offset="${fmt(stop.offset)}" ${this.#stopAttrs(stop)}/>`
    ).join("");
    if (paint.kind === "linear") {
      // Lines of constant color are parallel to p0p2; the SVG
      // gradient axis is p0 -> p3, the projection of p0p1 onto
      // the perpendicular to p0p2 (nanoemoji implementation note).
      const [x0, y0] = paint.p0;
      const ux = paint.p1[0] - x0;
      const uy = paint.p1[1] - y0;
      const vx = paint.p2[1] - y0;
      const vy = -(paint.p2[0] - x0);
      const vv = vx * vx + vy * vy;
      if (vv === 0 || (ux === 0 && uy === 0)) {
        this.#warn("Degenerate COLR linear gradient; using first stop");
        return this.#solidFillAttrs(paint.stops[0]);
      }
      const scale = (ux * vx + uy * vy) / vv;
      const dx = vx * scale;
      const dy = vy * scale;
      if (dx === 0 && dy === 0) {
        this.#warn("Degenerate COLR linear gradient; using first stop");
        return this.#solidFillAttrs(paint.stops[0]);
      }
      this.#defs.push(
        `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" ` +
          `x1="${fmt(x0 + dx * first)}" y1="${fmt(y0 + dy * first)}" ` +
          `x2="${fmt(x0 + dx * last)}" y2="${fmt(y0 + dy * last)}" ` +
          `spreadMethod="${
            this.#spread(paint.extend)
          }">${stopTags}</linearGradient>`,
      );
    } else {
      const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
      const fx = lerp(paint.c0[0], paint.c1[0], first);
      const fy = lerp(paint.c0[1], paint.c1[1], first);
      const fr = Math.max(0, lerp(paint.r0, paint.r1, first));
      const cx = lerp(paint.c0[0], paint.c1[0], last);
      const cy = lerp(paint.c0[1], paint.c1[1], last);
      const r = Math.max(0, lerp(paint.r0, paint.r1, last));
      this.#defs.push(
        `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" ` +
          `cx="${fmt(cx)}" cy="${fmt(cy)}" r="${fmt(r)}" ` +
          `fx="${fmt(fx)}" fy="${fmt(fy)}" fr="${fmt(fr)}" ` +
          `spreadMethod="${
            this.#spread(paint.extend)
          }">${stopTags}</radialGradient>`,
      );
    }
    return ` fill="url(#${id})"`;
  }

  #solidFillAttrs(stop: ColorStop | undefined): string {
    if (!stop) return ` fill="#000000"`;
    return this.#fillAttrs(stop.paletteIndex, stop.alpha);
  }

  #sampleColorLine(
    stops: ColorStop[],
    extend: number,
    t: number,
  ): Rgba {
    const fallback: Rgba = { r: 0, g: 0, b: 0, a: 1 };
    if (stops.length === 0) return fallback;
    // Extend cycles over the stop range, not [0, 1].
    const firstOffset = stops[0].offset;
    const range = stops[stops.length - 1].offset - firstOffset;
    if (range > 0 && extend !== 0) {
      let u = (t - firstOffset) / range;
      if (extend === 1) u = u - Math.floor(u);
      else {
        const cycle = ((u % 2) + 2) % 2;
        u = cycle > 1 ? 2 - cycle : cycle;
      }
      t = firstOffset + u * range;
    }
    const resolve = (stop: ColorStop): Rgba => {
      const color = this.#info.color(this.#palette, stop.paletteIndex);
      if (color === null || color === "currentColor") {
        return { ...fallback, a: stop.alpha };
      }
      return { ...color, a: color.a * stop.alpha };
    };
    if (t <= stops[0].offset) return resolve(stops[0]);
    const lastStop = stops[stops.length - 1];
    if (t >= lastStop.offset) return resolve(lastStop);
    // Binary search for the first stop at or past t: a sweep
    // samples the line 180 times, and a color line can carry
    // up to 65535 stops, so a linear scan is 180 x stops.
    let lo = 1, hi = stops.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (t <= stops[mid].offset) hi = mid;
      else lo = mid + 1;
    }
    const i = lo;
    const a = resolve(stops[i - 1]);
    const b = resolve(stops[i]);
    const span = stops[i].offset - stops[i - 1].offset;
    const f = span === 0 ? 1 : (t - stops[i - 1].offset) / span;
    // Interpolate premultiplied, as COLR renderers do.
    const alpha = a.a + (b.a - a.a) * f;
    const mix = (x: number, y: number) =>
      alpha === 0 ? 0 : (x * a.a + (y * b.a - x * a.a) * f) / alpha;
    return {
      r: mix(a.r, b.r),
      g: mix(a.g, b.g),
      b: mix(a.b, b.b),
      a: alpha,
    };
  }

  // Sweep gradient as flat wedges; the caller clips to the glyph.
  #sweepWedges(paint: Extract<Paint, { kind: "sweep" }>): string {
    const span0 = paint.endAngle - paint.startAngle;
    if (span0 === 0 && paint.extend !== 0) return "";
    const segments = 180;
    const radius = this.#extent;
    const [cx, cy] = paint.center;
    const span = paint.endAngle - paint.startAngle;
    let out = "";
    for (let i = 0; i < segments; i++) {
      const a0 = (i / segments) * Math.PI * 2;
      // No overlap: overlapping wedges double-composite
      // translucent sweeps into visible bands.
      const a1 = ((i + 1) / segments) * Math.PI * 2;
      const midDeg = ((i + 0.5) / segments) * 360;
      const t = span === 0
        ? (midDeg < paint.startAngle ? 0 : 1)
        : (midDeg - paint.startAngle) / span;
      const color = this.#sampleColorLine(paint.stops, paint.extend, t);
      const foreground = paint.stops.length > 0 &&
        paint.stops.every((stop) => stop.paletteIndex === 0xffff);
      const x0 = cx + radius * Math.cos(a0);
      const y0 = cy + radius * Math.sin(a0);
      const x1 = cx + radius * Math.cos(a1);
      const y1 = cy + radius * Math.sin(a1);
      out += `<path d="M${fmt(cx)} ${fmt(cy)}L${fmt(x0)} ${fmt(y0)}L${
        fmt(x1)
      } ${fmt(y1)}Z" fill="${foreground ? "currentColor" : hexColor(color)}"${
        clampAlpha(color.a) < 1
          ? ` fill-opacity="${fmt(clampAlpha(color.a))}"`
          : ""
      }/>`;
    }
    return out;
  }

  #bigRect(fillAttrs: string): string {
    const e = this.#extent;
    return `<rect x="${-e}" y="${-e}" width="${e * 2}" height="${
      e * 2
    }"${fillAttrs}/>`;
  }

  #clipGroup(d: string, body: string): string {
    if (!body) return "";
    const id = this.#id("clip");
    this.#defs.push(`<clipPath id="${id}"><path d="${d}"/></clipPath>`);
    return `<g clip-path="url(#${id})">${body}</g>`;
  }

  #maskGroup(maskBody: string, body: string, invert = false): string {
    if (!body) return "";
    const id = this.#id("mask");
    const e = this.#extent;
    let content = maskBody;
    if (invert) {
      const filterId = this.#id("inv");
      this.#defs.push(
        `<filter id="${filterId}" filterUnits="userSpaceOnUse" x="${-e}" y="${-e}" width="${
          e * 2
        }" height="${e * 2}">` +
          `<feColorMatrix type="matrix" values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 -1 1"/>` +
          `</filter>`,
      );
      content = `<g filter="url(#${filterId})">${maskBody}</g>`;
    }
    this.#defs.push(
      `<mask id="${id}" mask-type="alpha" style="mask-type:alpha" maskUnits="userSpaceOnUse" ` +
        `x="${-e}" y="${-e}" width="${e * 2}" height="${
          e * 2
        }">${content}</mask>`,
    );
    return `<g mask="url(#${id})">${body}</g>`;
  }

  #plusGroup(first: string, second: string): string {
    if (!first) return second;
    if (!second) return first;
    return `<g style="isolation:isolate">${first}` +
      `<g style="mix-blend-mode:plus-lighter">${second}</g></g>`;
  }

  #renderComposite(
    paint: Extract<Paint, { kind: "composite" }>,
    stack: Set<number>,
    depth: number,
  ): string {
    const mode = paint.mode;
    const backdrop = () => this.#renderPaint(paint.backdrop, stack, depth + 1);
    const source = () => this.#renderPaint(paint.source, stack, depth + 1);
    switch (mode) {
      case 0: // CLEAR
        return "";
      case 1: // SRC
        return source();
      case 2: // DEST
        return backdrop();
      case 3: // SRC_OVER
        return backdrop() + source();
      case 4: // DEST_OVER
        return source() + backdrop();
      case 5: // SRC_IN
        return this.#maskGroup(backdrop(), source());
      case 6: // DEST_IN
        return this.#maskGroup(source(), backdrop());
      case 7: // SRC_OUT
        return this.#maskGroup(backdrop(), source(), true);
      case 8: // DEST_OUT
        return this.#maskGroup(source(), backdrop(), true);
      case 9: // SRC_ATOP: S*ad + D*(1-as), terms added, not
        // src-overed (which double-counts partial alpha).
        return this.#plusGroup(
          this.#maskGroup(source(), backdrop(), true),
          this.#maskGroup(backdrop(), source()),
        );
      case 10: // DEST_ATOP
        return this.#plusGroup(
          this.#maskGroup(backdrop(), source(), true),
          this.#maskGroup(source(), backdrop()),
        );
      case 11: // XOR
        return this.#plusGroup(
          this.#maskGroup(backdrop(), source(), true),
          this.#maskGroup(source(), backdrop(), true),
        );
      case 12: // PLUS
        return `<g style="isolation:isolate">${backdrop()}` +
          `<g style="mix-blend-mode:plus-lighter">${source()}</g></g>`;
      default: {
        const blend = BLEND_MODES[mode];
        if (!blend) {
          this.#warn(
            `Unsupported COLR composite mode ${mode}; using src-over`,
          );
          return backdrop() + source();
        }
        return `<g style="isolation:isolate">${backdrop()}` +
          `<g style="mix-blend-mode:${blend}">${source()}</g></g>`;
      }
    }
  }

  #warnVariable(paint: Paint): void {
    if ("variable" in paint && paint.variable && this.#variationActive) {
      this.#warn(
        "Variable COLR paint rendered at default values; " +
          "variation deltas are not applied",
      );
    }
  }

  // The expansion budget counts emitted work, not just paint
  // nodes: a shared gradient re-rendered through many layers
  // emits its stops every time (measured: one 2000-stop
  // gradient referenced 200x = 17 MB for a single glyph), and
  // a sweep emits 180 wedge paths. Charging stops/wedges to
  // the same budget bounds one glyph's output.
  #charge(nodes: number): void {
    this.#renderNodes += nodes;
    if (this.#renderNodes > 200_000) {
      throw new Error("COLR paint graph expansion is too large");
    }
  }

  #renderPaint(paint: Paint, stack: Set<number>, depth: number): string {
    if (depth > 512) {
      throw new Error("COLR paint graph expansion is too large");
    }
    this.#charge(1);
    this.#warnVariable(paint);
    switch (paint.kind) {
      case "layers":
        return paint.paints.map((child) =>
          this.#renderPaint(child, stack, depth + 1)
        )
          .join("");
      case "solid":
        return this.#bigRect(this.#fillAttrs(paint.paletteIndex, paint.alpha));
      case "linear":
      case "radial":
        this.#charge(paint.stops.length);
        return this.#bigRect(this.#gradientFill(paint));
      case "sweep":
        this.#charge(180 + paint.stops.length);
        return this.#sweepWedges(paint);
      case "glyph": {
        const d = this.#pathForGlyph(paint.glyphID);
        if (!d) return "";
        const inner = paint.paint;
        this.#warnVariable(inner);
        if (inner.kind === "solid") {
          return `<path d="${d}"${
            this.#fillAttrs(inner.paletteIndex, inner.alpha)
          }/>`;
        }
        if (inner.kind === "linear" || inner.kind === "radial") {
          this.#charge(inner.stops.length);
          return `<path d="${d}"${this.#gradientFill(inner)}/>`;
        }
        return this.#clipGroup(d, this.#renderPaint(inner, stack, depth + 1));
      }
      case "colrGlyph":
        return this.#renderGlyph(paint.glyphID, stack) ?? "";
      case "transform": {
        const body = this.#renderPaint(paint.paint, stack, depth + 1);
        if (!body) return "";
        const [a, b, c, d, e, f] = paint.matrix;
        if (a === 1 && b === 0 && c === 0 && d === 1 && e === 0 && f === 0) {
          return body;
        }
        return `<g transform="matrix(${fmt(a)} ${fmt(b)} ${fmt(c)} ${fmt(d)} ${
          fmt(e)
        } ${fmt(f)})">${body}</g>`;
      }
      case "composite":
        return this.#renderComposite(paint, stack, depth);
      case "unsupported":
        this.#warn(`Unsupported COLR paint format ${paint.format}; skipped`);
        return "";
    }
  }
}
