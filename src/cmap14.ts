// cmap format 14 parsing + IVD entry collection.

export interface Cmap14Entry {
  defaultRanges: [number, number][];
  nonDefault: Map<number, number>;
}

export interface IvdEntry {
  base: number;
  vs: number;
  glyphID: number;
}
// Adapted from web-glyph src/lib/cmap14.ts, itself adapted from
// kanji-dict scripts/lib/cmap14.js and scripts/lib/ivd-entries.js.

// Minimal parser for the cmap format 14 subtable (Unicode Variation
// Sequences, platform 0 / encoding 5): opentype.js does not parse
// format 14, so read the raw bytes. Returns Map<vs, {defaultRanges,
// nonDefault}> where nonDefault is Map<baseCp, glyphID>. Only
// non-default sequences have a distinct glyph; default ones render
// as the base.
export function parseCmap14(buf: Uint8Array): Map<number, Cmap14Entry> {
  try {
    return parseCmap14Inner(buf);
  } catch (error) {
    // Truncated/corrupt tables surface as DataView RangeErrors;
    // report them as font errors instead of leaking internals.
    if (error instanceof RangeError) {
      throw new Error(`Failed to parse cmap format 14: ${error.message}`);
    }
    throw error;
  }
}

function parseCmap14Inner(buf: Uint8Array): Map<number, Cmap14Entry> {
  if (buf.length < 12) throw new Error("Empty or truncated font data");
  const magic = String.fromCharCode(...buf.subarray(0, 4));
  if (magic === "wOFF" || magic === "wOF2") {
    throw new Error(
      "cmap format 14 needs uncompressed sfnt bytes, not WOFF/WOFF2",
    );
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const u16 = (o: number) => view.getUint16(o, false);
  const u32 = (o: number) => view.getUint32(o, false);
  const u24 = (o: number) =>
    (view.getUint8(o) << 16) | (view.getUint8(o + 1) << 8) |
    view.getUint8(o + 2);
  // TTC: use the first font's table directory.
  let dirOffset = 0;
  if (
    String.fromCharCode(...new Uint8Array(buf.buffer, buf.byteOffset, 4)) ===
      "ttcf"
  ) {
    dirOffset = u32(12);
  }
  const numTables = u16(dirOffset + 4);
  let cmapOffset = -1;
  for (let i = 0; i < numTables; i++) {
    const recordOffset = dirOffset + 12 + i * 16;
    const tag = String.fromCharCode(
      view.getUint8(recordOffset),
      view.getUint8(recordOffset + 1),
      view.getUint8(recordOffset + 2),
      view.getUint8(recordOffset + 3),
    );
    if (tag === "cmap") {
      cmapOffset = u32(recordOffset + 8);
      break;
    }
  }
  if (cmapOffset === -1) throw new Error("cmap table not found");
  const cmapNumTables = u16(cmapOffset + 2);
  let subtableOffset = -1;
  for (let i = 0; i < cmapNumTables; i++) {
    const recordOffset = cmapOffset + 4 + i * 8;
    if (u16(recordOffset) === 0 && u16(recordOffset + 2) === 5) {
      subtableOffset = cmapOffset + u32(recordOffset + 4);
      break;
    }
  }
  const result = new Map<number, Cmap14Entry>();
  if (subtableOffset === -1) return result; // no IVS data
  const format = u16(subtableOffset);
  if (format !== 14) {
    throw new Error(`unexpected cmap subtable format: ${format}`);
  }
  const numVarSelectorRecords = u32(subtableOffset + 6);
  // Total entry budget across all selectors: many selectors can
  // point at one shared UVS table, so a few dozen KB of crafted
  // cmap otherwise expands to millions of range/mapping objects
  // (measured: 30 KB in, 4M ranges, ~380 MiB). Registered IVS
  // sequences number in the tens of thousands, so 1M entries
  // (the COLR paint node budget) is far above any real font.
  let budget = 1_000_000;
  const charge = (count: number) => {
    budget -= count;
    if (budget < 0) throw new Error("cmap format 14 is too large");
  };
  charge(numVarSelectorRecords);
  for (let i = 0; i < numVarSelectorRecords; i++) {
    const recordOffset = subtableOffset + 10 + i * 11;
    const varSelector = u24(recordOffset);
    const defaultUVSOffset = u32(recordOffset + 3);
    const nonDefaultUVSOffset = u32(recordOffset + 7);
    const defaultRanges: [number, number][] = [];
    if (defaultUVSOffset !== 0) {
      const base = subtableOffset + defaultUVSOffset;
      const numRanges = u32(base);
      charge(numRanges);
      for (let j = 0; j < numRanges; j++) {
        const o = base + 4 + j * 4;
        const start = u24(o);
        defaultRanges.push([start, start + view.getUint8(o + 3)]);
      }
    }
    const nonDefault = new Map<number, number>();
    if (nonDefaultUVSOffset !== 0) {
      const base = subtableOffset + nonDefaultUVSOffset;
      const numMappings = u32(base);
      charge(numMappings);
      for (let j = 0; j < numMappings; j++) {
        const o = base + 4 + j * 5;
        nonDefault.set(u24(o), u16(o + 3));
      }
    }
    result.set(varSelector, { defaultRanges, nonDefault });
  }
  return result;
}

// Non-default variation sequences of one font, sorted by (base, vs)
// (kanji-dict scripts/lib/ivd-entries.js collectIvdEntries, per font).
export function collectIvdEntries(bytes: Uint8Array): IvdEntry[] {
  const entries: IvdEntry[] = [];
  for (const [vs, { nonDefault }] of parseCmap14(bytes)) {
    for (const [base, glyphID] of nonDefault) {
      entries.push({ base, vs, glyphID });
    }
  }
  entries.sort((a, b) => a.base - b.base || a.vs - b.vs);
  return entries;
}
