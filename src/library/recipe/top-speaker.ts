// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Loudspeaker out of the recipe of a top: every way with its level, phase, filter, place and angles, summed in every
 * direction. Data sheets print no phase, so each curve gets the one that it implies (minimum phase), and ways
 * without settings are levelled and lined up at their crossovers, as a careful owner would do.
 */

import { ISO_THIRD_OCTAVE_BANDS_HZ } from 'stagebus/acoustics';
import {
  DSP_REFERENCE_SAMPLE_RATE_HZ,
  designBiquad,
  designCrossoverSections,
  evaluateBiquadCascade,
  type ComplexSample,
} from 'stagebus/dsp';
import { createId, slugify } from 'stagebus/utils';
import type { DirectivityBalloon } from '../../physics/directivity-balloon.js';
import { settleMaxLevel } from '../max-level.js';
import type { SpeakerDefinition } from '../speaker-schema.js';
import { toBoxNetwork } from './box-recipe.js';
import { RECIPE_SOUND_SPEED, solveBox, type BoxResult } from './box-model.js';
import { MISSING_DRIVER_FIGURES, settleDriver } from './driver.js';
import { RecipeError } from './recipe-reader.js';
import { readLevelCurve } from './top-curve.js';
import { coverageDb, readHalfAngles, type HalfAngles } from './top-coverage.js';
import { isWallHeard, type RecipeFilter, type RecipeWay, type TopRecipe } from './top-recipe.js';

/** Voltage at which data sheets give their levels. */
const TEST_VOLTS = 2.83;
/** Peaks of the noise that drivers are rated with, against its effective value. */
const CREST = 2;
/** The calculation of a folded box leaves out its bends, which count above this. */
const SURE_BOX_HZ = 400;

/** Frequencies of the result: third octaves, and three more where horns end. */
export const TOP_GRID_HZ: readonly number[] = [
  ...new Set([...ISO_THIRD_OCTAVE_BANDS_HZ, 11200, 14125, 17783]),
].sort((a, b) => a - b);

/** Sound by frequency: level at 1 m in dB of sound, and phase. */
type Sound = (hz: number) => ComplexSample;

const multiply = (a: ComplexSample, b: ComplexSample): ComplexSample => ({
  re: a.re * b.re - a.im * b.im,
  im: a.re * b.im + a.im * b.re,
});
const polar = (db: number, rad: number): ComplexSample => {
  const mag = 10 ** (db / 20);
  return { re: mag * Math.cos(rad), im: mag * Math.sin(rad) };
};
const toDb = ({ re, im }: ComplexSample): number => 20 * Math.log10(Math.hypot(re, im) || 1e-9);
const mean = (values: readonly number[]): number =>
  values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
const roundTo = (value: number, step: number): number => Math.round(value / step) * step;

/** Steps per octave, and octaves to each side, for the phase that a level curve implies. */
const PHASE_STEPS = 24;
const PHASE_OCTAVES = 9;
/** Weight of the slope at each step away: ln coth |u / 2|, which has a peak without end but a finite area. */
const PHASE_WEIGHTS = Array.from({ length: PHASE_STEPS * PHASE_OCTAVES }, (_, i) => {
  const step = Math.LN2 / PHASE_STEPS;
  return i === 0 ? 1 + Math.log(2 / step) : Math.log(1 / Math.tanh((i + 0.5) * (step / 2)));
});

/** Phase that a level curve implies when nothing but the curve shapes the sound (Bode's relation). */
export function minimumPhaseRad(levelDb: (hz: number) => number, frequencyHz: number): number {
  const at = (i: number): number => levelDb(frequencyHz * 2 ** (i / PHASE_STEPS));
  let sum = 0;
  let [above, below] = [at(0), at(0)];
  PHASE_WEIGHTS.forEach((weight, i) => {
    const [nextAbove, nextBelow] = [at(i + 1), at(-i - 1)];
    sum += weight * (nextAbove - above + (below - nextBelow));
    [above, below] = [nextAbove, nextBelow];
  });
  return (sum * Math.LN10) / 20 / Math.PI;
}

/** Calculates each frequency once: the search for the delays asks for the same ones again and again. */
function remember(sound: Sound): Sound {
  const known = new Map<number, ComplexSample>();
  return (hz) => {
    const found = known.get(hz) ?? sound(hz);
    known.set(hz, found);
    return found;
  };
}

const crossover = (
  kind: 'highpass' | 'lowpass',
  filter: RecipeFilter | undefined,
): ReturnType<typeof designCrossoverSections> =>
  filter
    ? designCrossoverSections(
        kind,
        { topology: filter.type, frequencyHz: filter.hz },
        DSP_REFERENCE_SAMPLE_RATE_HZ,
      )
    : [];

/** What processor or passive filter do to one way, without its gain and delay. */
function filterOf({ highpass, lowpass, eq = [] }: Partial<RecipeWay>): Sound {
  const sections = [
    ...crossover('highpass', highpass),
    ...crossover('lowpass', lowpass),
    ...eq.map(({ hz, q, db }) => designBiquad('peaking', hz, q, db, DSP_REFERENCE_SAMPLE_RATE_HZ)),
  ];
  return (hz) => evaluateBiquadCascade(sections, hz, DSP_REFERENCE_SAMPLE_RATE_HZ);
}

/**
 * Step of a real box against a large wall: low down the sound spreads all round, 6 dB less on the axis; where the
 * front is wide against the wavelength, nothing is lost.
 */
function boxStep(widthCm: number, hz: number): ComplexSample {
  const middle = 115 / (widthCm / 100);
  const a = (hz * Math.SQRT2) / middle;
  const b = hz / (Math.SQRT2 * middle);
  // (1 + ja) / (1 + jb), halved: 0.5 low down, 1 high up
  const d = 2 * (1 + b * b);
  return { re: (1 + a * b) / d, im: (a - b) / d };
}

/** One way with its sound at 2.83 V in the box, before the filter. */
interface BareWay {
  readonly way: RecipeWay;
  readonly sound: Sound;
  /** Range in which its source says something. */
  readonly knownHz: readonly [number, number];
  /** Calculated box, for the travel of its cone. */
  readonly solve?: (hz: number) => BoxResult;
  readonly xmaxM?: number;
  /** Continuous noise that it takes, null when the recipe does not say. */
  readonly powerVolts: number | null;
  readonly notes: readonly string[];
  readonly warnings: readonly string[];
}

function toBareWay(way: RecipeWay, widthCm: number): BareWay {
  const { name, driver, box, curve, level } = way;
  const powerVolts = way.powerW && way.ohm ? Math.sqrt(way.powerW * way.ohm) : null;
  const inWall = (sound: Sound): Sound =>
    remember((hz) => multiply(sound(hz), boxStep(widthCm, hz)));
  if (driver && box) {
    const settled = settleDriver(driver);
    if (!settled) throw new RecipeError(`${name}: ${MISSING_DRIVER_FIGURES}`);
    const network = toBoxNetwork(box, settled.model);
    const solve = (hz: number): BoxResult => solveBox(network, hz, TEST_VOLTS);
    return {
      way,
      sound: inWall((hz) => {
        // The narrow peaks of a horn as a third octave of noise shows them
        const around = [-2, -1, 0, 1, 2].map((i) => solve(hz * 2 ** (i / 15)));
        const power = mean(around.map((r) => 10 ** (r.pressureDb / 10)));
        return polar(10 * Math.log10(power), around[2].phaseRad);
      }),
      knownHz: [10, SURE_BOX_HZ],
      solve,
      ...(driver.xmaxMm && { xmaxM: driver.xmaxMm * 1e-3 }),
      powerVolts: settled.powerVolts ?? powerVolts,
      notes: settled.notes.map((note) => `${name}: ${note}`),
      warnings: settled.warnings.map((warning) => `${name}: ${warning}`),
    };
  }
  const isWallGuessed = !way.measuredIn && isWallHeard(way.highpass?.hz);
  const bare: Sound = curve
    ? (hz) =>
        polar(
          readLevelCurve(curve, hz),
          minimumPhaseRad((f) => readLevelCurve(curve, f), hz),
        )
    : (
        (edges: Sound) => (hz: number) =>
          multiply(polar(level?.db ?? 0, 0), edges(hz))
      )(
        filterOf({
          highpass: { hz: level?.fromHz ?? 20, type: 'butterworth-12' },
          lowpass: { hz: level?.toHz ?? 20000, type: 'butterworth-12' },
        }),
      );
  return {
    way,
    sound: way.measuredIn === 'wall' || isWallGuessed ? inWall(bare) : remember(bare),
    knownHz: curve
      ? [curve[0][0], curve[curve.length - 1][0]]
      : [level?.fromHz ?? 20, level?.toHz ?? 20000],
    powerVolts,
    notes: isWallGuessed
      ? [
          `${name}: where its level was measured is not known, taken as in a large wall, as makers of drivers do. If it was in the open, the box plays up to 6 dB more low down.`,
        ]
      : [],
    warnings: [],
  };
}

/**
 * Delay in seconds against the neighbour, and polarity, that bring one way in step with it at their crossover. Half
 * an octave to each side counts, which tells the right cycle from the next. `polarities`: those to choose from.
 * `expectedSec`: what their depths alone ask for. The search starts there: a deep horn is many cycles late.
 */
export function lineUp(
  way: Sound,
  neighbour: Sound,
  crossoverHz: number,
  polarities: readonly boolean[] = [false, true],
  expectedSec = 0,
): { readonly delaySec: number; readonly isInverted: boolean } {
  const pairs = Array.from({ length: 13 }, (_, i) => {
    const hz = crossoverHz * 2 ** ((i - 6) / 12);
    const [a, b] = [way(hz), neighbour(hz)];
    // Product of one with the other turned back: its angle is what the delay has to undo
    return { hz, re: a.re * b.re + a.im * b.im, im: a.im * b.re - a.re * b.im };
  });
  const full = pairs.reduce((sum, { re, im }) => sum + Math.hypot(re, im), 0) || 1;
  let best = { score: -Infinity, delaySec: 0, isInverted: false };
  for (let i = -200; i <= 200; i++) {
    const delaySec = expectedSec + i / 100 / crossoverHz;
    const together = pairs.reduce((sum, { hz, re, im }) => {
      const turn = 2 * Math.PI * hz * delaySec;
      return sum + re * Math.cos(turn) + im * Math.sin(turn);
    }, 0);
    for (const isInverted of polarities) {
      // Of delays that are nearly as good, the nearest, and rather without a turned polarity
      const score =
        ((isInverted ? -1 : 1) * together) / full -
        0.05 * Math.abs(i / 100) -
        (isInverted ? 0.02 : 0);
      if (score > best.score) best = { score, delaySec, isInverted };
    }
  }
  return { delaySec: best.delaySec, isInverted: best.isInverted };
}

/** Time from the driver of a way to the front of the box, s. */
const lateness = ({ depthCm = 0 }: RecipeWay): number => depthCm / 100 / RECIPE_SOUND_SPEED;

/** Delay and polarity of a way. */
interface Setting {
  readonly delaySec: number;
  readonly isInverted: boolean;
}

/** Settings of all ways: as typed, and the ways without a delay lined up with their neighbour. */
function settleDelays(
  ways: readonly RecipeWay[],
  arrive: (way: number, hz: number) => ComplexSample,
): Setting[] {
  const settled = ways.map(({ delayMs, isInverted = false }): Setting | null =>
    delayMs === undefined ? null : { delaySec: delayMs / 1000, isInverted },
  );
  // The highest way with a delay leads; without any, the highest way of all
  const last = settled.map((one) => one !== null).lastIndexOf(true);
  const lead = last < 0 ? ways.length - 1 : last;
  settled[lead] ??= { delaySec: 0, isInverted: ways[lead].isInverted ?? false };
  const follow = (i: number, neighbour: number): void => {
    const known = settled[neighbour];
    if (settled[i] || !known) return;
    const lower = ways[Math.min(i, neighbour)].lowpass?.hz ?? 1000;
    const upper = ways[Math.max(i, neighbour)].highpass?.hz ?? lower;
    const { isInverted: typed } = ways[i];
    const step = lineUp(
      (hz) => arrive(i, hz),
      (hz) => arrive(neighbour, hz),
      Math.sqrt(lower * upper),
      typed === undefined ? undefined : [typed !== known.isInverted],
      lateness(ways[neighbour]) - lateness(ways[i]),
    );
    settled[i] = {
      delaySec: known.delaySec + step.delaySec,
      isInverted: step.isInverted !== known.isInverted,
    };
  };
  for (let i = lead - 1; i >= 0; i--) follow(i, i + 1);
  for (let i = lead + 1; i < ways.length; i++) follow(i, i - 1);
  return settled.map((one) => one ?? { delaySec: 0, isInverted: false });
}

/** One way as the sum takes it. */
export interface WaySound {
  /** Sound on its axis behind the filter, by frequency of the grid. */
  readonly onAxis: readonly ComplexSample[];
  readonly halfAnglesDeg: readonly HalfAngles[];
  /** Forward, left and up from the common reference, m. */
  readonly place: { readonly x: number; readonly y: number; readonly z: number };
}

const MERIDIANS = 36;
const POLARS = 37;

/** Sum of the ways in every direction, as a pattern with its level on the axis. */
export function joinWays(
  ways: readonly WaySound[],
  gridHz: readonly number[] = TOP_GRID_HZ,
): { readonly balloon: DirectivityBalloon; readonly onAxisDb: readonly number[] } {
  const size = gridHz.length * MERIDIANS * POLARS;
  const attenuationDb = new Float32Array(size);
  const offAxisPhaseRad = new Float32Array(size);
  const onAxisPhaseRad = new Float32Array(gridHz.length);
  const onAxisDb: number[] = [];
  // The angles are the same on all four sides: a quarter of the directions tells the others
  const quarter = MERIDIANS / 4;
  gridHz.forEach((hz, k) => {
    const wave = (2 * Math.PI * hz) / RECIPE_SOUND_SPEED;
    const fades = ways.map(({ halfAnglesDeg }) =>
      Float64Array.from(
        { length: (quarter + 1) * POLARS },
        (_, i) =>
          10 **
          (coverageDb(halfAnglesDeg[k], hz, Math.floor(i / POLARS) * 10, (i % POLARS) * 5) / 20),
      ),
    );
    const sumAt = (m: number, p: number): ComplexSample => {
      const b = (p * 5 * Math.PI) / 180;
      const g = (m * 10 * Math.PI) / 180;
      const side = m % (2 * quarter);
      const at = Math.min(side, 2 * quarter - side) * POLARS + p;
      let re = 0;
      let im = 0;
      ways.forEach(({ onAxis, place }, i) => {
        const ahead =
          place.x * Math.cos(b) +
          place.y * Math.sin(b) * Math.cos(g) +
          place.z * Math.sin(b) * Math.sin(g);
        const [cos, sin] = [
          Math.cos(wave * ahead) * fades[i][at],
          Math.sin(wave * ahead) * fades[i][at],
        ];
        re += onAxis[k].re * cos - onAxis[k].im * sin;
        im += onAxis[k].re * sin + onAxis[k].im * cos;
      });
      return { re, im };
    };
    const front = sumAt(0, 0);
    onAxisDb.push(toDb(front));
    onAxisPhaseRad[k] = roundTo(Math.atan2(front.im, front.re), 0.001);
    for (let m = 0; m < MERIDIANS; m++) {
      for (let p = 1; p < POLARS; p++) {
        const there = sumAt(m, p);
        const at = (k * MERIDIANS + m) * POLARS + p;
        attenuationDb[at] = roundTo(toDb(there) - onAxisDb[k], 0.01);
        const turn = Math.atan2(there.im, there.re) - onAxisPhaseRad[k];
        offAxisPhaseRad[at] = roundTo(turn - 2 * Math.PI * Math.round(turn / (2 * Math.PI)), 0.001);
      }
    }
  });
  return {
    onAxisDb,
    balloon: {
      frequenciesHz: Float32Array.from(gridHz),
      symmetry: 'none',
      polarAnglesDeg: Float32Array.from({ length: POLARS }, (_, p) => p * 5),
      meridianAnglesDeg: Float32Array.from({ length: MERIDIANS }, (_, m) => m * 10),
      onAxisMagDb: Float32Array.from(onAxisDb),
      onAxisPhaseRad,
      attenuationDb,
      offAxisPhaseRad,
    },
  };
}

/** Full angle to the points 6 dB down, across (0) or up and down (1), at one frequency of the grid. */
function measureAngle(balloon: DirectivityBalloon, index: 0 | 1, k: number): number {
  const side = (meridian: number): number => {
    const from = (k * MERIDIANS + meridian) * POLARS;
    const column = balloon.attenuationDb.slice(from, from + POLARS);
    const p = column.findIndex((db) => db <= -6);
    return p < 1 ? 180 : 5 * (p - 1 + (column[p - 1] + 6) / (column[p - 1] - column[p]));
  };
  const meridian = index * (MERIDIANS / 4);
  return Math.min(360, side(meridian) + side(meridian + MERIDIANS / 2));
}

/** Places of the third octaves in the grid. Pink noise has the same power in each of them. */
const THIRDS: readonly number[] = TOP_GRID_HZ.map((_, k) => k).filter((k) =>
  ISO_THIRD_OCTAVE_BANDS_HZ.includes(TOP_GRID_HZ[k]),
);

/** Range in which the box plays, down to 6 dB under its usual level, out of its curve. */
function findRange(onAxisDb: readonly number[]): readonly [number, number] {
  const thirds = THIRDS.map((k) => ({ hz: TOP_GRID_HZ[k], db: onAxisDb[k] }));
  const inner = thirds.filter(({ hz }) => hz >= 200 && hz <= 8000).map(({ db }) => db);
  const usual = [...inner].sort((a, b) => a - b)[inner.length >> 1];
  const middle = thirds.findIndex(({ hz }) => hz >= 1000);
  // One hole at a crossover does not end the range
  const walk = (step: 1 | -1): number => {
    let last = middle;
    for (let i = middle; i >= 0 && i < thirds.length && Math.abs(i - last) <= 1; i += step) {
      if (thirds[i].db >= usual - 6) last = i;
    }
    return Math.round(thirds[last].hz);
  };
  return [walk(-1), walk(1)];
}

/** What the recipe of a top gives. */
export interface TopResult {
  readonly speaker: SpeakerDefinition;
  /** The way that sets the loudest level, null when no way has a power. */
  readonly limitedBy: { readonly way: string; readonly by: 'power' | 'travel' } | null;
  /** Settings of the ways, as typed or as the app chose them. */
  readonly ways: readonly {
    readonly name: string;
    readonly gainDb: number;
    readonly delayMs: number;
    readonly isInverted: boolean;
    readonly onAxisDb: readonly number[];
  }[];
  /** Names of the ways whose delay, or level, the app chose. */
  readonly linedUp: readonly string[];
  readonly levelled: readonly string[];
  /** Level on the axis at 2.83 V and 1 m in free air, by `TOP_GRID_HZ`. */
  readonly onAxisDb: readonly number[];
  /** What the app took because the recipe does not say it. */
  readonly notes: readonly string[];
  readonly warnings: readonly string[];
}

/** What the app chose between the ways, in sentences. */
function describeSettings(
  { ways, linedUp, levelled }: Pick<TopResult, 'ways' | 'linedUp' | 'levelled'>,
  typed: readonly RecipeWay[],
): string[] {
  const all = (show: (way: TopResult['ways'][number]) => string): string =>
    ways.map((way) => `${way.name} ${show(way)}`).join('; ');
  const whose = (names: readonly string[]): string =>
    names.length === ways.length ? 'not given' : `not given for ${names.join(', ')}`;
  const unsure = typed
    .filter(({ delayMs, isInverted }) => delayMs !== undefined && isInverted === undefined)
    .map(({ name }) => name);
  return [
    ...(linedUp.length > 0
      ? [
          `Delays ${whose(linedUp)}: the app lined the ways up (${all(({ delayMs, isInverted }) => `${delayMs.toFixed(2)} ms${isInverted ? ', inverted' : ''}`)}). Set the same ones, or type yours: they decide the sound around the crossovers.`,
        ]
      : []),
    ...(levelled.length > 0
      ? [
          `Levels ${whose(levelled)}: the app matched them (${all(({ gainDb }) => `${gainDb.toFixed(1)} dB`)}).`,
        ]
      : []),
    ...(unsure.length > 0 ? [`Polarity not given for ${unsure.join(', ')}: taken as normal.`] : []),
  ];
}

/**
 * Coverage of a high way whose angles nobody gave. Its horn holds the sound together, not the size of the box: from
 * 2 kHz up, 28 tops of many makers differ from this by a factor of 1.2 to 1.4 in most cases (up and down at 2 kHz
 * 1.7), from the rule for the size by 1.5 to 4.8.
 */
const USUAL_HORN_DEG = [90, 60] as const;
/** From here up a way counts as one with a horn, unless its source is that of a cone. */
const HIGH_WAY_HZ = 1000;

const hasNoAngles = (way: RecipeWay): boolean => !way.anglesDeg && !way.anglesByHz;
const isHighWithoutAngles = (way: RecipeWay): boolean =>
  hasNoAngles(way) &&
  !way.driver &&
  way.measuredIn !== 'wall' &&
  (way.highpass?.hz ?? 0) >= HIGH_WAY_HZ;

/** Calculates the recipe of a top and makes a loudspeaker of it. */
export function calculateTop(recipe: TopRecipe): TopResult {
  const { sizeCm, ways, anglesDeg } = recipe;
  const bare = ways.map((way) => toBareWay(way, sizeCm.width));

  // Levels: the mean of each way in the middle of its range
  const levels = bare.map(({ way, sound }) => {
    const from = way.highpass?.hz ?? 100;
    const to = way.lowpass?.hz ?? 12500;
    const inner = TOP_GRID_HZ.filter((hz) => hz >= from * 1.12 && hz <= to / 1.12);
    return mean((inner.length > 0 ? inner : [Math.sqrt(from * to)]).map((hz) => toDb(sound(hz))));
  });
  // Ways without a setting meet those that have one, or else the quietest
  const set = levels.flatMap((db, i) => {
    const { gainDb } = ways[i];
    return gainDb === undefined ? [] : [db + gainDb];
  });
  const target = set.length > 0 ? mean(set) : Math.min(...levels);
  const tuned = bare.map((one, i) => {
    const gainDb = one.way.gainDb ?? roundTo(target - levels[i], 0.1);
    const filter = filterOf(one.way);
    const gain = remember((hz) => multiply(filter(hz), polar(gainDb, 0)));
    // As it arrives in front: behind the filter, and later by the depth of its horn
    const late = lateness(one.way);
    const arrive: Sound = (hz) =>
      multiply(multiply(one.sound(hz), gain(hz)), polar(0, -2 * Math.PI * hz * late));
    return { ...one, gainDb, gain, arrive };
  });

  const delays = settleDelays(ways, (i, hz) => tuned[i].arrive(hz));
  const earliest = Math.min(...delays.map(({ delaySec }) => delaySec));

  // The highest way is the common reference: its short waves notice a wrong place first
  const top = ways[ways.length - 1];
  const arePlacesKnown = !anglesDeg && ways.every(({ heightCm }) => heightCm !== undefined);
  const boxAngles = anglesDeg && {
    anglesDeg,
    mouthCm: [sizeCm.width, sizeCm.height] as const,
  };
  const sounds: WaySound[] = tuned.map(({ way, sound, gain }, i) => {
    const { delaySec, isInverted } = delays[i];
    const forward = ((top.depthCm ?? 0) - (way.depthCm ?? 0)) / 100;
    // Angles of the whole box hold what the depths do beside the axis: then they only delay
    const wait = delaySec - earliest - (boxAngles ? forward / RECIPE_SOUND_SPEED : 0);
    return {
      onAxis: TOP_GRID_HZ.map((hz) =>
        multiply(
          multiply(sound(hz), gain(hz)),
          polar(0, -2 * Math.PI * hz * wait + (isInverted ? Math.PI : 0)),
        ),
      ),
      halfAnglesDeg: TOP_GRID_HZ.map((hz) =>
        readHalfAngles(
          boxAngles ?? (isHighWithoutAngles(way) ? { ...way, anglesDeg: USUAL_HORN_DEG } : way),
          hz,
          sizeCm,
        ),
      ),
      place: {
        x: boxAngles ? 0 : forward,
        y: arePlacesKnown ? ((way.leftCm ?? 0) - (top.leftCm ?? 0)) / 100 : 0,
        z: arePlacesKnown ? ((way.heightCm ?? 0) - (top.heightCm ?? 0)) / 100 : 0,
      },
    };
  });
  const { balloon, onAxisDb } = joinWays(sounds);
  if (!onAxisDb.every(Number.isFinite)) {
    throw new RecipeError('These figures give no usable curve. Check them for typing mistakes.');
  }

  const [lowHz, highHz] = recipe.bandHz ?? findRange(onAxisDb);
  const inRange = THIRDS.filter(
    (k) => TOP_GRID_HZ[k] >= lowHz * 0.99 && TOP_GRID_HZ[k] <= highHz * 1.01,
  );
  const band = inRange.length > 0 ? inRange : THIRDS;
  const bandLevelDb = 10 * Math.log10(mean(band.map((k) => 10 ** (onAxisDb[k] / 10))));

  // Continuous pink noise in the range: what each way gets of it, and what it can take
  const limits = tuned.map(({ way, gain, powerVolts, solve, xmaxM }) => {
    const share = band.map((k) => {
      const { re, im } = gain(TOP_GRID_HZ[k]);
      return re * re + im * im;
    });
    const power = powerVolts === null ? Infinity : powerVolts / Math.sqrt(mean(share));
    const travels = band.map((k, i) =>
      solve ? share[i] * (solve(TOP_GRID_HZ[k]).excursionPeakM / Math.SQRT2 / TEST_VOLTS) ** 2 : 0,
    );
    const travel = solve && xmaxM ? xmaxM / CREST / Math.sqrt(mean(travels)) : Infinity;
    return {
      way: way.name,
      volts: Math.min(power, travel),
      by: travel < power ? ('travel' as const) : ('power' as const),
    };
  });
  const first = limits.reduce((a, b) => (b.volts < a.volts ? b : a));
  const isLimited = Number.isFinite(first.volts);
  const unrated = tuned.filter(({ powerVolts }) => powerVolts === null).map(({ way }) => way.name);
  const guess = settleMaxLevel(undefined, 'point-source', 'free', bandLevelDb);
  const maxLevelDb = isLimited
    ? Math.round((bandLevelDb + 20 * Math.log10(first.volts / TEST_VOLTS)) * 10) / 10
    : guess.db;

  const warnings = bare.flatMap(({ way, knownHz, warnings: own }) => {
    const from = way.highpass?.hz ?? lowHz;
    const to = way.lowpass?.hz ?? highHz;
    const [low, high] = knownHz;
    return [
      ...own,
      ...(from < low / 1.26
        ? [
            `${way.name}: used from ${Math.round(from)} Hz, but its figures begin at ${Math.round(low)} Hz. Below that its level is a guess.`,
          ]
        : []),
      ...(to > high * 1.26
        ? [
            way.box
              ? `${way.name}: above about ${high} Hz the bends of a horn and the breaking up of the cone count, and the calculation leaves them out.`
              : `${way.name}: used up to ${Math.round(to)} Hz, but its figures end at ${Math.round(high)} Hz. Above that its level is a guess.`,
          ]
        : []),
    ];
  });
  // Typed delays are shown as typed, unless another way would have to play before its sound arrives
  const isAnyTyped = ways.some(({ delayMs }) => delayMs !== undefined);
  const shownFrom = isAnyTyped ? Math.min(0, earliest) : earliest;
  const without = (key: 'delayMs' | 'gainDb'): string[] =>
    ways.filter((way) => way[key] === undefined).map(({ name }) => name);
  const [linedUp, levelled] = [without('delayMs'), without('gainDb')];
  const settings = ways.map(({ name }, i) => ({
    name,
    gainDb: tuned[i].gainDb,
    delayMs: roundTo((delays[i].delaySec - shownFrom) * 1000, 0.01),
    isInverted: delays[i].isInverted,
    onAxisDb: sounds[i].onAxis.map(toDb),
  }));
  const [usualAngles, sizedAngles] = [true, false].map((isHigh) =>
    ways
      .filter((way) => !anglesDeg && hasNoAngles(way) && isHighWithoutAngles(way) === isHigh)
      .map(({ name }) => name),
  );
  const notes = [
    ...bare.flatMap(({ notes }) => notes),
    ...describeSettings({ ways: settings, linedUp, levelled }, ways),
    ...(sizedAngles.length > 0
      ? [`Angles not given for ${sizedAngles.join(', ')}: estimated from the size.`]
      : []),
    ...(usualAngles.length > 0
      ? [
          `Angles not given for ${usualAngles.join(', ')}: ${USUAL_HORN_DEG.join(' by ')} degrees taken, as many tops have, and more where the opening is small. Type those of its data sheet: they decide who hears the highs.`,
        ]
      : []),
    ...(anglesDeg || arePlacesKnown
      ? []
      : [
          'Heights of the openings not given: all ways play from one point. The holes above and below the axis around the crossovers are missing.',
        ]),
    ...(recipe.bandHz ? [] : ['Range not given: read off the curve.']),
    ...(isLimited && unrated.length > 0
      ? [
          `Power or impedance not given for ${unrated.join(', ')}: not counted, so the real level can be lower.`,
        ]
      : []),
  ];
  const importNotes = [
    ...(recipe.assumed ?? []),
    ...notes,
    isLimited
      ? `Loudest level: set by the ${first.by === 'travel' ? 'travel of the cone' : 'power'} of ${first.way}.`
      : 'Loudest level: a cautious guess. With power and impedance of each way the app works it out.',
    ...warnings,
  ];
  const nominal = (index: 0 | 1): number =>
    Math.round(
      Math.cbrt(
        [2000, 4000, 8000].reduce(
          (all, hz) => all * measureAngle(balloon, index, TOP_GRID_HZ.indexOf(hz)),
          1,
        ),
      ),
    );
  const isEstimated = ways.some(({ level }) => level !== undefined);
  const speaker: SpeakerDefinition = {
    id: createId(`plan-${slugify(recipe.name, 'speaker')}`),
    name: recipe.name,
    manufacturer: recipe.maker ?? 'Own box',
    category: 'point-source',
    origin: 'spec-builder',
    description: `Calculated from its parts: ${ways.map(({ name, model, driver }) => `${name} ${model ?? driver?.model ?? ''}`.trim()).join(', ')}.`,
    importNotes,
    dataSources: {
      response: isEstimated
        ? 'estimated'
        : ways.some(({ curve }) => curve)
          ? 'datasheet'
          : 'simulated',
      coverage: usualAngles.length + sizedAngles.length > 0 ? 'estimated' : 'datasheet',
      maxLevel: isLimited && unrated.length === 0 ? 'simulated' : 'estimated',
    },
    dimensionsMeters: {
      width: sizeCm.width / 100,
      height: sizeCm.height / 100,
      depth: sizeCm.depth / 100,
    },
    acousticCenterOffset: { x: 0, y: 0, z: 0 },
    soundOffsetM: {
      x: (sizeCm.depth / 2 - (top.depthCm ?? 0)) / 100,
      y: arePlacesKnown ? (top.leftCm ?? 0) / 100 : 0,
      z: arePlacesKnown ? ((top.heightCm ?? 0) - sizeCm.height / 2) / 100 : 0,
    },
    nominalDispersionDeg: anglesDeg
      ? { horizontal: anglesDeg[0], vertical: anglesDeg[1] }
      : { horizontal: nominal(0), vertical: nominal(1) },
    passbandHz: { low3dB: lowHz, high3dB: highHz },
    sensitivity1W1mDbSpl: Math.round(bandLevelDb * 10) / 10,
    maxContinuousSpl1mDb: maxLevelDb,
    balloon: {
      ...balloon,
      onAxisMagDb: Float32Array.from(onAxisDb, (db) => roundTo(db - bandLevelDb, 0.001)),
    },
    recipe,
  };
  return {
    speaker,
    limitedBy: isLimited ? { way: first.way, by: first.by } : null,
    ways: settings,
    linedUp,
    levelled,
    onAxisDb,
    notes,
    warnings,
  };
}
