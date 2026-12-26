// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Points of the plan and section maps, shared by the app and the MCP server. */

import type { ProjectScene } from '../model/project-types.js';
import { resolveSectionPlane } from '../model/section-plane.js';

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
  const { dMin, dMax } = resolveSectionPlane(scene);
  const { xMin, xMax } = scene.sectionBounds;
  // No finer than at 0°: a short way through the plan would else take longer to compute than a long one
  const sectionSpan = Math.max(5, xMax - xMin, dMax - dMin);
  return quality === 'coarse'
    ? { planStepM: Math.max(0.45, planSpan / 46), sectionStepM: Math.max(0.4, sectionSpan / 46) }
    : { planStepM: Math.max(0.22, planSpan / 96), sectionStepM: Math.max(0.2, sectionSpan / 92) };
}

/** Coordinates of the points of a map along one axis, from one edge to the other, about `stepM` apart. */
export function layOutAxis(min: number, max: number, stepM: number): Float64Array {
  const count = Math.max(2, Math.floor((max - min) / stepM) + 1);
  return Float64Array.from({ length: count }, (_, i) => min + (i / (count - 1)) * (max - min));
}
