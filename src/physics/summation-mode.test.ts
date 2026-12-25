// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { computeCoherentShare, computeMeanCoherentShare } from './summation-mode.js';

describe('computeMeanCoherentShare', () => {
  const hybrid = { mode: 'hybrid', transitionHz: 250 } as const;

  it.each([
    [100, 150],
    [150, 200],
    [240, 260],
    [100, 1000],
    [250, 700],
    [400, 800],
  ])('is the mean of the share over a band, each octave counting the same: %d to %d Hz', (a, b) => {
    const count = 10000;
    let sum = 0;
    for (let i = 0; i < count; i++) {
      sum += computeCoherentShare(a * Math.pow(b / a, (i + 0.5) / count), hybrid);
    }
    expect(computeMeanCoherentShare(a, b, hybrid)).toBeCloseTo(sum / count, 6);
  });

  it('is exactly 1 and 0 away from the transition, and in the other modes', () => {
    // The solver leaves out the sum that has no share: a rounding error would double its work
    expect(computeMeanCoherentShare(90, 101, hybrid)).toBe(1);
    expect(computeMeanCoherentShare(400, 431, hybrid)).toBe(0);
    expect(computeMeanCoherentShare(200, 300, { ...hybrid, mode: 'coherent' })).toBe(1);
    expect(computeMeanCoherentShare(200, 300, { ...hybrid, mode: 'power' })).toBe(0);
    expect(computeMeanCoherentShare(250, 250, hybrid)).toBeCloseTo(0.5, 12);
  });
});
