// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Level statistics on the zones, with the grid and the formulas of the app. */

import type { ProjectScene } from '../../src/model/project-types.js';
import { prepareEarHeight } from '../../src/model/zone-geometry.js';
import {
  CELL_MASK_AUDIENCE,
  CELL_MASK_BACKGROUND,
  CELL_MASK_STAGE,
  SILENCE_SPL_DB,
  computeCoverageStatistics,
  computeToleranceShares,
  preparePlanSurfaces,
} from '../../src/physics/coverage-stats.js';
import { roundShares } from '../../src/model/relative-reading.js';
import { layOutAxis, resolveGridSteps } from '../../src/physics/grid-steps.js';
import { evaluatePointLevels } from '../../src/physics/summation-solver.js';
import type { Vec3 } from '../../src/physics/transform3d.js';
import type { Band } from './bands.js';
import { ToolError, listForMessage } from './errors.js';
import { short } from './format.js';
import type { Project } from './project-file.js';
import type { Pause } from './tool.js';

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
  /** With a tolerance: shares around the mean of all audience zones, in whole percent. */
  readonly tolerance?: {
    readonly averageDb: number;
    readonly withinPercent: number;
    readonly louderPercent: number;
    readonly quieterPercent: number;
  } | null;
}

/** Points where the zones are judged. The lists hold positions in `points`. */
export interface ZoneCells {
  readonly points: readonly Vec3[];
  /** Points of the map of the app: where zones overlap, only one of them counts. */
  readonly audience: readonly number[];
  readonly stage: readonly number[];
  /** Points of each zone as if it were alone, by ID. */
  readonly zones: ReadonlyMap<string, readonly number[]>;
}

/** `thinOut` keeps at least this many points of a zone, when it has them. */
const MIN_POINTS_KEPT = 120;
/** `thinOut` keeps at least one point out of this many. */
const MAX_THINNING = 4;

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
 * Statistics of each band on the fine grid of the app. Without `zoneIds`, the rows of all audience
 * zones together come first, followed by one row per zone when there are several.
 */
export async function evaluateCoverage(
  project: Project,
  bands: readonly Band[],
  zoneIds: readonly string[] | undefined,
  pause: Pause,
  toleranceDb?: number,
): Promise<CoverageRow[]> {
  const cells = listZoneCells(project.scene, resolveZones(project.scene, zoneIds));
  if (zoneIds) assertHavePoints(project.scene, cells);
  const rows: CoverageRow[] = [];
  for (const band of bands) {
    const { all, zones } = evaluateCells(project, band, cells, toleranceDb);
    rows.push(...(zoneIds ? [] : [all]), ...zones);
    await pause();
  }
  return rows;
}

/** Points of the fine plan grid of the app that lie in a zone, sorted for the rows of `zoneIds`. */
export function listZoneCells(scene: ProjectScene, zoneIds: readonly string[]): ZoneCells {
  const { surfaces, planBounds, defaultListenerHeightM } = scene;
  const { planStepM } = resolveGridSteps(scene, 'fine');
  const xs = layOutAxis(planBounds.xMin, planBounds.xMax, planStepM);
  const ys = layOutAxis(planBounds.yMin, planBounds.yMax, planStepM);

  const points: Vec3[] = [];
  const audience: number[] = [];
  const stage: number[] = [];
  const zones = new Map(zoneIds.map((id) => [id, [] as number[]]));
  const judged = surfaces.filter((zone) => zones.has(zone.id));
  const findSurface = preparePlanSurfaces(surfaces, defaultListenerHeightM);
  const earHeights = judged.map((zone) => ({ zone, earHeightAt: prepareEarHeight(zone) }));
  for (const y of ys) {
    for (const x of xs) {
      const top = findSurface(x, y);
      if (top.mask === CELL_MASK_BACKGROUND) continue;
      const topIndex = points.push({ x, y, z: top.z }) - 1;
      (top.mask === CELL_MASK_AUDIENCE ? audience : stage).push(topIndex);
      for (const { zone, earHeightAt } of earHeights) {
        const z = earHeightAt(x, y);
        if (z === null) continue;
        const isOnTop = surfaces[top.surfaceIndex] === zone;
        zones.get(zone.id)?.push(isOnTop ? topIndex : points.push({ x, y, z }) - 1);
      }
    }
  }
  return { points, audience, stage, zones };
}

/** Fails when a zone lies between the points of the grid, where neither the app nor the server looks. */
export function assertHavePoints(scene: ProjectScene, cells: ZoneCells): void {
  for (const [id, list] of cells.zones) {
    if (list.length > 0) continue;
    const step = short(resolveGridSteps(scene, 'fine').planStepM);
    throw new ToolError(
      `The zone ${id} is too small, or outside the venue: no point of the map is in it (one every ${step} m). Make it larger or the venue smaller, or use evaluate_points with a line.`,
    );
  }
}

/** A part of the points, spread evenly, for quick comparisons of many variants. */
export function thinOut(cells: ZoneCells, isStageNeeded: boolean): ZoneCells {
  const points: Vec3[] = [];
  const moved = new Map<number, number>();
  const thin = (list: readonly number[]): number[] => {
    const share = 1 / Math.min(MAX_THINNING, Math.max(1, list.length / MIN_POINTS_KEPT));
    return list
      .filter((_, i) => (i * 0.618034) % 1 < share)
      .map((index) => {
        const known = moved.get(index);
        if (known !== undefined) return known;
        moved.set(index, points.length);
        return points.push(cells.points[index]) - 1;
      });
  };
  return {
    zones: new Map([...cells.zones].map(([id, list]) => [id, thin(list)])),
    audience: cells.zones.size > 0 ? [] : thin(cells.audience),
    stage: isStageNeeded ? thin(cells.stage) : [],
    points,
  };
}

/** Statistics on `cells`: all audience zones together, and each zone apart. */
export function evaluateCells(
  project: Project,
  band: Band,
  cells: ZoneCells,
  toleranceDb?: number,
): { readonly all: CoverageRow; readonly zones: readonly CoverageRow[] } {
  const { scene, speakers } = project;
  const levels = evaluatePointLevels(
    { ...scene, bandSelection: band.selection },
    speakers,
    cells.points,
  );
  const all = computeRow(band.label, null, levels, cells.audience, cells.stage);
  const zones = [...cells.zones].map(([id, list]) => computeRow(band.label, id, levels, list, []));
  if (toleranceDb === undefined) return { all, zones };
  // Every row is judged against the average of the map
  const average = all.meanDb;
  const judge = (row: CoverageRow, list: readonly number[]): CoverageRow => ({
    ...row,
    tolerance:
      average === null || row.meanDb === null
        ? null
        : computeShares(levels, list, average, toleranceDb),
  });
  return {
    all: judge(all, cells.audience),
    zones: [...cells.zones.values()].map((list, i) => judge(zones[i], list)),
  };
}

function computeShares(
  levels: Float32Array,
  list: readonly number[],
  averageDb: number,
  toleranceDb: number,
): NonNullable<CoverageRow['tolerance']> {
  const picked = Float32Array.from(list, (i) => levels[i]);
  const mask = new Uint8Array(picked.length).fill(CELL_MASK_AUDIENCE);
  const shares = computeToleranceShares(picked, mask, averageDb, toleranceDb);
  return { averageDb, ...roundShares(shares) };
}

function computeRow(
  band: string,
  zone: string | null,
  levels: Float32Array,
  audience: readonly number[],
  stage: readonly number[],
): CoverageRow {
  const picked = Float32Array.from([...audience, ...stage], (i) => levels[i]);
  const mask = new Uint8Array(picked.length).fill(CELL_MASK_STAGE);
  const stats = computeCoverageStatistics(
    picked,
    mask.fill(CELL_MASK_AUDIENCE, 0, audience.length),
  );
  const hasLevel = stats.audienceSampleCount > 0;
  const within6 = picked
    .subarray(0, audience.length)
    .filter((v) => v > SILENCE_SPL_DB && Math.abs(v - stats.meanAudienceSplDb) <= 6).length;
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
