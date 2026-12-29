// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Loudspeaker out of one response curve and what its owner knows about the box. What nobody told is a
 * typical value, and labelled as such.
 */

import { interpolateFrdCurveLogFreq } from 'stagebus/acoustics';
import { createId, slugify } from 'stagebus/utils';
import {
  synthesizeParametricBalloon,
  type DirectivityBalloon,
} from '../../physics/directivity-balloon.js';
import {
  FLOOR_GAIN_DB,
  isSoundLevel,
  settleMaxLevel,
  type MaxLevelFacts,
  type SpeakerPlace,
} from '../max-level.js';
import type {
  CabinetDimensionsMeters,
  SpeakerCategory,
  SpeakerDefinition,
} from '../speaker-schema.js';
import { readCurveText, type CurveText } from './curve-text.js';

/** How a curve came about. */
export type CurveOrigin = 'measured' | 'simulated' | 'datasheet';

/** What the owner of a curve knows about the box. All but the name can be left out. */
export interface FrdImportOptions {
  readonly name: string;
  readonly manufacturer?: string;
  readonly category?: SpeakerCategory;
  readonly origin?: CurveOrigin;
  readonly place?: SpeakerPlace;
  /** Range that the box is used in. */
  readonly lowHz?: number;
  readonly highHz?: number;
  readonly dimensionsMeters?: CabinetDimensionsMeters;
  readonly horizontalDispersionDeg?: number;
  readonly verticalDispersionDeg?: number;
  readonly maxLevel?: MaxLevelFacts;
}

/** Sizes of a common 12" top and of an 18" subwoofer. */
const TYPICAL_SIZE: Readonly<Record<SpeakerCategory, CabinetDimensionsMeters>> = {
  'point-source': { width: 0.36, height: 0.6, depth: 0.35 },
  subwoofer: { width: 0.56, height: 0.62, depth: 0.66 },
};

/** Six points per octave from 16 Hz to 20 kHz: the resonances of a horn stay visible. */
const GRID_HZ = Array.from({ length: 63 }, (_, i) => 16 * 2 ** (i / 6));
/** Beside a curve that ends, the level falls that much per octave: a crossover is there in real use. */
const FALL_DB_PER_OCTAVE = 24;
/** Subwoofers are used below it, even when their curve goes on. */
const SUB_TOP_HZ = 200;

const meanPowerDb = (levelsDb: readonly number[]): number =>
  10 * Math.log10(levelsDb.reduce((sum, db) => sum + 10 ** (db / 10), 0) / levelsDb.length);

/** Level of the curve around a frequency, over a sixth of an octave; falling beside its ends. */
function readLevelDb({ curve }: Pick<CurveText, 'curve'>, hz: number): number {
  const first = curve.frequenciesHz[0];
  const last = curve.frequenciesHz[curve.frequenciesHz.length - 1];
  const inside = Math.min(last, Math.max(first, hz));
  const around = [-2, -1, 0, 1, 2].map(
    (i) => interpolateFrdCurveLogFreq(curve, inside * 2 ** (i / 30)).magDb,
  );
  return meanPowerDb(around) - FALL_DB_PER_OCTAVE * Math.abs(Math.log2(hz / inside));
}

/** What the file alone tells: a first answer to the questions of the form. */
export interface CurveFacts {
  readonly category: SpeakerCategory;
  readonly origin?: CurveOrigin;
  readonly lowHz: number;
  readonly highHz: number;
}

/** Frequencies as people write them: 38, 125, 1600. */
const roundHz = (hz: number): number => {
  const step = hz < 100 ? 1 : hz < 1000 ? 5 : 100;
  return Math.round(hz / step) * step;
};

/** Kind of box and range, read off a curve. */
export function inspectCurve(read: CurveText): CurveFacts {
  const levels = GRID_HZ.map((hz) => readLevelDb(read, hz));
  // Two octaves in a row, so that a single peak does not set the measure
  const width = 13;
  const windows = levels
    .slice(0, levels.length - width + 1)
    .map((_, i) => meanPowerDb(levels.slice(i, i + width)));
  const loudest = windows.indexOf(Math.max(...windows));
  const floorDb = windows[loudest] - 6;
  // From the highest point of those two octaves: their middle can lie in a hole
  const inside = levels.slice(loudest, loudest + width);
  const top = loudest + inside.indexOf(Math.max(...inside));
  // A hole of up to a third of an octave does not end the range
  const isHeard = (i: number): boolean => levels[i] >= floorDb;
  const end = levels.length - 1;
  let low = top;
  for (let i = top; i >= 0 && low - i <= 3; i--) if (isHeard(i)) low = i;
  let high = top;
  for (let i = top; i <= end && i - high <= 3; i++) if (isHeard(i)) high = i;
  const highs = GRID_HZ.flatMap((hz, i) => (hz >= 2000 && hz <= 8000 ? [levels[i]] : []));
  const category = meanPowerDb(highs) < floorDb - 4 ? 'subwoofer' : 'point-source';
  return {
    category,
    ...(read.isHornresp && { origin: 'simulated' }),
    lowHz: roundHz(GRID_HZ[low]),
    highHz: roundHz(Math.min(GRID_HZ[high], category === 'subwoofer' ? SUB_TOP_HZ : 20000)),
  };
}

/** Where a box most likely stood when nobody tells: simulations and subwoofers count the floor. */
export const guessPlace = (
  category: SpeakerCategory,
  origin: CurveOrigin | undefined,
): SpeakerPlace => (category === 'subwoofer' || origin === 'simulated' ? 'floor' : 'free');

/**
 * What the floor or wall adds on the axis, in decibels, and turns, in radians. All of it to a subwoofer,
 * and to a box measured on the ground. A front in a wall gets it only where it is narrow against the wave.
 */
function floorStep(
  hz: number,
  category: SpeakerCategory,
  origin: CurveOrigin | undefined,
  widthM: number,
): { readonly db: number; readonly rad: number } {
  if (category === 'subwoofer' || origin === 'measured') return { db: FLOOR_GAIN_DB, rad: 0 };
  const middleHz = 115 / widthM;
  const a = (hz * Math.SQRT2) / middleHz;
  const b = hz / (Math.SQRT2 * middleHz);
  return {
    db: FLOOR_GAIN_DB - 10 * Math.log10((1 + a * a) / (1 + b * b)),
    rad: Math.atan(b) - Math.atan(a),
  };
}

/** Builds a loudspeaker from the text of a curve. */
export function buildSpeakerFromFrdText(
  text: string,
  options: FrdImportOptions,
): SpeakerDefinition {
  return buildSpeakerFromCurve(readCurveText(text), options);
}

/** Builds a loudspeaker from a curve that has been read. */
export function buildSpeakerFromCurve(
  read: CurveText,
  options: FrdImportOptions,
): SpeakerDefinition {
  const facts = inspectCurve(read);
  const category = options.category ?? facts.category;
  const isSub = category === 'subwoofer';
  const origin = options.origin ?? facts.origin;
  const place = options.place ?? guessPlace(category, origin);
  const lowHz = options.lowHz ?? facts.lowHz;
  const statedHighHz =
    options.highHz ?? (isSub ? Math.min(SUB_TOP_HZ, facts.highHz) : facts.highHz);
  const highHz = Math.max(lowHz * 1.25, statedHighHz);
  const size = options.dimensionsMeters ?? TYPICAL_SIZE[category];
  const horizontal = isSub ? 360 : (options.horizontalDispersionDeg ?? 90);
  const vertical = isSub ? 360 : (options.verticalDispersionDeg ?? 60);

  const base = synthesizeParametricBalloon({
    category,
    horizontalDispersionDeg: horizontal,
    verticalDispersionDeg: vertical,
    cabinetWidthM: size.width,
    cabinetHeightM: size.height,
    lowCutHz: lowHz,
    highCutHz: highHz,
    frequenciesHz: GRID_HZ,
  });

  const steps = GRID_HZ.map((hz) =>
    place === 'floor' ? floorStep(hz, category, origin, size.width) : { db: 0, rad: 0 },
  );
  const levels = GRID_HZ.map((hz, k) => readLevelDb(read, hz) - steps[k].db);
  // The loudest level is that of pink noise in the range: its mean is the measure of the curve
  const used = levels.filter((_, k) => GRID_HZ[k] >= lowHz * 0.99 && GRID_HZ[k] <= highHz * 1.01);
  const bandLevelDb = meanPowerDb(used.length > 0 ? used : levels);
  const balloon: DirectivityBalloon = {
    ...base,
    onAxisMagDb: Float32Array.from(levels, (db) => db - bandLevelDb),
    onAxisPhaseRad: read.hasPhase
      ? Float32Array.from(
          GRID_HZ,
          (hz, k) => interpolateFrdCurveLogFreq(read.curve, hz).phaseRad - steps[k].rad,
        )
      : base.onAxisPhaseRad,
  };

  const testLevelDb = isSoundLevel(bandLevelDb) ? bandLevelDb : null;
  // A measured curve can stand at any level: only the word of its owner makes it one at 2.83 V
  const isTestLevelSure = origin === 'simulated' || options.maxLevel?.from === 'power';
  const maxLevel = settleMaxLevel(
    options.maxLevel,
    category,
    place,
    isTestLevelSure ? testLevelDb : null,
  );
  const isCoverageKnown =
    options.horizontalDispersionDeg !== undefined && options.verticalDispersionDeg !== undefined;
  const countsFloor = isSub ? maxLevel.source !== 'estimated' || isTestLevelSure : true;
  const notes = [
    ...(options.dimensionsMeters ? [] : ['Size not given: a typical one is used.']),
    ...(options.place === undefined && countsFloor
      ? [
          place === 'floor'
            ? 'Where the box stood is not known: taken as on the floor. If it stood free, it is up to 6 dB louder.'
            : 'Where the box stood is not known: taken as free of the floor.',
        ]
      : []),
    ...(read.hasPhase
      ? []
      : [
          'No phase in the file: a typical one is used. Check delays to other loudspeakers by ear or measurement.',
        ]),
    ...maxLevel.notes,
  ];

  return {
    id: createId(`frd-${slugify(options.name, 'speaker')}`),
    name: options.name,
    manufacturer: options.manufacturer ?? 'Own curve',
    category,
    origin: 'frd',
    description: 'Made from a response curve',
    ...(notes.length > 0 && { importNotes: notes }),
    dataSources: {
      ...(origin && { response: origin }),
      coverage: isCoverageKnown && !isSub ? 'datasheet' : 'estimated',
      maxLevel: maxLevel.source,
    },
    dimensionsMeters: size,
    acousticCenterOffset: { x: 0, y: 0, z: 0 },
    nominalDispersionDeg: { horizontal, vertical },
    passbandHz: { low3dB: lowHz, high3dB: highHz },
    sensitivity1W1mDbSpl: testLevelDb === null ? 98 : Math.round(testLevelDb * 10) / 10,
    maxContinuousSpl1mDb: maxLevel.db,
    balloon,
  };
}
