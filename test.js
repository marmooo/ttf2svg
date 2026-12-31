import {
  filterGlyphs,
  parse,
  toGlyphTags,
  ttf2svg,
  ttf2svgFont,
} from "./mod.js";
import { parseLigatures } from "./ligature.js";
import { assert, assertEquals, assertThrows } from "@std/assert";

const roboto = Deno.readFileSync("./test/Roboto-Regular.ttf");
const materialIcons = Deno.readFileSync("./test/material-icons.ttf");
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
  assert(glyphCount === 1);
  assert(glyph === homeFont);
  const glyphs = ttf2svgFont(materialIcons);
  const glyphsCount = (glyphs.match(/glyph/g) || []).length;
  assert(glyphsCount !== 1);
});
Deno.test("ttf2svgFont: code 16 check", () => {
  const glyph = ttf2svgFont(materialIcons, { code: "0xe88a" });
  const glyphCount = (glyph.match(/<glyph/g) || []).length;
  assert(glyphCount === 1);
  assert(glyph === homeFont);
  const glyphs = ttf2svgFont(materialIcons);
  const glyphsCount = (glyphs.match(/glyph/g) || []).length;
  assert(glyphsCount !== 1);
});
Deno.test("ttf2svgFont: name check", () => {
  const glyph = ttf2svgFont(materialIcons, { name: "home" });
  const glyphCount = (glyph.match(/<glyph/g) || []).length;
  assert(glyphCount === 1);
  assert(glyph === homeFont);
  const glyphs = ttf2svgFont(materialIcons);
  const glyphsCount = (glyphs.match(/glyph/g) || []).length;
  assert(glyphsCount !== 1);
});
Deno.test("ttf2svgFont: ligature check", () => {
  const glyph = ttf2svgFont(materialIcons, { ligature: "home" });
  const glyphCount = (glyph.match(/<glyph/g) || []).length;
  assert(glyphCount === 1);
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
  const svg = ttf2svg(roboto, { text: "a" })[0];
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

const glyphLines = (svgFont) =>
  svgFont.split("\n").filter((line) => line.startsWith("<glyph "));

Deno.test("ttf2svgFont: glyph count matches cmap, order and duplicates kept", () => {
  const font = parse(roboto.buffer);
  const unicodeCount = Object.values(font.glyphs.glyphs)
    .filter((glyph) => glyph.unicode).length;
  const lines = glyphLines(
    ttf2svgFont(roboto, { removeLigatures: true }),
  );
  assertEquals(lines.length, unicodeCount);
  const ba = glyphLines(
    ttf2svgFont(roboto, { text: "ba", removeLigatures: true }),
  );
  assert(ba[0].startsWith('<glyph unicode="b"'));
  assert(ba[1].startsWith('<glyph unicode="a"'));
  assertEquals(
    glyphLines(ttf2svgFont(roboto, { text: "aa", removeLigatures: true }))
      .length,
    2,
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
  const svg = ttf2svg(roboto, { text: "&" })[0];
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
  const tags = toGlyphTags(fakeFont, [glyph], {});
  const line = glyphLines(tags)[0];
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
  const empty = (unicode) => ({
    unicode,
    advanceWidth: 500,
    path: { toPathData: () => "M0 0L0 0Z" },
  });
  const lines = glyphLines(
    toGlyphTags(fakeFont, [empty(0x61), empty(0x62)], {}),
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
  const home = glyphLines(homeFont)[0];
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
  const [ligature] = [...parseLigatures(font)];
  assertEquals(ligature.name, String.fromCodePoint(0x20000) + "a");
  assertEquals(ligature.by, 3);
});

Deno.test("ttf2svg: metrics sources, size attrs, translateY", () => {
  const viewBox = (options) =>
    ttf2svg(roboto, { text: "a", ...options })[0]
      .match(/viewBox="0 0 1114 (\d+)"/)[1];
  assertEquals(viewBox({ metrics: "typo" }), "2048");
  assertEquals(viewBox({ metrics: "win" }), "2458");
  assertEquals(viewBox({ metrics: "hhea" }), "2400");
  const vert = (metrics) =>
    ttf2svgFont(roboto, { text: "a", metrics })
      .match(/vert-adv-y="(\d+)"/)[1];
  assertEquals(vert("typo"), "2150");
  assertEquals(vert("win"), "2458");
  assertEquals(vert("hhea"), "2400");
  const svg = ttf2svg(roboto, { text: "a", width: 100, height: 200 })[0];
  assert(svg.includes('width="100"'));
  assert(svg.includes('height="200"'));
  const firstY = (options) =>
    Number(
      ttf2svg(roboto, { text: "a", ...options })[0]
        .match(/<path d="M[\d.]+[ ,]?(-[\d.]+|[\d.]+)/)[1],
    );
  assertEquals(
    firstY({ translateY: 1000 }) - firstY({ translateY: 500 }),
    500,
  );
});

Deno.test("ttf2svg: single SVG shape", () => {
  const svg = ttf2svg(roboto, { text: "a" })[0];
  assert(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" '));
  assert(svg.includes('data-unicode="a"'));
  assert(homeSvg[0].includes('name="home"'));
  assert(svg.includes('<path d="M'));
  assert(svg.endsWith("</svg>"));
  assert(!svg.includes("  "), "double space");
});

Deno.test("filterGlyphs: file options match inline options", () => {
  const dir = Deno.makeTempDirSync();
  try {
    const write = (name, text) => {
      const path = `${dir}/${name}`;
      Deno.writeTextFileSync(path, text);
      return path;
    };
    const font = parse(materialIcons.buffer);
    const names = (glyphs) => glyphs.map((glyph) => glyph.name);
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
