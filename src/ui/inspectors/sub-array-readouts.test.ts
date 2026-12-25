// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { DEFAULT_SOURCE_DSP_CONFIG, type CrossoverFilterConfig } from 'stagebus/dsp';
import { describe, expect, it } from 'vitest';
import type { SubArrayInstance } from '../../model/project-types.js';
import { checkSubArrayFit, type SubArrayFit } from '../../physics/sub-array-designer.js';
import {
  describeSubArrayCount,
  describeSubArrayFit,
  describeSubArrayGrilles,
  describeSubArrayLimit,
  describeSubArrayReference,
  formatFixed,
} from './sub-array-readouts.js';

const C = 343.2;
const SUB_18 = { width: 0.56, height: 0.69, depth: 0.7 };

function makeArray(patch: Partial<SubArrayInstance>): SubArrayInstance {
  return {
    id: 'sa',
    name: 'Subs',
    speakerId: 'builtin-sub-18-reflex',
    dspGroupId: 'grp-subs',
    mode: 'broadside',
    boxCount: 4,
    boxesPerColumn: 1,
    origin: { x: 0.5, y: 0, z: 0.345 },
    azimuthDeg: 0,
    spacingM: 1.4,
    cardioidDepthOffsetM: 0.85,
    tuningFrequencyHz: 63,
    arcAngleDeg: 60,
    muted: false,
    ...patch,
  };
}

function lowPassAt(frequencyHz: number): CrossoverFilterConfig {
  return { topology: 'linkwitz-riley-24', frequencyHz };
}

describe('sub array readouts', () => {
  it('rounds halves away from zero and never writes a negative zero', () => {
    expect(formatFixed(-0.003, 2)).toBe('0.00');
    expect(formatFixed(-0, 1)).toBe('0.0');
    // Half of 0.85 m, in front and behind
    expect(formatFixed(0.425, 2)).toBe('0.43');
    expect(formatFixed(-0.425, 2)).toBe('-0.43');
    // Six boxes of 0.69 m whose lowest stands 5 mm above the ground
    const bases = [0, 1, 2, 3, 4, 5].map((level) => formatFixed(0.005 + level * 0.69, 2));
    expect(bases).toEqual(['0.01', '0.70', '1.39', '2.08', '2.77', '3.46']);
  });

  it('counts columns, front/rear pairs and stacks of three', () => {
    const cardioid = { mode: 'cardioid-csa' } as const;
    const counts: readonly (readonly [Partial<SubArrayInstance>, string])[] = [
      [{ boxesPerColumn: 3 }, '4 columns × 3 high = 12 boxes'],
      [{ mode: 'end-fire', boxCount: 3 }, '3 columns × 1 high = 3 boxes'],
      [{ boxCount: 1 }, '1 column × 1 high = 1 box'],
      [{ ...cardioid, boxesPerColumn: 2 }, '2 front/rear pairs × 2 high = 8 boxes'],
      [{ ...cardioid, boxCount: 2 }, '1 front/rear pair × 1 high = 2 boxes'],
      [{ ...cardioid, boxCount: 1, boxesPerColumn: 2 }, '1 column × 2 high = 2 boxes'],
      [
        { ...cardioid, boxCount: 5, boxesPerColumn: 2 },
        '(2 front/rear pairs + 1 column) × 2 high = 10 boxes',
      ],
      [{ ...cardioid, boxCount: 6 }, '2 stacks of three = 6 boxes'],
      [{ ...cardioid, boxCount: 3, boxesPerColumn: undefined }, '1 stack of three = 3 boxes'],
      [{ ...cardioid, boxCount: 6, boxesPerColumn: 2 }, '3 front/rear pairs × 2 high = 12 boxes'],
    ];
    for (const [patch, text] of counts) {
      expect(describeSubArrayCount(makeArray(patch))).toBe(text);
    }
  });

  it('gives the room between boxes, what is wrong first', () => {
    const free: SubArrayFit = {
      spacingGapM: 0.84,
      depthGapM: 0.15,
      layerGapM: 0,
      undersideM: 0.005,
      overlapping: false,
    };
    const readings: readonly (readonly [Partial<SubArrayFit>, string, boolean])[] = [
      [{}, 'Gap 0.84 m · front/rear 0.15 m · underside 0.01 m above ground', false],
      [
        { spacingGapM: null, depthGapM: null, layerGapM: null, undersideM: 0 },
        'Underside 0.00 m above ground',
        false,
      ],
      // Boxes that touch, and 3 mm that nobody can measure
      [
        { spacingGapM: -0.0005, undersideM: -0.003 },
        'Gap 0.00 m · front/rear 0.15 m · underside 0.00 m above ground',
        false,
      ],
      [
        { spacingGapM: -0.26 },
        'Boxes overlap by 0.26 m · front/rear 0.15 m · underside 0.01 m above ground',
        true,
      ],
      [
        { depthGapM: -0.002 },
        'Front and rear boxes overlap by 0.01 m · gap 0.84 m · underside 0.01 m above ground',
        true,
      ],
      [
        { undersideM: -0.145 },
        'Gap 0.84 m · front/rear 0.15 m · underside 0.15 m below ground',
        true,
      ],
    ];
    for (const [patch, text, warning] of readings) {
      expect(describeSubArrayFit({ ...free, ...patch })).toEqual({ text, warning });
    }

    const oldStack = makeArray({ mode: 'cardioid-csa', boxCount: 3, boxesPerColumn: undefined });
    expect(describeSubArrayFit(checkSubArrayFit(oldStack, SUB_18))).toEqual({
      text: 'Stacked boxes overlap by 0.09 m · underside 0.00 m above ground',
      warning: true,
    });
  });

  it('compares the frequency limit with the low-pass, when there is one', () => {
    const tooWide = makeArray({ spacingM: 3 });
    expect(describeSubArrayLimit(tooWide, C, lowPassAt(100))).toMatchObject({
      text: 'Pattern held up to 76 Hz (spacing, ⅔ of a wavelength), below the 100 Hz low-pass: 2.28 m at most',
      warning: true,
    });
    expect(describeSubArrayLimit(tooWide, C, { ...lowPassAt(100), topology: 'off' })).toMatchObject(
      { text: 'Pattern held up to 76 Hz (spacing, ⅔ of a wavelength)', warning: false },
    );

    const pairs = makeArray({ mode: 'cardioid-csa' });
    const limit = describeSubArrayLimit(pairs, C, lowPassAt(90));
    expect(limit?.text).toBe('Pattern held up to 135 Hz (front/rear distance, ⅓ of a wavelength)');
    // Half a wavelength of 1.4 m, as EASE Focus 3 counts, and nothing to count with a single pair
    expect(limit?.tooltip).toContain('123 Hz');
    const onePair = describeSubArrayLimit({ ...pairs, boxCount: 2 }, C, lowPassAt(90));
    expect(onePair?.tooltip).not.toContain('Hz');

    expect(describeSubArrayLimit(makeArray({ boxCount: 1 }), C, lowPassAt(90))).toBeNull();
  });

  it('proposes a distance that is enough once typed, and no shorter than needed', () => {
    const wide = { spacingM: 9, cardioidDepthOffsetM: 9 };
    for (const mode of ['broadside', 'delay-arc', 'end-fire', 'cardioid-csa'] as const) {
      const field = mode === 'cardioid-csa' ? 'cardioidDepthOffsetM' : 'spacingM';
      for (let hz = 40; hz <= 160; hz += 0.5) {
        const array = makeArray({ ...wide, mode, boxCount: mode === 'cardioid-csa' ? 2 : 4 });
        const read = (distanceM: number) =>
          describeSubArrayLimit({ ...array, [field]: distanceM }, C, lowPassAt(hz));
        const atMostM = Number(/([\d.]+) m at most$/.exec(read(9)?.text ?? '')?.[1]);
        expect(read(atMostM)?.warning, `${mode}, ${hz} Hz, ${atMostM} m`).toBe(false);
        expect(read(atMostM + 0.011)?.warning, `${mode}, ${hz} Hz, 1 cm more`).toBe(true);
      }
    }
  });

  it('says from where the schedule counts, what the group adds and how grilles have to stand', () => {
    const array = makeArray({ origin: { x: -1.234, y: -0.001, z: 0.345 }, azimuthDeg: -12.5 });
    const groupDsp = {
      ...DEFAULT_SOURCE_DSP_CONFIG,
      delayMs: 7.5,
      gainDb: -3,
      invertPolarity: true,
    };
    expect(describeSubArrayReference(array, groupDsp)).toBe(
      'Reference point: origin X -1.23 m, Y 0.00 m, azimuth -12.5°. ' +
        'The DSP group adds 7.50 ms, -3.0 dB, polarity Ø to every box.',
    );
    expect(describeSubArrayGrilles(SUB_18)).toContain('at least 1.40 m apart; stacked, 0.70 m.');
  });
});
