// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Grid resolution of the plan and section maps, shared by the app and the MCP server. */

import type { ProjectScene } from '../model/project-types.js';

/** `coarse` while the user drags something, `fine` for the final map and all displayed figures. */
export type GridQuality = 'coarse' | 'fine';

/** Distance between two computed points, in meters: about 46 cells per side when coarse, 96 when fine. */
export function resolveGridSteps(
  scene: ProjectScene,
  quality: GridQuality,
): { readonly planStepM: number; readonly sectionStepM: number } {
  const planSpan = Math.max(
    5,
    scene.planBounds.xMax - scene.planBounds.xMin,
    scene.planBounds.yMax - scene.planBounds.yMin,
  );
  const sectionSpan = Math.max(5, scene.sectionBounds.xMax - scene.sectionBounds.xMin);
  return quality === 'coarse'
    ? { planStepM: Math.max(0.45, planSpan / 46), sectionStepM: Math.max(0.4, sectionSpan / 46) }
    : { planStepM: Math.max(0.22, planSpan / 96), sectionStepM: Math.max(0.2, sectionSpan / 92) };
}
