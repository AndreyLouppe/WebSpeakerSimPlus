// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Tops in a recipe: ways, from the lowest to the highest, each with where its sound comes from, its part of the
 * crossover, its place in the front and its angles.
 */

import type { CrossoverTopology } from 'stagebus/dsp';
import { readBox, readDriver, type RecipeBox } from './box-recipe.js';
import type { RecipeDriver } from './driver.js';
import { checkCurveLevel, type LevelCurve } from './top-curve.js';
import type { RECIPE_FORMAT, RecipeReader } from './recipe-reader.js';

/** One side of a crossover. */
export interface RecipeFilter {
  readonly hz: number;
  readonly type: Exclude<CrossoverTopology, 'off'>;
}

/** One band of an equaliser. */
export interface RecipeEq {
  readonly hz: number;
  readonly q: number;
  readonly db: number;
}

/** Level of a way as a data sheet gives it in one line: at 2.83 V and 1 m, from here to there. */
export interface RecipeLevel {
  readonly db: number;
  readonly fromHz: number;
  readonly toHz: number;
}

/** Full angles between the points 6 dB down: across, and up and down. */
export type RecipeAngles = readonly [across: number, upDown: number];

/** Whether it matters for a way that starts at `fromHz` if its level was measured in a wall or in the open. */
export const isWallHeard = (fromHz = 0): boolean => fromHz < 400;

/** One way of a top. Its sound comes from `level`, from `curve`, or from `driver` with `box`. */
export interface RecipeWay {
  readonly name: string;
  /** Maker and model of the driver, and of its horn. */
  readonly model?: string;
  readonly link?: string;
  readonly powerW?: number;
  readonly ohm?: number;
  readonly level?: RecipeLevel;
  /** Level in dB at 1 m for 2.83 V, by frequency in Hz. */
  readonly curve?: LevelCurve;
  readonly driver?: RecipeDriver;
  readonly box?: RecipeBox;
  /** `wall`: the figures hold for a large wall around the opening. Low down, a real box plays less. */
  readonly measuredIn?: 'wall' | 'free';
  /** Angles of the horn alone. */
  readonly anglesDeg?: RecipeAngles;
  /** The same by frequency: Hz, across, up and down. */
  readonly anglesByHz?: readonly (readonly [hz: number, across: number, upDown: number])[];
  /** Width and height of the opening. */
  readonly mouthCm?: readonly [width: number, height: number];
  /** Middle of the opening above the bottom of the box, and to the left of its middle, seen from inside. */
  readonly heightCm?: number;
  readonly leftCm?: number;
  /** How far behind the front the sound starts: the driver at the end of its horn. */
  readonly depthCm?: number;
  readonly highpass?: RecipeFilter;
  readonly lowpass?: RecipeFilter;
  readonly eq?: readonly RecipeEq[];
  /** Settings of the processor or filter. Absent: the app levels the way, or lines it up with its neighbour. */
  readonly gainDb?: number;
  readonly delayMs?: number;
  readonly isInverted?: boolean;
}

/** Recipe of a top with several ways. */
export interface TopRecipe {
  readonly format: typeof RECIPE_FORMAT;
  readonly name: string;
  readonly maker?: string;
  readonly links?: readonly string[];
  readonly sizeCm: { readonly width: number; readonly height: number; readonly depth: number };
  readonly bandHz?: readonly [number, number];
  /** Angles of the whole box. They hold its crossovers already, unlike those of a horn. */
  readonly anglesDeg?: RecipeAngles;
  readonly ways: readonly RecipeWay[];
  readonly assumed?: readonly string[];
}

/** Most ways of a top. */
export const MAX_WAYS = 4;
/** Most points of a curve in a recipe. */
export const MAX_CURVE_POINTS = 500;

/** Slopes of a crossover, with the words of processors. */
export const FILTER_TYPES: readonly (readonly [RecipeFilter['type'], string])[] = [
  ['linkwitz-riley-24', 'LR 24 dB'],
  ['linkwitz-riley-48', 'LR 48 dB'],
  ['linkwitz-riley-12', 'LR 12 dB'],
  ['butterworth-12', 'BW 12 dB'],
  ['butterworth-18', 'BW 18 dB'],
  ['butterworth-24', 'BW 24 dB'],
  ['butterworth-48', 'BW 48 dB'],
];

const WAY_FIELDS = [
  'name',
  'model',
  'link',
  'powerW',
  'ohm',
  'level',
  'curve',
  'driver',
  'box',
  'measuredIn',
  'anglesDeg',
  'anglesByHz',
  'mouthCm',
  'heightCm',
  'leftCm',
  'depthCm',
  'highpass',
  'lowpass',
  'eq',
  'gainDb',
  'delayMs',
  'isInverted',
] as const;

function readFilter(r: RecipeReader, raw: unknown, at: string): RecipeFilter {
  const from = r.record(raw, at, ['hz', 'type']);
  const types = FILTER_TYPES.map(([type]) => type);
  return {
    hz: r.number(from.hz, `${at}.hz`, 'hz'),
    type: r.choice(from.type, `${at}.type`, types),
  };
}

function readLevel(r: RecipeReader, raw: unknown, at: string): RecipeLevel {
  const from = r.record(raw, at, ['db', 'fromHz', 'toHz']);
  const level = {
    db: r.number(from.db, `${at}.db`, 'levelDb'),
    fromHz: r.number(from.fromHz, `${at}.fromHz`, 'hz'),
    toHz: r.number(from.toHz, `${at}.toHz`, 'hz'),
  };
  if (level.fromHz >= level.toHz) r.problems.push(`“${at}.toHz” has to be above “${at}.fromHz”.`);
  return level;
}

/** Rows of numbers with rising frequencies. */
function readRows(
  r: RecipeReader,
  raw: unknown,
  at: string,
  limits: readonly Parameters<RecipeReader['number']>[2][],
  most: number,
  words: string,
): number[][] {
  const isTable =
    Array.isArray(raw) &&
    raw.length >= 2 &&
    raw.length <= most &&
    raw.every((row) => Array.isArray(row) && row.length === limits.length);
  if (!isTable) {
    r.problems.push(`“${at}” has to be a list of 2 to ${most} rows of ${words}.`);
    return [];
  }
  const rows = raw as unknown[][];
  const before = r.problems.length;
  const read = rows.map((row, i) =>
    // One wrong row is enough to know
    r.problems.length > before
      ? []
      : row.map((x, k) => r.number(x, `${at}[${i}][${k}]`, limits[k])),
  );
  if (r.problems.length === before && read.some((row, i) => i > 0 && row[0] <= read[i - 1][0])) {
    r.problems.push(`The frequencies of “${at}” have to rise.`);
  }
  return read;
}

function readPair(
  r: RecipeReader,
  raw: unknown,
  at: string,
  limit: 'angleDeg' | 'mouthCm',
  words: string,
): readonly [number, number] {
  if (Array.isArray(raw) && raw.length === 2) {
    return [r.number(raw[0], `${at}[0]`, limit), r.number(raw[1], `${at}[1]`, limit)];
  }
  r.problems.push(`“${at}” has to be two numbers, ${words}.`);
  return [90, 60];
}

function readWay(r: RecipeReader, raw: unknown, i: number): RecipeWay {
  const at = `ways[${i}]`;
  const from = r.record(raw, at, WAY_FIELDS);
  const { name = `Way ${i + 1}` } = r.text(from, 'name', `${at}.`);
  const sources = ['level', 'curve', 'driver'].filter((key) => from[key] !== undefined);
  if (sources.length !== 1 || (from.driver === undefined) !== (from.box === undefined)) {
    r.problems.push(
      `“${at}” needs one source of its sound: “level”, “curve”, or “driver” with “box”.`,
    );
  }
  const has = (key: (typeof WAY_FIELDS)[number]): boolean => from[key] !== undefined;
  const curve = has('curve')
    ? (readRows(
        r,
        from.curve,
        `${at}.curve`,
        ['hz', 'curveDb'],
        MAX_CURVE_POINTS,
        'frequency and level',
      ) as unknown as LevelCurve)
    : null;
  const curveProblem = curve && r.problems.length === 0 ? checkCurveLevel(curve) : null;
  if (curveProblem !== null) r.problems.push(`“${at}.curve”: ${curveProblem}`);
  if (has('isInverted') && typeof from.isInverted !== 'boolean') {
    r.problems.push(`“${at}.isInverted” has to be true or false.`);
  }
  if (has('eq') && !(Array.isArray(from.eq) && from.eq.length <= 20)) {
    r.problems.push(`“${at}.eq” has to be a list of up to 20 filters.`);
  }
  const eq = Array.isArray(from.eq) && from.eq.length <= 20 ? (from.eq as unknown[]) : [];
  return {
    name,
    ...r.text(from, 'model', `${at}.`),
    ...r.text(from, 'link', `${at}.`),
    ...r.optional(from, 'powerW', at, 'powerW'),
    ...r.optional(from, 'ohm', at, 'ohm'),
    ...(has('level') && { level: readLevel(r, from.level, `${at}.level`) }),
    ...(curve && { curve }),
    ...(has('driver') && { driver: readDriver(r, from.driver, `${at}.driver`) }),
    ...(has('box') && { box: readBox(r, from.box, `${at}.box`) }),
    ...(has('measuredIn') && {
      measuredIn: r.choice(from.measuredIn, `${at}.measuredIn`, ['wall', 'free'] as const),
    }),
    ...(has('anglesDeg') && {
      anglesDeg: readPair(r, from.anglesDeg, `${at}.anglesDeg`, 'angleDeg', 'across and up-down'),
    }),
    ...(has('anglesByHz') && {
      anglesByHz: readRows(
        r,
        from.anglesByHz,
        `${at}.anglesByHz`,
        ['hz', 'angleDeg', 'angleDeg'],
        40,
        'frequency and two angles',
      ) as unknown as RecipeWay['anglesByHz'],
    }),
    ...(has('mouthCm') && {
      mouthCm: readPair(r, from.mouthCm, `${at}.mouthCm`, 'mouthCm', 'width and height'),
    }),
    ...r.optional(from, 'heightCm', at, 'placeCm'),
    ...r.optional(from, 'leftCm', at, 'placeCm'),
    ...r.optional(from, 'depthCm', at, 'placeCm'),
    ...(has('highpass') && { highpass: readFilter(r, from.highpass, `${at}.highpass`) }),
    ...(has('lowpass') && { lowpass: readFilter(r, from.lowpass, `${at}.lowpass`) }),
    ...(eq.length > 0 && {
      eq: eq.map((band, k) => {
        const place = `${at}.eq[${k}]`;
        const fields = r.record(band, place, ['hz', 'q', 'db']);
        return {
          hz: r.number(fields.hz, `${place}.hz`, 'hz'),
          q: r.number(fields.q, `${place}.q`, 'eqQ'),
          db: r.number(fields.db, `${place}.db`, 'eqDb'),
        };
      }),
    }),
    ...r.optional(from, 'gainDb', at, 'gainDb'),
    ...r.optional(from, 'delayMs', at, 'delayMs'),
    ...(typeof from.isInverted === 'boolean' && { isInverted: from.isInverted }),
  };
}

/** Reads the fields that only a top has. */
export function readWays(
  r: RecipeReader,
  from: Record<string, unknown>,
): Pick<TopRecipe, 'ways' | 'anglesDeg'> {
  const angles = from.anglesDeg !== undefined && {
    anglesDeg: readPair(r, from.anglesDeg, 'anglesDeg', 'angleDeg', 'across and up-down'),
  };
  const raw = from.ways;
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > MAX_WAYS) {
    r.problems.push(`“ways” has to be a list of 2 to ${MAX_WAYS} ways, the lowest first.`);
    return { ways: [], ...angles };
  }
  const ways = (raw as unknown[]).map((way, i) => readWay(r, way, i));
  for (let i = 1; i < ways.length; i++) {
    const lower = ways[i - 1];
    const upper = ways[i];
    if (!lower.lowpass || !upper.highpass) {
      r.problems.push(
        `Between “ways[${i - 1}]” and “ways[${i}]” a crossover is missing: “lowpass” in the lower way and “highpass” in the upper one.`,
      );
    } else if (Math.abs(Math.log2(upper.highpass.hz / lower.lowpass.hz)) > 1.5) {
      r.problems.push(
        `The crossover between “ways[${i - 1}]” and “ways[${i}]” does not fit: ${lower.lowpass.hz} Hz below and ${upper.highpass.hz} Hz above.`,
      );
    }
  }
  ways.forEach(({ highpass, lowpass }, i) => {
    if (highpass && lowpass && highpass.hz >= lowpass.hz) {
      r.problems.push(`“ways[${i}].lowpass” has to be above its “highpass”.`);
    }
  });
  return { ways, ...angles };
}
