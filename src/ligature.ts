import type { Font, GsubSubtable } from "./types.ts";

export interface Ligature {
  name: string;
  sub: number[];
  by: number;
}

type ReverseGlyphIndexMap = Record<number, string>;

// Coverage glyphs in order, generated lazily: format 2 ranges
// must not be expanded into an array first, since a crafted
// coverage table can hold thousands of full-range records
// (measured: 1000 ranges spanning 0..65535 expanded to a 65M
// entry array, 6.5 s / ~590 MiB, for one ligature set). Only
// the first ligatureSets.length glyphs are ever consulted.
function* coverageGlyphs(subtable: GsubSubtable): Generator<number> {
  const coverage = subtable.coverage!;
  if (coverage.format === 1) {
    yield* coverage.glyphs ?? [];
  } else {
    for (const range of coverage.ranges ?? []) {
      for (let glyphID = range.start; glyphID <= range.end; glyphID++) {
        yield glyphID;
      }
    }
  }
}

function* parseSubtable(
  subtable: GsubSubtable,
  reverseGlyphIndexMap: ReverseGlyphIndexMap,
): Generator<Ligature> {
  if (!subtable.ligatureSets) return;
  const coverage = coverageGlyphs(subtable);
  for (const ligatureSet of subtable.ligatureSets) {
    const initialIndex = coverage.next().value as number | undefined;
    if (initialIndex === undefined) return;
    if (!(initialIndex in reverseGlyphIndexMap)) continue;
    const coverage1 = Number(reverseGlyphIndexMap[initialIndex]);
    for (const ligature of ligatureSet) {
      if (ligature.components.some((c) => !(c in reverseGlyphIndexMap))) {
        continue;
      }
      const components = ligature.components.map((component) => {
        const codePoint = Number(reverseGlyphIndexMap[component]);
        return String.fromCodePoint(codePoint);
      });
      const sub = [initialIndex, ...ligature.components];
      const name = String.fromCodePoint(coverage1) + components.join("");
      yield { name, sub, by: ligature.ligGlyph };
    }
  }
}

// https://github.com/opentypejs/opentype.js/issues/384
// https://jsfiddle.net/nvbajtmo/
export function* parseLigatures(font: Font): Generator<Ligature> {
  const gsub = font.tables.gsub;
  if (!gsub) return;
  const glyphIndexMap = font.tables.cmap.glyphIndexMap;
  const reverseGlyphIndexMap: ReverseGlyphIndexMap = {};
  Object.keys(glyphIndexMap).forEach((codePoint) => {
    // A cmap format 12/13 group can claim code points past
    // U+10FFFF; String.fromCodePoint on one throws RangeError
    // and would abort the whole conversion. Such a mapping
    // names no character, so it cannot form a ligature name.
    const cp = Number(codePoint);
    if (!Number.isInteger(cp) || cp < 0 || cp > 0x10ffff) return;
    const value = glyphIndexMap[codePoint];
    reverseGlyphIndexMap[value] = codePoint;
  });
  for (const lookup of gsub.lookups) {
    for (const subtable of lookup.subtables) {
      if (!subtable.coverage) continue;
      yield* parseSubtable(subtable, reverseGlyphIndexMap);
    }
  }
}

export function getLigatureMap(
  font: Font,
  key: keyof Ligature,
): Record<string, Ligature> {
  const map: Record<string, Ligature> = {};
  for (const ligature of parseLigatures(font)) {
    map[String(ligature[key])] = ligature;
  }
  return map;
}
