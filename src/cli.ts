import { Command, InvalidArgumentError, Option } from "commander";
import { ttf2svgChunks, ttf2svgFontChunks } from "./mod.ts";
import type { Options } from "./mod.ts";

// Number() alone turned "--glyph-height abc" into NaN viewBox
// values; reject non-numbers at parse time with the raw input.
function parseNumber(value: string): number {
  const num = Number(value);
  if (!Number.isFinite(num)) {
    throw new InvalidArgumentError(`not a number: "${value}"`);
  }
  return num;
}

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
    parseNumber,
  )
  .option(
    "--translate-y <number>",
    "Glyph translateY when outputting as SVG",
    parseNumber,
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
  )
  .option(
    "--remove-ivd",
    "remove IVD (variation sequence) glyphs associated with the glyphs",
  )
  .option(
    "--remove-color",
    "remove COLR color, output plain outlines",
  )
  .option(
    "--palette <number>",
    "CPAL palette index for COLR color glyphs",
    parseNumber,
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

// Output is streamed chunk by chunk: a full conversion of a
// large font is tens of MB, and building it as one string (plus
// console.log's copy) multiplies peak memory. The byte stream
// is identical to the previous console.log output, trailing
// newline included.
const encoder = new TextEncoder();
function write(text: string): void {
  Deno.stdout.writeSync(encoder.encode(text));
}

try {
  if (options.font) {
    for (const chunk of ttf2svgFontChunks(font, options)) write(chunk);
    write("\n");
  } else {
    const svgs = ttf2svgChunks(font, options)[Symbol.iterator]();
    const first = svgs.next();
    const second = first.done ? { done: true as const } : svgs.next();
    if (second.done) {
      // Single glyph (possibly blank): just the SVG.
      write((first.done ? "" : first.value ?? "") + "\n");
    } else {
      write(`<!doctype html>
<html lang="en">
<head>
  <title>SVG</title>
</head>
<body>
`);
      let separator = "";
      for (const svg of [first.value, second.value]) {
        if (svg === undefined) continue;
        write(separator + svg);
        separator = "\n";
      }
      for (let next = svgs.next(); !next.done; next = svgs.next()) {
        if (next.value === undefined) continue;
        write(separator + next.value);
        separator = "\n";
      }
      write("\n</body>\n</html>\n");
    }
  }
} catch (error) {
  // Downstream closed the pipe (e.g. `| head`): stop quietly
  // instead of dumping a stack trace.
  if (error instanceof Deno.errors.BrokenPipe) Deno.exit(0);
  console.error(error instanceof Error ? error.message : error);
  Deno.exit(1);
}
