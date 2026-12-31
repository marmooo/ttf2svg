import {
  collectIvdEntries,
  filterGlyphs,
  font2svgChunks,
  font2svgFont,
  font2svgFontChunks,
  parse,
  parseCmap14,
  parseVariation,
  toGlyphTags,
  toSVG,
  ttf2svg,
  ttf2svgChunks,
  ttf2svgFont,
  ttf2svgFontChunks,
} from "./src/mod.ts";
import type { Font, Glyph, Options } from "./src/mod.ts";
import { parseLigatures } from "./src/ligature.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";

const roboto = Deno.readFileSync("./fixtures/Roboto-Regular.ttf");
const materialIcons = Deno.readFileSync("./fixtures/material-icons.ttf");
const homeSvg = ttf2svg(materialIcons, { name: "home" });
const homeFont = ttf2svgFont(materialIcons, { name: "home" });

Deno.test("ttf2svg: text check", () => {
  const svg = ttf2svg(roboto, { text: "a" });
  assert(svg.length === 1);
  const svgs = ttf2svg(roboto);
  assert(svgs.length !== 1);
});
Deno.test("ttf2svg: code 10 check", () => {
  const svg = ttf2svg(materialIcons, { code: "59530" });
  assert(svg.length === 1);
  assert(svg[0] === homeSvg[0]);
  const svgs = ttf2svg(materialIcons);
  assert(svgs.length !== 1);
});
Deno.test("ttf2svg: code 16 check", () => {
  const svg = ttf2svg(materialIcons, { code: "0xe88a" });
  assert(svg.length === 1);
  assert(svg[0] === homeSvg[0]);
  const svgs = ttf2svg(materialIcons);
  assert(svgs.length !== 1);
});
Deno.test("ttf2svg: name check", () => {
  const svg = ttf2svg(materialIcons, { name: "home" });
  assert(svg.length === 1);
  assert(svg[0] === homeSvg[0]);
  const svgs = ttf2svg(materialIcons);
  assert(svgs.length !== 1);
});
Deno.test("ttf2svg: ligature check", () => {
  const svg = ttf2svg(materialIcons, { ligature: "home" });
  assert(svg.length === 1);
  assert(svg[0] === homeSvg[0]);
  const svgs = ttf2svg(materialIcons);
  assert(svgs.length !== 1);
});

Deno.test("ttf2svgFont: text check", () => {
  const glyph = ttf2svgFont(roboto, { text: "a" });
  const glyphCount = (glyph.match(/<glyph/g) || []).length;
  assert(glyphCount === 1);
  const glyphs = ttf2svgFont(roboto);
  const glyphsCount = (glyphs.match(/glyph/g) || []).length;
  assert(glyphsCount !== 1);
});
Deno.test("ttf2svgFont: code 10 check", () => {
  const glyph = ttf2svgFont(materialIcons, { code: "59530" });
  const glyphCount = (glyph.match(/<glyph/g) || []).length;
  assert(glyphCount === 2); // PUA glyph + "home" ligature
  assert(glyph === homeFont);
  const glyphs = ttf2svgFont(materialIcons);
  const glyphsCount = (glyphs.match(/glyph/g) || []).length;
  assert(glyphsCount !== 1);
});
Deno.test("ttf2svgFont: code 16 check", () => {
  const glyph = ttf2svgFont(materialIcons, { code: "0xe88a" });
  const glyphCount = (glyph.match(/<glyph/g) || []).length;
  assert(glyphCount === 2);
  assert(glyph === homeFont);
  const glyphs = ttf2svgFont(materialIcons);
  const glyphsCount = (glyphs.match(/glyph/g) || []).length;
  assert(glyphsCount !== 1);
});
Deno.test("ttf2svgFont: name check", () => {
  const glyph = ttf2svgFont(materialIcons, { name: "home" });
  const glyphCount = (glyph.match(/<glyph/g) || []).length;
  assert(glyphCount === 2);
  assert(glyph === homeFont);
  const glyphs = ttf2svgFont(materialIcons);
  const glyphsCount = (glyphs.match(/glyph/g) || []).length;
  assert(glyphsCount !== 1);
});
Deno.test("ttf2svgFont: ligature check", () => {
  const glyph = ttf2svgFont(materialIcons, { ligature: "home" });
  const glyphCount = (glyph.match(/<glyph/g) || []).length;
  assert(glyphCount === 2);
  assert(glyph === homeFont);
  const glyphs = ttf2svgFont(materialIcons);
  const glyphsCount = (glyphs.match(/glyph/g) || []).length;
  assert(glyphsCount !== 1);
});

const robotoFont = ttf2svgFont(roboto);

Deno.test("ttf2svgFont: names and copyright (opentype.js 2.0)", () => {
  assert(robotoFont.includes('<font name="Roboto Regular"'));
  assert(robotoFont.includes('font-family="Roboto"'));
  assert(robotoFont.includes("Copyright 2011 The Roboto Project Authors"));
  assert(robotoFont.includes("SIL Open Font License"));
  const svg = ttf2svg(roboto, { text: "a" })[0]!;
  assert(svg.includes("Copyright 2011 The Roboto Project Authors"));
});

Deno.test("ttf2svgFont: compact output", () => {
  assert(!/\s>/.test(robotoFont), 'space before ">"');
  assert(!robotoFont.includes("glyph-name"));
  assert((robotoFont.match(/vert-adv-y/g) || []).length === 1);
  const glyphLines = robotoFont.split("\n")
    .filter((line) => line.startsWith("<glyph "));
  assert(glyphLines.length > 100);
  assert(glyphLines.every((line) => line.endsWith("/>")));
  assert(
    glyphLines.length ===
      (robotoFont.match(/<glyph /g) || []).length,
    "one glyph per line",
  );
});

Deno.test("ttf2svgFont: path data has no trailing zeros", () => {
  for (const [, d] of robotoFont.matchAll(/ d="([^"]*)"/g)) {
    assert(!/\.\d*0(?=[^\d]|$)/.test(d), d);
    assert(!/\.(?=[^\d]|$)/.test(d), d);
  }
});

// --- Regression tests for the whole API surface ---

const glyphLines = (svgFont: string) =>
  svgFont.split("\n").filter((line) => line.startsWith("<glyph "));

Deno.test("ttf2svgFont: glyph count matches cmap, order and duplicates kept", () => {
  const font = parse(roboto.buffer as ArrayBuffer);
  // cmap entries, counting alias code points sharing one glyph.
  const unicodeCount = Object.values(font.glyphs.glyphs)
    .reduce((sum, glyph: Glyph) => sum + (glyph.unicodes?.length ?? 0), 0);
  const lines = glyphLines(
    ttf2svgFont(roboto, { removeLigatures: true }),
  );
  assertEquals(lines.length, unicodeCount - 2); // U+0000/U+0002 not XML-representable
  const ba = glyphLines(
    ttf2svgFont(roboto, { text: "ba", removeLigatures: true }),
  );
  assert(ba[0].startsWith('<glyph unicode="b"'));
  assert(ba[1].startsWith('<glyph unicode="a"'));
  assertEquals(
    glyphLines(ttf2svgFont(roboto, { text: "aa", removeLigatures: true }))
      .length,
    1, // duplicate unicode values are emitted once
  );
});

Deno.test("ttf2svgFont: XML-special unicode values are escaped", () => {
  const lines = glyphLines(
    ttf2svgFont(roboto, { text: '"&<>', removeLigatures: true }),
  );
  assertEquals(lines.length, 4);
  assert(lines[0].startsWith('<glyph unicode="&#34;"'));
  assert(lines[1].startsWith('<glyph unicode="&amp;"'));
  assert(lines[2].startsWith('<glyph unicode="&lt;"'));
  assert(lines[3].startsWith('<glyph unicode="&gt;"'));
  const svg = ttf2svg(roboto, { text: "&" })[0]!;
  assert(svg.includes('data-unicode="&amp;"'));
});

Deno.test("toGlyphTags: supplementary-plane unicode and no glyph-name", () => {
  const fakeFont = {
    unitsPerEm: 1000,
    tables: {},
    glyphs: {
      get: () => ({
        advanceWidth: 1000,
        path: { toPathData: () => "M0 0L1 1Z" },
      }),
    },
  };
  const glyph = {
    unicode: 0x20000,
    name: "gid123",
    advanceWidth: 1000,
    path: { toPathData: () => "M0 0L10 10Z" },
  };
  const tags = toGlyphTags(fakeFont as unknown as Font, [glyph], {});
  const line = glyphLines(tags)[0]!;
  assert(line.startsWith(`<glyph unicode="${String.fromCodePoint(0x20000)}"`));
  assert(!tags.includes("glyph-name"));
  // advanceWidth === unitsPerEm is the <font> default: omitted.
  assert(!line.includes("horiz-adv-x"));
  assert(tags.includes("<missing-glyph d="));
});

Deno.test("toGlyphTags: empty path gets unique placeholder, blank glyph omits d", () => {
  const fakeFont = {
    unitsPerEm: 1000,
    tables: {},
    glyphs: {
      get: () => ({
        advanceWidth: 500,
        path: { toPathData: () => "M0 0L1 1Z" },
      }),
    },
  };
  const empty = (unicode: number): Glyph => ({
    unicode,
    advanceWidth: 500,
    path: { toPathData: () => "M0 0L0 0Z" },
  });
  const lines = glyphLines(
    toGlyphTags(fakeFont as unknown as Font, [empty(0x61), empty(0x62)], {}),
  );
  assert(lines[0].includes('d="M0 0Z"'));
  assert(lines[1].includes('d="M0 1Z"'));
  const space = glyphLines(
    ttf2svgFont(roboto, { text: " ", removeLigatures: true }),
  )[0];
  assert(!space.includes(" d="), space);
  assertEquals(ttf2svg(roboto, { text: " " }), [undefined]);
});

Deno.test("ttf2svgFont: horiz-adv-x present only when not unitsPerEm", () => {
  const a = glyphLines(
    ttf2svgFont(roboto, { text: "a", removeLigatures: true }),
  )[0];
  assert(a.includes('horiz-adv-x="1114"'), a);
  const home = glyphLines(homeFont)[0]!;
  assert(!home.includes("horiz-adv-x"), home);
  assert(homeFont.includes("<missing-glyph d="));
});

Deno.test("ttf2svgFont: ligatures and missing-glyph can be removed", () => {
  const full = ttf2svgFont(materialIcons);
  assert(full.includes('<glyph unicode="home"'));
  assert(full.includes("<missing-glyph"));
  const noLig = ttf2svgFont(materialIcons, { removeLigatures: true });
  assert(!noLig.includes('<glyph unicode="home"'));
  assert(glyphLines(noLig).length < glyphLines(full).length);
  const noNotdef = ttf2svgFont(materialIcons, { removeNotdef: true });
  assert(!noNotdef.includes("<missing-glyph"));
});

Deno.test("parseLigatures: supplementary-plane components survive", () => {
  const font = {
    tables: {
      cmap: { glyphIndexMap: { 0x20000: 1, 0x61: 2 } },
      gsub: {
        lookups: [{
          subtables: [{
            coverage: { format: 1, glyphs: [1] },
            ligatureSets: [[{ components: [2], ligGlyph: 3 }]],
          }],
        }],
      },
    },
  };
  const [ligature] = [...parseLigatures(font as unknown as Font)];
  assertEquals(ligature.name, String.fromCodePoint(0x20000) + "a");
  assertEquals(ligature.by, 3);
});

Deno.test("ttf2svg: metrics sources, size attrs, translateY", () => {
  const viewBox = (options: Options) =>
    ttf2svg(roboto, { text: "a", ...options })[0]!
      .match(/viewBox="0 0 1114 (\d+)"/)![1];
  assertEquals(viewBox({ metrics: "typo" }), "2048");
  assertEquals(viewBox({ metrics: "win" }), "2458");
  assertEquals(viewBox({ metrics: "hhea" }), "2400");
  const vert = (metrics: Options["metrics"]) =>
    ttf2svgFont(roboto, { text: "a", metrics })
      .match(/vert-adv-y="(\d+)"/)![1];
  assertEquals(vert("typo"), "2150");
  assertEquals(vert("win"), "2458");
  assertEquals(vert("hhea"), "2400");
  const svg = ttf2svg(roboto, { text: "a", width: 100, height: 200 })[0]!;
  assert(svg.includes('width="100"'));
  assert(svg.includes('height="200"'));
  const firstY = (options: Options) =>
    Number(
      ttf2svg(roboto, { text: "a", ...options })[0]!
        .match(/<path d="M[\d.]+[ ,]?(-[\d.]+|[\d.]+)/)![1],
    );
  assertEquals(
    firstY({ translateY: 1000 }) - firstY({ translateY: 500 }),
    500,
  );
});

Deno.test("ttf2svg: single SVG shape", () => {
  const svg = ttf2svg(roboto, { text: "a" })[0]!;
  assert(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" '));
  assert(svg.includes('data-unicode="a"'));
  assert(homeSvg[0]!.includes('name="home"'));
  assert(svg.includes('<path d="M'));
  assert(svg.endsWith("</svg>"));
  assert(!svg.includes("  "), "double space");
});

Deno.test("filterGlyphs: file options match inline options", () => {
  const dir = Deno.makeTempDirSync();
  try {
    const write = (name: string, text: string) => {
      const path = `${dir}/${name}`;
      Deno.writeTextFileSync(path, text);
      return path;
    };
    const font = parse(materialIcons.buffer as ArrayBuffer);
    const names = (glyphs: Glyph[]) => glyphs.map((glyph) => glyph.name);
    assertEquals(
      names(filterGlyphs(font, { textFile: write("t.txt", "ab\n") })),
      names(filterGlyphs(font, { text: "ab" })),
    );
    assertEquals(
      names(filterGlyphs(font, { codeFile: write("c.txt", "59530\n") })),
      names(filterGlyphs(font, { code: "59530" })),
    );
    assertEquals(
      names(filterGlyphs(font, { nameFile: write("n.txt", "home\n") })),
      names(filterGlyphs(font, { name: "home" })),
    );
    assertEquals(
      names(filterGlyphs(font, { ligatureFile: write("l.txt", "home\n") })),
      names(filterGlyphs(font, { ligature: "home" })),
    );
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});

Deno.test("errors: no glyphs and invalid font bytes throw", () => {
  assertThrows(
    () => ttf2svg(roboto, { name: "no-such-glyph" }),
    Error,
    "No glyphs found",
  );
  assertThrows(() => ttf2svg(new Uint8Array([1, 2, 3])));
});

// CFF (OTTO/CID) fixture: subset of Source Han Sans Regular 2.005
// (Adobe, SIL OFL 1.1; see fixtures/cff-test.LICENSE) to U+0020, U+0041,
// U+3042, U+6F22 with fontTools, renamed to "CFF Test" because
// 'Source' is a Reserved Font Name. Regenerate:
//   python3 -m fontTools.subset SourceHanSans-Regular.otf \
//     --unicodes=U+0020,U+0041,U+3042,U+6F22 --layout-features='' \
//     --name-IDs='*' --glyph-names --notdef-outline --recalc-bounds
// then rename nameIDs 1/3/4/6/16/17 and the CFF FontName/FullName/
// FamilyName. CFF glyph names are CIDs (numbers), which once broke
// svg2index via glyph-name="gid..."-style output and crashed the
// single-glyph SVG path.
const cff = Deno.readFileSync("./fixtures/cff-test.otf");

Deno.test("CFF: glyph-name absent, unicode first, advance omission", () => {
  const svgFont = ttf2svgFont(cff, { removeLigatures: true });
  assert(!svgFont.includes("glyph-name"), svgFont);
  const lines = glyphLines(svgFont);
  // 4 base glyphs + 2 IVD sequences for 漢 (U+FE00, U+E0101).
  assertEquals(lines.length, 6);
  assert(lines.every((line) => line.startsWith('<glyph unicode="')));
  const byUnicode = new Map(
    lines.map((line) => [line.match(/unicode="([^"]*)"/)![1], line]),
  );
  // advanceWidth === unitsPerEm (1000): horiz-adv-x omitted.
  assert(!byUnicode.get("あ")!.includes("horiz-adv-x"), byUnicode.get("あ")!);
  assert(!byUnicode.get("漢")!.includes("horiz-adv-x"), byUnicode.get("漢")!);
  // Proportional advances are kept.
  assert(
    byUnicode.get("A")!.includes('horiz-adv-x="608"'),
    byUnicode.get("A")!,
  );
  assert(
    byUnicode.get(" ")!.includes('horiz-adv-x="224"'),
    byUnicode.get(" ")!,
  );
  // Cubic CFF outlines produce real path data; space has none.
  assert(/ d="M[^"]*C/.test(byUnicode.get("あ")!), byUnicode.get("あ")!);
  assert(!byUnicode.get(" ")!.includes(' d="'), byUnicode.get(" ")!);
});

Deno.test("CFF: names, copyright, single-glyph SVG", () => {
  const svgFont = ttf2svgFont(cff, { removeLigatures: true });
  assert(svgFont.includes('<font name="CFF Test Regular"'), svgFont);
  assert(svgFont.includes('font-family="CFF Test"'), svgFont);
  assert(svgFont.includes("© 2014-2025 Adobe"), svgFont);
  assert(svgFont.includes("SIL Open Font License"), svgFont);
  // Numeric CID glyph.name must not crash or leak into name="1466".
  const svg = ttf2svg(cff, { text: "あ" })[0]!;
  assert(svg.includes('data-unicode="あ"'), svg);
  assert(!/ name="\d+"/.test(svg), svg);
  assert(svg.includes('<path d="M'), svg);
  assert(svg.includes("© 2014-2025 Adobe"), svg);
});

// fixtures/ivd-test.ttf: Roboto-Regular subset to space/A/a/b/c (OFL,
// fixtures/ivd-test.LICENSE) with a synthetic cmap format 14 added via
// fontTools: a+U+E0100 -> b, U+1F600+U+E0100 -> a (base has no cmap
// glyph of its own), A+U+FE00 -> a, c+U+FE00 default (no glyph).
const ivdFont = Deno.readFileSync("./fixtures/ivd-test.ttf");

Deno.test("IVD: sequence glyphs emitted, count matches cmap14", () => {
  const entries = collectIvdEntries(ivdFont);
  assertEquals(entries.length, 3); // default sequence excluded
  const lines = glyphLines(ttf2svgFont(ivdFont, { removeLigatures: true }));
  const sequences = lines.filter((line) =>
    [...line.match(/unicode="([^"]*)"/)![1]].length === 2
  );
  assertEquals(sequences.length, entries.length);
  const unicodes = lines.map((line) => line.match(/unicode="([^"]*)"/)![1]);
  assertEquals(new Set(unicodes).size, unicodes.length); // no duplicates
  assert(unicodes.includes("a\u{E0100}"), unicodes.join(" "));
  assert(unicodes.includes("\u{1F600}\u{E0100}"), unicodes.join(" "));
  assert(unicodes.includes("A\u{FE00}"), unicodes.join(" "));
  assert(!unicodes.includes("c\u{FE00}"), unicodes.join(" ")); // default: no glyph
  // Sequence glyph carries the target glyph's outline (a+VS -> b).
  const byUnicode = new Map(
    lines.map((line) => [line.match(/unicode="([^"]*)"/)![1], line]),
  );
  const d = (line: string) => line.match(/ d="([^"]*)"/)?.[1];
  assertEquals(d(byUnicode.get("a\u{E0100}")!), d(byUnicode.get("b")!));
  assertEquals(d(byUnicode.get("A\u{FE00}")!), d(byUnicode.get("a")!));
});

Deno.test("IVD: removeIvd and filtered bases", () => {
  const none = glyphLines(
    ttf2svgFont(ivdFont, { removeLigatures: true, removeIvd: true }),
  );
  assertEquals(none.length, 5); // space A a b c only
  // Filtered: only sequences whose base is selected.
  const onlyA = glyphLines(
    ttf2svgFont(ivdFont, { text: "a", removeLigatures: true }),
  ).map((line) => line.match(/unicode="([^"]*)"/)![1]);
  assertEquals(onlyA, ["a", "a\u{E0100}"]);
  // Fonts without format 14 are unaffected.
  assertEquals(collectIvdEntries(roboto).length, 0);
});

// fixtures/vf-test.ttf: Roboto variable font (wght 100-900 default 400,
// wdth 75-100 default 100; OFL, fixtures/vf-test.LICENSE) subset to
// space/A/R/a/g with fontTools:
//   pyftsubset Roboto[wdth,wght].ttf --unicodes=U+0020,U+0041,U+0052,U+0061,U+0067
//     --layout-features='' --no-hinting
const vf = Deno.readFileSync("./fixtures/vf-test.ttf");

Deno.test("variation: wght instance changes path and advance", () => {
  const line = (options: Options) =>
    glyphLines(ttf2svgFont(vf, { text: "a", ...options }))[0];
  const regular = line({ variation: { wght: 400 } });
  const bold = line({ variation: { wght: 700 } });
  const d = (text: string) => text.match(/ d="([^"]*)"/)![1];
  const adv = (text: string) => Number(text.match(/horiz-adv-x="(\d+)"/)![1]);
  assert(d(bold) !== d(regular), bold);
  assert(adv(bold) !== adv(regular), `${adv(bold)} vs ${adv(regular)}`);
  // Single-glyph SVG: outline and viewBox width follow the instance.
  const svg400 = ttf2svg(vf, { text: "a", variation: { wght: 400 } })[0]!;
  const svg700 = ttf2svg(vf, { text: "a", variation: { wght: 700 } })[0]!;
  assert(svg400 !== svg700);
  assert(svg700.includes(`viewBox="0 0 ${adv(bold)} `), svg700);
});

Deno.test("variation: default unchanged, axes reset, values clamp", () => {
  const plain = ttf2svgFont(vf, { text: "a" });
  assertEquals(ttf2svgFont(vf, { text: "a", variation: { wght: 400 } }), plain);
  // Out-of-range clamps to the axis maximum instead of extrapolating.
  assertEquals(
    ttf2svgFont(vf, { text: "a", variation: { wght: 2000 } }),
    ttf2svgFont(vf, { text: "a", variation: { wght: 900 } }),
  );
  // On a reused font object, unspecified axes reset to defaults:
  // wdth-only after wght=700 must not keep the bold weight.
  const font = parse(vf.slice().buffer as ArrayBuffer);
  font2svgFont(font, { text: "a", variation: { wght: 700 } });
  assertEquals(
    font2svgFont(font, { text: "a", variation: { wdth: 75 } }),
    ttf2svgFont(vf, { text: "a", variation: { wdth: 75 } }),
  );
  // wdth narrows the advance.
  const adv = (options: Options) =>
    Number(
      glyphLines(ttf2svgFont(vf, { text: "a", ...options }))[0]!
        .match(/horiz-adv-x="(\d+)"/)![1],
    );
  assert(adv({ variation: { wdth: 75 } }) < adv({}), "wdth advance");
});

Deno.test("variation: unknown axis and non-variable font throw", () => {
  assertThrows(
    () => ttf2svgFont(vf, { variation: { xxxx: 1 } }),
    Error,
    'Unknown variation axis "xxxx"',
  );
  assertThrows(
    () => ttf2svgFont(roboto, { variation: { wght: 700 } }),
    Error,
    "requires a variable font",
  );
  assertEquals(parseVariation("wght=700, opsz=14"), { wght: 700, opsz: 14 });
  assertThrows(() => parseVariation("wght"), Error, "Invalid variation");
  assertThrows(() => parseVariation("wght=bold"), Error, "Invalid variation");
});

Deno.test("ttf2svgFont: glyph path data is y-up font coordinates", () => {
  // opentype.js 2.0 toPathData() defaults to flipY: true (base
  // from the glyph bbox), which would emit upside-down glyphs;
  // SVG-font coordinates are y-up like the source font.
  const svg = ttf2svgFont(roboto, { text: "A", removeLigatures: true });
  const d = svg.match(/<glyph unicode="A"[^>]* d="([^"]*)"/)?.[1] ?? "";
  const ys = [...d.matchAll(/[MLQ][-\d.]+[ ,]([-\d.]+)/g)]
    .map((m) => Number(m[1]));
  // Roboto cap height is ~1456 of 2048 upem; flipped data would
  // put the apex near 0 and the baseline near 1456.
  assert(Math.max(...ys) > 1400, d);
  assert(Math.min(...ys) >= 0, d);
});

Deno.test("ttf2svgFont: alias code points sharing a glyph are emitted", () => {
  // Roboto maps U+0394/U+2206 (Delta/increment) and U+03A9/U+2126
  // (Omega/ohm) to single glyphs; emitting glyph.unicode alone
  // dropped the second of each pair. U+0000/U+0002 are also
  // mapped but cannot appear in XML 1.0, so they are omitted;
  // U+000D round-trips as a character reference.
  const svg = ttf2svgFont(roboto, { removeLigatures: true });
  assert(!svg.includes("\u{0}"));
  assert(!svg.includes("\u{2}"));
  assert(svg.includes('<glyph unicode="&#13;"'));
  for (const ch of ["\u{394}", "\u{2206}", "\u{3A9}", "\u{2126}"]) {
    assert(
      svg.includes(`<glyph unicode="${ch}"`),
      `missing U+${ch.codePointAt(0)!.toString(16)}`,
    );
  }
  // Alias pairs carry identical path data.
  const dOf = (ch: string) =>
    svg.match(new RegExp(`<glyph unicode="${ch}"[^>]* d="([^"]*)"`))?.[1];
  assertEquals(dOf("\u{2206}"), dOf("\u{394}"));
  assertEquals(dOf("\u{2126}"), dOf("\u{3A9}"));
});

Deno.test("second audit: empty/blank selectors do not convert everything", () => {
  assertThrows(() => ttf2svgFont(roboto, { text: "" }), Error, "No glyphs");
  assertThrows(() => ttf2svg(roboto, { code: "" }), Error, "No glyphs");
  assertThrows(
    () => ttf2svgFont(roboto, { name: "nosuch" }),
    Error,
    "No glyphs",
  );
  // Blank code entries are skipped, not U+0000.
  const svg = ttf2svgFont(roboto, { code: "65,,66", removeLigatures: true });
  assertEquals(glyphLines(svg).length, 2);
  assertThrows(
    () => ttf2svgFont(roboto, { code: "65,abc" }),
    Error,
    'Invalid code point: "abc"',
  );
});

Deno.test("second audit: filtered ligatures are not bogus", () => {
  const svg = ttf2svgFont(roboto, { text: "a".repeat(700) });
  assertEquals(glyphLines(svg).length, 1);
  const home = ttf2svgFont(materialIcons, { ligature: "home" });
  assert(home.includes('<glyph unicode="home"'));
});

Deno.test("second audit: glyphHeight, size attr escaping, font-mode size", () => {
  const svg = ttf2svg(roboto, { text: "a", glyphHeight: 500 })[0]!;
  assert(/viewBox="0 0 \d+ 500"/.test(svg), svg.slice(0, 200));
  const evil = ttf2svg(roboto, { text: "a", width: '100" onload="x' })[0]!;
  assert(evil.includes('width="100&quot; onload=&quot;x"'));
  const font = ttf2svgFont(roboto, { text: "a", width: 100, height: 200 });
  assert(
    font.includes(
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="200">',
    ),
  );
});

Deno.test("second audit: parse errors are friendly", () => {
  assertThrows(() => ttf2svgFont(new Uint8Array(0)), Error, "Empty font");
  const ttcf = new Uint8Array(16);
  ttcf.set([0x74, 0x74, 0x63, 0x66]);
  assertThrows(() => ttf2svgFont(ttcf), Error, "TTC");
  const wof2 = new Uint8Array(16);
  wof2.set([0x77, 0x4f, 0x46, 0x32]);
  assertThrows(() => ttf2svgFont(wof2), Error, "WOFF2");
  assertThrows(
    () => ttf2svgFont(new TextEncoder().encode("hello world, not a font")),
    Error,
    "Failed to parse font",
  );
});

Deno.test("viewBox: metrics / expand / uniform", () => {
  const viewBoxes = (text: string, options: Options = {}) =>
    ttf2svg(roboto, { text, ...options }).map((svg) =>
      svg!.match(/viewBox="([^"]+)"/)![1]
    );
  // Roboto j: bbox x -66..346, advance 490, typo box 2048 tall.
  // metrics (default): the metrics box, clipping the left bearing.
  assertEquals(viewBoxes("j"), ["0 0 490 2048"]);
  assertEquals(viewBoxes("j", { viewBox: "metrics" }), ["0 0 490 2048"]);
  // expand: only overflowing glyphs grow; A is unchanged.
  assertEquals(viewBoxes("j", { viewBox: "expand" }), ["-66 0 556 2048"]);
  assertEquals(
    viewBoxes("A", { viewBox: "expand" }),
    viewBoxes("A"),
  );
  // Bottom overflow (descender past a short glyphHeight) grows
  // down: translateY 1536 - bbox y1 -437 = 1973.
  assertEquals(
    viewBoxes("j", { viewBox: "expand", glyphHeight: 1000 }),
    ["-66 0 556 1973"],
  );
  // uniform: j and A share one box, the union of both expanded
  // boxes (j minX -66, A advance 1336, height 2048).
  assertEquals(viewBoxes("jA", { viewBox: "uniform" }), [
    "-66 0 1402 2048",
    "-66 0 1402 2048",
  ]);
  // ...while expand keeps per-glyph sizes for the same text.
  assertEquals(viewBoxes("jA", { viewBox: "expand" }), [
    "-66 0 556 2048",
    "0 0 1336 2048",
  ]);
});

// --- Third audit regressions ---

Deno.test("third audit: code selector maps code points, no shaping", () => {
  // stringToGlyphs shaped f+i into the U+FB01 ligature glyph;
  // explicit code points must select f and i themselves.
  const lines = glyphLines(
    ttf2svgFont(roboto, { code: "102,105", removeLigatures: true }),
  );
  assertEquals(lines.length, 2);
  assert(lines[0].startsWith('<glyph unicode="f"'), lines[0]);
  assert(lines[1].startsWith('<glyph unicode="i"'), lines[1]);
  // text keeps shaping (icon fonts select by ligature name).
  assertEquals(
    filterGlyphs(parse(roboto.slice().buffer as ArrayBuffer), { text: "fi" })
      .length,
    1,
  );
});

Deno.test("third audit: multiple selectors and invalid options throw", () => {
  assertThrows(
    () => ttf2svgFont(roboto, { text: "a", code: "98" }),
    Error,
    "Only one glyph selector",
  );
  assertThrows(
    () => ttf2svg(roboto, { text: "a", metrics: "bogus" as never }),
    Error,
    'Invalid metrics "bogus"',
  );
  assertThrows(
    () => ttf2svg(roboto, { text: "a", viewBox: "bogus" as never }),
    Error,
    'Invalid viewBox "bogus"',
  );
  assertThrows(
    () => ttf2svg(roboto, { text: "a", glyphHeight: "abc" }),
    Error,
    "Invalid glyphHeight",
  );
  assertThrows(
    () => ttf2svg(roboto, { text: "a", glyphHeight: -5 }),
    Error,
    "Invalid glyphHeight",
  );
  assertThrows(
    () => ttf2svg(roboto, { text: "a", translateY: NaN }),
    Error,
    "Invalid translateY",
  );
  assertThrows(
    () => ttf2svg(roboto, { text: "a", width: NaN }),
    Error,
    "Invalid width",
  );
});

Deno.test("third audit: selector file whitespace handling", () => {
  const dir = Deno.makeTempDirSync();
  try {
    // A whitespace-only code line used to become U+0000.
    Deno.writeTextFileSync(`${dir}/code.txt`, "97\n \n98\n");
    assertThrows(
      () => ttf2svgFont(roboto, { codeFile: `${dir}/code.txt` }),
      Error,
      "Invalid code point",
    );
    // Glyph names have no spaces: stray whitespace is trimmed.
    Deno.writeTextFileSync(`${dir}/name.txt`, "home \n");
    assertEquals(
      filterGlyphs(parse(materialIcons.slice().buffer as ArrayBuffer), {
        nameFile: `${dir}/name.txt`,
      }).length,
      1,
    );
    assertEquals(
      filterGlyphs(parse(materialIcons.slice().buffer as ArrayBuffer), {
        name: "home, menu",
      }).length,
      2,
    );
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});

Deno.test("third audit: IVD completeness counts distinct glyphs", () => {
  // Repeating one glyph past the font's glyph count used to
  // count as a complete selection and emit every IVD sequence.
  const unicodes = glyphLines(
    ttf2svgFont(ivdFont, { text: "a".repeat(100), removeLigatures: true }),
  ).map((line) => line.match(/unicode="([^"]*)"/)![1]);
  assertEquals(unicodes, ["a", "a\u{E0100}"]);
});

Deno.test("third audit: plain conversion after variation uses defaults", () => {
  const font = parse(vf.slice().buffer as ArrayBuffer);
  font2svgFont(font, { text: "a", variation: { wght: 700 } });
  // hvar had mutated the base glyph's advanceWidth to the bold
  // value; the plain conversion must report the default again.
  assertEquals(
    font2svgFont(font, { text: "a" }),
    ttf2svgFont(vf, { text: "a" }),
  );
});

Deno.test("third audit: selection emitting no glyph throws", () => {
  // Only .notdef (unmapped code point) or only a code point XML
  // cannot represent: previously a font with just missing-glyph.
  assertThrows(
    () => ttf2svgFont(roboto, { code: "1114111" }),
    Error,
    "No glyphs found",
  );
  assertThrows(
    () => ttf2svgFont(roboto, { code: "0" }),
    Error,
    "No glyphs found",
  );
  // Single-glyph mode still returns the .notdef SVG, labelled so.
  assert(ttf2svg(roboto, { code: "1114111" })[0]!.includes('name=".notdef"'));
});

Deno.test("third audit: empty-path placeholders are unique per line", () => {
  const empty = (unicode?: number): Glyph => ({
    unicode,
    unicodes: unicode === undefined ? [] : [unicode],
    advanceWidth: 500,
    path: { toPathData: () => "M0 0L0 0Z" },
  });
  const glyphA = empty(0x61);
  const glyphB = empty(0x62);
  const ligatureGlyph = empty();
  const fakeFont = {
    unitsPerEm: 1000,
    tables: {
      cmap: { glyphIndexMap: { 0x61: 1, 0x62: 2 } },
      gsub: {
        lookups: [{
          subtables: [{
            coverage: { format: 1, glyphs: [1] },
            ligatureSets: [[{ components: [2], ligGlyph: 3 }]],
          }],
        }],
      },
    },
    glyphs: {
      length: 4,
      glyphs: {},
      get: (i: number) => [empty(), glyphA, glyphB, ligatureGlyph][i],
    },
  };
  const tags = toGlyphTags(
    fakeFont as unknown as Font,
    [glyphA, glyphB, ligatureGlyph],
    {},
  );
  const ds = [...tags.matchAll(/ d="([^"]*)"/g)].map((m) => m[1]);
  // a, b, ligature "ab", missing-glyph: all placeholders differ.
  assertEquals(ds.length, 4);
  assertEquals(new Set(ds).size, 4);
  assert(!tags.includes("M0 0L0 0Z"), tags);
});

Deno.test("third audit: unmapped named glyph keeps its name in toSVG", () => {
  const font = parse(roboto.slice().buffer as ArrayBuffer);
  const glyph: Glyph = {
    name: "f_f_i",
    advanceWidth: 1000,
    path: { toPathData: () => "M0 0L10 10Z" },
  };
  const svg = toSVG(font, glyph)!;
  assert(svg.includes('name="f_f_i"'), svg.slice(0, 160));
});

Deno.test("third audit: cmap14 errors are friendly", () => {
  assertThrows(
    () => collectIvdEntries(new Uint8Array([1, 2])),
    Error,
    "truncated",
  );
  assertThrows(
    () =>
      collectIvdEntries(
        new Uint8Array([
          ...new TextEncoder().encode("wOFF"),
          ...new Uint8Array(12),
        ]),
      ),
    Error,
    "WOFF",
  );
  assertThrows(
    () =>
      collectIvdEntries(new TextEncoder().encode("hello world, not a font!!")),
    Error,
  );
});

Deno.test("third audit: chunk APIs match string APIs", () => {
  for (const bytes of [roboto, materialIcons, cff, ivdFont, vf]) {
    assertEquals([...ttf2svgFontChunks(bytes)].join(""), ttf2svgFont(bytes));
    assertEquals([...ttf2svgChunks(bytes)], ttf2svg(bytes));
    assertEquals(
      [...ttf2svgChunks(bytes, { viewBox: "uniform" })],
      ttf2svg(bytes, { viewBox: "uniform" }),
    );
    assertEquals(
      [...ttf2svgChunks(bytes, { viewBox: "expand" })],
      ttf2svg(bytes, { viewBox: "expand" }),
    );
  }
  const font = parse(roboto.slice().buffer as ArrayBuffer);
  assertEquals(
    [...font2svgFontChunks(font, { text: "abc" })].join(""),
    font2svgFont(font, { text: "abc" }),
  );
  // Font-object APIs do not release glyph caches: the same font
  // converts identically twice.
  assertEquals(font2svgFont(font), font2svgFont(font));
  // Errors throw at call time, not on first pull.
  assertThrows(
    () => ttf2svgFontChunks(roboto, { text: "a", code: "98" }),
    Error,
    "Only one glyph selector",
  );
  assertThrows(
    () => ttf2svgFontChunks(vf, { variation: { xxxx: 1 } }),
    Error,
    "Unknown variation axis",
  );
});

Deno.test("third audit: positive descender normalized in vert-adv-y", () => {
  const font = parse(roboto.slice().buffer as ArrayBuffer);
  const before = font2svgFont(font, { text: "a" });
  font.tables.os2!.sTypoDescender = Math.abs(font.tables.os2!.sTypoDescender);
  assertEquals(font2svgFont(font, { text: "a" }), before);
});

Deno.test("fourth audit: comment hyphen runs cannot break out", () => {
  const font = parse(roboto.slice().buffer as ArrayBuffer);
  for (const platform of Object.values(font.names ?? {})) {
    if (platform?.copyright) {
      for (const lang of Object.keys(platform.copyright)) {
        platform.copyright[lang] = "x---><script>alert(1)</script><!--";
      }
    }
  }
  const svg = font2svgFont(font, { text: "a" });
  const comment = svg.match(/<!--([\s\S]*?)-->/)![1]!;
  assert(!comment.includes("--"), comment);
});

Deno.test("fourth audit: parseVariation rejects proto and extra =", () => {
  assertThrows(() => parseVariation("__proto__=1"), Error, "Invalid variation");
  assertThrows(
    () => parseVariation("wght=700=800"),
    Error,
    "Invalid variation",
  );
});

Deno.test("fourth audit: interleaved variation generators stay put", () => {
  const font = parse(vf.slice().buffer as ArrayBuffer);
  const bold = font2svgChunks(font, { text: "aA", variation: { wght: 700 } });
  const light = font2svgChunks(font, { text: "aA", variation: { wght: 100 } });
  const boldOut = [bold.next().value];
  const lightOut = [light.next().value];
  boldOut.push(bold.next().value);
  lightOut.push(light.next().value);
  assertEquals(boldOut, [
    ...font2svgChunks(parse(vf.slice().buffer as ArrayBuffer), {
      text: "aA",
      variation: { wght: 700 },
    }),
  ]);
  assertEquals(lightOut, [
    ...font2svgChunks(parse(vf.slice().buffer as ArrayBuffer), {
      text: "aA",
      variation: { wght: 100 },
    }),
  ]);
});

// fixtures/colr-test.ttf: synthesized with fontTools colorLib
// (shapes are plain rectangles/triangles; OFL, see
// fixtures/colr-test.LICENSE). COLRv1 table with COLRv0 fallback
// records for A (red/green-alpha/foreground layers), B linear
// gradient + solid inner, C radial gradient (reflect), D
// multiply composite with clip box, E sweep gradient, F
// PaintColrGlyph scaled, G plain outline, H rotated repeat
// linear gradient, I XOR composite, J SRC_IN composite, K
// affine PaintTransform. Two CPAL palettes (palette 1 index 0
// is magenta instead of red). Builder angles are in degrees.
const colrFont = Deno.readFileSync("./fixtures/colr-test.ttf");
const colrLine = (text: string, options: Options = {}) =>
  glyphLines(ttf2svgFont(colrFont, { text, ...options }))[0];

Deno.test("COLR v0: layers with palette fills, alpha, foreground", () => {
  const line = colrLine("A");
  assert(line.startsWith('<glyph unicode="A" horiz-adv-x="600">'), line);
  assert(line.endsWith("</glyph>"), line);
  const fills = [...line.matchAll(/fill="([^"]*)"/g)].map((m) => m[1]);
  assertEquals(fills, ["#ff0000", "#00ff00", "currentColor"]);
  assert(line.includes('fill-opacity="0.502"'), line); // CPAL alpha 128/255
  // Layer order is paint order.
  assert(line.indexOf("#ff0000") < line.indexOf("#00ff00"), line);
  // Single-glyph SVG carries the same layers, flipped as a group.
  const svg = ttf2svg(colrFont, { text: "A" })[0]!;
  assert(svg.includes('<g transform="translate(0 800) scale(1 -1)">'), svg);
  assert(svg.includes('fill="#ff0000"'), svg);
  assert(svg.includes('fill="currentColor"'), svg);
});

Deno.test("COLR v1: linear/radial gradient defs and stops", () => {
  const b = colrLine("B");
  assert(b.includes("<linearGradient"), b);
  assert(b.includes('gradientUnits="userSpaceOnUse"'), b);
  assert(b.includes('spreadMethod="pad"'), b);
  const stops = [...b.matchAll(/<stop offset="([^"]*)" stop-color="([^"]*)"/g)]
    .map((m) => [m[1], m[2]]);
  assertEquals(stops, [["0", "#ff0000"], ["0.5", "#ffff00"], ["1", "#0000ff"]]);
  assert(b.includes('stop-opacity="0.8"'), b);
  // Inner solid layer after the gradient path.
  assert(b.indexOf("url(#grad") < b.indexOf('fill="#00ffff"'), b);
  assert(b.includes('fill-opacity="0.375"'), b); // 0.75 CPAL * 0.5 paint
  const c = colrLine("C");
  assert(c.includes("<radialGradient"), c);
  assert(c.includes('cx="300" cy="350" r="400"'), c);
  assert(c.includes('fx="300" fy="350" fr="50"'), c);
  assert(c.includes('spreadMethod="reflect"'), c);
  const h = colrLine("H");
  assert(h.includes('spreadMethod="repeat"'), h);
  // RotateAroundCenter 45deg about (300, 350).
  assert(h.includes("matrix(0.707 0.707 -0.707 0.707"), h);
});

Deno.test("COLR v1: composite, clip box, colr glyph, transform", () => {
  const d = colrLine("D");
  assert(d.includes("<clipPath"), d);
  assert(d.includes('<rect x="0" y="0" width="600" height="700"/>'), d);
  assert(d.includes('style="isolation:isolate"'), d);
  assert(d.includes('style="mix-blend-mode:multiply"'), d);
  assert(d.includes("matrix(1 0 0 1 300 350)"), d); // PaintTranslate
  const f = colrLine("F");
  assert(f.includes("matrix(0.5 0 0 0.5 150 175)"), f);
  assert(f.includes("<linearGradient"), f); // B's paint, via PaintColrGlyph
  const k = colrLine("K");
  assert(k.includes("matrix(1 0.5 0 1 10 20)"), k); // PaintTransform affine
  // Porter-Duff modes are mask-based; both masks carry content.
  const i = colrLine("I"); // XOR
  assertEquals((i.match(/<mask /g) || []).length, 2);
  assert(!i.includes('"></g></mask>'), i);
  const j = colrLine("J"); // SRC_IN
  assert(j.includes('mask-type="alpha"'), j);
  assert(j.includes('mask="url(#mask'), j);
});

Deno.test("COLR v1: sweep gradient wedges interpolate the color line", () => {
  const e = colrLine("E");
  assert(e.includes("<clipPath"), e);
  const fills = [...e.matchAll(/fill="(#[0-9a-f]{6})"/g)].map((m) => m[1]);
  assertEquals(fills.length, 180);
  // Start angle 0deg (+x) is red, 180deg is yellow, end blue:
  // wedges run counter-clockwise in font coordinates.
  assert(fills[0].startsWith("#ff"), fills[0]);
  assert(fills[90].startsWith("#fefe"), fills[90]); // yellow at 180deg
  assert(fills[179].endsWith("fe"), fills[179]); // blue at 360deg
  assert(new Set(fills).size > 20, "gradient, not flat");
});

Deno.test("COLR: removeColor, palette selection, plain glyphs unchanged", () => {
  const plain = colrLine("A", { removeColor: true });
  assert(plain.endsWith("/>"), plain);
  assert(!plain.includes("fill="), plain);
  const magenta = colrLine("A", { palette: 1 });
  assert(magenta.includes('fill="#ff00ff"'), magenta);
  assertThrows(
    () => ttf2svgFont(colrFont, { text: "A", palette: 2 }),
    Error,
    "palette 2 out of range",
  );
  assertThrows(
    () => ttf2svgFont(colrFont, { text: "A", palette: -1 }),
    Error,
    "Invalid palette",
  );
  // G has no color paint: plain outline line, no fill.
  const g = colrLine("G");
  assert(g.endsWith("/>") && !g.includes("fill="), g);
  // Non-color fonts gain no color markup.
  assert(!robotoFont.includes("fill="));
  assert(!robotoFont.includes("<linearGradient"));
});

Deno.test("COLR: font-object API without buffer falls back to v0", () => {
  const font = parse(colrFont.slice().buffer as ArrayBuffer);
  // No raw bytes: opentype.js tables give COLRv0 layers for A,
  // but B (v1 only) stays a plain outline.
  const a = glyphLines(font2svgFont(font, { text: "A" }))[0];
  assert(a.includes('fill="#ff0000"'), a);
  const b = glyphLines(font2svgFont(font, { text: "B" }))[0];
  assert(b.endsWith("/>") && !b.includes("fill="), b);
  // With the buffer, the v1 paint graph is available.
  const b2 = glyphLines(
    font2svgFont(font, { text: "B", buffer: colrFont }),
  )[0];
  assert(b2.includes("<linearGradient"), b2);
});

Deno.test("COLR: full conversion ids are unique, XML is well-formed", () => {
  const svgFont = ttf2svgFont(colrFont);
  const ids = [...svgFont.matchAll(/ id="([^"]*)"/g)].map((m) => m[1]);
  assertEquals(new Set(ids).size, ids.length);
  for (const [, ref] of svgFont.matchAll(/url\(#([^)]*)\)/g)) {
    assert(ids.includes(ref), ref);
  }
  // Every glyph stays on one line.
  for (const line of glyphLines(svgFont)) {
    assert(line.startsWith('<glyph unicode="'), line);
  }
});

import { ColorRenderer, ColrInfo, parseColr } from "./src/colr.ts";
import type { Paint } from "./src/colr.ts";

function manualRenderer(paint: Paint, clips = []) {
  const info = new ColrInfo(
    1,
    {
      count: 1,
      entries: 2,
      records: [
        { r: 255, g: 0, b: 0, a: 1 },
        { r: 0, g: 0, b: 255, a: 1 },
      ],
      firsts: [0],
    },
    new Map(),
    [],
    new Map([[1, paint]]),
    clips,
  );
  return new ColorRenderer(info, {
    unitsPerEm: 1000,
    pathForGlyph: () => "M0 0L600 0L600 700L0 700Z",
    warn: () => {},
  });
}

Deno.test("COLR audit: zero-range and single-stop gradients", () => {
  const hard = manualRenderer({
    kind: "glyph",
    glyphID: 1,
    paint: {
      kind: "linear",
      extend: 0,
      stops: [
        { offset: 0.5, paletteIndex: 0, alpha: 1 },
        { offset: 0.5, paletteIndex: 1, alpha: 1 },
      ],
      p0: [0, 350],
      p1: [600, 350],
      p2: [0, 700],
    },
  }).render(1)!;
  // Hard edge at x=300, not a degenerate x1=x2 gradient.
  assert(hard.includes('x1="0"') && hard.includes('x2="600"'), hard);
  assertEquals(
    [...hard.matchAll(/<stop offset="([^"]*)"/g)].map((m) => m[1]),
    ["0.5", "0.5"],
  );
  const single = manualRenderer({
    kind: "glyph",
    glyphID: 1,
    paint: {
      kind: "radial",
      extend: 0,
      stops: [{ offset: 0.5, paletteIndex: 0, alpha: 1 }],
      c0: [300, 350],
      r0: 50,
      c1: [300, 350],
      r1: 400,
    },
  }).render(1)!;
  assert(single.includes('fill="#ff0000"'), single);
  assert(!single.includes("<radialGradient"), single);
});

Deno.test("COLR audit: foreground stops, alpha clamp, atop, sweep", () => {
  const fg = manualRenderer({
    kind: "glyph",
    glyphID: 1,
    paint: {
      kind: "linear",
      extend: 0,
      stops: [
        { offset: 0, paletteIndex: 0xffff, alpha: -1 },
        { offset: 1, paletteIndex: 0, alpha: 1 },
      ],
      p0: [0, 0],
      p1: [600, 0],
      p2: [0, 700],
    },
  }).render(1)!;
  assert(fg.includes('stop-color="currentColor"'), fg);
  assert(fg.includes('stop-opacity="0"'), fg);
  assert(!fg.includes('="-'), fg);
  const atop = manualRenderer({
    kind: "composite",
    mode: 9,
    source: { kind: "solid", paletteIndex: 0, alpha: 0.5 },
    backdrop: { kind: "solid", paletteIndex: 1, alpha: 0.5 },
  }).render(1)!;
  assert(atop.includes("mix-blend-mode:plus-lighter"), atop);
  const sweep0 = manualRenderer({
    kind: "sweep",
    extend: 1,
    stops: [
      { offset: 0, paletteIndex: 0, alpha: 1 },
      { offset: 1, paletteIndex: 1, alpha: 1 },
    ],
    center: [300, 350],
    startAngle: 45,
    endAngle: 45,
  }).render(1);
  assertEquals(sweep0, "");
});

Deno.test("COLR audit: palette, ids, no-CPAL and expansion guards", () => {
  // Plain glyph of a color font ignores palette range.
  assert(colrLine("G", { palette: 99 }).endsWith("/>"));
  // Separate single-SVG generations do not reuse ids.
  const b = ttf2svg(colrFont, { text: "B" })[0]!;
  const c = ttf2svg(colrFont, { text: "C" })[0]!;
  const idsOf = (svg: string) =>
    new Set([...svg.matchAll(/ id="([^"]*)"/g)].map((m) => m[1]));
  for (const id of idsOf(b)) assert(!idsOf(c).has(id), id);
  // COLR without CPAL still converts (foreground/black fallback).
  const noCpal = colrFont.slice();
  const tagAt = noCpal.findIndex((_, i) =>
    String.fromCharCode(...noCpal.subarray(i, i + 4)) === "CPAL"
  );
  noCpal.set(new TextEncoder().encode("XXXX"), tagAt);
  assert(ttf2svgFont(noCpal, { text: "AG" }).includes("<glyph"));
  // Cyclic shared paint hits the expansion budget, not a hang.
  const cyclic: Paint = { kind: "layers", paints: [] };
  (cyclic as { paints: Paint[] }).paints.push(cyclic, cyclic);
  assertThrows(
    () => manualRenderer(cyclic).render(1),
    Error,
    "expansion is too large",
  );
  // Deep PaintColrGlyph chain degrades instead of overflowing.
  const paints = new Map<number, Paint>();
  for (let i = 1; i <= 600; i++) {
    paints.set(i, { kind: "colrGlyph", glyphID: i + 1 });
  }
  const info = new ColrInfo(
    1,
    { count: 0, entries: 0, records: [], firsts: [] },
    new Map(),
    [],
    paints,
    [],
  );
  const renderer = new ColorRenderer(info, {
    unitsPerEm: 1000,
    pathForGlyph: () => "",
    warn: () => {},
  });
  assertEquals(renderer.render(1), "");
  assertEquals(info.referencedGlyphs(1).size, 0);
});

Deno.test("COLR audit: PaintSkew x-angle sign", () => {
  // Minimal font: table directory + COLR v1 with one
  // PaintSkew(x=30deg) over PaintSolid, no CPAL.
  const colr = new Uint8Array(34 + 10 + 8 + 5);
  const view = new DataView(colr.buffer);
  view.setUint16(0, 1); // version
  view.setUint32(14, 34); // baseGlyphListOffset
  view.setUint32(34, 1); // count
  view.setUint16(38, 1); // glyphID
  view.setUint32(40, 10); // paint offset from list start
  const paintAt = 44;
  colr[paintAt] = 28; // PaintSkew
  colr[paintAt + 3] = 8; // child offset (u24)
  view.setInt16(paintAt + 4, Math.round(30 / 180 * 16384));
  colr[paintAt + 8] = 2; // PaintSolid
  view.setUint16(paintAt + 9, 0xffff);
  view.setInt16(paintAt + 11, 16384);
  const font = new Uint8Array(28 + colr.length);
  font.set(new TextEncoder().encode("\x00\x01\x00\x00"), 0);
  const fv = new DataView(font.buffer);
  fv.setUint16(4, 1);
  font.set(new TextEncoder().encode("COLR"), 12);
  fv.setUint32(20, 28);
  fv.setUint32(24, colr.length);
  font.set(colr, 28);
  const info = parseColr({ tables: {} } as Font, font)!;
  const renderer = new ColorRenderer(info, {
    unitsPerEm: 1000,
    pathForGlyph: () => "M0 0L1 0L1 1Z",
    warn: () => {},
  });
  const out = renderer.render(1)!;
  assert(out.includes("matrix(1 0 -0.577"), out);
  assert(out.includes('fill="currentColor"'), out);
});

// Fuzz audit (v20): crafted-table amplification and invalid
// code points must stay bounded / degrade, not hang or leak
// RangeErrors.
Deno.test("fuzz audit: cmap14 shared UVS table hits entry budget", () => {
  // 2000 variation selectors all pointing at one shared
  // defaultUVS table of 2000 ranges: 30 KB in, 4M range
  // objects out before the budget.
  const n = 2000;
  const sharedOff = 10 + n * 11;
  const cmapLen = 12 + sharedOff + 4 + n * 4;
  const buf = new Uint8Array(28 + cmapLen);
  const view = new DataView(buf.buffer);
  buf.set([0, 1, 0, 0]);
  view.setUint16(4, 1);
  buf.set(new TextEncoder().encode("cmap"), 12);
  view.setUint32(20, 28);
  view.setUint32(24, cmapLen);
  view.setUint16(30, 1); // cmap numTables
  view.setUint16(34, 5); // encoding 5 (platform 0 at 32)
  view.setUint32(36, 12); // subtable offset
  const sub = 40;
  view.setUint16(sub, 14);
  view.setUint32(sub + 6, n);
  for (let i = 0; i < n; i++) {
    const o = sub + 10 + i * 11;
    buf[o] = 0xe0;
    buf[o + 1] = (i >> 8) & 0xff;
    buf[o + 2] = i & 0xff;
    view.setUint32(o + 3, sharedOff);
  }
  const shared = sub + sharedOff;
  view.setUint32(shared, n);
  assertThrows(() => parseCmap14(buf), Error, "too large");
});

Deno.test("fuzz audit: ligature coverage ranges are not expanded", () => {
  // 1000 coverage ranges spanning every glyph ID, one
  // ligature set whose initial glyph is unmapped: expansion
  // used to build a 65M-entry array before yielding nothing.
  const font = {
    tables: {
      cmap: { glyphIndexMap: { "102": 1, "105": 2 } },
      gsub: {
        lookups: [{
          subtables: [{
            coverage: {
              format: 2,
              ranges: Array.from(
                { length: 1000 },
                () => ({ start: 0, end: 65535 }),
              ),
            },
            ligatureSets: [[{ components: [2], ligGlyph: 3 }]],
          }],
        }],
      },
    },
  } as unknown as Font;
  assertEquals([...parseLigatures(font)], []);
  // A coverage range still resolves its glyphs in order.
  const font2 = {
    tables: {
      cmap: { glyphIndexMap: { "102": 5, "105": 6 } },
      gsub: {
        lookups: [{
          subtables: [{
            coverage: { format: 2, ranges: [{ start: 5, end: 6 }] },
            ligatureSets: [
              [{ components: [6], ligGlyph: 7 }],
              [{ components: [5], ligGlyph: 8 }],
            ],
          }],
        }],
      },
    },
  } as unknown as Font;
  assertEquals(
    [...parseLigatures(font2)].map((lig) => [lig.name, lig.by]),
    [["fi", 7], ["if", 8]],
  );
});

Deno.test("fuzz audit: ligature code points past U+10FFFF are skipped", () => {
  // cmap format 12/13 groups can claim such code points;
  // String.fromCodePoint used to throw RangeError.
  const font = {
    tables: {
      cmap: {
        glyphIndexMap: { "102": 1, "105": 2, "1114112": 3, "4294967295": 4 },
      },
      gsub: {
        lookups: [{
          subtables: [{
            coverage: { format: 1, glyphs: [1, 3, 4] },
            ligatureSets: [
              [{ components: [2], ligGlyph: 5 }],
              [{ components: [2], ligGlyph: 6 }],
              [{ components: [3], ligGlyph: 7 }],
            ],
          }],
        }],
      },
    },
  } as unknown as Font;
  assertEquals(
    [...parseLigatures(font)].map((lig) => lig.name),
    ["fi"],
  );
});

Deno.test("fuzz audit: COLR render budget charges stops and wedges", () => {
  const stops = Array.from({ length: 2000 }, (_, i) => ({
    offset: i / 1999,
    paletteIndex: 0,
    alpha: 1,
  }));
  const gradient: Paint = {
    kind: "glyph",
    glyphID: 1,
    paint: {
      kind: "linear",
      extend: 0,
      stops,
      p0: [0, 0],
      p1: [600, 0],
      p2: [0, 700],
    },
  };
  // 200 references x 2000 stops emitted 17 MB for one glyph
  // while the node count stayed at ~200.
  assertThrows(
    () =>
      manualRenderer({
        kind: "layers",
        paints: Array.from({ length: 200 }, () => gradient),
      }).render(1),
    Error,
    "expansion is too large",
  );
  const sweep: Paint = {
    kind: "glyph",
    glyphID: 1,
    paint: {
      kind: "sweep",
      extend: 0,
      stops: stops.slice(0, 2),
      center: [300, 350],
      startAngle: 0,
      endAngle: 360,
    },
  };
  assertThrows(
    () =>
      manualRenderer({
        kind: "layers",
        paints: Array.from({ length: 2000 }, () => sweep),
      }).render(1),
    Error,
    "expansion is too large",
  );
  // One reference still renders.
  assert(manualRenderer(gradient).render(1)!.includes("<linearGradient"));
});

Deno.test("fuzz audit: COLR clip index keeps last-record-wins", () => {
  const box = (x: number) => ({ xMin: x, yMin: 0, xMax: x + 10, yMax: 10 });
  const clips = [];
  for (let i = 0; i < 2000; i++) {
    clips.push({ start: i, end: i + 5000, box: box(i) });
  }
  clips.push({ start: 100, end: 200, box: box(99999) });
  const info = new ColrInfo(
    1,
    { count: 0, entries: 0, records: [], firsts: [] },
    new Map(),
    [],
    new Map(),
    clips,
  );
  assertEquals(info.clipBoxFor(150)?.xMin, 99999); // last wins
  assertEquals(info.clipBoxFor(3000)?.xMin, 1999); // widest overlap
  assertEquals(info.clipBoxFor(60000), null);
});

Deno.test("fuzz audit: referencedGlyphs cache is copy-safe", () => {
  const paints = new Map<number, Paint>([
    [1, { kind: "colrGlyph", glyphID: 2 }],
    [2, {
      kind: "glyph",
      glyphID: 9,
      paint: { kind: "solid", paletteIndex: 0, alpha: 1 },
    }],
    [3, { kind: "colrGlyph", glyphID: 2 }],
  ]);
  const info = new ColrInfo(
    1,
    { count: 0, entries: 0, records: [], firsts: [] },
    new Map(),
    [],
    paints,
    [],
  );
  const first = info.referencedGlyphs(1);
  assertEquals([...first], [9]);
  first.add(12345); // mutating the result must not poison it
  assertEquals([...info.referencedGlyphs(1)], [9]);
  assertEquals([...info.referencedGlyphs(3)], [9]);
});
