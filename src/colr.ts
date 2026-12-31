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
}

interface V0Layer {
  glyphID: number;
  paletteIndex: number;
}

export class ColrInfo {
  version: number;
  paletteCount: number;
  #v0 = new Map<number, V0Layer[]>();
  #v1 = new Map<number, Paint>();
  #clips = new Map<number, ClipBox>();
  // palettes[palette][entry]
  #palettes: Rgba[][];

  constructor(
    version: number,
    palettes: Rgba[][],
    v0: Map<number, V0Layer[]>,
    v1: Map<number, Paint>,
    clips: Map<number, ClipBox>,
  ) {
    this.version = version;
    this.#palettes = palettes;
    this.paletteCount = palettes.length;
    this.#v0 = v0;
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
    return this.#v0.get(glyphID) ?? null;
  }

  clipBoxFor(glyphID: number): ClipBox | null {
    return this.#clips.get(glyphID) ?? null;
  }

  // Palette color, "currentColor" for the foreground index
  // 0xFFFF, or null when the index is out of range.
  color(palette: number, index: number): Rgba | "currentColor" | null {
    if (index === 0xffff) return "currentColor";
    return this.#palettes[palette]?.[index] ?? null;
  }

  // Glyph IDs whose outlines rendering this glyph needs (layer
  // glyphs and PaintGlyph targets, through PaintColrGlyph).
  referencedGlyphs(glyphID: number): Set<number> {
    const result = new Set<number>();
    const walkGlyph = (id: number, seen: Set<number>) => {
      if (seen.has(id)) return;
      seen.add(id);
      const paint = this.#v1.get(id);
      if (paint) {
        walkPaint(paint, seen);
      } else {
        for (const layer of this.#v0.get(id) ?? []) result.add(layer.glyphID);
      }
    };
    const walkPaint = (paint: Paint, seen: Set<number>) => {
      switch (paint.kind) {
        case "layers":
          for (const child of paint.paints) walkPaint(child, seen);
          break;
        case "glyph":
          result.add(paint.glyphID);
          walkPaint(paint.paint, seen);
          break;
        case "colrGlyph":
          walkGlyph(paint.glyphID, seen);
          break;
        case "transform":
          walkPaint(paint.paint, seen);
          break;
        case "composite":
          walkPaint(paint.source, seen);
          walkPaint(paint.backdrop, seen);
          break;
        default:
          break;
      }
    };
    walkGlyph(glyphID, new Set());
    return result;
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
): Rgba[][] {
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
  const palettes: Rgba[][] = [];
  for (let p = 0; p < numPalettes; p++) {
    const first = r.u16(12 + p * 2);
    const palette: Rgba[] = [];
    for (let i = 0; i < numEntries; i++) {
      palette.push(
        records[first + i] ?? { r: 0, g: 0, b: 0, a: 1 },
      );
    }
    palettes.push(palette);
  }
  return palettes;
}

function palettesFromTables(font: Font): Rgba[][] {
  const cpal = font.tables.cpal;
  if (!cpal) return [];
  const records = cpal.colorRecords.map((value) => ({
    b: (value >>> 24) & 0xff,
    g: (value >>> 16) & 0xff,
    r: (value >>> 8) & 0xff,
    a: (value & 0xff) / 255,
  }));
  return cpal.colorRecordIndices.map((first) => {
    const palette: Rgba[] = [];
    for (let i = 0; i < cpal.numPaletteEntries; i++) {
      palette.push(records[first + i] ?? { r: 0, g: 0, b: 0, a: 1 });
    }
    return palette;
  });
}

const MAX_PAINT_DEPTH = 64;

class PaintParser {
  #r: Reader;
  #layerPaints: Paint[] = [];
  constructor(reader: Reader) {
    this.#r = reader;
  }

  parseLayerList(offset: number): void {
    if (offset === 0) return;
    const count = this.#r.u32(offset);
    for (let i = 0; i < count; i++) {
      const paintOffset = this.#r.u32(offset + 4 + i * 4);
      this.#layerPaints.push(
        paintOffset === 0
          ? { kind: "unsupported", format: -1 }
          : this.parsePaint(offset + paintOffset, 0),
      );
    }
  }

  #colorLine(offset: number, variable: boolean): {
    extend: number;
    stops: ColorStop[];
  } {
    const extend = this.#r.u8(offset);
    const count = this.#r.u16(offset + 1);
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
          matrix: [1, ky, kx, 1, -kx * cy, -ky * cx],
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
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const r = new Reader(view, colrTable.offset, colrTable.length);
  const version = r.u16(0);
  const numBaseRecords = r.u16(2);
  const baseRecordsOffset = r.u32(4);
  const layerRecordsOffset = r.u32(8);
  const numLayerRecords = r.u16(12);
  const v0 = new Map<number, V0Layer[]>();
  if (numBaseRecords > 0 && baseRecordsOffset !== 0) {
    const layers: V0Layer[] = [];
    for (let i = 0; i < numLayerRecords; i++) {
      const o = layerRecordsOffset + i * 4;
      layers.push({ glyphID: r.u16(o), paletteIndex: r.u16(o + 2) });
    }
    for (let i = 0; i < numBaseRecords; i++) {
      const o = baseRecordsOffset + i * 6;
      const glyphID = r.u16(o);
      const first = r.u16(o + 2);
      const count = r.u16(o + 4);
      v0.set(glyphID, layers.slice(first, first + count));
    }
  }
  const v1 = new Map<number, Paint>();
  const clips = new Map<number, ClipBox>();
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
        };
        for (let glyphID = start; glyphID <= end; glyphID++) {
          clips.set(glyphID, box);
        }
      }
    }
  }
  const cpalTable = tables.get("CPAL");
  const palettes = cpalTable
    ? parseCpalBuffer(view, cpalTable.offset, cpalTable.length)
    : [];
  if (v0.size === 0 && v1.size === 0) return null;
  return new ColrInfo(version, palettes, v0, v1, clips);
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
  const v0 = new Map<number, V0Layer[]>();
  for (const record of colr.baseGlyphRecords) {
    v0.set(
      record.glyphID,
      colr.layerRecords.slice(
        record.firstLayerIndex,
        record.firstLayerIndex + record.numLayers,
      ).map((layer) => ({
        glyphID: layer.glyphID,
        paletteIndex: layer.paletteIndex,
      })),
    );
  }
  return new ColrInfo(
    colr.version,
    palettesFromTables(font),
    v0,
    new Map(),
    new Map(),
  );
}

function fmt(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return String(rounded === 0 ? 0 : rounded);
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

export class ColorRenderer {
  #info: ColrInfo;
  #palette: number;
  #unitsPerEm: number;
  #pathForGlyph: (glyphID: number) => string;
  #warn: (message: string) => void;
  #variationActive: boolean;
  #counter = 0;
  #defs: string[] = [];

  constructor(info: ColrInfo, options: ColorRendererOptions) {
    this.#info = info;
    this.#palette = options.palette ?? 0;
    if (this.#palette >= info.paletteCount) {
      throw new Error(
        `palette ${this.#palette} out of range: font has ${info.paletteCount} palette(s)`,
      );
    }
    this.#unitsPerEm = options.unitsPerEm;
    this.#pathForGlyph = options.pathForGlyph;
    this.#warn = options.warn ?? ((message) => console.warn(message));
    this.#variationActive = options.variationActive ?? false;
  }

  #id(prefix: string): string {
    return `${prefix}${this.#counter++}`;
  }

  // SVG fragment for one color glyph in font coordinates, or
  // null when the glyph has no color paint or it is wholly
  // unsupported (caller falls back to the plain outline).
  render(glyphID: number): string | null {
    if (!this.#info.hasColor(glyphID)) return null;
    this.#defs = [];
    const body = this.#renderGlyph(glyphID, new Set());
    if (body === null) return null;
    const defs = this.#defs.length ? `<defs>${this.#defs.join("")}</defs>` : "";
    return defs + body;
  }

  #renderGlyph(glyphID: number, stack: Set<number>): string | null {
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
      body = this.#renderPaint(paint, stack);
    } else {
      const layers = this.#info.layersFor(glyphID) ?? [];
      body = layers.map((layer) => {
        const d = this.#pathForGlyph(layer.glyphID);
        if (!d) return "";
        return `<path d="${d}"${this.#fillAttrs(layer.paletteIndex, 1)}/>`;
      }).join("");
    }
    stack.delete(glyphID);
    const clip = this.#info.clipBoxFor(glyphID);
    if (clip && body) {
      const id = this.#id("clip");
      this.#defs.push(
        `<clipPath id="${id}"><rect x="${clip.xMin}" y="${clip.yMin}" ` +
          `width="${clip.xMax - clip.xMin}" height="${
            clip.yMax - clip.yMin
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
        alpha < 1 ? ` fill-opacity="${fmt(alpha)}"` : ""
      }`;
    }
    if (color === "currentColor") {
      return ` fill="currentColor"${
        alpha < 1 ? ` fill-opacity="${fmt(alpha)}"` : ""
      }`;
    }
    const total = color.a * alpha;
    return ` fill="${hexColor(color)}"${
      total < 1 ? ` fill-opacity="${fmt(total)}"` : ""
    }`;
  }

  #stopAttrs(stop: ColorStop): string {
    const color = this.#info.color(this.#palette, stop.paletteIndex);
    if (color === null || color === "currentColor") {
      if (color === null) {
        this.#warn(
          `COLR palette index ${stop.paletteIndex} out of range; using black`,
        );
      }
      // Gradient stops cannot be currentColor in SVG1.1 paint
      // servers; black is the usual foreground assumption.
      return `stop-color="#000000"${
        stop.alpha < 1 ? ` stop-opacity="${fmt(stop.alpha)}"` : ""
      }`;
    }
    const total = color.a * stop.alpha;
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
      return {
        stops: stops.map((stop) => ({ ...stop, offset: 0 })),
        first,
        last: first,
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
    for (let i = 1; i < stops.length; i++) {
      if (t <= stops[i].offset) {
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
    }
    return resolve(lastStop);
  }

  // Sweep gradient as flat wedges; the caller clips to the glyph.
  #sweepWedges(paint: Extract<Paint, { kind: "sweep" }>): string {
    const segments = 180;
    const radius = this.#unitsPerEm * 4;
    const [cx, cy] = paint.center;
    const span = paint.endAngle - paint.startAngle;
    let out = "";
    for (let i = 0; i < segments; i++) {
      const a0 = (i / segments) * Math.PI * 2;
      // Slight overlap hides anti-aliased seams between wedges.
      const a1 = ((i + 1.25) / segments) * Math.PI * 2;
      const midDeg = ((i + 0.5) / segments) * 360;
      const t = span === 0
        ? (midDeg < paint.startAngle ? 0 : 1)
        : (midDeg - paint.startAngle) / span;
      const color = this.#sampleColorLine(paint.stops, paint.extend, t);
      const x0 = cx + radius * Math.cos(a0);
      const y0 = cy + radius * Math.sin(a0);
      const x1 = cx + radius * Math.cos(a1);
      const y1 = cy + radius * Math.sin(a1);
      out += `<path d="M${fmt(cx)} ${fmt(cy)}L${fmt(x0)} ${fmt(y0)}L${
        fmt(x1)
      } ${fmt(y1)}Z" fill="${hexColor(color)}"${
        color.a < 1 ? ` fill-opacity="${fmt(color.a)}"` : ""
      }/>`;
    }
    return out;
  }

  #bigRect(fillAttrs: string): string {
    const e = this.#unitsPerEm * 2;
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
    const e = this.#unitsPerEm * 4;
    let content = maskBody;
    if (invert) {
      const filterId = this.#id("inv");
      this.#defs.push(
        `<filter id="${filterId}" x="-200%" y="-200%" width="500%" height="500%">` +
          `<feColorMatrix type="matrix" values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 -1 1"/>` +
          `</filter>`,
      );
      content = `<g filter="url(#${filterId})">${maskBody}</g>`;
    }
    this.#defs.push(
      `<mask id="${id}" mask-type="alpha" maskUnits="userSpaceOnUse" ` +
        `x="${-e}" y="${-e}" width="${e * 2}" height="${
          e * 2
        }">${content}</mask>`,
    );
    return `<g mask="url(#${id})">${body}</g>`;
  }

  #renderComposite(
    paint: Extract<Paint, { kind: "composite" }>,
    stack: Set<number>,
  ): string {
    const mode = paint.mode;
    const backdrop = () => this.#renderPaint(paint.backdrop, stack);
    const source = () => this.#renderPaint(paint.source, stack);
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
      case 9: // SRC_ATOP
        return backdrop() + this.#maskGroup(backdrop(), source());
      case 10: // DEST_ATOP
        return source() + this.#maskGroup(source(), backdrop());
      case 11: // XOR
        return this.#maskGroup(backdrop(), source(), true) +
          this.#maskGroup(source(), backdrop(), true);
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

  #renderPaint(paint: Paint, stack: Set<number>): string {
    if ("variable" in paint && paint.variable && this.#variationActive) {
      this.#warn(
        "Variable COLR paint rendered at default values; " +
          "variation deltas are not applied",
      );
    }
    switch (paint.kind) {
      case "layers":
        return paint.paints.map((child) => this.#renderPaint(child, stack))
          .join("");
      case "solid":
        return this.#bigRect(this.#fillAttrs(paint.paletteIndex, paint.alpha));
      case "linear":
      case "radial":
        return this.#bigRect(this.#gradientFill(paint));
      case "sweep":
        return this.#sweepWedges(paint);
      case "glyph": {
        const d = this.#pathForGlyph(paint.glyphID);
        if (!d) return "";
        const inner = paint.paint;
        if (inner.kind === "solid") {
          return `<path d="${d}"${
            this.#fillAttrs(inner.paletteIndex, inner.alpha)
          }/>`;
        }
        if (inner.kind === "linear" || inner.kind === "radial") {
          return `<path d="${d}"${this.#gradientFill(inner)}/>`;
        }
        return this.#clipGroup(d, this.#renderPaint(inner, stack));
      }
      case "colrGlyph":
        return this.#renderGlyph(paint.glyphID, stack) ?? "";
      case "transform": {
        const body = this.#renderPaint(paint.paint, stack);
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
        return this.#renderComposite(paint, stack);
      case "unsupported":
        this.#warn(`Unsupported COLR paint format ${paint.format}; skipped`);
        return "";
    }
  }
}
