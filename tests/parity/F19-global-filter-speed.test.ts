// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * AC7 of `docs/parity/features/F19-global-filter.md`: a drag takes no longer with 8 global bands
 * than without. Only times of the same run are compared, in turns, and the median of the ratios of
 * all rounds counts.
 */

import { expect, it } from 'vitest';
import { getBuiltinSpeakerMap } from '../../src/library/builtin-speakers.js';
import { DEMO_VENUE_PRESETS } from '../../src/library/demo-presets.js';
import { MAX_EQ_BANDS } from '../../src/model/filter-chain.js';
import type { ProjectScene } from '../../src/model/project-types.js';
import { evaluatePlanGrid, evaluateSectionGrid } from '../../src/physics/summation-solver.js';

const HIGHEST_RATIO = 1.15;

const speakers = getBuiltinSpeakerMap();
const club = DEMO_VENUE_PRESETS[0].createScene();
const eqBands = Array.from({ length: MAX_EQ_BANDS }, (_, i) => ({
  id: `eq-${i + 1}`,
  enabled: true,
  type: 'peaking' as const,
  frequencyHz: 63 * 2 ** i,
  gainDb: -3,
  q: 2,
}));

it.each<[string, ProjectScene['bandSelection'], number]>([
  ['a single frequency', { kind: 'single', frequencyHz: 1000 }, 20],
  [
    'broadband',
    {
      kind: 'band-average',
      label: 'Broadband',
      minHz: 25,
      maxHz: 20000,
      weighting: 'A',
      spectrumShape: 'pink',
    },
    8,
  ],
])(
  'F19 AC7: 8 global bands cost no time in a drag, %s',
  (_name, bandSelection, rounds) => {
    const plain: ProjectScene = { ...club, bandSelection };
    const scenes = [plain, { ...plain, globalFilter: { eqBands } }];
    const ratios: number[] = [];
    const median = (): number => [...ratios].sort((a, b) => a - b)[ratios.length >> 1];
    for (let i = 0; i < rounds || (i < 3 * rounds && median() > HIGHEST_RATIO); i++) {
      const times = [0, 0];
      for (const side of i % 2 ? [1, 0] : [0, 1]) {
        const start = performance.now();
        evaluatePlanGrid(scenes[side], speakers, 0.45);
        evaluateSectionGrid(scenes[side], speakers, 0.4);
        times[side] = performance.now() - start;
      }
      ratios.push(times[1] / times[0]);
    }
    expect(median()).toBeLessThanOrEqual(HIGHEST_RATIO);
  },
  30_000,
);
