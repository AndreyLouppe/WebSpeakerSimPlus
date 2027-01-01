// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Checks the way between the form of a top and its recipe, in both directions. */

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { readRecipe, type TopRecipe } from '../../library/recipe/recipe.js';
import { describeRecipe } from '../../library/recipe/describe-recipe.js';
import { emptyDraft, isDraftEmpty, readDraft, startDraft } from './any-draft.js';
import {
  EMPTY_TOP,
  addWay,
  nameWay,
  readOpening,
  readTopDraft,
  removeWay,
  startTopDraft,
  withCurve,
  type TopDraft,
  type WayDraft,
} from './top-draft.js';

const recipe: TopRecipe = {
  format: 'wss-recipe-v1',
  name: 'Festival top',
  maker: 'Somebody',
  links: ['https://example.org/top'],
  sizeCm: { width: 44, height: 86, depth: 46 },
  bandHz: [80, 16000],
  ways: [
    {
      name: 'Low',
      driver: {
        model: 'Twelve',
        powerW: 400,
        ohm: 8,
        sdCm2: 530,
        reOhm: 5.8,
        fsHz: 48,
        qes: 0.3,
        vasL: 60,
      },
      box: { type: 'reflex', volumeL: 45, port: { areaCm2: 180, lengthCm: 13 } },
      heightCm: 20,
      highpass: { hz: 70, type: 'butterworth-24' },
      lowpass: { hz: 300, type: 'linkwitz-riley-24' },
      delayMs: 0,
    },
    {
      name: 'Mid horn',
      model: 'Eight on a horn',
      link: 'https://example.org/eight',
      powerW: 200,
      ohm: 8,
      curve: [
        [200, 100],
        [2000, 104],
      ],
      measuredIn: 'wall',
      anglesDeg: [60, 40],
      mouthCm: [33, 29],
      heightCm: 60,
      leftCm: 4,
      depthCm: 20,
      eq: [{ hz: 800, q: 2, db: -3 }],
      highpass: { hz: 350, type: 'butterworth-18' },
      lowpass: { hz: 1600, type: 'linkwitz-riley-24' },
      gainDb: -2.5,
      delayMs: 0.35,
    },
    {
      name: 'High',
      level: { db: 108, fromHz: 1000, toHz: 18000 },
      anglesByHz: [
        [2000, 90, 60],
        [8000, 80, 50],
      ],
      highpass: { hz: 1600, type: 'linkwitz-riley-24' },
      lowpass: { hz: 18000, type: 'butterworth-12' },
      delayMs: 0.1,
      isInverted: true,
    },
  ],
  assumed: ['Depth of the horn read off a picture.'],
};

const patchWay = (draft: TopDraft, index: number, part: Partial<WayDraft>): TopDraft => ({
  ...draft,
  ways: draft.ways.map((way, i) => (i === index ? { ...way, ...part } : way)),
});

/** The least that a beginner has to type. */
const short: TopDraft = {
  ...EMPTY_TOP,
  widthCm: '35',
  heightCm: '60',
  depthCm: '35',
  ways: [
    { ...EMPTY_TOP.ways[0], db: '97', fromHz: '60', toHz: '3000' },
    { ...EMPTY_TOP.ways[1], db: '108', fromHz: '1000', toHz: '18000' },
  ],
  crossovers: [{ ...EMPTY_TOP.crossovers[0], hz: '1800' }],
};
const errorsOf = (draft: TopDraft): string =>
  readTopDraft(draft)
    .errors.map(({ text }) => text)
    .join(' | ');

describe('form of a top', () => {
  it('gives back the recipe that it was filled in from', () => {
    expect(readTopDraft(startTopDraft(recipe)).recipe).toEqual(recipe);
    const whole: TopRecipe = {
      ...recipe,
      anglesDeg: [90, 50],
      ways: recipe.ways.map(
        ({ anglesDeg: _a, delayMs: _d, gainDb: _g, isInverted: _i, ...way }) => way,
      ),
    };
    const draft = startTopDraft(whole);
    expect(draft.settings).toBe('unknown');
    expect(readTopDraft(draft).recipe).toEqual(whole);
  });

  it('loses nothing that a recipe can hold', async () => {
    const whole = (min: number, max: number) => fc.integer({ min, max });
    const type = fc.constantFrom('linkwitz-riley-24', 'butterworth-12', 'butterworth-18');
    const extras = fc.record(
      {
        measuredIn: fc.constantFrom('wall', 'free'),
        anglesDeg: fc.tuple(whole(20, 180), whole(20, 180)),
        mouthCm: fc.tuple(whole(1, 90), whole(1, 90)),
        heightCm: whole(0, 80),
        leftCm: whole(-30, 30),
        depthCm: whole(0, 90),
        gainDb: whole(-20, 6),
        delayMs: whole(0, 20),
        isInverted: fc.boolean(),
        link: fc.constant('https://example.org/way'),
        eq: fc.constant([{ hz: 900, q: 2, db: -3 }]),
        anglesByHz: fc.constant([
          [1000, 90, 60],
          [4000, 80, 50],
        ]),
      },
      { requiredKeys: [] },
    );
    const top = fc.record({
      ways: fc.array(extras, { minLength: 2, maxLength: 4 }),
      cuts: fc.array(fc.record({ up: type, down: type, gap: whole(0, 40) }), {
        minLength: 5,
        maxLength: 5,
      }),
      hasLowCut: fc.boolean(),
      hasHighCut: fc.boolean(),
      isBoxKnown: fc.boolean(),
    });
    await fc.assert(
      fc.property(top, ({ ways, cuts, hasLowCut, hasHighCut, isBoxKnown }) => {
        const start = (i: number): number => 60 * 4 ** i;
        const made = {
          format: 'wss-recipe-v1',
          name: 'Any top',
          sizeCm: { width: 40, height: 90, depth: 50 },
          ...(isBoxKnown && { anglesDeg: [80, 50] }),
          ways: ways.map((extra, i) => ({
            name: `Way ${i}`,
            level: { db: 100, fromHz: 50, toHz: 18000 },
            ...extra,
            ...((i > 0 || hasLowCut) && {
              highpass: { hz: start(i) + cuts[i].gap, type: cuts[i].up },
            }),
            ...((i < ways.length - 1 || hasHighCut) && {
              lowpass: { hz: start(i + 1), type: cuts[i + 1].down },
            }),
          })),
        };
        const read = readRecipe(JSON.parse(JSON.stringify(made))) as TopRecipe;
        expect(readTopDraft(startTopDraft(read)).recipe).toEqual(read);
      }),
      { numRuns: 200 },
    );
  });

  it('keeps a polarity that is known without a delay', () => {
    const bare = recipe.ways.map(({ delayMs: _d, gainDb: _g, ...way }) => way);
    const normal = { ...recipe, ways: [bare[0], bare[1], { ...bare[2], isInverted: false }] };
    const draft = startTopDraft(normal);
    expect(draft.settings).toBe('known');
    expect(readTopDraft(draft).recipe).toEqual(normal);
  });

  it('keeps the power that a recipe gives beside a driver without one', () => {
    const [low, ...others] = recipe.ways;
    const { powerW: _p, ohm: _o, ...bare } = low.driver!;
    const variants = [
      bare,
      { ...bare, count: 2 },
      { ...bare, count: 2, wiring: 'series' },
    ] as const;
    for (const driver of variants) {
      const beside: TopRecipe = {
        ...recipe,
        ways: [{ ...low, driver, powerW: 300, ohm: 8 }, ...others],
      };
      const read = readTopDraft(startTopDraft(beside)).recipe!;
      const [before, after] = [describeRecipe(beside), describeRecipe(read)];
      expect('headline' in after && after.headline).toMatch(/^Up to about \d+.*“Low”/);
      expect('headline' in after && after.headline).toBe('headline' in before && before.headline);
    }
  });

  it('keeps where a way was measured, a high cut, and angles that wait', () => {
    const [low, mid, high] = recipe.ways;
    const kept: TopRecipe = {
      ...recipe,
      anglesDeg: [90, 50],
      ways: [
        low,
        { ...mid, highpass: { hz: 500, type: 'linkwitz-riley-24' } },
        { ...high, measuredIn: 'free', lowpass: { hz: 12000, type: 'butterworth-18' } },
      ],
    };
    const draft = startTopDraft(kept);
    expect(readTopDraft(draft).recipe).toEqual(kept);
    expect(errorsOf({ ...draft, highCutHz: '900' })).toContain('high cut has to be above');
    // Angles that cannot be used do not stop a form that does not show them
    const wrong = readTopDraft(patchWay(draft, 1, { across: 'wide' }));
    expect(wrong.errors).toEqual([]);
    expect(wrong.recipe?.ways[1].anglesDeg).toBeUndefined();
  });

  it('needs little: level, range, crossover and size', () => {
    const { recipe: read, errors, missing } = readTopDraft(short);
    expect([errors, missing]).toEqual([[], []]);
    expect(read?.ways.map(({ name }) => name)).toEqual(['Low', 'High']);
    expect(read && readRecipe(JSON.parse(JSON.stringify(read)))).toEqual(read);
    const calculated = read && describeRecipe(read);
    expect(calculated && 'headline' in calculated && calculated.headline).toMatch(
      /^Up to about \d+/,
    );
    expect(calculated && 'notes' in calculated && calculated.notes.join()).toContain(
      'lined the ways up',
    );
  });

  it('says what is missing, way by way', () => {
    const { missing } = readTopDraft(EMPTY_TOP);
    expect(missing).toContain('Low: Level');
    expect(missing).toContain('High: Plays to');
    expect(missing).toContain('Crossover Low / High');
    expect(missing).toContain('The width');
    const boxed = readTopDraft(patchWay(short, 0, { source: 'box' }));
    expect(boxed.missing).toContain('Low: Volume');
    expect(readTopDraft(patchWay(short, 1, { source: 'curve' })).missing).toContain(
      'High: the file with its curve',
    );
    expect(readTopDraft({ ...short, anglesOf: 'box' }).missing).toContain('the angles of the box');
  });

  it('names wrong answers in plain words', () => {
    expect(errorsOf(patchWay(short, 0, { powerW: '300' }))).toContain('Low: power and impedance');
    expect(errorsOf(patchWay(short, 0, { powerW: '1,200', ohm: '8' }))).toContain('is this 1200?');
    expect(errorsOf(patchWay(short, 1, { fromHz: '19000' }))).toContain(
      'High: the second frequency',
    );
    for (const opening of ['15', '0,3 x 0,2', '30 x 900']) {
      expect(errorsOf(patchWay(short, 1, { opening }))).toContain('in cm, such as 30 x 20 or ø30');
    }
    expect(errorsOf(patchWay(short, 1, { fromHz: '10,000' }))).toContain('is this 10000?');
    expect(errorsOf(patchWay(short, 1, { toHz: '18,000' }))).toContain('is this 18000?');
    const spelled = { ...short, crossovers: [{ ...short.crossovers[0], hz: '12,500' }] };
    expect(errorsOf(spelled)).toContain('is this 12500?');
    expect(errorsOf({ ...short, lowCutHz: '2000' })).toContain('low cut has to be below');
    const three = addWay(short);
    const wrongOrder = {
      ...three,
      crossovers: [{ ...short.crossovers[0], hz: '3000' }, short.crossovers[0]],
    };
    expect(errorsOf(wrongOrder)).toContain('have to rise');
    const { errors } = readTopDraft(patchWay(short, 1, { db: 'loud' }));
    expect(errors[0]).toMatchObject({ question: 'way1', fields: ['way1-db'] });
  });

  it('adds a way in the middle and takes any of them away again', () => {
    const three = addWay(short);
    expect(three.ways.map((_, i) => nameWay(three, i))).toEqual(['Low', 'Mid', 'High']);
    expect(three.ways[2]).toBe(short.ways[1]);
    expect(removeWay(three, 1).ways).toEqual(short.ways);
    expect(removeWay(three, 2).crossovers).toEqual(short.crossovers);
    const four = addWay(three);
    expect(addWay(four)).toBe(four);
    expect(removeWay(short, 0)).toBe(short);
  });

  it('reads openings', () => {
    expect(readOpening('30 x 20')).toEqual([30, 20]);
    expect(readOpening('ø30')).toEqual([30, 30]);
    expect(readOpening(' 14,5×14.5 ')).toEqual([14.5, 14.5]);
    for (const odd of ['30', '30 x', 'x', '1 x 2 x 3', 'big']) expect(readOpening(odd)).toBeNull();
  });

  it('takes a curve out of a file, or says why not', () => {
    const [way] = EMPTY_TOP.ways;
    const read = withCurve(way, 'horn.frd', {
      curve: {
        frequenciesHz: Float32Array.from([500, 1000, 2000]),
        magnitudeDb: Float32Array.from([100, 105, 106]),
        phaseRad: new Float32Array(3),
      },
      hasPhase: false,
      isHornresp: false,
    });
    expect(read).toMatchObject({ curveName: 'horn.frd', curveError: null });
    expect(read.curve).toHaveLength(3);
    const refused = withCurve(read, 'other.txt', 'No curve in it.');
    expect(refused).toMatchObject({ curve: null, curveError: 'No curve in it.' });
    expect(errorsOf(patchWay(short, 0, { ...refused, source: 'curve' }))).toContain(
      'No curve in it.',
    );
  });

  it('gives only recipes that a file may hold, whatever is typed', async () => {
    const typed = fc.oneof(
      fc.constantFrom('', '0', '8', '12,5', '1,800', '-3', '100', '2500', '30 x 20', 'x', '1e9'),
      fc.string({ maxLength: 6 }),
      fc.double({ min: 0, max: 20000, noNaN: true }).map(String),
    );
    const field = fc.constantFrom(
      'db',
      'fromHz',
      'toHz',
      'powerW',
      'ohm',
      'across',
      'upDown',
      'opening',
      'height',
      'depth',
      'gain',
      'delay',
    );
    const filled = startTopDraft(recipe);
    await fc.assert(
      fc.property(fc.nat(2), field, typed, typed, (way, key, value, hz) => {
        const draft = {
          ...patchWay(filled, way, { [key]: value }),
          crossovers: filled.crossovers.map((one, i) => (i === way ? { ...one, hz } : one)),
        };
        const { recipe: read, errors, missing } = readDraft(draft);
        if (read) expect(readRecipe(JSON.parse(JSON.stringify(read)))).toEqual(read);
        else expect(errors.length + missing.length).toBeGreaterThan(0);
      }),
      { numRuns: 300 },
    );
  });

  it('starts empty, of either kind', () => {
    expect(isDraftEmpty(emptyDraft('top'))).toBe(true);
    expect(isDraftEmpty(emptyDraft('box'))).toBe(true);
    expect(isDraftEmpty(startDraft(recipe))).toBe(false);
    expect(readDraft(emptyDraft('top')).recipe).toBeNull();
  });
});
