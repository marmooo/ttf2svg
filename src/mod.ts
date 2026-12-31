// @types/opentype.js is still 1.3.x (pre-2.0 names/variation),
// so the import is cast to the local minimal shape in types.ts.
// @ts-expect-error: opentype.js ships no types
import opentypeImport from "opentype.js";

const opentype = opentypeImport as {
  parse(buffer: ArrayBuffer): Font;
};
import svgpath from "svgpath";
import { parseLigatures } from "./ligature.ts";
import { collectIvdEntries } from "./cmap14.ts";
import { ColorRenderer, parseColr } from "./colr.ts";
import type { ColrInfo } from "./colr.ts";
import { compositeComponentGlyphs } from "./glyf.ts";
import type { Font, Glyph, Options, VariationCoords } from "./types.ts";

export { collectIvdEntries, parseCmap14 } from "./cmap14.ts";
export { parseColr } from "./colr.ts";
export type { ClipBox, ColorStop, ColrInfo, Paint, Rgba } from "./colr.ts";
export type { Cmap14Entry, IvdEntry } from "./cmap14.ts";
export type { Ligature } from "./ligature.ts";
export type {
  Font,
  Glyph,
  Metrics,
  Options,
  VariationAxis,
  VariationCoords,
  ViewBox,
} from "./types.ts";

export const { parse } = opentype;

// Option values are validated instead of silently falling back:
// an unknown metrics/viewBox used to select hhea/expand, and a
// NaN glyphHeight/translateY/width produced NaN attributes.
function validateOptions(options: Options): void {
  const { metrics, viewBox, glyphHeight, translateY, width, height, palette } =
    options;
  if (
    palette !== undefined && (!Number.isInteger(palette) || palette < 0)
  ) {
    throw new Error(
      `Invalid palette "${palette}": expected a non-negative integer`,
    );
  }
  if (
    metrics !== undefined && metrics !== "typo" && metrics !== "win" &&
    metrics !== "hhea"
  ) {
    throw new Error(
      `Invalid metrics "${metrics}": expected "typo", "win" or "hhea"`,
    );
  }
  if (
    viewBox !== undefined && viewBox !== "metrics" &&
    viewBox !== "expand" && viewBox !== "uniform"
  ) {
    throw new Error(
      `Invalid viewBox "${viewBox}": expected "metrics", "expand" or "uniform"`,
    );
  }
  if (glyphHeight !== undefined) {
    const value = Number(glyphHeight);
    if (!Number.isFinite(value) || value <= 0) {
      throw new Error(`Invalid glyphHeight "${glyphHeight}": expected > 0`);
    }
  }
  if (translateY !== undefined && !Number.isFinite(translateY)) {
    throw new Error(`Invalid translateY "${translateY}": expected a number`);
  }
  for (const [name, value] of [["width", width], ["height", height]] as const) {
    if (value === undefined) continue;
    if (typeof value === "number" && !Number.isFinite(value)) {
      throw new Error(`Invalid ${name} "${value}": expected a finite number`);
    }
    if (typeof value === "string" && value === "") {
      throw new Error(`Invalid ${name} "": expected a non-empty value`);
    }
  }
}

// Variable fonts: options.variation = { wght: 700 } selects an
// instance; glyph paths and advances then reflect it. Unspecified
// axes reset to their defaults (opentype.js variation.set merges
// over the current coordinates, so the full set is passed), and
// a conversion without variation resets a reused font object to
// the default instance. Unknown axes and non-variable fonts
// throw instead of silently producing the default instance;
// values clamp to the axis range.
export function parseVariation(value: string): VariationCoords {
  const coords: VariationCoords = {};
  for (const part of value.split(",")) {
    const fields = part.split("=").map((text) => text.trim());
    const [tag, raw] = fields;
    const num = Number(raw);
    if (
      fields.length !== 2 || !tag || tag === "__proto__" ||
      raw === undefined || raw === "" || !Number.isFinite(num)
    ) {
      throw new Error(
        `Invalid variation "${part}": expected tag=value pairs like wght=700,opsz=14`,
      );
    }
    coords[tag] = num;
  }
  return coords;
}

function applyVariation(font: Font, options: Options = {}): void {
  const variation = options.variation;
  if (!variation) {
    // Reset a reused font object: getTransform mutates the base
    // glyph's advanceWidth to the instance value, so a plain
    // conversion after a variation one would otherwise keep the
    // instance advances with default outlines.
    if (font.variation && font.tables.fvar) {
      const full: VariationCoords = {};
      for (const axis of font.tables.fvar.axes) {
        full[axis.tag] = axis.defaultValue;
      }
      font.variation.set(full);
    }
    return;
  }
  const coords = typeof variation === "string"
    ? parseVariation(variation)
    : variation;
  if (!font.variation) {
    throw new Error(
      "variation option requires a variable font (no fvar with gvar/cff2)",
    );
  }
  const axes = font.tables.fvar!.axes;
  const byTag = new Map(axes.map((axis) => [axis.tag.trim(), axis]));
  const full: VariationCoords = {};
  for (const axis of axes) full[axis.tag] = axis.defaultValue;
  for (const [tag, value] of Object.entries(coords)) {
    const axis = byTag.get(tag.trim());
    if (!axis) {
      throw new Error(
        `Unknown variation axis "${tag}": font axes are ${
          axes.map((axis) => axis.tag.trim()).join(", ")
        }`,
      );
    }
    if (!Number.isFinite(value)) {
      throw new Error(`Invalid variation value for "${tag}": ${value}`);
    }
    full[axis.tag] = Math.min(axis.maxValue, Math.max(axis.minValue, value));
  }
  font.variation.set(full);
}

// glyph.path alone ignores variation; the transformed glyph carries
// the instance outline and (via hvar) advance width. This runs for
// every glyph of a variable font, default instance included, so
// advances always match the coordinates applyVariation selected.
function variedGlyph(font: Font, glyph: Glyph): Glyph {
  if (!font.variation) return glyph;
  glyph.path; // ensure points are loaded for gvar interpolation
  return font.variation.getTransform(glyph, font.variation.get());
}

// Memory release for the bytes APIs (ttf2svg/ttf2svgFont and
// their chunk variants), where the parsed font is internal and
// discarded: opentype.js caches each loaded glyph's path
// commands and points on the glyph object, so a full conversion
// of a large font retains both for every glyph. Once path data
// is extracted, commands are always safe to drop (repeat uses
// are served from a small data cache). Points are only dropped
// when a glyf scan proves no composite glyph references the
// glyph as a component (composite building reads component
// points and silently drops missing ones) and no variation is
// applied (transforms read points). Font-object APIs never
// release: the caller's font must stay reusable.
interface ReleasePlan {
  // Glyph indices referenced as composite components, or null
  // when points must all be kept.
  componentGlyphs: Set<number> | null;
}

function releasePlan(
  bytes: Uint8Array,
  options: Options,
  glyphCount: number,
): ReleasePlan {
  // The component scan walks every glyph header; below ~1000
  // selected glyphs the points it could free (~9 KiB per glyph
  // on WenJinMincho) do not justify it. Commands are dropped
  // regardless.
  return {
    componentGlyphs: options.variation || glyphCount < 1024
      ? null
      : compositeComponentGlyphs(bytes),
  };
}

function evictGlyph(glyph: Glyph, plan: ReleasePlan): void {
  if (glyph.path) glyph.path.commands = [];
  glyph.instructions = undefined;
  if (
    plan.componentGlyphs && glyph.index !== undefined &&
    !plan.componentGlyphs.has(glyph.index)
  ) {
    // endPointIndices describes the points' contours; composite
    // building needs both, so drop them together or not at all.
    glyph.endPointIndices = undefined;
    glyph.points = undefined;
    glyph.components = undefined;
  }
}

// COLR color glyphs render in color by default. Parsing is
// cached per font object + buffer identity; the renderer is
// per conversion (gradient/clip ids must stay unique across
// the whole output, and warnings de-duplicate per conversion).
const colrCache = new WeakMap<
  Font,
  { buffer: Uint8Array | undefined; info: ColrInfo | null }
>();

function colrInfo(font: Font, options: Options): ColrInfo | null {
  if (options.removeColor) return null;
  const cached = colrCache.get(font);
  if (cached && cached.buffer === options.buffer) return cached.info;
  const info = parseColr(font, options.buffer);
  colrCache.set(font, { buffer: options.buffer, info });
  return info;
}

// Variable COLR paints render at defaults; warn only when the
// selected instance actually differs from the default instance.
function variationIsNonDefault(font: Font, options: Options): boolean {
  if (!options.variation || !font.tables.fvar) return false;
  const coords = typeof options.variation === "string"
    ? parseVariation(options.variation)
    : options.variation;
  return font.tables.fvar.axes.some((axis) => {
    const value = coords[axis.tag] ?? coords[axis.tag.trim()];
    return value !== undefined &&
      Math.min(axis.maxValue, Math.max(axis.minValue, value)) !==
        axis.defaultValue;
  });
}

function colorRenderer(
  font: Font,
  options: Options,
  info: ColrInfo,
  pathForGlyph: (glyphID: number) => string,
): ColorRenderer {
  const warned = new Set<string>();
  return new ColorRenderer(info, {
    palette: options.palette,
    unitsPerEm: font.unitsPerEm,
    pathForGlyph,
    variationActive: variationIsNonDefault(font, options),
    warn: (message) => {
      if (warned.has(message)) return;
      warned.add(message);
      console.warn(message);
    },
  });
}

// opentype.js 2.0 toPathData() flips Y by default (flipY: true,
// base from the glyph bounding box); SVG-font glyphs and the
// scale(1, -1) in toSVG both want raw font coordinates, so every
// call passes { flipY: false }.
//
// opentype.js emits fixed decimals ("728.50"); trailing zeros are
// pure weight in a glyph-per-line SVG font.
function trimPath(d: string): string {
  if (!d.includes(".")) return d;
  return d
    .replace(/(\.\d*?)0+(?=[^\d]|$)/g, "$1")
    .replace(/\.(?=[^\d]|$)/g, "");
}

// XML 1.0 cannot represent most C0 controls or U+FFFE/U+FFFF at
// all, even as character references; emitting them raw (Roboto
// maps U+0000/U+0002) makes the whole SVG font not well-formed.
function isXmlCodePoint(cp: number): boolean {
  return cp === 0x9 || cp === 0xa || cp === 0xd ||
    (cp >= 0x20 && cp <= 0xd7ff) || (cp >= 0xe000 && cp <= 0xfffd) ||
    (cp >= 0x10000 && cp <= 0x10ffff);
}

function stripInvalidXml(value: string): string {
  return [...value].filter((ch) => isXmlCodePoint(ch.codePointAt(0)!))
    .join("");
}

function escapeAttr(value: string): string {
  return stripInvalidXml(value).replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

// '"' keeps the numeric entity downstream parsers already handle;
// &, <, > must not appear raw or the SVG font is not well-formed XML.
function unicodeAttrValue(codePoint: number): string {
  if (codePoint === 34) return "&#34;";
  // Tab/LF/CR in an attribute normalize to space on XML parse;
  // character references round-trip.
  if (codePoint === 0x9 || codePoint === 0xa || codePoint === 0xd) {
    return `&#${codePoint};`;
  }
  return escapeAttr(String.fromCodePoint(codePoint));
}

// Multi-codepoint unicode (ligature name / IVD sequence), or null
// when it contains a code point XML cannot represent.
function unicodeSeqAttrValue(value: string): string | null {
  if (![...value].every((ch) => isXmlCodePoint(ch.codePointAt(0)!))) {
    return null;
  }
  return escapeAttr(value).replaceAll("\t", "&#9;")
    .replaceAll("\n", "&#10;").replaceAll("\r", "&#13;");
}

interface ViewBoxRect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

// Metrics box for one glyph, grown to its outline when expand.
function glyphViewBox(
  font: Font,
  glyph: Glyph,
  options: Options,
  expand: boolean,
  clip?: { xMin: number; yMin: number; xMax: number; yMax: number } | null,
): ViewBoxRect {
  const { metrics = "typo" } = options;
  const os2 = font.tables.os2;
  let asc: number, desc: number;
  if (metrics === "typo" && os2) {
    asc = os2.sTypoAscender;
    desc = os2.sTypoDescender;
  } else if (metrics === "win" && os2) {
    asc = os2.usWinAscent;
    desc = -os2.usWinDescent;
  } else {
    asc = font.ascender;
    desc = font.descender;
  }
  if (desc > 0) desc = -desc;
  const box: ViewBoxRect = {
    minX: 0,
    minY: 0,
    maxX: glyph.advanceWidth,
    maxY: Number(options.glyphHeight ?? asc - desc),
  };
  if (expand && glyph.getBoundingBox) {
    // Outline in font coords (y up); SVG y = translateY - y.
    // Grow only: a glyph inside the metrics box is unchanged, so
    // no extra whitespace appears for ordinary glyphs.
    const bb = glyph.getBoundingBox();
    const translateY = options.translateY ?? asc;
    box.minX = Math.min(box.minX, Math.floor(bb.x1));
    box.maxX = Math.max(box.maxX, Math.ceil(bb.x2));
    box.minY = Math.min(box.minY, Math.floor(translateY - bb.y2));
    box.maxY = Math.max(box.maxY, Math.ceil(translateY - bb.y1));
  }
  if (expand && clip) {
    // A color glyph can paint past its outline; its COLR clip
    // box bounds the painting.
    const translateY = options.translateY ?? asc;
    box.minX = Math.min(box.minX, Math.floor(clip.xMin));
    box.maxX = Math.max(box.maxX, Math.ceil(clip.xMax));
    box.minY = Math.min(box.minY, Math.floor(translateY - clip.yMax));
    box.maxY = Math.max(box.maxY, Math.ceil(translateY - clip.yMin));
  }
  return box;
}

function svgHeader(
  font: Font,
  glyph: Glyph,
  options: Options = {},
  sharedBox?: ViewBoxRect,
): string {
  const { width = null, height = null } = options;
  let unicodeAttr = "";
  let nameAttr = "";
  if (typeof glyph.unicode === "number" && isXmlCodePoint(glyph.unicode)) {
    unicodeAttr = `data-unicode="${unicodeAttrValue(glyph.unicode)}"`;
    // CFF/CID fonts give glyph.name as a number (the CID), not a name.
    nameAttr = typeof glyph.name === "string" && glyph.name
      ? `name="${escapeAttr(glyph.name)}"`
      : "";
  } else {
    unicodeAttr = "";
    // An unmapped glyph selected by name is not .notdef; only a
    // nameless unmapped glyph gets that label.
    nameAttr = `name="${
      escapeAttr(
        typeof glyph.name === "string" && glyph.name ? glyph.name : ".notdef",
      )
    }"`;
  }
  const widthAttr = width !== null && width !== undefined
    ? `width="${escapeAttr(String(width))}"`
    : "";
  const heightAttr = height !== null && height !== undefined
    ? `height="${escapeAttr(String(height))}"`
    : "";
  const { minX, minY, maxX, maxY } = sharedBox ??
    glyphViewBox(
      font,
      glyph,
      options,
      options.viewBox !== undefined &&
        options.viewBox !== "metrics",
    );
  const copyright = fontToCopyright(font);
  const attrs = [nameAttr, unicodeAttr, widthAttr, heightAttr]
    .filter((attr) => attr).join(" ");
  let svg = `<svg xmlns="http://www.w3.org/2000/svg"${
    attrs ? " " + attrs : ""
  } viewBox="${minX} ${minY} ${maxX - minX} ${maxY - minY}">\n`;
  if (copyright != "") {
    svg += `<!--\n${copyright}\n-->\n`;
  }
  return svg;
}

// Color rendering state for single-glyph SVGs. Layer outlines
// are cached (bounded by the color-referenced glyph set) so
// release eviction cannot drop an outline a later glyph or a
// PaintGlyph still needs.
interface ColorSingle {
  info: ColrInfo;
  renderer: ColorRenderer;
  outlineCache: Map<Glyph, string>;
}

function colorSingle(
  font: Font,
  options: Options,
  release: ReleasePlan | null,
  outlineCache: Map<Glyph, string> = new Map(),
): ColorSingle | null {
  const info = colrInfo(font, options);
  if (!info) return null;
  const renderer = colorRenderer(font, options, info, (glyphID) => {
    const glyph = font.glyphs.get(glyphID);
    if (!glyph) return "";
    const hit = outlineCache.get(glyph);
    if (hit !== undefined) return hit;
    applyVariation(font, options);
    const d = trimPath(
      variedGlyph(font, glyph).path.toPathData({ flipY: false }),
    );
    outlineCache.set(glyph, d);
    if (release) evictGlyph(glyph, release);
    return d;
  });
  return { info, renderer, outlineCache };
}

export function toSVG(
  font: Font,
  glyph: Glyph,
  options: Options = {},
  sharedBox?: ViewBoxRect,
): string | undefined {
  validateOptions(options);
  applyVariation(font, options);
  return toSVGCore(
    font,
    glyph,
    options,
    sharedBox,
    null,
    undefined,
    colorSingle(font, options, null),
  );
}

function toSVGCore(
  font: Font,
  baseGlyph: Glyph,
  options: Options,
  sharedBox: ViewBoxRect | undefined,
  release: ReleasePlan | null,
  cachedRawD?: string,
  color?: ColorSingle | null,
): string | undefined {
  const glyph = variedGlyph(font, baseGlyph);
  const { metrics = "typo" } = options;
  const os2 = font.tables.os2;
  let asc: number;
  if (metrics === "typo" && os2) {
    asc = os2.sTypoAscender;
  } else if (metrics === "win" && os2) {
    asc = os2.usWinAscent;
  } else {
    asc = font.ascender;
  }
  const translateY = options.translateY ?? asc;
  // The expand viewBox reads outline commands, so resolve the
  // box before release eviction drops them.
  const glyphID = baseGlyph.index ?? -1;
  const isColor = color !== null && color !== undefined &&
    color.info.hasColor(glyphID);
  const box = sharedBox ??
    glyphViewBox(
      font,
      glyph,
      options,
      options.viewBox !== undefined && options.viewBox !== "metrics",
      isColor ? color.info.clipBoxFor(glyphID) : null,
    );
  const rawD = cachedRawD ?? glyph.path.toPathData({ flipY: false });
  if (isColor && !color.outlineCache.has(baseGlyph)) {
    // PaintGlyph may reference the base glyph itself; seed the
    // cache before eviction drops its commands.
    color.outlineCache.set(baseGlyph, trimPath(rawD));
  }
  if (release) evictGlyph(baseGlyph, release);
  if (isColor) {
    const fragment = color.renderer.render(glyphID);
    if (fragment !== null) {
      if (fragment === "") return undefined;
      const body =
        `<g transform="translate(0 ${translateY}) scale(1 -1)">${fragment}</g>`;
      return svgHeader(font, glyph, options, box) + body + "\n</svg>";
    }
    // Unsupported paint: fall through to the plain outline.
  }
  const d = trimPath(
    svgpath(rawD)
      .scale(1, -1)
      .translate(0, translateY)
      .toString(),
  );
  if (d == "") return undefined;
  const path = `<path d="${d}"/>`;
  return svgHeader(font, glyph, options, box) + path + "\n</svg>";
}

// opentype.js 2.0 groups names by platform first:
// font.names.windows.fullName.en, font.names.macintosh.copyright.en, ...
// (1.x was font.names.fullName.en). Collect a field's strings across
// platforms/languages, de-duplicated (macintosh/windows often repeat).
function nameValues(font: Font, field: string): string[] {
  const values = new Set<string>();
  for (const platform of Object.values(font.names ?? {})) {
    const hash = platform?.[field];
    if (!hash) continue;
    for (const value of Object.values(hash)) {
      if (value) values.add(value);
    }
  }
  return [...values];
}

function getInfo(font: Font, field: string): string {
  return nameValues(font, field)[0] ?? "";
}

// Computed once per font: single-glyph conversion embeds it in
// every SVG, and nameValues walks all platforms/languages.
const copyrightCache = new WeakMap<Font, string>();

function fontToCopyright(font: Font): string {
  let copyright = copyrightCache.get(font);
  if (copyright === undefined) {
    const fields = ["copyright", "trademark", "license", "licenseURL"];
    const infos = fields.flatMap((field) => nameValues(font, field));
    // "--" would break out of the XML comment this is embedded in.
    copyright = stripInvalidXml(infos.join("\n")).replace(/-{2,}/g, "- -");
    copyrightCache.set(font, copyright);
  }
  return copyright;
}

function glyphHeader(font: Font, options: Options): string {
  const { metrics = "typo" } = options;
  const os2 = font.tables.os2;
  let asc: number, desc: number, lineGap: number;
  if (metrics === "typo" && os2) {
    asc = os2.sTypoAscender;
    desc = os2.sTypoDescender;
    lineGap = os2.sTypoLineGap;
  } else if (metrics === "win" && os2) {
    asc = os2.usWinAscent;
    desc = -os2.usWinDescent;
    lineGap = 0;
  } else {
    asc = font.ascender;
    desc = font.descender;
    lineGap = font.tables.hhea?.lineGap ?? 0;
  }
  // Some fonts store the descender as a positive value; the
  // viewBox code already normalizes it, vert-adv-y must too.
  if (desc > 0) desc = -desc;
  const height = asc - desc + lineGap;
  const sizeAttrs = [
    options.width !== undefined
      ? ` width="${escapeAttr(String(options.width))}"`
      : "",
    options.height !== undefined
      ? ` height="${escapeAttr(String(options.height))}"`
      : "",
  ].join("");
  let header = `<svg xmlns="http://www.w3.org/2000/svg"${sizeAttrs}>\n`;
  const copyright = fontToCopyright(font);
  if (copyright != "") {
    header += `<!--\n${copyright}\n-->\n`;
  }
  const fontName = getInfo(font, "fullName");
  const family = getInfo(font, "fontFamily");
  header += `<defs><font${fontName ? ` name="${escapeAttr(fontName)}"` : ""}` +
    ` horiz-adv-x="${font.unitsPerEm}" vert-adv-y="${height}">` +
    `<font-face${family ? ` font-family="${escapeAttr(family)}"` : ""}` +
    ` units-per-em="${font.unitsPerEm}" ascent="${font.ascender}"` +
    ` descent="${font.descender}"/>\n`;
  return header;
}

function glyphFooter(): string {
  return `</font></defs></svg>`;
}

export function toSVGFont(
  font: Font,
  glyphs: Glyph[],
  options: Options,
): string {
  validateOptions(options);
  const prepared = prepareGlyphTags(font, glyphs, options);
  assertEmittable(font, glyphs, options, prepared);
  return glyphHeader(font, options) +
    concatChunks(glyphTagChunks(font, glyphs, options, null, prepared)) +
    glyphFooter();
}

// Joining chunk strings with += builds a rope instead of copying
// the whole output again; the parts are dropped as chunks form,
// so peak string memory stays near one copy of the output.
function concatChunks(chunks: Iterable<string>): string {
  let out = "";
  for (const chunk of chunks) out += chunk;
  return out;
}

interface PreparedTags {
  ligatures: { unicode: string; base: Glyph }[];
  ivd: { unicode: string; target: Glyph }[];
  color: ColrInfo | null;
  // Glyphs whose path data is needed more than once; only these
  // are cached when release eviction drops path commands.
  reuse: Set<Glyph>;
}

function totalGlyphs(font: Font): number {
  return font.numGlyphs ?? font.glyphs.length ?? 0;
}

function glyphCodePoints(glyph: Glyph): number[] {
  return glyph.unicodes ??
    (glyph.unicode === undefined ? [] : [glyph.unicode]);
}

// Ligature/IVD emissions are resolved up front: which glyphs
// they need decides the path-data cache, and whether the
// selection emits anything at all decides the no-glyphs error
// before a streaming caller writes a header.
function prepareGlyphTags(
  font: Font,
  glyphs: Glyph[],
  options: Options,
): PreparedTags {
  const selected = new Set(glyphs);
  const occurrences = new Map<Glyph, number>();
  const bump = (glyph: Glyph) =>
    occurrences.set(glyph, (occurrences.get(glyph) ?? 0) + 1);
  for (const glyph of selected) {
    if (glyphCodePoints(glyph).some(isXmlCodePoint)) bump(glyph);
  }
  const ligatures: PreparedTags["ligatures"] = [];
  if (!options.removeLigatures) {
    // ligature.by is a glyph ID, not an index into the selected
    // array; emit only ligatures whose glyph was selected.
    for (const ligature of parseLigatures(font)) {
      const base = font.glyphs.get(ligature.by);
      if (!base || !selected.has(base)) continue;
      const unicode = unicodeSeqAttrValue(ligature.name);
      if (unicode === null) continue;
      ligatures.push({ unicode, base });
      bump(base);
    }
  }
  const ivd: PreparedTags["ivd"] = [];
  if (!options.removeIvd && options.buffer) {
    // IVD (cmap format 14) sequences as multi-codepoint unicode
    // values, mirroring ligatures: on by default, removeIvd
    // disables. Only sequences whose base glyph is in the
    // selected set are emitted, so a filtered conversion does
    // not drag in the whole IVD table. Default sequences have
    // no distinct glyph and are not emitted. Needs the raw font
    // bytes (options.buffer, set by ttf2svgFont): opentype.js
    // does not parse format 14. WOFF/WOFF2 tables are
    // compressed, so IVD is skipped for them.
    const buffer = options.buffer;
    const magic = String.fromCharCode(...buffer.subarray(0, 4));
    if (magic !== "wOFF" && magic !== "wOF2") {
      const bases = new Set(glyphs.flatMap(glyphCodePoints));
      // A complete glyph set keeps every sequence, even ones
      // whose base codepoint has no glyph of its own in the
      // cmap. Distinct glyphs decide completeness: repeating
      // one glyph past the font's glyph count is not complete.
      const total = totalGlyphs(font);
      const complete = total > 0 && selected.size >= total;
      for (const entry of collectIvdEntries(buffer)) {
        if (!complete && !bases.has(entry.base)) continue;
        if (!isXmlCodePoint(entry.base) || !isXmlCodePoint(entry.vs)) {
          continue;
        }
        const target = font.glyphs.get(entry.glyphID);
        if (!target) continue;
        const unicode = unicodeSeqAttrValue(
          String.fromCodePoint(entry.base, entry.vs),
        );
        if (unicode === null) continue;
        ivd.push({ unicode, target });
        bump(target);
      }
    }
  }
  if (!options.removeNotdef) {
    const notdef = font.glyphs.get(0);
    if (notdef) bump(notdef);
  }
  const color = colrInfo(font, options);
  if (color) {
    // Color rendering extracts layer outlines too; counting
    // them here keeps the path-data cache (and release
    // eviction) correct when a layer glyph is also emitted.
    const emitted = new Set<Glyph>([
      ...selected,
      ...ligatures.map((entry) => entry.base),
      ...ivd.map((entry) => entry.target),
    ]);
    if (!options.removeNotdef) {
      const notdef = font.glyphs.get(0);
      if (notdef) emitted.add(notdef);
    }
    for (const glyph of emitted) {
      if (glyph.index === undefined || !color.hasColor(glyph.index)) {
        continue;
      }
      for (const referencedID of color.referencedGlyphs(glyph.index)) {
        const referenced = font.glyphs.get(referencedID);
        if (referenced) bump(referenced);
      }
    }
  }
  const reuse = new Set<Glyph>();
  for (const [glyph, count] of occurrences) {
    if (count > 1) reuse.add(glyph);
  }
  return { ligatures, ivd, color, reuse };
}

// A selection that emits no <glyph> at all (only .notdef, or
// only code points XML cannot represent) used to produce a font
// with just <missing-glyph> and no error.
function assertEmittable(
  _font: Font,
  glyphs: Glyph[],
  options: Options,
  prepared: PreparedTags,
): void {
  const hasBase = glyphs.some((glyph) =>
    glyphCodePoints(glyph).some(isXmlCodePoint)
  );
  if (
    !hasBase && prepared.ligatures.length === 0 && prepared.ivd.length === 0
  ) {
    throw new Error(
      `No glyphs found for the given options: ${optionsSummary(options)}`,
    );
  }
}

const EMPTY_PATH = "M0 0L0 0Z";
const CHUNK_SIZE = 262144;

function* glyphTagChunks(
  font: Font,
  glyphs: Glyph[],
  options: Options,
  release: ReleasePlan | null,
  prepared: PreparedTags,
): Generator<string> {
  applyVariation(font, options);
  // One glyph per line, no indent: diff-friendly without the
  // 3-line split. vert-adv-y is font-level only (glyphs inherit
  // it), glyph-name is dead weight, and horiz-adv-x equal to
  // unitsPerEm is the <font> default, so all three are omitted.
  interface GlyphData {
    d: string;
    adv: number;
  }
  const cache = new Map<Glyph, GlyphData>();
  const glyphData = (base: Glyph): GlyphData => {
    const hit = cache.get(base);
    if (hit) return hit;
    // Reapply per glyph: interleaved generators (or plain calls)
    // on one font object share its variation state.
    applyVariation(font, options);
    const glyph = variedGlyph(font, base);
    const data = {
      d: trimPath(glyph.path.toPathData({ flipY: false })),
      adv: glyph.advanceWidth,
    };
    if (prepared.reuse.has(base)) cache.set(base, data);
    if (release) evictGlyph(base, release);
    return data;
  };
  // "M0 0L0 0Z" is an empty path generated by opentype.js.
  // svgttf requires unique path data, so each emitted empty
  // glyph gets a unique placeholder, across all sections.
  let placeholder = 0;
  // Composite paints render backdrop/source more than once
  // (body + mask), so layer outlines are cached here even when
  // glyphData would evict them after a single use.
  const layerOutlines = new Map<number, string>();
  const renderer = prepared.color
    ? colorRenderer(font, options, prepared.color, (glyphID) => {
      const hit = layerOutlines.get(glyphID);
      if (hit !== undefined) return hit;
      const glyph = font.glyphs.get(glyphID);
      const d = glyph ? glyphData(glyph).d : "";
      layerOutlines.set(glyphID, d);
      return d;
    })
    : null;
  // A color glyph carries child paths (fills, gradients, clips)
  // instead of a d attribute; unsupported paints fall back to d.
  const colorFragment = (glyph: Glyph): string | null => {
    if (!renderer || glyph.index === undefined) return null;
    if (!prepared.color!.hasColor(glyph.index)) return null;
    return renderer.render(glyph.index);
  };
  const line = (unicode: string, glyph: Glyph, data: GlyphData): string => {
    const advAttr = data.adv === font.unitsPerEm
      ? ""
      : ` horiz-adv-x="${data.adv}"`;
    const fragment = colorFragment(glyph);
    if (fragment !== null) {
      return `<glyph unicode="${unicode}"${advAttr}>${fragment}</glyph>\n`;
    }
    const d = data.d === EMPTY_PATH ? `M0 ${placeholder++}Z` : data.d;
    const dAttr = d ? ` d="${d}"` : "";
    return `<glyph unicode="${unicode}"${advAttr}${dAttr}/>\n`;
  };
  const seen = new Set<string>();
  let lines: string[] = [];
  let size = 0;
  const push = (text: string) => {
    lines.push(text);
    size += text.length;
  };
  function* flush(): Generator<string> {
    if (lines.length === 0) return;
    yield lines.join("");
    lines = [];
    size = 0;
  }
  for (const glyph of glyphs) {
    // Every mapped code point gets its own <glyph>: glyph.unicode
    // alone drops aliases sharing one glyph (U+00A0 next to
    // U+0020, U+2206 next to U+0394). U+0000 is a real mapping
    // when present; only unmapped glyphs (.notdef) are skipped.
    const unicodes = glyphCodePoints(glyph)
      .filter(isXmlCodePoint)
      .map(unicodeAttrValue)
      .filter((unicode) => !seen.has(unicode));
    if (unicodes.length === 0) continue;
    const data = glyphData(glyph);
    for (const unicode of unicodes) {
      seen.add(unicode);
      push(line(unicode, glyph, data));
    }
    if (size >= CHUNK_SIZE) yield* flush();
  }
  for (const { unicode, base } of prepared.ligatures) {
    if (seen.has(unicode)) continue;
    seen.add(unicode);
    push(line(unicode, base, glyphData(base)));
    if (size >= CHUNK_SIZE) yield* flush();
  }
  for (const { unicode, target } of prepared.ivd) {
    if (seen.has(unicode)) continue;
    seen.add(unicode);
    push(line(unicode, target, glyphData(target)));
    if (size >= CHUNK_SIZE) yield* flush();
  }
  if (!options.removeNotdef) {
    const notdef = font.glyphs.get(0);
    const data = glyphData(notdef);
    const advAttr = data.adv === font.unitsPerEm
      ? ""
      : ` horiz-adv-x="${data.adv}"`;
    const fragment = colorFragment(notdef);
    if (fragment !== null) {
      push(`<missing-glyph${advAttr}>${fragment}</missing-glyph>`);
    } else {
      const d = data.d === EMPTY_PATH ? `M0 ${placeholder++}Z` : data.d;
      const dAttr = d ? ` d="${d}"` : "";
      push(`<missing-glyph${advAttr}${dAttr}/>`);
    }
  }
  yield* flush();
}

export function toGlyphTags(
  font: Font,
  glyphs: Glyph[],
  options: Options,
): string {
  validateOptions(options);
  const prepared = prepareGlyphTags(font, glyphs, options);
  return concatChunks(glyphTagChunks(font, glyphs, options, null, prepared));
}

function allGlyphs(font: Font): Glyph[] {
  const total = totalGlyphs(font);
  if (total > 0) {
    // get() resolves lazy glyph loaders; the glyphs dict alone
    // holds loader functions (or nothing, for a lowMemory parse).
    return Array.from({ length: total }, (_, i) => font.glyphs.get(i));
  }
  return Object.values(font.glyphs.glyphs);
}

function filterByNameSet(font: Font, nameSet: Set<string>): Glyph[] {
  const result: Glyph[] = [];
  for (const glyph of allGlyphs(font)) {
    if (typeof glyph.name === "string" && nameSet.has(glyph.name)) {
      result.push(glyph);
    }
  }
  return result;
}

function filterByLigatureSet(font: Font, ligatureSet: Set<string>): Glyph[] {
  const result: Glyph[] = [];
  const seen = new Set<Glyph>();
  for (const ligature of parseLigatures(font)) {
    if (!ligatureSet.has(ligature.name)) continue;
    const glyph = font.glyphs.get(ligature.by);
    if (glyph && !seen.has(glyph)) {
      seen.add(glyph);
      result.push(glyph);
    }
  }
  return result;
}

// Selector files: tolerate CRLF and a BOM, skip blank lines
// (a blank code line used to become U+0000 via Number("")).
function readLines(path: string): string[] {
  return Deno.readTextFileSync(path).replace(/^\uFEFF/, "")
    .split(/\r?\n/).filter((line) => line !== "");
}

function parseCodePoint(raw: string): number {
  const text = raw.trim();
  const code = Number(text);
  if (text === "" || !Number.isInteger(code) || code < 0 || code > 0x10ffff) {
    throw new Error(`Invalid code point: "${raw}"`);
  }
  return code;
}

// Code points map through the cmap directly. stringToGlyphs
// shapes the text, so code "102,105" used to select the ﬁ
// ligature glyph instead of f and i. (text keeps shaping: icon
// fonts select glyphs by ligature name typed as text.)
function glyphsForCodePoints(font: Font, codePoints: number[]): Glyph[] {
  const glyphIndexMap = font.tables.cmap.glyphIndexMap;
  return codePoints.map((codePoint) => {
    const glyphID = glyphIndexMap[codePoint];
    const glyph = glyphID === undefined ? undefined : font.glyphs.get(glyphID);
    return glyph ?? font.glyphs.get(0);
  });
}

const SELECTORS = [
  "text",
  "code",
  "name",
  "ligature",
  "textFile",
  "codeFile",
  "nameFile",
  "ligatureFile",
] as const;

export function filterGlyphs(font: Font, options: Options = {}): Glyph[] {
  // Several selectors used to silently keep only the first by
  // precedence; that is a configuration error, not a choice.
  const given = SELECTORS.filter((key) => options[key] !== undefined);
  if (given.length > 1) {
    throw new Error(
      `Only one glyph selector may be given, got: ${given.join(", ")}`,
    );
  }
  if (options.textFile !== undefined) {
    const text = Deno.readTextFileSync(options.textFile)
      .replace(/^\uFEFF/, "");
    return font.stringToGlyphs(text.replace(/\r?\n/g, ""));
  } else if (options.codeFile !== undefined) {
    return glyphsForCodePoints(
      font,
      readLines(options.codeFile).map(parseCodePoint),
    );
  } else if (options.nameFile !== undefined) {
    return filterByNameSet(
      font,
      new Set(
        readLines(options.nameFile).map((name) => name.trim())
          .filter((name) => name !== ""),
      ),
    );
  } else if (options.ligatureFile !== undefined) {
    return filterByLigatureSet(
      font,
      new Set(readLines(options.ligatureFile)),
    );
  } else if (options.text !== undefined) {
    return font.stringToGlyphs(options.text);
  } else if (options.code !== undefined) {
    return glyphsForCodePoints(
      font,
      options.code.split(",")
        .filter((code) => code.trim() !== "")
        .map(parseCodePoint),
    );
  } else if (options.name !== undefined) {
    // Glyph names contain no spaces; "home, menu" means two names.
    return filterByNameSet(
      font,
      new Set(
        options.name.split(",").map((name) => name.trim())
          .filter((name) => name !== ""),
      ),
    );
  } else if (options.ligature !== undefined) {
    return filterByLigatureSet(
      font,
      new Set(options.ligature.split(",").filter((name) => name !== "")),
    );
  } else {
    return allGlyphs(font);
  }
}

function optionsSummary(options: Options): string {
  const { buffer: _buffer, ...rest } = options;
  return JSON.stringify(rest);
}

function selectGlyphs(font: Font, options: Options): Glyph[] {
  validateOptions(options);
  const glyphs = filterGlyphs(font, options);
  if (glyphs.length < 1) {
    throw new Error(
      `No glyphs found for the given options: ${optionsSummary(options)}`,
    );
  }
  return glyphs;
}

function* svgChunks(
  font: Font,
  glyphs: Glyph[],
  options: Options,
  release: ReleasePlan | null,
): Generator<string | undefined> {
  applyVariation(font, options);
  let sharedBox: ViewBoxRect | undefined;
  // With release eviction a repeated glyph cannot recompute its
  // SVG, so duplicates are cached; distinct glyphs are not, so
  // streaming stays streaming.
  const counts = new Map<Glyph, number>();
  if (release) {
    for (const glyph of glyphs) {
      counts.set(glyph, (counts.get(glyph) ?? 0) + 1);
    }
  }
  const svgCache = new Map<Glyph, string | undefined>();
  const rawDCache = new Map<Glyph, string>();
  // The outline cache doubles as the color layer cache: layer
  // outlines extracted (and evicted) during one glyph's color
  // rendering stay available when that glyph is emitted itself.
  const color = colorSingle(font, options, release, rawDCache);
  if (options.viewBox === "uniform") {
    // One box for all: union of every glyph's expanded box. The
    // pre-pass loads every outline; with release, path data is
    // cached here so commands can still be dropped per glyph.
    for (const glyph of glyphs) {
      applyVariation(font, options);
      const varied = variedGlyph(font, glyph);
      const clip = color && glyph.index !== undefined &&
          color.info.hasColor(glyph.index)
        ? color.info.clipBoxFor(glyph.index)
        : null;
      const box = glyphViewBox(font, varied, options, true, clip);
      if (release && !rawDCache.has(glyph)) {
        rawDCache.set(glyph, varied.path.toPathData({ flipY: false }));
        evictGlyph(glyph, release);
      }
      sharedBox = sharedBox
        ? {
          minX: Math.min(sharedBox.minX, box.minX),
          minY: Math.min(sharedBox.minY, box.minY),
          maxX: Math.max(sharedBox.maxX, box.maxX),
          maxY: Math.max(sharedBox.maxY, box.maxY),
        }
        : box;
    }
  }
  for (const glyph of glyphs) {
    applyVariation(font, options);
    if (svgCache.has(glyph)) {
      yield svgCache.get(glyph);
      continue;
    }
    const svg = toSVGCore(
      font,
      glyph,
      options,
      sharedBox,
      release,
      rawDCache.get(glyph),
      color,
    );
    if (release && (counts.get(glyph) ?? 0) > 1) svgCache.set(glyph, svg);
    yield svg;
  }
}

// Streaming single-glyph conversion: one SVG (or undefined for a
// blank glyph) per selected glyph, generated on demand instead
// of retaining the whole array. Option and selector errors
// throw immediately; conversion runs as the generator is pulled.
export function font2svgChunks(
  font: Font,
  options: Options = {},
): Generator<string | undefined> {
  const glyphs = selectGlyphs(font, options);
  applyVariation(font, options);
  return svgChunks(font, glyphs, options, null);
}

export function font2svg(
  font: Font,
  options: Options,
): (string | undefined)[] {
  return [...font2svgChunks(font, options)];
}

// Streaming SVG-font conversion: header, glyph-tag chunks and
// footer, generated on demand. Writing chunks as they arrive
// avoids retaining the whole output string (and its copies).
export function font2svgFontChunks(
  font: Font,
  options: Options = {},
): Generator<string> {
  const glyphs = selectGlyphs(font, options);
  applyVariation(font, options);
  const prepared = prepareGlyphTags(font, glyphs, options);
  assertEmittable(font, glyphs, options, prepared);
  return svgFontChunks(font, glyphs, options, null, prepared);
}

function* svgFontChunks(
  font: Font,
  glyphs: Glyph[],
  options: Options,
  release: ReleasePlan | null,
  prepared: PreparedTags,
): Generator<string> {
  yield glyphHeader(font, options);
  yield* glyphTagChunks(font, glyphs, options, release, prepared);
  yield glyphFooter();
}

export function font2svgFont(font: Font, options: Options = {}): string {
  return concatChunks(font2svgFontChunks(font, options));
}

// opentype.js parse takes a whole ArrayBuffer; a pooled Uint8Array
// (Node Buffer) may be a view into a larger buffer.
function toArrayBuffer(uint8array: Uint8Array): ArrayBuffer {
  if (
    uint8array.byteOffset === 0 &&
    uint8array.byteLength === uint8array.buffer.byteLength
  ) {
    return uint8array.buffer as ArrayBuffer;
  }
  return uint8array.buffer.slice(
    uint8array.byteOffset,
    uint8array.byteOffset + uint8array.byteLength,
  ) as ArrayBuffer;
}

function parseFont(uint8array: Uint8Array): Font {
  if (uint8array.length === 0) throw new Error("Empty font data");
  const magic = String.fromCharCode(...uint8array.subarray(0, 4));
  if (magic === "ttcf") {
    throw new Error("TTC (font collection) is not supported");
  }
  if (magic === "wOF2") {
    throw new Error(
      "WOFF2 is not supported; decompress it to TTF/OTF/WOFF first",
    );
  }
  // opentype.js warns that only COLRv0 is supported; ttf2svg
  // parses the COLRv1 paint graph itself (src/colr.ts), so that
  // one warning would be misleading. Other warnings pass through.
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    if (String(args[0]).startsWith("Only COLRv0 is currently")) return;
    originalWarn(...args);
  };
  try {
    return parse(toArrayBuffer(uint8array));
  } catch (error) {
    throw new Error(
      `Failed to parse font: ${error instanceof Error ? error.message : error}`,
    );
  } finally {
    console.warn = originalWarn;
  }
}

// The bytes APIs parse an internal font and release each glyph's
// cached outline data after use (see ReleasePlan), so full
// conversions of large fonts do not retain every glyph's points
// and path commands. Output is identical to the font-object APIs.
export function ttf2svgChunks(
  uint8array: Uint8Array,
  options: Options = {},
): Generator<string | undefined> {
  const font = parseFont(uint8array);
  // buffer carries the raw bytes for COLRv1 paint graph parsing;
  // direct font-object callers can pass it the same way.
  const withBuffer = { ...options, buffer: uint8array };
  const glyphs = selectGlyphs(font, withBuffer);
  applyVariation(font, withBuffer);
  return svgChunks(
    font,
    glyphs,
    withBuffer,
    releasePlan(uint8array, options, glyphs.length),
  );
}

export function ttf2svg(
  uint8array: Uint8Array,
  options: Options = {},
): (string | undefined)[] {
  return [...ttf2svgChunks(uint8array, options)];
}

export function ttf2svgFontChunks(
  uint8array: Uint8Array,
  options: Options = {},
): Generator<string> {
  const font = parseFont(uint8array);
  // buffer carries the raw bytes for cmap format 14 (IVD) parsing;
  // direct font2svgFont callers can pass it the same way.
  const withBuffer = { ...options, buffer: uint8array };
  const glyphs = selectGlyphs(font, withBuffer);
  applyVariation(font, withBuffer);
  const prepared = prepareGlyphTags(font, glyphs, withBuffer);
  assertEmittable(font, glyphs, withBuffer, prepared);
  return svgFontChunks(
    font,
    glyphs,
    withBuffer,
    releasePlan(uint8array, options, glyphs.length),
    prepared,
  );
}

export function ttf2svgFont(
  uint8array: Uint8Array,
  options: Options = {},
): string {
  return concatChunks(ttf2svgFontChunks(uint8array, options));
}
