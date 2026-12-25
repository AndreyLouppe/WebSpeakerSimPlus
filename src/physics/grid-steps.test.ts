// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { getDemoPresetById } from '../library/demo-presets.js';
import { layOutAxis, resolveGridSteps } from './grid-steps.js';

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

describe('layOutAxis', () => {
  it('spreads the points from one edge to the other, never further apart than twice the step', () => {
    expect([...layOutAxis(-1, 1, 0.5)]).toEqual([-1, -0.5, 0, 0.5, 1]);
    expect([...layOutAxis(0, 1.1, 0.5)]).toEqual([0, 0.55, 1.1]);
    expect([...layOutAxis(3, 3.1, 0.5)]).toEqual([3, 3.1]);
  });
});
