// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { getBuiltinSpeakerMap } from '../library/builtin-speakers.js';
import { sampleDirectivityBalloon, type DirectivityBalloon } from './directivity-balloon.js';
import {
  DirectivityRows,
  DirectivityRowsCache,
  createGainRows,
  createPhaseRows,
  placeTones,
} from './directivity-rows.js';

const HZ = Float64Array.of(20, 100, 440, 1000, 5000, 12345, 20000);

/** A balloon without any symmetry, 73 half planes of 37 angles, like that of an imported loudspeaker. */
function importedBalloon(count = 73): DirectivityBalloon {
  const { balloon } = getBuiltinSpeakerMap().get('builtin-top-12-90x60')!;
  const nodes = count * 37;
  return {
    ...balloon,
    symmetry: 'none',
    polarAnglesDeg: Float32Array.from({ length: 37 }, (_, p) => p * 5),
    meridianAnglesDeg: Float32Array.from({ length: count }, (_, m) => (m * 360) / count),
    attenuationDb: Float32Array.from(
      { length: balloon.frequenciesHz.length * nodes },
      (_, i) => -((i * 7919) % 1000) / 50,
    ),
  };
}

const gainsAt = (rows: DirectivityRows, polarDeg: number, meridianDeg: number): number[] => {
  rows.aim(polarDeg, meridianDeg);
  return Array.from({ length: rows.rowLength }, (_, k) =>
    rows.shares.reduce((sum, share, c) => sum + share * rows.values[rows.starts[c] + k], 0),
  );
};

const DIRECTIONS = Array.from({ length: 400 }, (_, i) => [(i * 37.3) % 180, (i * 131.7) % 360]);

/** A corner of 4 × 4 angles, where a direction often finds the oldest rows beside missing ones. */
const NEAR = Array.from({ length: 400 }, (_, i) => [(i * 7.3) % 15, (i * 3.1) % 14.7]);

describe('DirectivityRows', () => {
  it('gives the balloon at its own angles, for every symmetry', () => {
    const speakers = getBuiltinSpeakerMap();
    const balloons = [
      speakers.get('builtin-top-12-90x60')!.balloon,
      speakers.get('builtin-sub-18-reflex')!.balloon,
      importedBalloon(72),
    ];
    expect(balloons.map(({ symmetry }) => symmetry)).toEqual(['quadrant', 'axial', 'none']);
    for (const balloon of balloons) {
      const rows = createGainRows(balloon, placeTones(balloon.frequenciesHz, HZ), 1e9);
      for (const [polar, meridian] of [
        [0, 0],
        [35, 40],
        [90, 130],
        [120, 200],
        [175, 290],
        [180, 350],
      ]) {
        const onAxis = Array.from(HZ, (hz) => sampleDirectivityBalloon(balloon, 0, 0, hz));
        gainsAt(rows, polar, meridian).forEach((gain, k) => {
          const { magnitudeDb } = sampleDirectivityBalloon(balloon, polar, meridian, HZ[k]);
          // The axis of the random balloon is not at 0 dB
          const axisDb = onAxis[k].magnitudeDb - sampleOffAxis(balloon, HZ[k]);
          expect(20 * Math.log10(gain)).toBeCloseTo(magnitudeDb - axisDb, 3);
        });
      }
    }
  });

  it('gives the same with few rows as with all of them', () => {
    const balloon = importedBalloon();
    const nodes = placeTones(balloon.frequenciesHz, HZ);
    const all = createGainRows(balloon, nodes, 1e9);
    for (const maxBytes of [0, 9 * 28, 100 * 28]) {
      const few = createGainRows(balloon, nodes, maxBytes);
      expect(few.values.byteLength).toBe(Math.max(8 * 28, maxBytes));
      for (const [polar, meridian] of [...DIRECTIONS, ...NEAR]) {
        expect(gainsAt(few, polar, meridian)).toEqual(gainsAt(all, polar, meridian));
      }
    }
  });

  it('computes a row once', () => {
    const made: number[] = [];
    const rows = new DirectivityRows(importedBalloon(), 1, 1e9, (_rows, _start, node) => {
      made.push(node);
    });
    for (const [polar, meridian] of [...DIRECTIONS, ...DIRECTIONS]) rows.aim(polar, meridian);
    expect(new Set(made).size).toBe(made.length);
  });

  it('keeps level and phase of a balloon with off-axis phase', () => {
    const plain = importedBalloon(36);
    const balloon = { ...plain, offAxisPhaseRad: plain.attenuationDb.map((db) => db / 9) };
    const rows = createPhaseRows(balloon, 1e9);
    rows.aim(35, 40);
    const count = balloon.frequenciesHz.length;
    const node = 4 * 37 + 7;
    expect(rows.values[rows.starts[0] + 3]).toBe(balloon.attenuationDb[3 * 36 * 37 + node]);
    expect(rows.values[rows.starts[0] + count + 3]).toBeCloseTo(
      Math.cos(balloon.offAxisPhaseRad[3 * 36 * 37 + node]),
      6,
    );
  });
});

/** Off-axis table on the axis, where a real balloon has 0 dB. */
function sampleOffAxis(balloon: DirectivityBalloon, hz: number): number {
  const flat = { ...balloon, onAxisMagDb: balloon.onAxisMagDb.map(() => 0) };
  return sampleDirectivityBalloon(flat, 0, 0, hz).magnitudeDb;
}

describe('DirectivityRowsCache', () => {
  const create = (balloon: DirectivityBalloon, maxBytes: number) =>
    createGainRows(balloon, placeTones(balloon.frequenciesHz, HZ), maxBytes);
  const FULL = 73 * 37 * 28;

  it('keeps the rows from one map to the next, per balloon and tones', () => {
    const cache = new DirectivityRowsCache(10 * FULL);
    const [a, b] = [importedBalloon(), importedBalloon()];
    const [first] = cache.take([a], '8', create);
    const [other, again] = cache.take([b, a], '8', create);
    expect(again).toBe(first);
    expect(other).not.toBe(first);
    expect(cache.take([a], '4', create)[0]).not.toBe(first);
    expect(cache.take([a], '8', create)[0]).toBe(first);
    expect(cache.byteLength).toBe(3 * FULL);
  });

  it('stays within its limit: drops the oldest, then gives each balloon its share', () => {
    const cache = new DirectivityRowsCache(2.5 * FULL);
    const [a, b, c] = [importedBalloon(), importedBalloon(), importedBalloon()];
    const [first] = cache.take([a], '8', create);
    const [second] = cache.take([b], '8', create);
    cache.take([a], '8', create);
    cache.take([c], '8', create);
    expect(cache.byteLength).toBe(2 * FULL);
    expect(cache.take([a], '8', create)[0]).toBe(first);
    expect(cache.take([b], '8', create)[0]).not.toBe(second);
    const shared = cache.take([a, b, c], '8', create);
    expect(cache.byteLength).toBeLessThanOrEqual(2.5 * FULL);
    expect(shared.every(({ values }) => values.byteLength < FULL)).toBe(true);
    expect(cache.take([c, a, b], '8', create)).toEqual([shared[2], shared[0], shared[1]]);
  });
});
