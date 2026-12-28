// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import type {
  GllBaseFilter,
  GllFilterBank,
  GllFilterGroup,
  GllIirFilterParams,
} from './gll-container-parser.js';
import { compileFilterGroup } from './gll-filter-response.js';

const makeGroup = (
  filters: readonly Partial<GllBaseFilter>[],
  bank: Partial<GllFilterBank> = {},
): GllFilterGroup => ({
  label: 'G',
  key: 'g',
  filters: [
    {
      label: 'first',
      key: 'first',
      bank: {
        bypass: false,
        invertPolarity: false,
        muteInput: false,
        gainDb: 0,
        delaySec: 0,
        filters: filters.map((filter) => ({
          kind: 1,
          label: '',
          key: '',
          bypass: false,
          invertPolarity: false,
          gainDb: 0,
          delaySec: 0,
          logSpectrum: null,
          linearSpectrum: null,
          iirParams: null,
          ...filter,
        })),
        ...bank,
      },
    },
  ],
});

const analog = (params: Partial<GllIirFilterParams>) =>
  compileFilterGroup(
    makeGroup([
      {
        iirParams: {
          filterType: 0,
          filterShape: 0,
          order: 4,
          freqCritHz: 1000,
          alignment: 1,
          qFactor: 1,
          parametricGainDb: 0,
          ...params,
        },
      },
    ]),
  )!;

const levelAt = (filter: { at: (hz: number) => { re: number; im: number } }, hz: number) => {
  const { re, im } = filter.at(hz);
  return 20 * Math.log10(Math.hypot(re, im));
};

describe('filters of a GLL file', () => {
  it.each([1, 2, 3, 4, 5, 8])('gives a Butterworth of order %i its own slope', (order) => {
    for (const [filterType, farHz] of [
      [0, 16000],
      [1, 62.5],
    ]) {
      const filter = analog({ filterType, order });
      expect(levelAt(filter, 1000)).toBeCloseTo(-3.01, 2);
      expect(levelAt(filter, farHz)).toBeCloseTo(-24.08 * order, 1);
    }
  });

  it('sums the two ways of a Linkwitz-Riley crossover to a flat level', () => {
    const [low, high] = [0, 1].map((filterType) => analog({ filterType, filterShape: 1 }));
    expect(levelAt(low, 1000)).toBeCloseTo(-6.02, 2);
    for (const hz of [200, 700, 1000, 3000]) {
      const [a, b] = [low.at(hz), high.at(hz)];
      expect(Math.hypot(a.re + b.re, a.im + b.im)).toBeCloseTo(1, 6);
    }
  });

  it.each([
    [1, -3.01],
    [2, -6.02],
  ])('sets a Bessel filter of alignment %i to %f dB', (alignment, db) => {
    expect(levelAt(analog({ filterShape: 2, alignment }), 1000)).toBeCloseTo(db, 2);
  });

  it('gives a peak its full gain in the middle and measures its width without the gain', () => {
    const peakOf = (filterType: number, parametricGainDb: number) =>
      analog({ filterType, filterShape: 3, order: 2, qFactor: 2, parametricGainDb });
    const boost = peakOf(3, 12);
    expect(levelAt(boost, 1000)).toBeCloseTo(12, 6);
    expect(levelAt(boost, 20)).toBeCloseTo(0, 1);
    // At the edge of the band pass, (1 + g) / 2 in phase and (g - 1) / 2 across
    const g = 10 ** (12 / 20);
    const edgeHz = 1000 * (Math.sqrt(1 + 1 / 16) + 1 / 4);
    expect(levelAt(boost, edgeHz)).toBeCloseTo(10 * Math.log10((1 + g * g) / 2), 6);
    // Only the symmetric peak cuts by what it boosts
    expect(levelAt(peakOf(4, -12), edgeHz)).toBeCloseTo(-levelAt(peakOf(4, 12), edgeHz), 6);
    expect(levelAt(peakOf(3, -12), edgeHz)).toBeGreaterThan(-levelAt(boost, edgeHz) + 1);
  });

  it.each([1, 2])('raises only one end with a shelf of order %i', (order) => {
    const shelf = (filterType: number) =>
      analog({ filterType, filterShape: 3, order, qFactor: 0.7, parametricGainDb: 6 });
    expect([levelAt(shelf(5), 5), levelAt(shelf(5), 90000)]).toEqual([
      expect.closeTo(6, 1),
      expect.closeTo(0, 1),
    ]);
    expect([levelAt(shelf(6), 5), levelAt(shelf(6), 90000)]).toEqual([
      expect.closeTo(0, 1),
      expect.closeTo(6, 1),
    ]);
  });

  it('turns only the phase with an all-pass', () => {
    const filter = analog({ filterType: 2, filterShape: 3, order: 2, qFactor: 0.7 });
    expect(levelAt(filter, 700)).toBeCloseTo(0, 6);
    expect(filter.at(1000).re).toBeCloseTo(-1, 6);
  });

  it.each([true, false])(
    'reads a measured spectrum between its points, delay included (complex: %s)',
    (isComplex) => {
      // 6 dB down and 20 ms late: a phase that turns by 84 degrees from point to point
      const count = 4097;
      const delaySec = 0.02;
      const phaseAt = (i: number) => -2 * Math.PI * ((i * 24000) / (count - 1)) * delaySec;
      const row = (get: (i: number) => number) =>
        Float64Array.from({ length: count }, (_, i) => get(i));
      const filter = compileFilterGroup(
        makeGroup(
          [
            {
              kind: 2,
              linearSpectrum: {
                isComplex,
                first: row((i) => (isComplex ? 0.5 * Math.cos(phaseAt(i)) : 0.5)),
                second: row((i) => (isComplex ? 0.5 * Math.sin(phaseAt(i)) : phaseAt(i))),
                sampleRateHz: 48000,
              },
            },
          ],
          { gainDb: 20, delaySec: 0.001 },
        ),
      )!;
      expect(filter.delaySec).toBeCloseTo(0.021, 6);
      for (const hz of [31.5, 100.3, 1003, 12345]) {
        expect(levelAt(filter, hz)).toBeCloseTo(13.98, 1);
        const { re, im } = filter.at(hz);
        const late = Math.atan2(im, re) + 2 * Math.PI * hz * 0.021;
        expect(Math.cos(late)).toBeCloseTo(1, 4);
      }
    },
  );

  it('has nothing to do without a filter, and mutes a muted input', () => {
    expect(compileFilterGroup(undefined)).toBeNull();
    expect(compileFilterGroup(makeGroup([], { bypass: true }))).toBeNull();
    expect(compileFilterGroup(makeGroup([], { muteInput: true }))!.at(100)).toEqual({
      re: 0,
      im: 0,
    });
  });
});
