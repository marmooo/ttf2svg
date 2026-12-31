// Minimal shapes of the opentype.js 2.0 objects this package uses.
// @types/opentype.js is still 1.3.x: it predates the 2.0 names
// grouping (platform -> field -> language) and font.variation, so
// the types are declared locally instead of depending on it.

export interface GlyphPath {
  toPathData(options?: { flipY?: boolean }): string;
  // opentype.js caches parsed outline commands here for the life
  // of the glyph; the bytes APIs clear it after use (see mod.ts).
  commands?: unknown[];
}

export interface BoundingBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface Glyph {
  index?: number;
  unicode?: number;
  // All code points mapped to this glyph (unicode is the first).
  // Emitting only `unicode` silently drops the rest: Source Han
  // maps U+0020 and U+00A0 to one glyph, Roboto U+0394/U+2206.
  unicodes?: number[];
  // CFF/CID fonts give a number (the CID), not a name.
  name?: string | number;
  advanceWidth: number;
  path: GlyphPath;
  getBoundingBox?: () => BoundingBox;
  // opentype.js glyf parse caches, retained on the glyph after
  // first path access. Composite glyphs and variation transforms
  // read other glyphs' points, so they are only cleared when a
  // component scan proves nothing references the glyph.
  points?: unknown;
  instructions?: unknown;
  endPointIndices?: unknown;
  components?: unknown;
}

export interface VariationAxis {
  tag: string;
  minValue: number;
  defaultValue: number;
  maxValue: number;
}

export type VariationCoords = Record<string, number>;

export interface FontVariation {
  set(coords: VariationCoords): void;
  get(): VariationCoords;
  getTransform(glyph: Glyph, coords: VariationCoords): Glyph;
}

// font.names.windows.fullName.en, font.names.macintosh.copyright.en
export type FontNames = Record<
  string,
  Record<string, Record<string, string>>
>;

export interface Os2Table {
  sTypoAscender: number;
  sTypoDescender: number;
  sTypoLineGap: number;
  usWinAscent: number;
  usWinDescent: number;
}

export interface LigatureEntry {
  components: number[];
  ligGlyph: number;
}

export interface GsubSubtable {
  coverage?: {
    format: number;
    glyphs?: number[];
    ranges?: { start: number; end: number }[];
  };
  ligatureSets?: LigatureEntry[][];
}

// opentype.js 2.0 parses COLRv0 records and CPAL only; the
// COLRv1 paint graph is read from raw bytes in colr.ts.
export interface ColrTable {
  version: number;
  baseGlyphRecords: {
    glyphID: number;
    firstLayerIndex: number;
    numLayers: number;
  }[];
  layerRecords: { glyphID: number; paletteIndex: number }[];
}

export interface CpalTable {
  version: number;
  numPaletteEntries: number;
  // BGRA packed into a uint32 (blue in the top byte).
  colorRecords: number[];
  colorRecordIndices: number[];
}

export interface FontTables {
  os2?: Os2Table;
  hhea?: { lineGap?: number };
  fvar?: { axes: VariationAxis[] };
  cmap: { glyphIndexMap: Record<string, number> };
  gsub?: { lookups: { subtables: GsubSubtable[] }[] };
  colr?: ColrTable;
  cpal?: CpalTable;
}

export interface GlyphSet {
  glyphs: Record<string, Glyph>;
  length?: number;
  get(index: number): Glyph;
}

export interface Font {
  unitsPerEm: number;
  // Total glyph count from maxp. glyphs.length only equals this
  // for a normal parse; a lowMemory parse loads glyphs on demand
  // and its glyphs.length counts the ones loaded so far.
  numGlyphs?: number;
  ascender: number;
  descender: number;
  names?: FontNames;
  tables: FontTables;
  glyphs: GlyphSet;
  variation?: FontVariation;
  stringToGlyphs(text: string): Glyph[];
}

export type Metrics = "typo" | "win" | "hhea";

// Single-glyph SVG viewBox:
// - "metrics" (default): advance width x metrics height; outlines
//   past it (deep descenders, negative side bearings) clip.
// - "expand": grow past the metrics box only for glyphs whose
//   outline exceeds it; ordinary glyphs keep the metrics box, so
//   no extra whitespace, but sizes vary per glyph.
// - "uniform": one shared box for every glyph in the conversion,
//   grown to cover all of them; every SVG gets the same viewBox
//   (direct toSVG calls see only their own glyph, like "expand").
export type ViewBox = "metrics" | "expand" | "uniform";

export interface Options {
  text?: string;
  code?: string;
  name?: string;
  ligature?: string;
  textFile?: string;
  codeFile?: string;
  nameFile?: string;
  ligatureFile?: string;
  width?: number | string;
  height?: number | string;
  metrics?: Metrics;
  glyphHeight?: number | string;
  translateY?: number;
  viewBox?: ViewBox;
  removeNotdef?: boolean;
  removeLigatures?: boolean;
  removeIvd?: boolean;
  // COLR color glyphs render in color by default (COLRv0 layers
  // and the COLRv1 paint graph); removeColor emits the plain
  // outline instead. palette selects the CPAL palette (default
  // 0); an out-of-range palette throws for color fonts.
  removeColor?: boolean;
  palette?: number;
  variation?: VariationCoords | string;
  // Raw font bytes for cmap format 14 (IVD) and COLRv1 paint
  // graph parsing; set by the ttf2svg* APIs, direct font-object
  // callers can pass it too. Without it only COLRv0 layers are
  // available.
  buffer?: Uint8Array;
}
