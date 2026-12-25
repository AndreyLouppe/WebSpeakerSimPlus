// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * AC10 of `docs/parity/features/F05-sub-array-parity.md`, written from the spec alone: 8 × 3 boxes
 * cost at most 1.15 times 24 × 1, at the coarse and at the fine step of the application.
 *
 * Only times of the same run are compared, so the speed of the machine does not matter. The arrays
 * take turns, and the median of the ratios of all rounds counts.
 */

import { expect, it } from 'vitest';
import { getBuiltinSpeakerMap } from '../../src/library/builtin-speakers.js';
import { DEMO_VENUE_PRESETS } from '../../src/library/demo-presets.js';
import type { ProjectScene } from '../../src/model/project-types.js';
import { expandSceneRadiators } from '../../src/physics/radiator-expander.js';
import { evaluatePlanGrid, evaluateSectionGrid } from '../../src/physics/summation-solver.js';

const HIGHEST_RATIO = 1.15;

const speakers = getBuiltinSpeakerMap();
const club = DEMO_VENUE_PRESETS[0].createScene();
const { planBounds: plan, sectionBounds: section } = club;
const planSpan = Math.max(plan.xMax - plan.xMin, plan.yMax - plan.yMin);
const sectionSpan = Math.max(section.xMax - section.xMin, section.zMax - section.zMin);

/** An array alone in the club. At a single frequency, any extra work for the layers shows most. */
function arrayOf(boxCount: number, boxesPerColumn: number): ProjectScene {
  return {
    ...club,
    bandSelection: { kind: 'single', frequencyHz: 63 },
    pointSources: [],
    subArrays: [{ ...club.subArrays[0], mode: 'broadside', boxCount, boxesPerColumn }],
  };
}

// The steps of `SimulationController`: during a drag, and for the map that stays.
it.each([
  ['coarse', Math.max(0.45, planSpan / 46), Math.max(0.4, sectionSpan / 46), 20],
  ['fine', Math.max(0.22, planSpan / 96), Math.max(0.2, sectionSpan / 92), 10],
])(
  'F05 AC10: 8 × 3 boxes cost no more than 24 × 1, %s step',
  (_name, planStep, sectionStep, rounds) => {
    // 8 × 4 checks the measurement itself, which has to notice a third more boxes.
    const scenes = [arrayOf(24, 1), arrayOf(8, 3), arrayOf(8, 4)];
    const boxes = scenes.map((scene) => expandSceneRadiators(scene, speakers).length);
    expect(boxes).toEqual([24, 24, 32]);

    // Compared inside each round: the machine can change its speed by a fifth from one to the next.
    const times: number[][] = scenes.map(() => []);
    const ratio = (i: number): number => {
      const ratios = times[i].map((time, round) => time / times[0][round]).sort((a, b) => a - b);
      return ratios[ratios.length >> 1];
    };
    for (let i = 0; i < rounds || (i < 3 * rounds && ratio(1) > HIGHEST_RATIO); i++) {
      for (let turn = 0; turn < scenes.length; turn++) {
        const side = (i + turn) % scenes.length;
        const start = performance.now();
        evaluatePlanGrid(scenes[side], speakers, planStep);
        evaluateSectionGrid(scenes[side], speakers, sectionStep);
        times[side].push(performance.now() - start);
      }
    }
    expect(ratio(2), '8 × 4 against 24 × 1').toBeGreaterThan(HIGHEST_RATIO);
    expect(ratio(1), '8 × 3 against 24 × 1').toBeLessThanOrEqual(HIGHEST_RATIO);
  },
  30_000,
);
