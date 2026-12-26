// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Scenes for the tests of zones: nothing but zones. No test itself. */

import { getDemoPresetById } from '../library/demo-presets.js';
import type { AudienceSurface, ProjectScene } from './project-types.js';

/** The club without its objects. */
export function createEmptyScene(): ProjectScene {
  const scene = getDemoPresetById('club-cardioid-pa').createScene();
  return { ...scene, surfaces: [], pointSources: [], subArrays: [], virtualMics: [] };
}

/** 10 m deep and 12 m wide from X = 4 on, level. */
export function zoneOf(patch: Partial<AudienceSurface>): AudienceSurface {
  return {
    id: 'zone',
    name: 'Zone',
    role: 'audience',
    enabled: true,
    xStart: 4,
    xEnd: 14,
    yCenter: 0,
    widthStart: 12,
    widthEnd: 12,
    zStart: 0,
    zEnd: 0,
    earHeightM: 1.6,
    ...patch,
  };
}
