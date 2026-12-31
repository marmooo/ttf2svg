import type { Font, GsubSubtable } from "./types.ts";

export interface Ligature {
  name: string;
  sub: number[];
  by: number;
}

type ReverseGlyphIndexMap = Record<number, string>;

function* parseCoverageFormat1(
  subtable: GsubSubtable,
  reverseGlyphIndexMap: ReverseGlyphIndexMap,
): Generator<Ligature> {
  if (!subtable.ligatureSets) return;
  for (let i = 0; i < subtable.ligatureSets.length; i++) {
    for (const ligature of subtable.ligatureSets[i]) {
      const initialIndex = subtable.coverage!.glyphs![i];
      if (!(initialIndex in reverseGlyphIndexMap)) continue;
      const coverage1 = Number(reverseGlyphIndexMap[initialIndex]);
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

function* parseCoverageFormat2(
  subtable: GsubSubtable,
  reverseGlyphIndexMap: ReverseGlyphIndexMap,
): Generator<Ligature> {
  if (!subtable.ligatureSets) return;
  const coverage2: number[] = [];
  subtable.coverage!.ranges!.forEach((coverage) => {
    for (let c = coverage.start; c <= coverage.end; c++) {
      coverage2.push(c);
    }
  });
  for (let i = 0; i < subtable.ligatureSets.length; i++) {
    for (const ligature of subtable.ligatureSets[i]) {
      if (!(coverage2[i] in reverseGlyphIndexMap)) continue;
      const coverage = Number(reverseGlyphIndexMap[coverage2[i]]);
      if (ligature.components.some((c) => !(c in reverseGlyphIndexMap))) {
        continue;
      }
      const components = ligature.components.map((component) => {
        const codePoint = Number(reverseGlyphIndexMap[component]);
        return String.fromCodePoint(codePoint);
      });
      const name = String.fromCodePoint(coverage) + components.join("");
      const sub = [coverage2[i], ...ligature.components];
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
    const value = glyphIndexMap[codePoint];
    reverseGlyphIndexMap[value] = codePoint;
  });
  for (const lookup of gsub.lookups) {
    for (const subtable of lookup.subtables) {
      const coverage = subtable.coverage;
      if (!coverage) continue;
      if (coverage.format === 1) {
        yield* parseCoverageFormat1(subtable, reverseGlyphIndexMap);
      } else {
        yield* parseCoverageFormat2(subtable, reverseGlyphIndexMap);
      }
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
