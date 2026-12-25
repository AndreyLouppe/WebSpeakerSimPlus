// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** How the report writes its values. */

import { formatPictureDate } from '../export/picture-caption.js';
import { formatFixed } from '../ui/inspectors/sub-array-readouts.js';
import type { ReportTable } from './report-model.js';

/** Written where there is no value. */
export const MISSING = '—';

/** `2026-12-24`, local time. */
export function formatReportDate(now: Date): string {
  return formatPictureDate(now).slice(0, 10);
}

function fixed(value: number | null | undefined, decimals: number): string {
  return value === null || value === undefined || !Number.isFinite(value)
    ? MISSING
    : formatFixed(value, decimals);
}

/** Lengths and delays. */
export const two = (value: number | null | undefined): string => fixed(value, 2);
/** Angles, gains and levels. */
export const one = (value: number | null | undefined): string => fixed(value, 1);
/** Percentages. */
export const whole = (value: number | null | undefined): string => fixed(value, 0);

/** Frequencies and Q: as typed, with 2 decimals at most. */
export function asTyped(value: number): string {
  return Number.isFinite(value) ? String(Number(formatFixed(value, 2))) : MISSING;
}

/** A value with its unit, or the dash alone. */
export function withUnit(text: string, unit: string): string {
  return text === MISSING ? text : `${text} ${unit}`;
}

/** Marks what is muted or disabled. */
export function markOff(name: string, isOff: boolean): string {
  return isOff ? `${name} (off)` : name;
}

/** The name of a polarity. */
export function polarity(inverted: boolean): string {
  return inverted ? 'Inverted' : 'Normal';
}

/** A table of names and values. */
export function itemTable(rows: readonly (readonly [string, string])[]): ReportTable {
  return { title: null, note: null, columns: ['Item', 'Value'], rows };
}

/** A table with the given columns. */
export function plainTable(
  columns: readonly string[],
  rows: ReportTable['rows'],
  title: string | null = null,
  note: string | null = null,
): ReportTable {
  return { title, note, columns, rows };
}
