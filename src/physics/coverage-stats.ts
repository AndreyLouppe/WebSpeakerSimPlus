// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Audience/stage surface Z-elevation lookup and SPL coverage homogeneity / rejection statistics.
 */

import type { AudienceSurface } from '../model/project-types.js';
import { prepareEarHeight } from '../model/zone-geometry.js';

/** Summary audience SPL distribution and audience-to-stage rejection metrics for a plan grid. */
export interface CoverageStatistics {
  readonly audienceSampleCount: number;
  readonly meanAudienceSplDb: number;
  readonly minAudienceSplDb: number;
  readonly maxAudienceSplDb: number;
  readonly stdDevAudienceDb: number;
  /** Percentage of audience receptor cells within +/- 3 dB of `meanAudienceSplDb`. */
  readonly homogeneityPlusMinus3DbPercent: number;
  readonly stageSampleCount: number;
  readonly meanStageSplDb: number | null;
  /** `meanAudienceSplDb - meanStageSplDb` in dB when a stage surface is present. */
  readonly audienceToStageRejectionDb: number | null;
}

/** Surface classification per grid cell: 0 = background floor, 1 = audience zone, 2 = stage zone. */
/** Surface classification code for background floor grid cells. */
export const CELL_MASK_BACKGROUND = 0;
/** Surface classification code for audience listening zone grid cells. */
export const CELL_MASK_AUDIENCE = 1;
/** Surface classification code for stage rejection zone grid cells. */
export const CELL_MASK_STAGE = 2;

/** What listeners stand on at one place of the plan. */
export interface PlanPointSurface {
  readonly z: number;
  readonly mask: number;
  readonly surfaceIndex: number;
}

/**
 * Resolves listener ear height `z`, surface classification `mask` and position `surfaceIndex` in
 * `surfaces` (`-1` on the background) at world `(x, y)`.
 */
export function resolvePlanPointSurface(
  surfaces: readonly AudienceSurface[],
  x: number,
  y: number,
  defaultZ: number,
): PlanPointSurface {
  return preparePlanSurfaces(surfaces, defaultZ)(x, y);
}

/** `resolvePlanPointSurface` for many places: the shape of each zone is worked out once. */
export function preparePlanSurfaces(
  surfaces: readonly AudienceSurface[],
  defaultZ: number,
): (x: number, y: number) => PlanPointSurface {
  const earHeights = surfaces.map(prepareEarHeight);
  return (x, y) => findHighestSurface(surfaces, earHeights, x, y, defaultZ);
}

function findHighestSurface(
  surfaces: readonly AudienceSurface[],
  earHeights: readonly ReturnType<typeof prepareEarHeight>[],
  x: number,
  y: number,
  defaultZ: number,
): PlanPointSurface {
  let chosenZ = defaultZ;
  let chosenMask = CELL_MASK_BACKGROUND;
  let chosenIndex = -1;
  let highestAudienceZ = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < surfaces.length; i++) {
    const surf = surfaces[i];
    const z = earHeights[i](x, y);
    if (z === null) continue;

    if (surf.role === 'audience') {
      if (z >= highestAudienceZ) {
        highestAudienceZ = z;
        chosenZ = z;
        chosenMask = CELL_MASK_AUDIENCE;
        chosenIndex = i;
      }
    } else if (chosenMask === CELL_MASK_BACKGROUND) {
      chosenZ = z;
      chosenMask = CELL_MASK_STAGE;
      chosenIndex = i;
    }
  }

  return { z: chosenZ, mask: chosenMask, surfaceIndex: chosenIndex };
}

/** Levels at or below this are silence and count in no statistic. */
export const SILENCE_SPL_DB = -110;

/** Below it, the level of a group alone is only a remainder of the calculation. */
export const THRESHOLD_OF_HEARING_DB = 0;

/** Computes audience SPL min/max/mean, +/-3 dB coverage percentage, and stage rejection from `splDb` and `surfaceMask`. */
export function computeCoverageStatistics(
  splDb: Float32Array,
  surfaceMask: Uint8Array,
): CoverageStatistics {
  let audCount = 0;
  let audSum = 0;
  let audMin = Number.POSITIVE_INFINITY;
  let audMax = Number.NEGATIVE_INFINITY;

  let stgCount = 0;
  let stgSum = 0;

  for (let i = 0; i < splDb.length; i++) {
    const val = splDb[i];
    if (val <= SILENCE_SPL_DB) continue;
    const mask = surfaceMask[i];
    if (mask === CELL_MASK_AUDIENCE) {
      audCount++;
      audSum += val;
      if (val < audMin) audMin = val;
      if (val > audMax) audMax = val;
    } else if (mask === CELL_MASK_STAGE) {
      stgCount++;
      stgSum += val;
    }
  }

  if (audCount === 0) {
    return {
      audienceSampleCount: 0,
      meanAudienceSplDb: 0,
      minAudienceSplDb: 0,
      maxAudienceSplDb: 0,
      stdDevAudienceDb: 0,
      homogeneityPlusMinus3DbPercent: 0,
      stageSampleCount: stgCount,
      meanStageSplDb: stgCount > 0 ? stgSum / stgCount : null,
      audienceToStageRejectionDb: null,
    };
  }

  const meanAud = audSum / audCount;
  let sqDiffSum = 0;
  let within3Db = 0;

  for (let i = 0; i < splDb.length; i++) {
    if (surfaceMask[i] !== CELL_MASK_AUDIENCE || splDb[i] <= SILENCE_SPL_DB) continue;
    const diff = splDb[i] - meanAud;
    sqDiffSum += diff * diff;
    if (Math.abs(diff) <= 3.0) {
      within3Db++;
    }
  }

  const meanStage = stgCount > 0 ? stgSum / stgCount : null;

  return {
    audienceSampleCount: audCount,
    meanAudienceSplDb: meanAud,
    minAudienceSplDb: audMin,
    maxAudienceSplDb: audMax,
    stdDevAudienceDb: Math.sqrt(sqDiffSum / audCount),
    homogeneityPlusMinus3DbPercent: (within3Db / audCount) * 100,
    stageSampleCount: stgCount,
    meanStageSplDb: meanStage,
    audienceToStageRejectionDb: meanStage !== null ? meanAud - meanStage : null,
  };
}

/**
 * Shares of the audience cells, those of `computeCoverageStatistics()`, within `toleranceDb` of
 * `averageDb`, above and below. A level on the border is within, compared as for
 * `homogeneityPlusMinus3DbPercent`.
 */
export function computeToleranceShares(
  splDb: Float32Array,
  surfaceMask: Uint8Array,
  averageDb: number,
  toleranceDb: number,
): {
  readonly withinPercent: number;
  readonly louderPercent: number;
  readonly quieterPercent: number;
} {
  let count = 0;
  let louder = 0;
  let quieter = 0;
  for (let i = 0; i < splDb.length; i++) {
    if (surfaceMask[i] !== CELL_MASK_AUDIENCE || splDb[i] <= SILENCE_SPL_DB) continue;
    const diff = splDb[i] - averageDb;
    count++;
    if (diff > toleranceDb) louder++;
    else if (diff < -toleranceDb) quieter++;
  }
  const percent = (part: number): number => (count > 0 ? (part / count) * 100 : 0);
  return {
    withinPercent: percent(count - louder - quieter),
    louderPercent: percent(louder),
    quieterPercent: percent(quieter),
  };
}
