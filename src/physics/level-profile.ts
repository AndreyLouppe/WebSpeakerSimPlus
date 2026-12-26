// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Levels along the section plane, at ear height on each audience area, for all sources and each group. */

import type { SpeakerDefinition } from '../library/speaker-schema.js';
import type { ProjectScene } from '../model/project-types.js';
import { cutZone, resolveSectionPlane, sectionToWorld } from '../model/section-plane.js';
import { listActiveGroups, onlyGroup } from './group-sound.js';
import { evaluatePointLevels, type LevelEvaluationOptions } from './summation-solver.js';

/** Steps shared by all areas beside the fine maps. */
export const FINE_PROFILE_STEPS = 240;
/** The same during a drag. */
export const COARSE_PROFILE_STEPS = 60;
const MIN_STEPS_PER_AREA = 8;

/** Part of an audience area that lies in the section plane, at ear height, in meters. */
export interface AudienceCut {
  readonly surfaceId: string;
  // Distances along the plane, which are those along X at 0°
  /** Always less than `xEnd`, also when the zone was entered backwards. */
  readonly xStart: number;
  readonly xEnd: number;
  readonly zStart: number;
  readonly zEnd: number;
}

/** Levels along one cut. */
export interface LevelProfileArea extends AudienceCut {
  /** Evenly spaced from `xStart` to `xEnd`, both included. */
  readonly xM: Float32Array;
  readonly allDb: Float32Array;
  /** Each active group alone, in project order; empty when there is only one. */
  readonly groups: readonly { readonly groupId: string; readonly levelsDb: Float32Array }[];
}

/** Levels along the section plane, area by area. */
export interface LevelProfile {
  readonly sliceYM: number;
  readonly areas: readonly LevelProfileArea[];
}

/** Enabled audience zones cut by the plane of the section, in project order. */
export function cutAudienceAreas(scene: ProjectScene): AudienceCut[] {
  const plane = resolveSectionPlane(scene);
  return scene.surfaces.flatMap((zone) => {
    const cut = zone.enabled && zone.role === 'audience' ? cutZone(plane, zone) : null;
    if (!cut) return [];
    return [
      {
        surfaceId: zone.id,
        xStart: cut.dStart,
        xEnd: cut.dEnd,
        zStart: cut.zStart + zone.earHeightM,
        zEnd: cut.zEnd + zone.earHeightM,
      },
    ];
  });
}

/** Steps of each cut: its share of `totalSteps` by length, 8 at least. */
export function shareProfileSteps(cuts: readonly AudienceCut[], totalSteps: number): number[] {
  const lengths = cuts.map(({ xStart, xEnd }) => xEnd - xStart);
  const sum = lengths.reduce((total, length) => total + length, 0);
  return lengths.map((length) =>
    Math.max(MIN_STEPS_PER_AREA, Math.round((totalSteps * length) / sum)),
  );
}

/** Points spread evenly along a cut, both ends included, by their distance along the plane. */
export function spreadAlongCut(cut: AudienceCut, steps: number): { d: number; z: number }[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    // The last point lies exactly on the edge
    const t = i / steps;
    return {
      d: cut.xStart * (1 - t) + cut.xEnd * t,
      z: cut.zStart * (1 - t) + cut.zEnd * t,
    };
  });
}

/** Levels of `scene.bandSelection` along the section plane, computed exactly like the maps. */
export function evaluateLevelProfile(
  scene: ProjectScene,
  speakerMap: ReadonlyMap<string, SpeakerDefinition>,
  totalSteps: number = FINE_PROFILE_STEPS,
  options?: LevelEvaluationOptions,
): LevelProfile {
  const plane = resolveSectionPlane(scene);
  const cuts = cutAudienceAreas(scene);
  if (cuts.length === 0) return { sliceYM: plane.yM, areas: [] };

  const steps = shareProfileSteps(cuts, totalSteps);
  const pointsByArea = cuts.map((cut, i) => spreadAlongCut(cut, steps[i]));
  // All areas at once: the tables of the solver are made once per line, not once per area
  const points = pointsByArea.flat().map(({ d, z }) => sectionToWorld(plane, d, z));
  const starts: number[] = [];
  pointsByArea.reduce((start, own) => {
    starts.push(start);
    return start + own.length;
  }, 0);
  const evaluateByArea = (from: ProjectScene): Float32Array[] => {
    const levels = evaluatePointLevels(from, speakerMap, points, options);
    return pointsByArea.map((own, i) => levels.slice(starts[i], starts[i] + own.length));
  };

  const all = evaluateByArea(scene);
  const active = listActiveGroups(scene);
  const groups = (active.length > 1 ? active : []).map((groupId) => ({
    groupId,
    levels: evaluateByArea(onlyGroup(scene, groupId)),
  }));
  return {
    sliceYM: plane.yM,
    areas: cuts.map((cut, i) => ({
      ...cut,
      xM: Float32Array.from(pointsByArea[i], ({ d }) => d),
      allDb: all[i],
      groups: groups.map(({ groupId, levels }) => ({ groupId, levelsDb: levels[i] })),
    })),
  };
}
