// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Driver of a recipe: from the figures that data sheets print to those that the calculation takes. */

import { RECIPE_AIR_DENSITY, RECIPE_SOUND_SPEED, type DriverModel } from './box-model.js';

/** Driver as its data sheet lists it. All figures are those of one driver. */
export interface RecipeDriver {
  readonly model?: string;
  readonly link?: string;
  /** Drivers in the box, 1 when absent. */
  readonly count?: number;
  /** `parallel` when absent. */
  readonly wiring?: 'parallel' | 'series';
  /** Nominal impedance. */
  readonly ohm?: number;
  /** Continuous power, `AES` or `RMS` on the sheet. */
  readonly powerW?: number;
  readonly xmaxMm?: number;
  readonly sdCm2: number;
  readonly reOhm: number;
  readonly leMh?: number;
  readonly fsHz?: number;
  readonly blTm?: number;
  /** Moving mass with the air that moves along, as data sheets give it. */
  readonly mmsG?: number;
  /** Moving mass without that air, as Hornresp wants it. */
  readonly mmdG?: number;
  readonly cmsMmPerN?: number;
  readonly rmsKgPerS?: number;
  readonly qes?: number;
  readonly qms?: number;
  readonly qts?: number;
  readonly vasL?: number;
}

/** Names of the figures as data sheets print them. */
export const DRIVER_FIGURES = {
  fsHz: 'Fs',
  blTm: 'Bl',
  mmsG: 'Mms',
  mmdG: 'Mmd',
  cmsMmPerN: 'Cms',
  rmsKgPerS: 'Rms',
  qes: 'Qes',
  qms: 'Qms',
  qts: 'Qts',
  vasL: 'Vas',
} as const;

/** All drivers of a box as one, and what to say about their figures. */
export interface SettledDriver {
  readonly model: DriverModel;
  /** Voltage at which the drivers take their power together, null when the sheet does not say. */
  readonly powerVolts: number | null;
  /** What was taken because the sheet does not say it. */
  readonly notes: readonly string[];
  /** Figures that do not fit together. */
  readonly warnings: readonly string[];
}

/** What has to be typed before anything can be calculated. */
export const MISSING_DRIVER_FIGURES =
  'The driver needs Fs, and either Bl with Mms, or Qes with Vas. They are on its data sheet.';

/** Figures of a sheet are rounded and measured on different days: only more than that is a mistake. */
const CONTRADICTION = 0.15;
/** Losses of a usual driver, for a sheet without Qms: they hardly matter beside those of the motor. */
const USUAL_QMS = 7;

/** Mass of the air that moves with a cone in free air, kg. */
const airMass = (sd: number): number =>
  (16 / 3) * RECIPE_AIR_DENSITY * Math.sqrt(sd / Math.PI) ** 3;

/** Moving mass of real cones for each cm², from small midranges to 21 inches, with room on both sides, g. */
const USUAL_MASS_G_PER_CM2 = [0.03, 1] as const;

/** Said when the moving mass cannot be right. */
export const MASS_TOO_SMALL =
  'Mms: too small for this Sd. It is in grams, about 200 for a driver of 18 inches';

/** Whether the mass that was typed is not even that of the air on the cone: most often kg for g. */
export const isMassTooSmall = ({ mmsG, sdCm2 }: RecipeDriver): boolean =>
  mmsG !== undefined && mmsG * 1e-3 <= airMass(sdCm2 * 1e-4);

/** Works out the figures of one driver, null when the sheet leaves too much open. */
function settleOne(d: RecipeDriver): Omit<SettledDriver, 'powerVolts'> | null {
  const notes: string[] = [];
  const warnings: string[] = [];
  const sd = d.sdCm2 * 1e-4;
  const air = airMass(sd);
  const springFromVas =
    d.vasL && (d.vasL * 1e-3) / (RECIPE_AIR_DENSITY * RECIPE_SOUND_SPEED ** 2 * sd ** 2);
  const spring = d.cmsMmPerN ? d.cmsMmPerN * 1e-3 : undefined;
  const ws = d.fsHz && 2 * Math.PI * d.fsHz;
  const statedMass = d.mmdG ? d.mmdG * 1e-3 + air : d.mmsG && d.mmsG * 1e-3;

  // The mass is weighed; the spring and Vas follow from it on most sheets
  const givenSpring = spring ?? springFromVas;
  const mms = statedMass ?? (ws && givenSpring ? 1 / (ws ** 2 * givenSpring) : undefined);
  if (!mms || mms <= air) return null;
  const cms = spring ?? (ws ? 1 / (ws ** 2 * mms) : springFromVas);
  if (!cms) return null;
  const resonance = ws ?? 1 / Math.sqrt(mms * cms);

  let { qms, qes } = d;
  if (!qms && d.qts && qes && qes > d.qts) qms = 1 / (1 / d.qts - 1 / qes);
  if (!qms && !d.rmsKgPerS) {
    qms = USUAL_QMS;
    notes.push('Driver: Qms is not given, a usual 7 is taken. It hardly changes the result.');
  }
  if (!qes && d.qts && qms && qms > d.qts) qes = 1 / (1 / d.qts - 1 / qms);
  const rms = d.rmsKgPerS ?? (resonance * mms) / (qms ?? USUAL_QMS);
  const bl = d.blTm ?? (qes ? Math.sqrt((resonance * mms * d.reOhm) / qes) : undefined);
  if (!bl) return null;

  const compare = (name: string, stated: number | undefined, from: string, found: number): void => {
    if (!stated || Math.abs(found / stated - 1) <= CONTRADICTION) return;
    const digits = Math.max(0, 2 - Math.floor(Math.log10(found)));
    warnings.push(
      `${name} is ${stated} on the sheet, but ${from} give ${Number(found.toFixed(digits))}. Check these figures for a typing mistake.`,
    );
  };
  if (d.blTm) compare('Qes', qes, 'Fs, Re, the mass and Bl', (resonance * mms * d.reOhm) / bl ** 2);
  const foundSpring = ws ? 1 / (ws ** 2 * mms) : cms;
  if (spring && ws)
    compare('Fs', d.fsHz, 'the mass and Cms', 1 / Math.sqrt(mms * spring) / 2 / Math.PI);
  if (springFromVas && (statedMass || spring)) {
    const vas = foundSpring * RECIPE_AIR_DENSITY * RECIPE_SOUND_SPEED ** 2 * sd ** 2 * 1e3;
    compare('Vas', d.vasL, 'Fs, Sd and the mass', vas);
  }
  const [light, heavy] = USUAL_MASS_G_PER_CM2;
  const massPerArea = (mms * 1e3) / d.sdCm2;
  if (massPerArea < light || massPerArea > heavy) {
    const grams = Number((mms * 1e3).toPrecision(2));
    const from = statedMass ? 'Mms in g' : 'Vas in litres, Fs';
    warnings.push(
      `The moving mass comes to ${grams} g, far too ${massPerArea > heavy ? 'much' : 'little'} for a cone of ${d.sdCm2} cm². Check ${from} and Sd in cm²: often the unit is another one.`,
    );
  }
  if (d.leMh === undefined) {
    notes.push('Driver: Le is not given and left out. Above about 150 Hz the box plays less.');
  }
  return {
    model: { sd, bl, cms, mmd: mms - air, rms, re: d.reOhm, le: (d.leMh ?? 0) * 1e-3 },
    notes,
    warnings,
  };
}

/** The drivers of a box as one, null when figures are missing: say `MISSING_DRIVER_FIGURES`. */
export function settleDriver(driver: RecipeDriver): SettledDriver | null {
  const one = settleOne(driver);
  if (!one) return null;
  const { model } = one;
  const { count = 1, wiring = 'parallel', powerW, ohm } = driver;
  const isSeries = wiring === 'series';
  // Side by side, the cones push together; coils in a row share the voltage
  const coils = isSeries ? count : 1 / count;
  return {
    ...one,
    model: {
      sd: model.sd * count,
      bl: isSeries ? model.bl * count : model.bl,
      cms: model.cms / count,
      mmd: model.mmd * count,
      rms: model.rms * count,
      re: model.re * coils,
      le: model.le * coils,
    },
    powerVolts: powerW && ohm ? Math.sqrt(powerW * ohm) * (isSeries ? count : 1) : null,
  };
}
