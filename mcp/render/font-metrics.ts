// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Minimal TrueType reader: glyph advances and vertical metrics, which is all a canvas
 * `measureText` and `textBaseline` need. Only the tables `head`, `hhea`, `hmtx` and `cmap` are read.
 */

/** Horizontal advances and vertical metrics of one font file, in units of the font size. */
export interface FontMetrics {
  /** Height above the baseline, for a font size of 1. */
  readonly ascent: number;
  /** Depth below the baseline, for a font size of 1 (positive). */
  readonly descent: number;
  /** Width of `text` for a font size of 1, without kerning. */
  measure(text: string): number;
}

/** Reads the metrics of a TrueType font file. Throws when a needed table is missing. */
export function readFontMetrics(bytes: Uint8Array): FontMetrics {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tables = new Map<string, number>();
  const tableCount = view.getUint16(4);
  for (let i = 0; i < tableCount; i++) {
    const record = 12 + i * 16;
    const tag = String.fromCharCode(...bytes.subarray(record, record + 4));
    tables.set(tag, view.getUint32(record + 8));
  }
  const table = (tag: string): number => {
    const offset = tables.get(tag);
    if (offset === undefined) throw new Error(`Font without a '${tag}' table.`);
    return offset;
  };

  const unitsPerEm = view.getUint16(table('head') + 18);
  const hhea = table('hhea');
  const ascent = view.getInt16(hhea + 4) / unitsPerEm;
  const descent = -view.getInt16(hhea + 6) / unitsPerEm;
  const longMetricCount = view.getUint16(hhea + 34);
  const hmtx = table('hmtx');
  const glyphOf = readCharacterMap(view, table('cmap'));

  return {
    ascent,
    descent,
    measure(text) {
      let units = 0;
      for (const char of text) {
        const glyph = glyphOf(char.codePointAt(0) ?? 0);
        units += view.getUint16(hmtx + 4 * Math.min(glyph, longMetricCount - 1));
      }
      return units / unitsPerEm;
    },
  };
}

/** Returns the glyph lookup of the best Unicode subtable (format 12, otherwise format 4). */
function readCharacterMap(view: DataView, cmap: number): (codePoint: number) => number {
  const subtableCount = view.getUint16(cmap + 2);
  let format4 = -1;
  let format12 = -1;
  for (let i = 0; i < subtableCount; i++) {
    const subtable = cmap + view.getUint32(cmap + 4 + i * 8 + 4);
    const format = view.getUint16(subtable);
    if (format === 4) format4 = subtable;
    if (format === 12) format12 = subtable;
  }

  if (format12 >= 0) {
    const groupCount = view.getUint32(format12 + 12);
    return (codePoint) => {
      for (let g = 0; g < groupCount; g++) {
        const group = format12 + 16 + g * 12;
        const first = view.getUint32(group);
        if (codePoint < first) return 0;
        if (codePoint <= view.getUint32(group + 4)) {
          return view.getUint32(group + 8) + codePoint - first;
        }
      }
      return 0;
    };
  }

  if (format4 < 0) throw new Error('Font without a Unicode character map.');
  const segCount = view.getUint16(format4 + 6) / 2;
  const endCodes = format4 + 14;
  const startCodes = endCodes + segCount * 2 + 2;
  const deltas = startCodes + segCount * 2;
  const rangeOffsets = deltas + segCount * 2;
  return (codePoint) => {
    if (codePoint > 0xffff) return 0;
    for (let s = 0; s < segCount; s++) {
      if (codePoint > view.getUint16(endCodes + s * 2)) continue;
      const start = view.getUint16(startCodes + s * 2);
      if (codePoint < start) return 0;
      const delta = view.getUint16(deltas + s * 2);
      const rangeOffset = view.getUint16(rangeOffsets + s * 2);
      if (rangeOffset === 0) return (codePoint + delta) & 0xffff;
      const glyph = view.getUint16(rangeOffsets + s * 2 + rangeOffset + (codePoint - start) * 2);
      return glyph === 0 ? 0 : (glyph + delta) & 0xffff;
    }
    return 0;
  };
}
