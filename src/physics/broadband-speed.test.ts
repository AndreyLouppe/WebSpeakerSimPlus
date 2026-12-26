// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * AC6 of F29: the finer broadband maps against the calculation from before, on one core. Node has no web
 * workers: for several, the time of the share that one of three computes.
 */

import { expect, it } from 'vitest';
import {
  captureRequest,
  DEMO_VENUES,
  measureInTurn,
  NOISE,
  SPEED_TEST_OPTIONS,
} from '../../tests/parity/speed-ratio.js';

/** Spec: 1.5 on one core. */
const FINE_LIMIT = 1.5 * NOISE;
/** Spec: during a drag not slower than before. */
const COARSE_LIMIT = 1 * NOISE;
/** A third of the rows, on one of three workers: a third of the time, and the tables. */
const PART_LIMIT = 0.5;

it.each(DEMO_VENUES)(
  'fine map with 8 tones, and a third of it: $id',
  SPEED_TEST_OPTIONS,
  (venue) => {
    const fine = captureRequest(venue.scene, 'fine');
    const before = { ...fine, scene: { ...venue.scene, broadbandPrecision: 1 as const } };
    const [old, now] = measureInTurn([before, fine], FINE_LIMIT);
    expect(now.shortestMs / old.shortestMs).toBeLessThan(FINE_LIMIT);

    const part = { ...fine, part: { index: 1, count: 3 } };
    const [whole, third] = measureInTurn([fine, part], PART_LIMIT);
    expect(third.shortestMs / whole.shortestMs).toBeLessThan(PART_LIMIT);
  },
);

it.each(DEMO_VENUES)('coarse map during a drag: $id', SPEED_TEST_OPTIONS, (venue) => {
  const coarse = captureRequest({ ...venue.scene, broadbandPrecision: 32 }, 'coarse');
  const before = { ...coarse, scene: { ...venue.scene, broadbandPrecision: 1 as const } };
  const [old, now] = measureInTurn([before, coarse], COARSE_LIMIT);
  expect(now.shortestMs / old.shortestMs).toBeLessThan(COARSE_LIMIT);
});
