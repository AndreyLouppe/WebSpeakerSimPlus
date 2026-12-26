// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { BROADBAND_PRECISIONS } from '../../physics/broadband-tones.js';
import {
  PRECISION_OPTIONS,
  describePrecision,
  formatPrecisionError,
  resolvePrecisionOption,
} from './precision-options.js';

describe('precision of broadband maps in words', () => {
  it('offers every precision once, with the names and errors of the spec', () => {
    expect(PRECISION_OPTIONS.map(({ tones }) => tones).sort((a, b) => a - b)).toEqual([
      ...BROADBAND_PRECISIONS,
    ]);
    expect(
      PRECISION_OPTIONS.map((option) => [
        option.label,
        formatPrecisionError({ broadbandPrecision: option.tones as never }),
      ]),
    ).toEqual(
      [
        ['Draft (4 tones per 1/3 octave)', 1.5, 0.3],
        ['Standard (8)', 0.6, 0.15],
        ['High (16)', 0.3, 0.06],
        ['Very high (32)', 0.1, 0.02],
        ['As before (1)', 3.3, 0.8],
      ].map(([label, largest, usual]) => [
        label,
        `Within ${largest} dB at 999 places of 1000, ${usual} dB as a rule (dBA)`,
      ]),
    );
  });

  it('takes the default for what is absent or damaged', () => {
    expect(resolvePrecisionOption({}).name).toBe('Standard');
    expect(resolvePrecisionOption({ broadbandPrecision: 5 as never }).name).toBe('Standard');
    expect(describePrecision({ broadbandPrecision: 1 })).toMatch(/^As before, 1 tone per 1\/3/);
  });
});
