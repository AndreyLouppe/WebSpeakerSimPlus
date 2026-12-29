// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Reader of response curves as text: `.frd`, exports of REW and other measuring programs, both exports
 * of Hornresp that hold a level, and tables with decimal commas.
 */

import type { FrdCurve } from 'stagebus/acoustics';

const DEG_TO_RAD = Math.PI / 180;

/** A file that is no curve. The message is ours, never text of the file, and fit to be shown. */
export class CurveFileError extends Error {}

/** A curve, and what its file tells about it. */
export interface CurveText {
  readonly curve: FrdCurve;
  readonly hasPhase: boolean;
  /** The curve comes from Hornresp, so it is simulated. */
  readonly isHornresp: boolean;
}

/** How to get a curve out of Hornresp. */
export const HORNRESP_HINT =
  'In Hornresp, open the chart “Acoustical Power” and choose File > Export > SPL + Phase.';

/** Fields of a line. A comma parts them only where nothing else does. */
function splitFields(line: string): string[] {
  const fields = /[\t;]/.test(line)
    ? line.split(/[\t;]+/)
    : /\s/.test(line.replace(/,\s+/g, ' ').trim())
      ? line.replace(/,\s+/g, ' ').split(/\s+/)
      : line.split(/,\s*/);
  return fields.map((field) => field.trim()).filter((field) => field !== '');
}

/** A number with a decimal point or a decimal comma; NaN for anything else. */
const readNumber = (field: string | undefined): number =>
  field === undefined || field === '' ? NaN : Number(field.replace(/^([^,.]*),([^,.]*)$/, '$1.$2'));

interface Columns {
  readonly level: number;
  /** -1 without a phase. */
  readonly phase: number;
}

/** Columns by their names, null for a line that names none. */
function readColumns(line: string): Columns | null {
  if (!/freq/i.test(line)) return null;
  // Names of columns hold blanks: "Freq (hertz)"
  const names = line.replace(/^[*#;/\s]+/, '').split(/[\t;,]+/);
  if (names.length < 2) return null;
  const level = names.findIndex((name) => /spl|magnitude|\bmag\b|^\s*level|^\s*db/i.test(name));
  const phase = names.findIndex((name) => /^\s*(w?phase|degrees|deg)\b/i.test(name));
  return { level, phase };
}

/** Reads a response curve, or says what the file is instead. */
export function readCurveText(text: string): CurveText {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n|\r/);
  if (lines.some((line) => /^Ang = .*Pi/.test(line)) && lines.some((l) => /^Eg = /.test(l))) {
    throw new CurveFileError(`This is a design of Hornresp, not its curve. ${HORNRESP_HINT}`);
  }

  const isHornresp = lines.slice(0, 5).some((line) => line.startsWith('Freq (hertz)'));
  let columns: Columns = { level: 1, phase: 2 };
  const rows = new Map<number, { readonly db: number; readonly phaseDeg: number }>();
  for (const raw of lines) {
    const line = raw.trim();
    if (!/^[\d.,]/.test(line)) {
      const named = rows.size === 0 ? readColumns(line) : null;
      if (named && named.level < 0 && isHornresp) {
        throw new CurveFileError(`This file of Hornresp holds no level. ${HORNRESP_HINT}`);
      }
      if (named && named.level > 0) columns = named;
      continue;
    }
    const fields = splitFields(line);
    const hz = readNumber(fields[0]);
    const db = readNumber(fields[columns.level]);
    const phaseDeg = readNumber(fields[columns.phase]);
    if (hz > 0 && Number.isFinite(hz) && Number.isFinite(db)) {
      rows.set(hz, { db, phaseDeg: Number.isFinite(phaseDeg) ? phaseDeg : 0 });
    }
  }

  const sorted = [...rows].sort(([a], [b]) => a - b);
  // Two rows a tenth of an octave apart are a table of something else
  if (sorted.length < 2 || sorted[sorted.length - 1][0] < sorted[0][0] * 1.5) {
    throw new CurveFileError('No response curve in this file.');
  }
  return {
    curve: {
      frequenciesHz: Float32Array.from(sorted, ([hz]) => hz),
      magnitudeDb: Float32Array.from(sorted, ([, { db }]) => db),
      phaseRad: Float32Array.from(sorted, ([, { phaseDeg }]) => phaseDeg * DEG_TO_RAD),
    },
    hasPhase: sorted.some(([, { phaseDeg }]) => phaseDeg !== 0),
    isHornresp,
  };
}
