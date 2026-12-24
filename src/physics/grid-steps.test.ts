// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { getDemoPresetById } from '../library/demo-presets.js';
import { resolveGridSteps } from './grid-steps.js';
import { evaluatePlanGrid, evaluatePointLevels } from './summation-solver.js';
import { getBuiltinSpeakerMap } from '../library/builtin-speakers.js';

const club = getDemoPresetById('club-cardioid-pa').createScene();

describe('resolveGridSteps', () => {
  it('follows the longest side of the plan and the length of the section', () => {
    expect(resolveGridSteps(club, 'fine').planStepM).toBeCloseTo(25 / 96, 9);
    expect(resolveGridSteps(club, 'fine').sectionStepM).toBeCloseTo(25 / 92, 9);
    expect(resolveGridSteps(club, 'coarse').planStepM).toBeCloseTo(25 / 46, 9);
  });

  it('never goes below the smallest step in a small venue', () => {
    const small = {
      ...club,
      planBounds: { xMin: 0, xMax: 4, yMin: -2, yMax: 2 },
      sectionBounds: { ...club.sectionBounds, xMin: 0, xMax: 4 },
    };
    expect(resolveGridSteps(small, 'fine')).toEqual({ planStepM: 0.22, sectionStepM: 0.2 });
    expect(resolveGridSteps(small, 'coarse')).toEqual({ planStepM: 0.45, sectionStepM: 0.4 });
  });
});

describe('evaluatePointLevels', () => {
  it('gives the value of the map at the centre of a cell', () => {
    const speakers = getBuiltinSpeakerMap();
    const map = evaluatePlanGrid(club, speakers, 1);
    const cells = [0, 77, 200, map.splDb.length - 1];
    const points = cells.map((cell) => {
      const x = club.planBounds.xMin + ((cell % map.cols) / (map.cols - 1)) * 25;
      const y = club.planBounds.yMin + (Math.floor(cell / map.cols) / (map.rows - 1)) * 14;
      const isStage = map.surfaceMask[cell] === 2;
      return { x, y, z: isStage ? 0.9 + 1.55 : 1.65 };
    });
    const levels = evaluatePointLevels(club, speakers, points);
    cells.forEach((cell, i) => expect(levels[i]).toBeCloseTo(map.splDb[cell], 4));
  });
});
