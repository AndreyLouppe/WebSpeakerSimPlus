// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Speaker recipe (`wss-recipe-v1`): a short, readable description of a loudspeaker as its plan and
 * its driver's data sheet give it, and the calculation that turns it into a `SpeakerDefinition`.
 *
 * Proof of concept: subwoofers only, with the simple pattern the app already has for them.
 */

import { slugify } from 'stagebus/utils';
import { synthesizeParametricBalloon } from '../../physics/directivity-balloon.js';
import type { SpeakerDefinition } from '../speaker-schema.js';
import {
  type BoxNetwork,
  type BoxResult,
  type DriverModel,
  type DuctPart,
  RECIPE_AIR_DENSITY,
  RECIPE_SOUND_SPEED,
  solveBox,
} from './box-model.js';

/** Name of the format, first line of every recipe. */
export const RECIPE_FORMAT = 'wss-recipe-v1';

/** Driver as its data sheet lists it: either the mechanical figures or the resonance figures. */
export interface RecipeDriver {
  readonly model: string;
  readonly source?: string;
  readonly ohm: number;
  readonly powerW: number;
  readonly xmaxMm: number;
  readonly sdCm2: number;
  readonly reOhm: number;
  readonly leMh: number;
  readonly mechanical?: {
    readonly blTm: number;
    readonly cmsMmPerN: number;
    readonly mmdG: number;
    readonly rmsKgPerS: number;
  };
  readonly resonance?: {
    readonly fsHz: number;
    readonly qes: number;
    readonly qms: number;
    readonly vasL: number;
  };
}

/** Horn path from its closed or driven end to the mouth: one more area than lengths. */
export interface RecipePath {
  readonly areasCm2: readonly number[];
  readonly lengthsCm: readonly number[];
  readonly shape?: DuctPart['shape'];
}

/** Port that connects a box volume to the outside. */
export interface RecipePort {
  readonly areaCm2: number;
  readonly lengthCm: number;
}

/** Air between the cone and the horn. */
export interface RecipeChamber {
  readonly volumeL: number;
  readonly areaCm2: number;
}

/** The box itself, by type. */
export type RecipeBox =
  | { readonly type: 'closed'; readonly volumeL: number }
  | { readonly type: 'reflex'; readonly volumeL: number; readonly port: RecipePort }
  | {
      readonly type: 'front-horn';
      readonly rearVolumeL: number;
      readonly rearPort?: RecipePort;
      readonly chamber?: RecipeChamber;
      readonly path: RecipePath;
    }
  | {
      readonly type: 'tapped-horn';
      readonly path: RecipePath;
      readonly chamber: RecipeChamber;
      /** Places along the path, counted from 0, where the two sides of the cone open into it. */
      readonly taps: readonly [number, number];
    };

/** A whole recipe. */
export interface SpeakerRecipe {
  readonly format: typeof RECIPE_FORMAT;
  readonly name: string;
  readonly manufacturer?: string;
  readonly links?: readonly string[];
  /** Range the box is meant to be used in. */
  readonly bandHz: readonly [number, number];
  readonly sizeCm: { readonly width: number; readonly height: number; readonly depth: number };
  readonly driver: RecipeDriver;
  readonly box: RecipeBox;
  /** What the plan or data sheet did not say, in sentences. */
  readonly assumed?: readonly string[];
}

/** Result of a recipe: the speaker, and the figures behind it. */
export interface RecipeResult {
  readonly speaker: SpeakerDefinition;
  /** At 2.83 V, with the box on the ground. */
  readonly curve: readonly BoxResult[];
  readonly bandLevelDb: number;
  readonly powerLimitV: number;
  readonly travelLimitV: number;
  readonly travelLimitHz: number;
}

const TEST_VOLTS = 2.83;
/** What the ground adds in the published figures, and the app adds by itself. */
const GROUND_GAIN_DB = 20 * Math.log10(2);
/** Above this the horn is no longer narrow against the wavelength, and the model no longer holds. */
const MODEL_TOP_HZ = 500;

function toDriverModel(driver: RecipeDriver): DriverModel {
  const sd = driver.sdCm2 * 1e-4;
  const common = { sd, re: driver.reOhm, le: driver.leMh * 1e-3 };
  if (driver.mechanical) {
    const { blTm, cmsMmPerN, mmdG, rmsKgPerS } = driver.mechanical;
    return { ...common, bl: blTm, cms: cmsMmPerN * 1e-3, mmd: mmdG * 1e-3, rms: rmsKgPerS };
  }
  if (!driver.resonance) throw new Error('The recipe has no driver figures.');
  const { fsHz, qes, qms, vasL } = driver.resonance;
  const ws = 2 * Math.PI * fsHz;
  const cms = (vasL * 1e-3) / (RECIPE_AIR_DENSITY * RECIPE_SOUND_SPEED ** 2 * sd ** 2);
  const mms = 1 / (ws ** 2 * cms);
  const airMass = (16 / 3) * RECIPE_AIR_DENSITY * Math.sqrt(sd / Math.PI) ** 3;
  return {
    ...common,
    cms,
    mmd: mms - airMass,
    rms: (ws * mms) / qms,
    bl: Math.sqrt((ws * mms * driver.reOhm) / qes),
  };
}

function toDucts(path: RecipePath): DuctPart[] {
  if (path.areasCm2.length !== path.lengthsCm.length + 1) {
    throw new Error('A horn path needs one more area than lengths.');
  }
  return path.lengthsCm.map((lengthCm, i) => ({
    from: `path${i}`,
    to: `path${i + 1}`,
    areaFrom: path.areasCm2[i] * 1e-4,
    areaTo: path.areasCm2[i + 1] * 1e-4,
    length: lengthCm * 1e-2,
    shape: path.shape ?? 'parabolic',
  }));
}

const toStraight = (from: string, to: string, areaCm2: number, lengthCm: number): DuctPart => ({
  from,
  to,
  areaFrom: areaCm2 * 1e-4,
  areaTo: areaCm2 * 1e-4,
  length: lengthCm * 1e-2,
  shape: 'parabolic',
});
/** Vent from a chamber to the outside: at its inner end, some air of the chamber moves along. */
const toVent = ({ areaCm2, lengthCm }: RecipePort): DuctPart =>
  toStraight('rear', 'port', areaCm2, lengthCm + 0.61 * Math.sqrt(areaCm2 / Math.PI));

/** Joins the parts of a recipe into the network that the solver takes. */
export function toBoxNetwork({ driver, box }: Pick<SpeakerRecipe, 'driver' | 'box'>): BoxNetwork {
  const model = toDriverModel(driver);
  const outside = { at: 'cone', area: model.sd };
  const base = { driver: model, coneFront: 'cone', coneRear: 'rear', volumes: [], ducts: [] };
  if (box.type === 'closed') {
    return { ...base, volumes: [{ at: 'rear', volume: box.volumeL * 1e-3 }], mouths: [outside] };
  }
  if (box.type === 'reflex') {
    return {
      ...base,
      volumes: [{ at: 'rear', volume: box.volumeL * 1e-3 }],
      ducts: [toVent(box.port)],
      mouths: [outside, { at: 'port', area: box.port.areaCm2 * 1e-4 }],
    };
  }
  const last = box.path.areasCm2.length - 1;
  const mouth = { at: `path${last}`, area: box.path.areasCm2[last] * 1e-4 };
  const ducts = toDucts(box.path);
  const entry = box.type === 'tapped-horn' ? `path${box.taps[0]}` : 'path0';
  const hasChamber = Boolean(box.chamber && box.chamber.volumeL > 0);
  const coneFront = hasChamber && box.type === 'tapped-horn' ? 'cone' : entry;
  if (box.chamber && hasChamber && box.type === 'tapped-horn') {
    const { volumeL, areaCm2 } = box.chamber;
    ducts.push(toStraight('cone', entry, areaCm2, (volumeL * 1e3) / areaCm2));
  }
  if (box.type === 'tapped-horn') {
    return { ...base, ducts, coneFront, coneRear: `path${box.taps[1]}`, mouths: [mouth] };
  }
  if (box.rearPort) {
    ducts.push(toVent(box.rearPort));
  }
  return {
    ...base,
    ducts,
    coneFront,
    volumes: [
      { at: 'rear', volume: box.rearVolumeL * 1e-3 },
      ...(box.chamber ? [{ at: entry, volume: box.chamber.volumeL * 1e-3 }] : []),
    ],
    mouths: [mouth, ...(box.rearPort ? [{ at: 'port', area: box.rearPort.areaCm2 * 1e-4 }] : [])],
  };
}

const mean = (values: readonly number[]): number =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

/** Calculates a recipe and makes a loudspeaker of it that the app can place. */
export function buildSpeakerFromRecipe(recipe: SpeakerRecipe): RecipeResult {
  if (recipe.format !== RECIPE_FORMAT) throw new Error('This file is not a speaker recipe.');
  const network = toBoxNetwork(recipe);
  const curve: BoxResult[] = [];
  for (let i = 0; ; i++) {
    const f = 16 * 2 ** (i / 12);
    if (f > MODEL_TOP_HZ) break;
    curve.push(solveBox(network, f, TEST_VOLTS));
  }
  if (!curve.every((r) => Number.isFinite(r.pressureDb) && Number.isFinite(r.excursionPeakM))) {
    throw new Error('The recipe gives no usable curve: check its sizes and its driver figures.');
  }
  const [low, high] = recipe.bandHz;
  const band = curve.filter((r) => r.frequencyHz >= low && r.frequencyHz <= high);
  const bandLevelDb = mean(band.map((r) => r.pressureDb));

  const { powerW, ohm, xmaxMm } = recipe.driver;
  const powerLimitV = Math.sqrt(powerW * ohm);
  const widest = band.reduce((a, b) => (b.excursionPeakM > a.excursionPeakM ? b : a));
  const travelLimitV = (TEST_VOLTS * xmaxMm * 1e-3) / widest.excursionPeakM;
  const maxLevelDb =
    bandLevelDb -
    GROUND_GAIN_DB +
    20 * Math.log10(Math.min(powerLimitV, travelLimitV) / TEST_VOLTS);

  // Above the model a steady fall of 24 dB per octave stands in: a crossover is there in real use
  const above = [630, 800, 1000, 1600, 2500, 5000, 10000, 20000];
  const topDb = mean(curve.slice(-12).map((r) => r.pressureDb));
  const frequenciesHz = [...curve.map((r) => r.frequencyHz), ...above];
  const onAxisDb = [
    ...curve.map((r) => r.pressureDb),
    ...above.map((f) => topDb - 24 * Math.log2(f / MODEL_TOP_HZ)),
  ];
  const lastPhase = curve[curve.length - 1].phaseRad;

  const { width, height, depth } = recipe.sizeCm;
  const base = synthesizeParametricBalloon({
    category: 'subwoofer',
    horizontalDispersionDeg: 360,
    verticalDispersionDeg: 360,
    cabinetWidthM: width / 100,
    cabinetHeightM: height / 100,
    lowCutHz: low,
    highCutHz: high,
    frequenciesHz,
  });
  const speaker: SpeakerDefinition = {
    id: `recipe-${slugify(recipe.name, 'speaker')}`,
    name: recipe.name,
    manufacturer: recipe.manufacturer ?? 'DIY',
    category: 'subwoofer',
    origin: 'spec-builder',
    description: `Calculated from a recipe: ${recipe.box.type}, driver ${recipe.driver.model}. Not measured.`,
    importNotes: recipe.assumed,
    dimensionsMeters: { width: width / 100, height: height / 100, depth: depth / 100 },
    acousticCenterOffset: { x: 0, y: 0, z: 0 },
    soundOffsetM: { x: depth / 200, y: 0, z: 0 },
    nominalDispersionDeg: { horizontal: 360, vertical: 360 },
    passbandHz: { low3dB: low, high3dB: high },
    sensitivity1W1mDbSpl:
      Math.round(
        (bandLevelDb - GROUND_GAIN_DB + 20 * Math.log10(Math.sqrt(ohm) / TEST_VOLTS)) * 10,
      ) / 10,
    maxContinuousSpl1mDb: Math.round(maxLevelDb * 10) / 10,
    balloon: {
      ...base,
      onAxisMagDb: Float32Array.from(onAxisDb, (db) => db - bandLevelDb),
      onAxisPhaseRad: Float32Array.from([
        ...curve.map((r) => r.phaseRad),
        ...above.map(() => lastPhase),
      ]),
    },
  };
  return {
    speaker,
    curve,
    bandLevelDb,
    powerLimitV,
    travelLimitV,
    travelLimitHz: widest.frequencyHz,
  };
}
