// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Reader of design records of Hornresp: the text files that it exports and imports. */

import { HORNRESP_HINT } from '../importers/curve-text.js';
import type { DuctShape } from './box-model.js';
import type { RecipeDriver } from './driver.js';
import {
  RECIPE_FORMAT,
  RecipeError,
  readRecipe,
  type RecipeBox,
  type RecipeSection,
  type BoxRecipe,
} from './recipe.js';

/** One line of the record: its name and its value. */
type Entry = readonly [key: string, value: string];

const toEntries = (text: string): Entry[] =>
  text.split(/\r?\n|\r/).flatMap((line): Entry[] => {
    const [key, ...value] = line.split('=', 2).map((part) => part.trim());
    return key && value.length > 0 && !key.includes('|') ? [[key, value[0]]] : [];
  });

/** Whether a text is a design of Hornresp, and not one of its curves. */
export const isHornrespDesign = (text: string): boolean =>
  /^[ \t]*Ang[ \t]*=.*Pi/m.test(text) && /^[ \t]*Eg[ \t]*=/m.test(text);

const refuse = (what: string): RecipeError =>
  new RecipeError(
    `This design of Hornresp has ${what}, which the app cannot calculate yet. Import its curve instead: ${HORNRESP_HINT}`,
  );

const toNumber = (value: string | undefined): number => {
  const read = Number((value ?? '').replace(',', '.'));
  return Number.isFinite(read) ? read : 0;
};

const SHAPES: Readonly<Record<string, DuctShape>> = {
  Con: 'conical',
  Exp: 'exponential',
  Par: 'parabolic',
};
/** The record says `Con = 0.01` for a cone that plays straight into the open. */
const NO_HORN_CM = 0.5;

/** Pieces of the horn: groups of four lines, area, area, length by the name of its shape, and flare. */
function readSections(entries: readonly Entry[]): RecipeSection[] {
  const start = entries.findIndex(([key]) => key === 'S1');
  const end = entries.findIndex(([key]) => key === 'Sd');
  const lines = start < 0 ? [] : entries.slice(start, end);
  const sections: RecipeSection[] = [];
  for (let i = 0; i + 2 < lines.length; i += 4) {
    const [from, to, length] = [lines[i], lines[i + 1], lines[i + 2]].map(([, v]) => toNumber(v));
    const shapeName = lines[i + 2][0];
    if (from === 0 || to === 0 || length === 0) continue;
    if (!(shapeName in SHAPES))
      throw refuse(
        `a horn of another shape${/^[A-Z][a-z]{2}$/.test(shapeName) ? ` (${shapeName})` : ''}`,
      );
    const before = sections[sections.length - 1]?.toCm2;
    sections.push({
      ...(from !== before && { fromCm2: from }),
      toCm2: to,
      lengthCm: length,
      ...(SHAPES[shapeName] !== 'parabolic' && { shape: SHAPES[shapeName] }),
    });
  }
  return sections.reduce((sum, { lengthCm }) => sum + lengthCm, 0) < NO_HORN_CM ? [] : sections;
}

/** `1`, `2P` or `2S`: drivers and how they are wired. */
function readCount(value: string): Pick<RecipeDriver, 'count' | 'wiring'> {
  const parts = /^(\d+)\s*([PS]?)$/.exec(value);
  if (!parts) throw refuse('drivers wired partly in series');
  const count = Number(parts[1]);
  return count === 1 ? {} : { count, ...(parts[2] === 'S' && { wiring: 'series' }) };
}

/** Values that Hornresp writes for a design whose owner never typed any. */
const UNTOUCHED = { powerW: 100, xmaxMm: 5 };

/** Turns a design of Hornresp into a recipe, or names the part that the app cannot calculate. */
export function readHornrespDesign(text: string, name = 'Hornresp design'): BoxRecipe {
  const entries = toEntries(text);
  // Some names come twice: the driver stands before its refined models, which start at zero
  const first = new Map<string, string>();
  for (const [key, value] of entries) if (!first.has(key)) first.set(key, value);
  const at = (key: string): number => toNumber(first.get(key));

  if (first.has('Vc1')) throw refuse('a band-pass box');
  const kind = ['Nd', 'OD', 'OD1', 'TH'].find((key) => first.has(key));
  if (kind === undefined) throw refuse('a compound, stubbed or Paraflex horn');
  if (at('Sp1') > 0 || first.has('Sp')) throw refuse('a passive radiator');
  if (at('Closed Mouth Flag') > 0) throw refuse('a closed mouth');
  if (at('Ap1') > 0) throw refuse('a port between cone and horn (Ap1)');

  const horn = readSections(entries);
  const rearVolumeL = at('Vrc');
  const port = at('Ap') > 0 && { areaCm2: at('Ap'), lengthCm: Math.max(0.01, at('Lpt')) };
  const chamber = at('Vtc') > 0 && {
    frontChamber: { volumeL: at('Vtc') / 1000, ...(at('Atc') > 0 && { areaCm2: at('Atc') }) },
  };
  const assumed: string[] = [];

  const toBox = (): RecipeBox => {
    if (horn.length === 0) {
      if (rearVolumeL === 0) throw refuse('no box');
      return port
        ? { type: 'reflex', volumeL: rearVolumeL, port }
        : { type: 'closed', volumeL: rearVolumeL };
    }
    if (kind === 'TH') {
      if (horn.length < 3) throw refuse('a tapped horn of fewer than three pieces');
      return { type: 'tapped-horn', horn, coneAt: [1, horn.length - 1], ...chamber };
    }
    const coneAt = kind === 'Nd' || horn.length < 2 ? {} : { coneAt: 1 };
    if (rearVolumeL > 0) {
      return {
        type: 'front-horn',
        horn,
        rearVolumeL,
        ...(port && { rearPort: port }),
        ...chamber,
        ...coneAt,
      };
    }
    assumed.push(
      'No chamber behind the driver (Vrc = 0): its other side is taken to play into the open. The app adds both sounds; the main chart of Hornresp shows only the horn.',
    );
    return {
      type: 'back-horn',
      horn,
      ...(chamber && { rearVolumeL: chamber.frontChamber.volumeL }),
      ...coneAt,
    };
  };

  const box = toBox();
  const flags = ['Lossy Inductance Model Flag', 'Semi-Inductance Model Flag', 'Damping Model Flag'];
  if (flags.some((flag) => at(flag) > 0)) {
    assumed.push('The refined driver model of the design is left out: plain Le and Rms are used.');
  }
  if (['Fr', 'Fr1', 'Fr2', 'Fr3', 'Fr4'].some((key) => at(key) > 0)) {
    assumed.push('Filling material is left out: with it, peaks are a little lower.');
  }
  if (at('Rg') > 0) {
    assumed.push(
      `The ${at('Rg')} ohm of amplifier and cable (Rg) in the design are left out: with them the box plays a little less.`,
    );
  }
  const power = at('Pmax');
  const travel = at('Xmax');
  const isUntouched = power === UNTOUCHED.powerW && travel === UNTOUCHED.xmaxMm;
  if (isUntouched) {
    assumed.push('Power and Xmax still stand at what Hornresp fills in by itself: left out.');
  }
  const comment = (first.get('Comment') ?? '').slice(0, 80);
  const recipe = readRecipe({
    format: RECIPE_FORMAT,
    name: comment || name,
    driver: {
      ...readCount(first.get(kind) ?? ''),
      ...(!isUntouched && power > 0 && { powerW: power }),
      ...(!isUntouched && travel > 0 && { xmaxMm: travel }),
      sdCm2: at('Sd'),
      reOhm: at('Re'),
      leMh: at('Le'),
      blTm: at('Bl'),
      mmdG: at('Mmd'),
      cmsMmPerN: at('Cms') * 1000,
      rmsKgPerS: at('Rms'),
    },
    box,
    ...(assumed.length > 0 && { assumed }),
  });
  // Without ways it can only be a box
  return recipe as BoxRecipe;
}
