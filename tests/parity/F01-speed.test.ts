// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * AC7 of `docs/parity/features/F01-mapping-bandwidth.md`, written from the spec: on the three demo
 * venues, a fine map in any band width costs at most twice the broadband map, and a coarse map at
 * most the broadband coarse map. `speed-ratio.ts` explains the measurement. Each test also checks
 * that the band changes the map: a width that is ignored costs nothing.
 */

import { describe, expect, it } from 'vitest';
import type { AnalysisBandSelection } from '../../src/model/project-types.js';
import { singleBand } from './reference-field.js';
import {
  BROADBAND,
  DEMO_VENUES,
  NOISE,
  SPEED_TEST_OPTIONS,
  captureRequest,
  computeLargestChangeDb,
  computePlan,
  measureInTurn,
} from './speed-ratio.js';

/** For each width, the centre of the list with the widest band in hertz, so the most frequencies. */
const BANDS = [
  { width: '1/3 octave at 16 kHz', centerHz: 16000, octaves: 1 / 3 },
  { width: '1 octave at 12.5 kHz', centerHz: 12500, octaves: 1 },
  { width: '3 octaves at 8 kHz', centerHz: 8000, octaves: 3 },
];

describe.each(DEMO_VENUES)('F01 AC7 · $id', ({ scene }) => {
  it.each([
    { quality: 'fine', maxRatio: 2 },
    { quality: 'coarse', maxRatio: 1 },
  ] as const)(
    '$quality map of a band, at most $maxRatio × broadband',
    SPEED_TEST_OPTIONS,
    ({ quality, maxRatio }) => {
      const request = (bandSelection: AnalysisBandSelection) =>
        captureRequest({ ...scene, bandSelection }, quality);
      const limit = maxRatio * NOISE;
      const [broadband, ...bands] = measureInTurn(
        [request(BROADBAND), ...BANDS.map((b) => request(singleBand(b.centerHz, b.octaves)))],
        limit,
      );
      bands.forEach(({ shortestMs, plan }, i) => {
        const { width, centerHz } = BANDS[i];
        const changeDb = computeLargestChangeDb(plan, computePlan(request(singleBand(centerHz))));
        expect(changeDb, `${width}: change of the map in dB`).toBeGreaterThan(1);
        const times = `${shortestMs.toFixed(1)} ms, broadband ${broadband.shortestMs.toFixed(1)} ms`;
        expect(shortestMs / broadband.shortestMs, `${width}: ${times}`).toBeLessThan(limit);
      });
    },
  );
});

it('speed: the same map measured twice gives a ratio of 1', SPEED_TEST_OPTIONS, () => {
  const request = captureRequest(DEMO_VENUES[0].scene, 'coarse');
  const [first, second] = measureInTurn([request, request], NOISE, true);
  const ratio = first.shortestMs / second.shortestMs;
  expect(Math.max(ratio, 1 / ratio)).toBeLessThan(NOISE);
});
