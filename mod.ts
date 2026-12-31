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
import type { Font, Glyph, Options, VariationCoords } from "./types.ts";

export { collectIvdEntries, parseCmap14 } from "./cmap14.ts";
export type { Cmap14Entry, IvdEntry } from "./cmap14.ts";
export type { Ligature } from "./ligature.ts";
export type {
  Font,
  Glyph,
  Metrics,
  Options,
  VariationAxis,
  VariationCoords,
} from "./types.ts";

export const { parse } = opentype;

// Variable fonts: options.variation = { wght: 700 } selects an
// instance; glyph paths and advances then reflect it. Unspecified
// axes reset to their defaults (opentype.js variation.set merges
// over the current coordinates, so the full set is passed).
// Unknown axes and non-variable fonts throw instead of silently
// producing the default instance; values clamp to the axis range.
export function parseVariation(value: string): VariationCoords {
  const coords: VariationCoords = {};
  for (const part of value.split(",")) {
    const [tag, raw] = part.split("=").map((text) => text.trim());
    const num = Number(raw);
    if (!tag || raw === undefined || raw === "" || !Number.isFinite(num)) {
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
  if (!variation) return;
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
// the instance outline and (via hvar) advance width.
function variedGlyph(font: Font, glyph: Glyph, options: Options = {}): Glyph {
  if (!options.variation || !font.variation) return glyph;
  glyph.path; // ensure points are loaded for gvar interpolation
  return font.variation.getTransform(glyph, font.variation.get());
}

// opentype.js 2.0 toPathData() flips Y by default (flipY: true,
// base from the glyph bounding box); SVG-font glyphs and the
// scale(1, -1) in toSVG both want raw font coordinates, so every
// call passes { flipY: false }.
//
// opentype.js emits fixed decimals ("728.50"); trailing zeros are
// pure weight in a glyph-per-line SVG font.
function trimPath(d: string): string {
  return d
    .replace(/(\.\d*?)0+(?=[^\d]|$)/g, "$1")
    .replace(/\.(?=[^\d]|$)/g, "");
}

function escapeAttr(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

// '"' keeps the numeric entity downstream parsers already handle;
// &, <, > must not appear raw or the SVG font is not well-formed XML.
function unicodeAttrValue(codePoint: number): string {
  if (codePoint === 34) return "&#34;";
  return escapeAttr(String.fromCodePoint(codePoint));
}

function svgHeader(font: Font, glyph: Glyph, options: Options = {}): string {
  const {
    width = null,
    height = null,
    metrics = "typo",
  } = options;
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
  let unicodeAttr = "";
  let nameAttr = "";
  if (typeof glyph.unicode === "number") {
    unicodeAttr = `data-unicode="${unicodeAttrValue(glyph.unicode)}"`;
    // CFF/CID fonts give glyph.name as a number (the CID), not a name.
    nameAttr = typeof glyph.name === "string" && glyph.name
      ? `name="${escapeAttr(glyph.name)}"`
      : "";
  } else {
    unicodeAttr = "";
    nameAttr = `name=".notdef"`;
  }
  const widthAttr = width ? `width="${width}"` : "";
  const heightAttr = height ? `height="${height}"` : "";
  const vw = glyph.advanceWidth;
  const vh = asc - desc;
  const copyright = fontToCopyright(font);
  const attrs = [nameAttr, unicodeAttr, widthAttr, heightAttr]
    .filter((attr) => attr).join(" ");
  let svg = `<svg xmlns="http://www.w3.org/2000/svg"${
    attrs ? " " + attrs : ""
  } viewBox="0 0 ${vw} ${vh}">\n`;
  if (copyright != "") {
    svg += `<!--\n${copyright}\n-->\n`;
  }
  return svg;
}

export function toSVG(
  font: Font,
  glyph: Glyph,
  options: Options = {},
): string | undefined {
  applyVariation(font, options);
  glyph = variedGlyph(font, glyph, options);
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
  const d = trimPath(
    svgpath(glyph.path.toPathData({ flipY: false }))
      .scale(1, -1)
      .translate(0, translateY)
      .toString(),
  );
  if (d == "") return undefined;
  const path = `<path d="${d}"/>`;
  return svgHeader(font, glyph, options) + path + "\n</svg>";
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

function fontToCopyright(font: Font): string {
  const fields = ["copyright", "trademark", "license", "licenseURL"];
  const infos = fields.flatMap((field) => nameValues(font, field));
  // "--" would break out of the XML comment this is embedded in.
  return infos.join("\n").replaceAll("--", "- -");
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
  const height = asc - desc + lineGap;
  let header = `<svg xmlns="http://www.w3.org/2000/svg">\n`;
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
  return glyphHeader(font, options) + toGlyphTags(font, glyphs, options) +
    glyphFooter();
}

export function toGlyphTags(
  font: Font,
  glyphs: Glyph[],
  options: Options,
): string {
  applyVariation(font, options);
  // One glyph per line, no indent: diff-friendly without the
  // 3-line split. vert-adv-y is font-level only (glyphs inherit
  // it), glyph-name is dead weight, and horiz-adv-x equal to
  // unitsPerEm is the <font> default, so all three are omitted.
  const advAttr = (glyph: Glyph) =>
    glyph.advanceWidth === font.unitsPerEm
      ? ""
      : ` horiz-adv-x="${glyph.advanceWidth}"`;
  const dAttr = (d: string) => d ? ` d="${trimPath(d)}"` : "";
  let svg = "";
  for (let i = 0; i < glyphs.length; i++) {
    const glyph = variedGlyph(font, glyphs[i], options);
    // Every mapped code point gets its own <glyph>: glyph.unicode
    // alone drops aliases sharing one glyph (U+00A0 next to
    // U+0020, U+2206 next to U+0394). U+0000 is a real mapping
    // when present; only unmapped glyphs (.notdef) are skipped.
    const codePoints = glyph.unicodes ??
      (glyph.unicode === undefined ? [] : [glyph.unicode]);
    if (codePoints.length === 0) continue; // .notdef
    let d = glyph.path.toPathData({ flipY: false });
    // "M0 0L0 0Z" is an empty path generated by opentype.js.
    // svgttf requires unique path data, so provide empty coordinate data.
    if (d == "M0 0L0 0Z") d = `M0 ${i}Z`;
    for (const codePoint of codePoints) {
      const unicode = unicodeAttrValue(codePoint);
      svg += `<glyph unicode="${unicode}"${advAttr(glyph)}${dAttr(d)}/>\n`;
    }
  }
  if (!options.removeLigatures) {
    for (const ligature of parseLigatures(font)) {
      const base = glyphs[ligature.by];
      if (!base) continue;
      const glyph = variedGlyph(font, base, options);
      const d = glyph.path.toPathData({ flipY: false });
      svg += `<glyph unicode="${escapeAttr(ligature.name)}"${advAttr(glyph)}${
        dAttr(d)
      }/>\n`;
    }
  }
  if (!options.removeIvd && options.buffer) {
    svg += ivdGlyphTags(font, glyphs, options, advAttr, dAttr);
  }
  if (options.removeNotdef) {
    return svg;
  } else {
    const notdefGlyph = variedGlyph(font, font.glyphs.get(0), options);
    const d = notdefGlyph.path.toPathData({ flipY: false });
    const notDef = `<missing-glyph${advAttr(notdefGlyph)}${dAttr(d)}/>`;
    return svg + notDef;
  }
}

// IVD (cmap format 14) sequences as multi-codepoint unicode values,
// mirroring ligatures: on by default, removeIvd disables. Only
// sequences whose base glyph is in the selected set are emitted, so
// a filtered conversion does not drag in the whole IVD table.
// Default sequences have no distinct glyph and are not emitted.
// Needs the raw font bytes (options.buffer, set by ttf2svgFont):
// opentype.js does not parse format 14. WOFF/WOFF2 tables are
// compressed, so IVD is skipped for them.
function ivdGlyphTags(
  font: Font,
  glyphs: Glyph[],
  options: Options,
  advAttr: (glyph: Glyph) => string,
  dAttr: (d: string) => string,
): string {
  const buffer = options.buffer!;
  const magic = String.fromCharCode(...buffer.subarray(0, 4));
  if (magic === "wOFF" || magic === "wOF2") return "";
  const bases = new Set(
    glyphs.flatMap((glyph) =>
      glyph.unicodes ?? (glyph.unicode === undefined ? [] : [glyph.unicode])
    ),
  );
  // A complete glyph set keeps every sequence, even ones whose base
  // codepoint has no glyph of its own in the cmap.
  const complete = glyphs.length >= (font.glyphs.length ?? Infinity);
  let svg = "";
  let i = 0;
  for (const { base, vs, glyphID } of collectIvdEntries(buffer)) {
    if (!complete && !bases.has(base)) continue;
    const baseGlyph = font.glyphs.get(glyphID);
    if (!baseGlyph) continue;
    const glyph = variedGlyph(font, baseGlyph, options);
    let d = glyph.path.toPathData({ flipY: false });
    if (d == "M0 0L0 0Z") d = `M0 ${i}Z`;
    i++;
    const unicode = escapeAttr(String.fromCodePoint(base, vs));
    svg += `<glyph unicode="${unicode}"${advAttr(glyph)}${dAttr(d)}/>\n`;
  }
  return svg;
}

function filterByNameSet(font: Font, nameSet: Set<string>): Glyph[] {
  const result: Glyph[] = [];
  for (const glyph of Object.values(font.glyphs.glyphs)) {
    if (typeof glyph.name === "string" && nameSet.has(glyph.name)) {
      result.push(glyph);
    }
  }
  return result;
}

function filterByLigatureSet(font: Font, ligatureSet: Set<string>): Glyph[] {
  const glyphs = font.glyphs.glyphs;
  const result: Glyph[] = [];
  for (const ligature of parseLigatures(font)) {
    if (ligatureSet.has(ligature.name)) {
      const glyph = glyphs[ligature.by.toString()];
      if (glyph) result.push(glyph);
    }
  }
  return result;
}

export function filterGlyphs(font: Font, options: Options = {}): Glyph[] {
  if (options.textFile) {
    const text = Deno.readTextFileSync(options.textFile);
    const glyphString = text.trimEnd().replace(/\n/g, "");
    return font.stringToGlyphs(glyphString);
  } else if (options.codeFile) {
    const text = Deno.readTextFileSync(options.codeFile);
    const glyphString = text.trimEnd().split("\n")
      .map((line) => String.fromCodePoint(Number(line))).join("");
    return font.stringToGlyphs(glyphString);
  } else if (options.nameFile) {
    const text = Deno.readTextFileSync(options.nameFile);
    const nameSet = new Set(text.trimEnd().split("\n"));
    return filterByNameSet(font, nameSet);
  } else if (options.ligatureFile) {
    const text = Deno.readTextFileSync(options.ligatureFile);
    const ligatureSet = new Set(text.trimEnd().split("\n"));
    return filterByLigatureSet(font, ligatureSet);
  } else if (options.text) {
    return font.stringToGlyphs(options.text);
  } else if (options.code) {
    const glyphString = options.code.split(",")
      .map((code) => String.fromCodePoint(Number(code))).join("");
    return font.stringToGlyphs(glyphString);
  } else if (options.name) {
    const nameSet = new Set(options.name.split(","));
    return filterByNameSet(font, nameSet);
  } else if (options.ligature) {
    const ligatureSet = new Set(options.ligature.split(","));
    return filterByLigatureSet(font, ligatureSet);
  } else {
    return Object.values(font.glyphs.glyphs);
  }
}

export function font2svg(
  font: Font,
  options: Options,
): (string | undefined)[] {
  applyVariation(font, options);
  const glyphs = filterGlyphs(font, options);
  if (glyphs.length < 1) {
    throw new Error(
      `No glyphs found for the given options: ${JSON.stringify(options)}`,
    );
  }
  return glyphs.map((glyph) => {
    return toSVG(font, glyph, options);
  });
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

export function ttf2svg(
  uint8array: Uint8Array,
  options: Options = {},
): (string | undefined)[] {
  const font = parse(toArrayBuffer(uint8array));
  return font2svg(font, options);
}

export function ttf2svgFont(
  uint8array: Uint8Array,
  options: Options = {},
): string {
  const font = parse(toArrayBuffer(uint8array));
  // buffer carries the raw bytes for cmap format 14 (IVD) parsing;
  // direct font2svgFont callers can pass it the same way.
  return font2svgFont(font, { ...options, buffer: uint8array });
}

export function font2svgFont(font: Font, options: Options = {}): string {
  applyVariation(font, options);
  const glyphs = filterGlyphs(font, options);
  return toSVGFont(font, glyphs, options);
}
