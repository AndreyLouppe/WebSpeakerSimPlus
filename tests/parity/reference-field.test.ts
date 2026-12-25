// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Checks `reference-field.ts`, the brute-force field of the F01 and F02 tests, against known answers
 * and closed forms. These tests pass whatever the state of the two features.
 */

import { DEFAULT_ATMOSPHERE, computeAirAbsorptionDbPerMeter } from 'stagebus/acoustics';
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../../src/physics/transform3d.js';
import {
  SPEED_OF_SOUND_MPS,
  STANDARD_PLAN,
  STANDARD_STEP_M,
  compareLevels,
  computeReferenceLevelsDb,
  createBandStimulus,
  createStimulus,
  listPlanReceptors,
  type Emitter,
  type ReferenceOptions,
  type ReferenceStimulus,
} from './reference-field.js';

const lone: Emitter = { id: 'a', position: { x: 0, y: 0, z: 0 } };
/** Two boxes 10 m apart, flown at 6 m, and a listener at the same distance of both. */
const pair: readonly Emitter[] = [
  { id: 'a', position: { x: 0, y: -5, z: 6 } },
  { id: 'b', position: { x: 0, y: 5, z: 6 } },
];
const middle: Vec3 = { x: 8, y: 0, z: 1.5 };

const tone = (hz: number): ReferenceStimulus => createStimulus([hz], [1]);

function levelAt(
  emitters: readonly Emitter[],
  receptor: Vec3,
  stimulus: ReferenceStimulus,
  options?: ReferenceOptions,
): number {
  return computeReferenceLevelsDb(emitters, [receptor], stimulus, options)[0];
}

describe('reference field: one box', () => {
  const at = (x: number, hz: number): number => levelAt([lone], { x, y: 0, z: 0 }, tone(hz));

  it('gives 100 dB at 1 m and loses 6.02 dB per doubling of the distance', () => {
    // At 63 Hz the air takes less than 0.001 dB over 8 m.
    expect(at(1, 63)).toBeCloseTo(100, 2);
    expect(at(8, 63) - at(4, 63)).toBeCloseTo(-6.0206, 2);
    expect(at(0.1, 63), 'closer than 0.25 m').toBeCloseTo(100 + 12.0412, 2);
  });

  it('adds the absorption of the air', () => {
    const lossDb = 50 * computeAirAbsorptionDbPerMeter(8000, DEFAULT_ATMOSPHERE);
    expect(lossDb).toBeGreaterThan(3);
    expect(at(50, 8000)).toBeCloseTo(100 - 33.9794 - lossDb, 3);
  });

  it('doubles the pressure on a rigid ground, whatever the share of phase between sources', () => {
    const flown: Emitter = { id: 'a', position: { x: 0, y: 0, z: 3 } };
    const onGround: Vec3 = { x: 4, y: 0, z: 0 };
    const direct = levelAt([flown], onGround, tone(500));
    for (const share of [1, 0.5, 0]) {
      const gain = (groundFactor: number): number =>
        levelAt([flown], onGround, tone(500), { groundFactor, coherentShare: () => share }) -
        direct;
      expect(gain(1)).toBeCloseTo(6.0206, 4);
      expect(gain(0.5)).toBeCloseTo(3.5218, 4);
    }
  });

  it('sends the reflected ray to the floor side of the loudspeaker', () => {
    const seen: number[] = [];
    const flown: Emitter = {
      id: 'a',
      position: { x: 0, y: 0, z: 3 },
      response: (_hz, polarDeg, meridianDeg) => {
        seen.push(polarDeg, meridianDeg);
        return { re: 1, im: 0 };
      },
    };
    levelAt([flown], { x: 4, y: 0, z: 1 }, tone(500), { groundFactor: 1 });
    // Direct: 2 m down over 4 m, atan(0.5). Reflected: 4 m down over 4 m, 45°. Below is 270°.
    [26.565, 270, 45, 270].forEach((angle, i) => expect(seen[i]).toBeCloseTo(angle, 3));
  });
});

describe('reference field: two boxes at the same distance', () => {
  const [a, b] = pair;
  const alone = levelAt([a], middle, tone(1000));
  const gain = (second: Emitter, share: number): number =>
    levelAt([a, second], middle, tone(1000), { coherentShare: () => share }) - alone;

  it('adds 6.02 dB with phase, 3.01 dB as power, 4.77 dB half and half', () => {
    expect(gain(b, 1)).toBeCloseTo(6.0206, 4);
    expect(gain(b, 0)).toBeCloseTo(3.0103, 4);
    expect(gain(b, 0.5)).toBeCloseTo(4.7712, 4);
  });

  it('cancels with phase in opposite polarity, or half a period late', () => {
    const inverted = { ...b, invertPolarity: true };
    expect(gain(inverted, 1)).toBeLessThan(-200);
    expect(gain(inverted, 0)).toBeCloseTo(3.0103, 4);
    expect(gain(inverted, 0.5)).toBeCloseTo(0, 4);
    expect(gain({ ...b, delayMs: 0.5 }, 1)).toBeLessThan(-200);
  });

  it('applies gains, and keeps the boxes of one source in phase', () => {
    expect(gain({ ...b, gainDb: -6.0206 }, 1)).toBeCloseTo(3.5218, 4);
    expect(gain({ ...b, sourceId: 'a' }, 0)).toBeCloseTo(6.0206, 4);
  });
});

describe('reference field: integral over a band', () => {
  /** Cosine integral, power series; exact to 1e-9 up to x = 20. */
  function cosineIntegral(x: number): number {
    let sum = 0.5772156649015329 + Math.log(x);
    let term = 1;
    for (let n = 1; n <= 60; n++) {
      term *= -(x * x) / ((2 * n - 1) * (2 * n));
      sum += term / (2 * n);
    }
    return sum;
  }

  it.each([
    { centerHz: 100, octaves: 3, delayMs: 10, edgesHz: [35.3553, 282.8427] },
    { centerHz: 250, octaves: 1, delayMs: 7, edgesHz: [176.7767, 353.5534] },
    { centerHz: 500, octaves: 1 / 3, delayMs: 5, edgesHz: [445.4494, 561.231] },
    // Cut at 20 Hz.
    { centerHz: 25, octaves: 3, delayMs: 20, edgesHz: [20, 70.7107] },
  ])('averages a comb like its closed form ($centerHz Hz, $delayMs ms)', (c) => {
    // Mean per octave of |1 + e^(−jωτ)|² = 2 + 2 · cos(2πfτ), at 1 m where the air takes nothing.
    const [low, high] = c.edgesHz.map((hz) => 2 * Math.PI * hz * (c.delayMs / 1000));
    const mean = 2 + (2 * (cosineIntegral(high) - cosineIntegral(low))) / Math.log(high / low);
    const twins: Emitter[] = [lone, { ...lone, id: 'b', delayMs: c.delayMs }];
    const level = levelAt(twins, { x: 1, y: 0, z: 0 }, createBandStimulus(c.centerHz, c.octaves));
    expect(Math.abs(level - (100 + 10 * Math.log10(mean)))).toBeLessThan(0.005);
  });

  it('gives every octave the same share of the energy', () => {
    const { frequenciesHz, weights } = createBandStimulus(1000, 3);
    const share = (lowHz: number, highHz: number): number =>
      weights.reduce(
        (sum, w, i) => (frequenciesHz[i] > lowHz && frequenciesHz[i] < highHz ? sum + w : sum),
        0,
      );
    expect(share(0, Infinity)).toBeCloseTo(1, 9);
    expect(share(353.5534, 707.1068)).toBeCloseTo(1 / 3, 6);
    expect(share(1414.2136, 2828.4271)).toBeCloseTo(1 / 3, 6);
  });

  it.each([
    { centerHz: 16000, octaves: 3, lowHz: 5656.854, highHz: 20000 },
    { centerHz: 25, octaves: 3, lowHz: 20, highHz: 70.711 },
    { centerHz: 20000, octaves: 1 / 3, lowHz: 17817.974, highHz: 20000 },
  ])('cuts $octaves octaves around $centerHz Hz at 20 Hz and 20 kHz', (c) => {
    const { frequenciesHz, weights } = createBandStimulus(c.centerHz, c.octaves);
    // The first and the last frequency are half a cell inside the edges, 0.02 % at most.
    expect(frequenciesHz[0] / c.lowHz).toBeCloseTo(1, 3);
    expect(frequenciesHz[0]).toBeGreaterThan(c.lowHz);
    expect(frequenciesHz.at(-1)! / c.highHz).toBeCloseTo(1, 3);
    expect(frequenciesHz.at(-1)).toBeLessThan(c.highHz);
    // All the power is in what is left.
    expect(weights.reduce((sum, w) => sum + w, 0)).toBeCloseTo(1, 9);
  });

  it('has enough frequencies for the hardest case, 60 m and the widest band, 2.8 to 20 kHz', () => {
    const wide: Emitter[] = pair.map((e) => ({
      ...e,
      position: { ...e.position, y: e.position.y * 6 },
    }));
    const receptors: Vec3[] = [5, 25, 45].flatMap((x) =>
      [-18, -7, 0.5, 4, 20].map((y) => ({ x, y, z: 1.5 })),
    );
    const levels = (count?: number): number[] =>
      computeReferenceLevelsDb(wide, receptors, createBandStimulus(8000, 3, count));
    const gap = compareLevels(levels(24000), levels(), receptors);
    expect(gap.worstDb, gap.report).toBeLessThan(0.01);
  });
});

describe('reference field: receptors of the standard map', () => {
  const receptors = listPlanReceptors({ cols: 11, rows: 13, bounds: STANDARD_PLAN });

  it('are 2.5 m apart and start at the first corner', () => {
    expect(receptors).toHaveLength(143);
    expect(receptors[0]).toEqual({ x: -4, y: -1, z: 1.5 });
    expect(receptors[1].x - receptors[0].x).toBeCloseTo(STANDARD_STEP_M, 12);
    expect(receptors[11].y - receptors[0].y).toBeCloseTo(STANDARD_STEP_M, 12);
  });

  it('see path differences from 0.5 to 9.9 m without a wide gap', () => {
    const distance = (p: Vec3, e: Emitter): number =>
      Math.hypot(p.x - e.position.x, p.y - e.position.y, p.z - e.position.z);
    const differences = receptors
      .map((p) => Math.abs(distance(p, pair[0]) - distance(p, pair[1])))
      .sort((x, y) => x - y);
    const gaps = differences.slice(1).map((d, i) => d - differences[i]);
    expect(differences[0]).toBeLessThan(0.5);
    expect(differences.at(-1)).toBeGreaterThan(9.8);
    expect(Math.max(...gaps)).toBeLessThan(0.4);
  });

  it('catch a band computed with too few frequencies, as warned in F01', () => {
    // Regular steps over 1/3 octave at 8 kHz. The comb repeats every c / step metres of difference.
    const [lowHz, highHz] = [8000 / 2 ** (1 / 6), 8000 * 2 ** (1 / 6)];
    const regular = (count: number): ReferenceStimulus => {
      const step = (highHz - lowHz) / count;
      const edges = Array.from({ length: count + 1 }, (_, i) => lowHz + i * step);
      return createStimulus(
        edges.slice(1).map((edge) => edge - step / 2),
        edges.slice(1).map((edge, i) => Math.log(edge / edges[i]) / Math.log(highHz / lowHz)),
      );
    };
    const expected = computeReferenceLevelsDb(pair, receptors, createBandStimulus(8000, 1 / 3));
    const worst = (count: number): number =>
      compareLevels(
        expected,
        computeReferenceLevelsDb(pair, receptors, regular(count)),
        receptors,
        25,
      ).worstDb;
    for (const count of [8, 12, 16, 24, 32, 40, 48]) {
      expect(worst(count), `${count} frequencies`).toBeGreaterThan(0.5);
    }
    // The rule of the spec: N = width · Δt / 0.8.
    const enough = Math.ceil(((highHz - lowHz) * (10 / SPEED_OF_SOUND_MPS)) / 0.8);
    expect(worst(enough), `${enough} frequencies`).toBeLessThan(0.15);
  });
});

describe('reference field: comparison of levels', () => {
  const receptors: Vec3[] = [0, 1, 2, 3].map((x) => ({ x, y: 0, z: 0 }));

  it('reports the worst gap, the mean and the share within a limit', () => {
    const gap = compareLevels([90, 80, 70, 60], [90, 80.4, 69, 40], receptors, 25);
    expect(gap.compared).toBe(3);
    expect(gap.worstDb).toBeCloseTo(1, 9);
    expect(gap.meanDb).toBeCloseTo(-0.2, 9);
    expect(gap.percentWithin(0.5)).toBeCloseTo(200 / 3, 9);
    expect(gap.report).toContain('worst at (2.00, 0.00, 0.00): expected 70.00 dB, got 69.00 dB');
  });

  it('never lets a level that is not a number pass, nor a map of another size', () => {
    expect(compareLevels([90, 80, 70, 60], [90, NaN, 70, 60], receptors).worstDb).toBe(Infinity);
    expect(() => compareLevels([90, 80, 70, 60], [90, 80, 70], receptors)).toThrow(
      '3 levels for 4',
    );
    expect(() => compareLevels([90, NaN, 70, 60], [90, 80, 70, 60], receptors)).toThrow(
      'The reference is not a number',
    );
  });
});
