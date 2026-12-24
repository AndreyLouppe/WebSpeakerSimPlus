// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Level statistics on the zones, with the grid and the formulas of the app. */

import {
  CELL_MASK_AUDIENCE,
  CELL_MASK_BACKGROUND,
  computeCoverageStatistics,
  resolvePlanPointSurface,
} from '../../src/physics/coverage-stats.js';
import type { ProjectScene } from '../../src/model/project-types.js';
import { resolveGridSteps, type GridQuality } from '../../src/physics/grid-steps.js';
import { evaluatePlanGrid, evaluatePointLevels } from '../../src/physics/summation-solver.js';
import type { Vec3 } from '../../src/physics/transform3d.js';
import type { Band } from './bands.js';
import { ToolError, listForMessage } from './errors.js';
import type { Project } from './project-file.js';

/** Statistics of one band on one zone, or on all audience zones together when `zone` is `null`. */
export interface CoverageRow {
  readonly band: string;
  readonly zone: string | null;
  readonly points: number;
  readonly meanDb: number | null;
  readonly minDb: number | null;
  readonly maxDb: number | null;
  readonly stdDevDb: number | null;
  readonly within3DbPercent: number | null;
  readonly within6DbPercent: number | null;
  readonly stageMeanDb: number | null;
  readonly audienceMinusStageDb: number | null;
}

/** Points of the plan grid that belong to a zone. */
export interface ZoneCells {
  readonly points: readonly Vec3[];
  /** Audience or stage, as in the maps of the app. */
  readonly mask: Uint8Array;
  /** Position in `scene.surfaces` of the zone each point belongs to. */
  readonly surfaceIndex: Int32Array;
}

/** Levels at or below this value mean that no source reaches the point; the app leaves them out. */
const SILENCE_DB = -115;

/** Checks the zones asked for. `undefined` stands for the usual rows: all together, then each one. */
export function resolveZones(scene: ProjectScene, ids: readonly string[] | undefined): string[] {
  const enabled = scene.surfaces.filter((zone) => zone.enabled);
  if (!ids) {
    const audience = enabled.filter((zone) => zone.role === 'audience').map((zone) => zone.id);
    return audience.length > 1 ? audience : [];
  }
  for (const id of ids) {
    if (!enabled.some((zone) => zone.id === id)) {
      const known = enabled.map((zone) => zone.id);
      throw new ToolError(`No enabled zone "${id}". Zones: ${listForMessage(known)}.`);
    }
  }
  return [...ids];
}

/**
 * Statistics of each band, computed on the fine grid of the app. Without `zoneIds`, the rows of all
 * audience zones together come first, followed by one row per zone when there are several.
 */
export function evaluateCoverage(
  project: Project,
  bands: readonly Band[],
  zoneIds?: readonly string[],
): CoverageRow[] {
  const { scene, speakers } = project;
  const { planStepM } = resolveGridSteps(scene, 'fine');
  const zones = resolveZones(scene, zoneIds);
  const surfaceIndex = zones.length > 0 ? layOutCells(scene, planStepM).surfaceIndex : null;

  return bands.flatMap((band) => {
    const grid = evaluatePlanGrid({ ...scene, bandSelection: band.selection }, speakers, planStepM);
    const rows = zoneIds ? [] : [computeRow(band.label, null, grid.splDb, grid.surfaceMask)];
    for (const zone of zones) {
      rows.push(
        computeRow(band.label, zone, grid.splDb, maskOf(scene, zone, surfaceIndex as Int32Array)),
      );
    }
    return rows;
  });
}

/** Points of the plan grid inside a zone, for quick comparisons of many variants. */
export function listZoneCells(scene: ProjectScene, quality: GridQuality): ZoneCells {
  const all = layOutCells(scene, resolveGridSteps(scene, quality).planStepM);
  const kept = Array.from(all.mask.keys()).filter((i) => all.mask[i] !== CELL_MASK_BACKGROUND);
  return {
    points: kept.map((i) => all.points[i]),
    mask: Uint8Array.from(kept, (i) => all.mask[i]),
    surfaceIndex: Int32Array.from(kept, (i) => all.surfaceIndex[i]),
  };
}

/** Statistics on `cells` only: all audience zones together, and each zone of `zoneIds`. */
export function evaluateCells(
  project: Project,
  band: Band,
  cells: ZoneCells,
  zoneIds: readonly string[],
): { readonly all: CoverageRow; readonly zones: readonly CoverageRow[] } {
  const { scene, speakers } = project;
  const levels = evaluatePointLevels(
    { ...scene, bandSelection: band.selection },
    speakers,
    cells.points,
  );
  return {
    all: computeRow(band.label, null, levels, cells.mask),
    zones: zoneIds.map((zone) =>
      computeRow(band.label, zone, levels, maskOf(scene, zone, cells.surfaceIndex)),
    ),
  };
}

/** Every point of the plan grid, row by row, at the places where the app computes them. */
function layOutCells(scene: ProjectScene, stepM: number): ZoneCells {
  const { xMin, xMax, yMin, yMax } = scene.planBounds;
  const cols = Math.max(2, Math.floor((xMax - xMin) / stepM) + 1);
  const rows = Math.max(2, Math.floor((yMax - yMin) / stepM) + 1);
  const points: Vec3[] = [];
  const mask = new Uint8Array(rows * cols);
  const surfaceIndex = new Int32Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    const y = yMin + (r / (rows - 1)) * (yMax - yMin);
    for (let c = 0; c < cols; c++) {
      const x = xMin + (c / (cols - 1)) * (xMax - xMin);
      const cell = resolvePlanPointSurface(scene.surfaces, x, y, scene.defaultListenerHeightM);
      mask[points.length] = cell.mask;
      surfaceIndex[points.length] = cell.surfaceIndex;
      points.push({ x, y, z: cell.z });
    }
  }
  return { points, mask, surfaceIndex };
}

/** Marks the cells of one zone as audience, whatever its role, and leaves out all the others. */
function maskOf(scene: ProjectScene, zoneId: string, surfaceIndex: Int32Array): Uint8Array {
  const index = scene.surfaces.findIndex((zone) => zone.id === zoneId);
  return Uint8Array.from(surfaceIndex, (i) =>
    i === index ? CELL_MASK_AUDIENCE : CELL_MASK_BACKGROUND,
  );
}

function computeRow(
  band: string,
  zone: string | null,
  levels: Float32Array,
  mask: Uint8Array,
): CoverageRow {
  const stats = computeCoverageStatistics(levels, mask);
  const hasLevel = stats.audienceSampleCount > 0;
  let within6 = 0;
  for (let i = 0; i < levels.length; i++) {
    if (mask[i] !== CELL_MASK_AUDIENCE || levels[i] <= SILENCE_DB) continue;
    if (Math.abs(levels[i] - stats.meanAudienceSplDb) <= 6) within6++;
  }
  return {
    band,
    zone,
    points: stats.audienceSampleCount,
    meanDb: hasLevel ? stats.meanAudienceSplDb : null,
    minDb: hasLevel ? stats.minAudienceSplDb : null,
    maxDb: hasLevel ? stats.maxAudienceSplDb : null,
    stdDevDb: hasLevel ? stats.stdDevAudienceDb : null,
    within3DbPercent: hasLevel ? stats.homogeneityPlusMinus3DbPercent : null,
    within6DbPercent: hasLevel ? (within6 / stats.audienceSampleCount) * 100 : null,
    stageMeanDb: stats.meanStageSplDb,
    audienceMinusStageDb: stats.audienceToStageRejectionDb,
  };
}
