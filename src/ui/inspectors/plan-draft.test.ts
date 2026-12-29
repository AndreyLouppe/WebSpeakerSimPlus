// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** The form for a plan: areas as people type them, the way to a recipe and back, and what is missing. */

import { describe, expect, it } from 'vitest';
import { readRecipe, type SpeakerRecipe } from '../../library/recipe/recipe.js';
import {
  EMPTY_PLAN,
  addSection,
  isPlanEmpty,
  readArea,
  readPlanDraft,
  removeSection,
  startPlanDraft,
  type PlanDraft,
} from './plan-draft.js';

const recipe: SpeakerRecipe = {
  format: 'wss-recipe-v1',
  name: 'Kick',
  maker: 'Somebody',
  links: ['https://example.org/plan'],
  sizeCm: { width: 57.5, height: 60, depth: 75 },
  bandHz: [63, 220],
  driver: {
    model: '18 inch',
    link: 'https://example.org/driver',
    count: 2,
    wiring: 'series',
    ohm: 8,
    powerW: 1000,
    xmaxMm: 5.25,
    leMh: 1.64,
    blTm: 25.24,
    mmdG: 150.12,
    cmsMmPerN: 0.0713,
    rmsKgPerS: 5.18,
    sdCm2: 1250,
    reOhm: 5.3,
  },
  box: {
    type: 'front-horn',
    horn: [
      { fromCm2: 801, toCm2: 987, lengthCm: 12, shape: 'conical' },
      { toCm2: 1400, lengthCm: 28 },
      { fromCm2: 1500, toCm2: 3676, lengthCm: 37, shape: 'exponential' },
    ],
    rearVolumeL: 79.6,
    rearPort: { areaCm2: 200, lengthCm: 12 },
    frontChamber: { volumeL: 51.33, areaCm2: 2915 },
    coneAt: 1,
  },
  assumed: ['The driver exists in several versions.'],
};
const boxes: readonly SpeakerRecipe['box'][] = [
  { type: 'closed', volumeL: 80 },
  { type: 'reflex', volumeL: 180.5, port: { areaCm2: 420, lengthCm: 24 } },
  {
    type: 'tapped-horn',
    horn: [
      { fromCm2: 200, toCm2: 300, lengthCm: 20 },
      { toCm2: 900, lengthCm: 200 },
      { toCm2: 1500, lengthCm: 40 },
    ],
    coneAt: [1, 2],
  },
  { type: 'back-horn', horn: [{ fromCm2: 200, toCm2: 3000, lengthCm: 250 }], rearVolumeL: 10 },
];

const typed = (patch: Partial<PlanDraft>, driver = {}, box = {}): PlanDraft => ({
  ...EMPTY_PLAN,
  ...patch,
  driver: { ...EMPTY_PLAN.driver, ...driver },
  box: { ...EMPTY_PLAN.box, ...box },
});
const SHEET = { fsHz: '35', reOhm: '5', sdCm2: '1225', blTm: '25,8', mmsG: '210' };

describe('form for a plan', () => {
  it('reads an area, two sides and round ports', () => {
    expect(readArea('600')).toBe(600);
    expect(readArea('15 x 40')).toBe(600);
    expect(readArea('2×12,5×40')).toBe(1000);
    expect(readArea('2 x ø10')).toBeCloseTo(157.08, 2);
    expect(readArea('D10')).toBeCloseTo(78.54, 2);
    expect(readArea('2 x 15 x 40')).toBe(1200);
    // Width x height x length is no area, and 1,800 is 1800 for some and 1.8 for others
    for (const wrong of ['', 'wide', '15 x', '10 cm', '12 x 40 x 30', '1,800', '1.200 x 30']) {
      expect(readArea(wrong)).toBeNaN();
    }
  });

  it('gives back every recipe as it came', () => {
    for (const box of [recipe.box, ...boxes]) {
      const { recipe: back, errors, missing } = readPlanDraft(startPlanDraft({ ...recipe, box }));
      expect(errors).toEqual([]);
      expect(missing).toEqual([]);
      expect(back).toEqual({ ...recipe, box });
      expect(readRecipe(JSON.parse(JSON.stringify(back)))).toEqual({ ...recipe, box });
    }
  });

  it('takes a plan without its name, size and range', () => {
    const draft = typed({}, SHEET, { volume: '180', portArea: '12 x 40', portLength: '24' });
    const { recipe: read } = readPlanDraft(draft);
    expect(read?.name).toBe('My box');
    expect(read?.box).toEqual({
      type: 'reflex',
      volumeL: 180,
      port: { areaCm2: 480, lengthCm: 24 },
    });
    expect(read?.driver.blTm).toBe(25.8);
    expect(read).not.toHaveProperty('sizeCm');
    expect(read).not.toHaveProperty('bandHz');
  });

  it('names what is missing, and what is wrong at its field', () => {
    expect(readPlanDraft(EMPTY_PLAN).missing).toEqual([
      'Fs',
      'Re',
      'Sd',
      'either Bl with Mms, or Qes with Vas',
      'Volume',
      'Area of all ports',
      'Length of a port',
    ]);
    const half = readPlanDraft(typed({ type: 'closed' }, { ...SHEET, blTm: '' }, { volume: '90' }));
    expect(half.missing.join()).toContain('either Bl with Mms, or Qes with Vas');
    const wrong = typed(
      { widthCm: '60', lowHz: '38' },
      { ...SHEET, sdCm2: '12' + '250' },
      { volume: 'big' },
    );
    const { errors, recipe: none } = readPlanDraft(wrong);
    expect(none).toBeNull();
    expect(errors.map(({ question, fields }) => [question, ...fields])).toEqual([
      ['driver', 'plan-sdCm2'],
      ['box', 'plan-volume'],
      ['size', 'plan-height', 'plan-depth'],
      ['range', 'plan-low-hz', 'plan-high-hz'],
    ]);
  });

  it('never takes a large number with a separator for a small one', () => {
    const box = { volume: '180', portArea: '480', portLength: '24' };
    for (const powerW of ['1,000', '1.000', '12,000']) {
      const { recipe: read, errors } = readPlanDraft(typed({}, { ...SHEET, powerW }, box));
      expect(read).toBeNull();
      expect(errors[0]).toMatchObject({ question: 'driver', fields: ['plan-powerW'] });
      expect(errors[0].text).toContain(powerW.replace(/[.,]/, ''));
    }
    const port = readPlanDraft(typed({}, SHEET, { ...box, portArea: '1,200' }));
    expect(port.errors[0].fields).toEqual(['plan-portArea']);
    // Three digits after the point are fine where no value is large, and after a zero
    const small = { ...SHEET, cmsMmPerN: '0,107', leMh: '1,350', vasL: '0.250' };
    expect(readPlanDraft(typed({}, small, box)).recipe?.driver).toMatchObject({
      cmsMmPerN: 0.107,
      leMh: 1.35,
      vasL: 0.25,
    });
    // A recipe with three digits after the point comes back as it was
    const fine = { ...recipe, box: { type: 'closed', volumeL: 79.625 } } as const;
    expect(readPlanDraft(startPlanDraft(fine)).recipe).toEqual(fine);
  });

  it('marks a mass in kilograms, and an opening without its chamber', () => {
    const heavy = readPlanDraft(
      typed({ type: 'closed' }, { ...SHEET, mmsG: '20' }, { volume: '9' }),
    );
    expect(heavy.missing).toEqual([]);
    expect(heavy.errors[0].fields).toEqual(['plan-mmsG']);
    const sections = [{ from: '200', to: '900', length: '200', shape: 'conical' }] as const;
    const horn = { type: 'tapped-horn', sections } as const;
    expect(readPlanDraft(typed(horn, SHEET, { frontArea: '400' })).missing).toEqual([
      'Chamber in front of the cone',
    ]);
  });

  it('adds and removes pieces of the horn without losing the way of the others', () => {
    const start = startPlanDraft(recipe);
    expect(addSection(start).sections).toHaveLength(4);
    const less = removeSection(start, 0);
    expect(less.sections.map(({ from, to }) => [from, to])).toEqual([
      ['', '1400'],
      ['1500', '3676'],
    ]);
    const middle = removeSection(start, 1);
    expect(middle.sections.map(({ from }) => from)).toEqual(['801', '1500']);
    // The cone stays between the same pieces
    expect([less.coneAt, middle.coneAt, removeSection(start, 2).coneAt]).toEqual([0, 1, 1]);
    const tapped = { ...addSection(start), coneAt: 1, coneRearAt: 3 };
    const joints = [0, 1, 2, 3].map((i) => {
      const { coneAt, coneRearAt } = removeSection(tapped, i);
      return [coneAt, coneRearAt];
    });
    expect(joints).toEqual([
      [0, 2],
      [1, 2],
      [1, 2],
      [1, 3],
    ]);
    const last = removeSection(removeSection(start, 2), 1);
    expect(last.coneAt).toBe(0);
    expect(removeSection(last, 0)).toBe(last);
  });

  it('knows an untouched form', () => {
    expect(isPlanEmpty(EMPTY_PLAN)).toBe(true);
    expect(isPlanEmpty({ ...EMPTY_PLAN, name: 'a' })).toBe(false);
  });
});
