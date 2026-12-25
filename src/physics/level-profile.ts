// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Levels along the section plane, at ear height on each audience area, for all sources and each group. */

import type { SpeakerDefinition } from '../library/speaker-schema.js';
import type { ProjectScene } from '../model/project-types.js';
import { listActiveGroups, onlyGroup } from './group-sound.js';
import { evaluatePointLevels, type LevelEvaluationOptions } from './summation-solver.js';
import type { Vec3 } from './transform3d.js';

/** Steps shared by all areas beside the fine maps. */
export const FINE_PROFILE_STEPS = 240;
/** The same during a drag. */
export const COARSE_PROFILE_STEPS = 60;
const MIN_STEPS_PER_AREA = 8;
const MIN_CUT_LENGTH_M = 0.1;
/** Rounding errors must not move a plane off the edge of a zone. */
const EDGE_TOLERANCE_M = 1e-9;

/** Part of an audience area that lies in the section plane, at ear height, in meters. */
export interface AudienceCut {
  readonly surfaceId: string;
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

/** Enabled audience zones cut by `Y = scene.sectionBounds.sliceYM`, in project order. */
export function cutAudienceAreas(scene: ProjectScene): AudienceCut[] {
  const { sliceYM } = scene.sectionBounds;
  return scene.surfaces.flatMap((zone) => {
    if (!zone.enabled || zone.role !== 'audience') return [];
    // Room between the plane and the side of the zone, which changes linearly from one end to the other
    const offset = Math.abs(sliceYM - zone.yCenter);
    const roomStart = zone.widthStart / 2 - offset + EDGE_TOLERANCE_M;
    const roomEnd = zone.widthEnd / 2 - offset + EDGE_TOLERANCE_M;
    if (roomStart < 0 && roomEnd < 0) return [];
    const crossing = roomStart / (roomStart - roomEnd);
    const ends = [roomStart < 0 ? crossing : 0, roomEnd < 0 ? crossing : 1].map((u) => ({
      x: zone.xStart + (zone.xEnd - zone.xStart) * u,
      z: zone.zStart + (zone.zEnd - zone.zStart) * u + zone.earHeightM,
    }));
    const [front, rear] = ends[0].x <= ends[1].x ? ends : [ends[1], ends[0]];
    if (rear.x - front.x < MIN_CUT_LENGTH_M - EDGE_TOLERANCE_M) return [];
    return [{ surfaceId: zone.id, xStart: front.x, xEnd: rear.x, zStart: front.z, zEnd: rear.z }];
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

/** Points spread evenly along a cut, both ends included. */
export function spreadAlongCut(cut: AudienceCut, steps: number, y: number): Vec3[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    // The last point lies exactly on the edge
    const t = i / steps;
    return {
      x: cut.xStart * (1 - t) + cut.xEnd * t,
      y,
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
  const { sliceYM } = scene.sectionBounds;
  const cuts = cutAudienceAreas(scene);
  if (cuts.length === 0) return { sliceYM, areas: [] };

  const steps = shareProfileSteps(cuts, totalSteps);
  const pointsByArea = cuts.map((cut, i) => spreadAlongCut(cut, steps[i], sliceYM));
  // All areas at once: the tables of the solver are made once per line, not once per area
  const points = pointsByArea.flat();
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
    sliceYM,
    areas: cuts.map((cut, i) => ({
      ...cut,
      xM: Float32Array.from(pointsByArea[i], ({ x }) => x),
      allDb: all[i],
      groups: groups.map(({ groupId, levels }) => ({ groupId, levelsDb: levels[i] })),
    })),
  };
}
