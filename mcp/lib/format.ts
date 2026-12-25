// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Plain text tables and numbers for the answers of the tools. */

/** Threshold of hearing: below it, a figure would only be a remainder of the calculation. */
const SILENCE_DB = 0;

/** Rounds to `digits` decimals and drops trailing zeros: `3.50` becomes `3.5`. */
export function short(value: number, digits: number = 2): string {
  if (!Number.isFinite(value)) return '–';
  const rounded = Number(value.toFixed(digits));
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

/** A level in dB SPL with one decimal, `–` when there is none, `silent` when nobody hears it. */
export function level(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '–';
  return value <= SILENCE_DB ? 'silent' : value.toFixed(1);
}

/** A difference with its sign: `+3.5`, `-0.9`, `0.0`. */
export function signed(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '–';
  const text = value.toFixed(1);
  if (Number(text) === 0) return '0.0';
  return value > 0 ? `+${text}` : text;
}

/** Position in meters: `0.5, -4, 3`. */
export function position(p: {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}): string {
  return [p.x, p.y, p.z].map((value) => short(value, 3)).join(', ');
}

/** Aligned columns: the first is left-aligned, the others follow their content. */
export function table(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const widths = header.map((title, column) =>
    Math.max(title.length, ...rows.map((row) => (row[column] ?? '').length)),
  );
  const isNumeric = header.map((_, column) =>
    rows.every((row) => /^([-+]?[\d.]+( ?%)?|–|silent|)$/.test(row[column] ?? '')),
  );
  const line = (cells: readonly string[]): string =>
    cells
      .map((cell, column) =>
        isNumeric[column] && column > 0
          ? cell.padStart(widths[column])
          : cell.padEnd(widths[column]),
      )
      .join('  ')
      .trimEnd();
  return [line(header), ...rows.map(line)].join('\n');
}

/** Line breaks, control characters, and characters without a shape, some of which reverse the text. */
const INVISIBLE = /[\p{C}\p{Zl}\p{Zp}]+/gu;

/** A name found in a file, on one line, without invisible characters, and not too long. */
export function cleanName(text: string, maxLength: number = 80): string {
  const clean = text.replace(INVISIBLE, ' ').replace(/ {2,}/g, ' ').trim();
  return clean.length > maxLength ? `${clean.slice(0, maxLength - 1)}…` : clean;
}

/** True when every character of `text` shows, on one line. */
export function isPlain(text: string): boolean {
  return text.search(INVISIBLE) < 0;
}
