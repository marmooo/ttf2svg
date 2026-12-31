import { Command, Option } from "commander";
import { parseVariation, ttf2svg, ttf2svgFont } from "./mod.ts";
import type { Options } from "./mod.ts";

const program = new Command();
program
  .name("ttf2svg")
  .description("Convert TTF to SVG.")
  .version("0.2.9");
program
  .argument("<fontPath>", "Font path (.otf, .ttf, .woff)")
  .option("--text <string>", "characters to compress")
  .option(
    "--text-file <path>",
    "Path of line separated character file to compress",
  )
  .option("--code <string>", "comma separated codepoints to compress")
  .option(
    "--code-file <path>",
    "Path of line separated codepoint file to compress",
  )
  .option("--name <string>", "comma separated glyph names to compress")
  .option(
    "--name-file <path>",
    "Path of line separated glyph name file to compress",
  )
  .option("--ligature <string>", "comma separated ligatures to compress")
  .option(
    "--ligature-file <path>",
    "Path of line separated ligature file to compress",
  )
  .option("--font", "output as SVG font")
  .option("--width <string>", "SVG width attribute value")
  .option("--height <string>", "SVG height attribute value")
  .addOption(
    new Option("--metrics <string>", "source of font metrics")
      .choices(["typo", "win", "hhea"])
      .default("typo"),
  )
  .option(
    "--glyph-height <number>",
    "Glyph height when outputting as SVG",
    Number,
  )
  .option(
    "--translate-y <number>",
    "Glyph translateY when outputting as SVG",
    Number,
  )
  .addOption(
    new Option(
      "--view-box <string>",
      "single-glyph SVG viewBox: metrics box, expand per glyph, or one uniform box",
    )
      .choices(["metrics", "expand", "uniform"])
      .default("metrics"),
  )
  .option("--remove-notdef", "remove .notdef")
  .option(
    "--remove-ligatures",
    "remove ligatures associated with the glyphs",
  )
  .option(
    "--variation <string>",
    "variation instance for variable fonts, e.g. wght=700,opsz=14",
    parseVariation,
  )
  .option(
    "--remove-ivd",
    "remove IVD (variation sequence) glyphs associated with the glyphs",
  );
program.parse();

const fontPath = program.args[0];
const options = program.opts() as Options & { font?: boolean };

let font: Uint8Array;
try {
  font = Deno.readFileSync(fontPath);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  Deno.exit(1);
}
try {
  if (options.font) {
    const result = ttf2svgFont(font, options);
    console.log(result);
  } else {
    const svgs = ttf2svg(font, options);
    if (svgs.length == 1) {
      console.log(svgs[0] ?? "");
    } else {
      const html = `<!doctype html>
<html lang="en">
<head>
  <title>SVG</title>
</head>
<body>
${svgs.filter((svg) => svg !== undefined).join("\n")}
</body>
</html>`;
      console.log(html);
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  Deno.exit(1);
}
