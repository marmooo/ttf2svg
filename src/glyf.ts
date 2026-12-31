// Which glyphs are referenced as components of composite glyphs,
// read from the raw glyf/loca tables without loading outlines.
//
// opentype.js caches every loaded glyph's points and path
// commands on the glyph object. A full conversion of a large CJK
// font therefore retains both for all glyphs (WenJinMincho P0:
// ~525 MiB of commands + ~469 MiB of points). Commands can be
// dropped once path data is extracted, but points cannot:
// building a composite glyph reads its components' points, and
// silently drops a component whose points are gone. Points may
// only be dropped for glyphs no composite references, which is
// what this scan determines.
//
// Returns the referenced glyph indices, or null when the scan
// cannot prove the set (CFF/WOFF bytes, missing tables, any
// out-of-bounds or malformed record). Null means: drop nothing.
export function compositeComponentGlyphs(
  buf: Uint8Array,
): Set<number> | null {
  try {
    return scan(buf);
  } catch {
    return null;
  }
}

function scan(buf: Uint8Array): Set<number> | null {
  if (buf.length < 12) return null;
  const magic = String.fromCharCode(...buf.subarray(0, 4));
  // glyf outlines only; CFF glyphs have no points cache, and
  // WOFF tables are compressed.
  if (
    magic === "OTTO" || magic === "wOFF" || magic === "wOF2" ||
    magic === "ttcf"
  ) {
    return null;
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const u16 = (o: number) => view.getUint16(o, false);
  const i16 = (o: number) => view.getInt16(o, false);
  const u32 = (o: number) => view.getUint32(o, false);
  const tables = new Map<string, { offset: number; length: number }>();
  const numTables = u16(4);
  for (let i = 0; i < numTables; i++) {
    const record = 12 + i * 16;
    const tag = String.fromCharCode(
      view.getUint8(record),
      view.getUint8(record + 1),
      view.getUint8(record + 2),
      view.getUint8(record + 3),
    );
    tables.set(tag, { offset: u32(record + 8), length: u32(record + 12) });
  }
  const head = tables.get("head");
  const maxp = tables.get("maxp");
  const loca = tables.get("loca");
  const glyf = tables.get("glyf");
  if (!head || !maxp || !loca || !glyf) return null;
  const numGlyphs = u16(maxp.offset + 4);
  const longLoca = i16(head.offset + 50) !== 0;
  const locaAt = (index: number) =>
    longLoca ? u32(loca.offset + index * 4) : u16(loca.offset + index * 2) * 2;
  if (loca.length < (numGlyphs + 1) * (longLoca ? 4 : 2)) return null;
  const referenced = new Set<number>();
  for (let index = 0; index < numGlyphs; index++) {
    const start = locaAt(index);
    const end = locaAt(index + 1);
    if (start === end) continue; // empty glyph
    if (start > end || end > glyf.length || end - start < 10) return null;
    const glyphOffset = glyf.offset + start;
    if (i16(glyphOffset) >= 0) continue; // simple glyph
    // Composite: component records follow the 10-byte header.
    let offset = glyphOffset + 10;
    const glyphEnd = glyf.offset + end;
    let flags: number;
    do {
      if (offset + 4 > glyphEnd) return null;
      flags = u16(offset);
      const componentIndex = u16(offset + 2);
      if (componentIndex >= numGlyphs) return null;
      referenced.add(componentIndex);
      offset += 4;
      offset += flags & 0x0001 ? 4 : 2; // ARG_1_AND_2_ARE_WORDS
      if (flags & 0x0008) offset += 2; // WE_HAVE_A_SCALE
      else if (flags & 0x0040) offset += 4; // WE_HAVE_AN_X_AND_Y_SCALE
      else if (flags & 0x0080) offset += 8; // WE_HAVE_A_TWO_BY_TWO
    } while (flags & 0x0020); // MORE_COMPONENTS
  }
  return referenced;
}
