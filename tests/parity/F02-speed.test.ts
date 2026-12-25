// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * AC9 of `docs/parity/features/F02-summation-mode.md`, written from the spec: hybrid costs at most 1.3
 * times the coherent map of the same scene and band. `speed-ratio.ts` explains the measurement. Each
 * test also checks that hybrid changes the map: a mode that is ignored costs nothing.
 */

import { describe, expect, it } from 'vitest';
import { singleBand } from './reference-field.js';
import {
  BROADBAND,
  DEMO_VENUES,
  NOISE,
  SPEED_TEST_OPTIONS,
  captureRequest,
  computeLargestChangeDb,
  measureInTurn,
} from './speed-ratio.js';

describe.each(DEMO_VENUES)('F02 AC9 · $id', ({ scene }) => {
  it.each([
    { name: 'broadband', bandSelection: BROADBAND },
    { name: '1 octave at 250 Hz', bandSelection: singleBand(250, 1) },
  ])('hybrid, at most 1.3 × coherent, $name', SPEED_TEST_OPTIONS, ({ bandSelection }) => {
    const summation = { mode: 'hybrid', transitionHz: 250 } as const;
    const requests = [
      captureRequest({ ...scene, bandSelection }, 'coarse'),
      captureRequest({ ...scene, bandSelection, summation }, 'coarse'),
    ];
    const limit = 1.3 * NOISE;
    const [coherent, hybrid] = measureInTurn(requests, limit);
    const changeDb = computeLargestChangeDb(hybrid.plan, coherent.plan);
    expect(changeDb, 'change of the map in dB').toBeGreaterThan(1);
    const times = `${hybrid.shortestMs.toFixed(1)} ms, coherent ${coherent.shortestMs.toFixed(1)} ms`;
    expect(hybrid.shortestMs / coherent.shortestMs, times).toBeLessThan(limit);
  });
});
