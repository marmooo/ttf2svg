# @marmooo/ttf2svg

Convert TTF to SVG.

## Installation

### Deno

```sh
deno install -fr -RE -g npm:@marmooo/ttf2svg --name ttf2svg
```

### Node

```sh
npm install @marmooo/ttf2svg -g
```

## Usage

```ts
import {
  ttf2svg,
  ttf2svgChunks,
  ttf2svgFont,
  ttf2svgFontChunks,
} from "@marmooo/ttf2svg";

const font = Deno.readFileSync("font.ttf");
ttf2svg(font);
ttf2svg(font, { text: "abcdef", width: 100 });
ttf2svg(font, { code: "0x61,98" });
ttf2svgFont(font);
ttf2svgFont(font, { codeFile: "codepoints.lst" });
// Streaming variants generate output on demand instead of
// retaining it whole; write chunks as they arrive for large
// fonts. font2svgChunks/font2svgFontChunks do the same from a
// parsed font object.
for (const chunk of ttf2svgFontChunks(font)) {
  Deno.stdout.writeSync(new TextEncoder().encode(chunk));
}
for (const svg of ttf2svgChunks(font, { text: "abcdef" })) {
  console.log(svg);
}
// One glyph selector at a time: text, code, name, ligature or a
// *-file variant. text is shaped (ligatures apply, so icon
// fonts select by name typed as text); code maps code points
// through the cmap directly.
// IVD variation sequences (cmap format 14) are included by default;
// pass { removeIvd: true } to omit them.
// Single-glyph SVG viewBox: { viewBox: "metrics" } (default) is
// the font metrics box and outlines past it clip;
// { viewBox: "expand" } grows it only for glyphs whose outline
// exceeds it; { viewBox: "uniform" } gives every glyph one shared
// box grown to cover all of them.
// Variable fonts: { variation: { wght: 700 } } selects an instance
// (unspecified axes use their defaults, values clamp to the axis
// range, unknown axes throw).
// COLR color glyphs render in color by default: COLRv0 layers
// and the COLRv1 paint graph (solid/linear/radial/sweep
// gradients, transforms, composite modes, clip boxes) become
// SVG paths, gradient defs and clips. { removeColor: true }
// emits plain outlines; { palette: 1 } selects a CPAL palette.
// The v1 paint graph is read from the raw font bytes, so the
// font-object APIs need { buffer } for it (without it, only
// COLRv0 layers are available; WOFF likewise). Variable paints
// render at their default values. Unsupported paints or
// composite modes warn and degrade to the outline / src-over.
```

## CLI

```text
Usage: ttf2svg [options] <fontPath>

Convert TTF to SVG.

Arguments:
  fontPath                 Font path (.otf, .ttf, .woff)

Options:
  -V, --version            output the version number
  --text <string>          characters to compress
  --text-file <path>       Path of line separated character file to compress
  --code <string>          comma separated codepoints to compress
  --code-file <path>       Path of line separated codepoint file to compress
  --name <string>          comma separated glyph names to compress
  --name-file <path>       Path of line separated glyph name file to compress
  --ligature <string>      comma separated ligatures to compress
  --ligature-file <path>   Path of line separated ligature file to compress
  --font                   output as SVG font
  --width <string>         SVG width attribute value
  --height <string>        SVG height attribute value
  --metrics <string>       source of font metrics (choices: "typo", "win", "hhea", default: "typo")
  --glyph-height <number>  Glyph height when outputting as SVG
  --translate-y <number>   Glyph translateY when outputting as SVG
  --view-box <string>      single-glyph SVG viewBox: metrics box, expand per glyph, or one uniform box (choices: "metrics", "expand", "uniform", default: "metrics")
  --remove-notdef          remove .notdef
  --remove-ligatures       remove ligatures associated with the glyphs
  --variation <string>     variation instance for variable fonts, e.g. wght=700,opsz=14
  --remove-ivd             remove IVD (variation sequence) glyphs associated with the glyphs
  --remove-color           remove COLR color, output plain outlines
  --palette <number>       CPAL palette index for COLR color glyphs
  -h, --help               display help for command
```

## Examples

```sh
ttf2svg font.ttf > list.html
ttf2svg font.woff --font > font.svg
ttf2svg font.otf --text abcdef --translate-y 850 > abcdef.svg
ttf2svg font.otf --text-file characters.lst --font > font.svg
ttf2svg font.woff --code 0x61,98 > font.html
ttf2svg font.woff --name alarm,box --font > font.svg
ttf2svg font.woff --ligature home,menu --font > font.svg
ttf2svg variable.ttf --font --variation wght=700 > bold.svg
ttf2svg emoji.ttf --font > emoji.svg
ttf2svg emoji.ttf --text 😀 --palette 1 > emoji.html
```

## License

MIT
