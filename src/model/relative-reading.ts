// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** The figures and the sentence that go with the relative map. */

import { resolveBandwidthOctaves } from '../physics/analysis-bands.js';
import { computeToleranceShares, type CoverageStatistics } from '../physics/coverage-stats.js';
import {
  resolveEffectiveSplRange,
  type ColormapConfig,
  type RelativeToleranceDb,
} from './colormap-config.js';
import type { AnalysisBandSelection } from './project-types.js';

/** Shares of the audience in whole percent, which add up to 100. */
export interface RelativeReading {
  readonly averageDb: number;
  readonly toleranceDb: RelativeToleranceDb;
  readonly withinPercent: number;
  readonly louderPercent: number;
  readonly quieterPercent: number;
}

/** `null` when the relative map is off, or when no level in the audience gives an average. */
export function readRelativeMap(
  colormap: ColormapConfig,
  planGrid:
    | {
        readonly splDb: Float32Array;
        readonly surfaceMask: Uint8Array;
        readonly stats: CoverageStatistics;
      }
    | null
    | undefined,
): RelativeReading | null {
  const relative = resolveEffectiveSplRange(colormap, planGrid?.stats).relative;
  if (!planGrid || !relative) return null;
  const { splDb, surfaceMask } = planGrid;
  const shares = computeToleranceShares(
    splDb,
    surfaceMask,
    relative.averageDb,
    relative.toleranceDb,
  );
  return { ...relative, ...roundShares(shares) };
}

/**
 * Whole percent that add up to 100. The share within is rounded as the top bar writes its own, and
 * the two others take up the rounding.
 */
export function roundShares(
  shares: ReturnType<typeof computeToleranceShares>,
): ReturnType<typeof computeToleranceShares> {
  const withinPercent = Number(shares.withinPercent.toFixed(0));
  const sides = [shares.louderPercent, shares.quieterPercent];
  const rounded = sides.map(Math.floor);
  // 0, 1 or 2 are missing: the largest remainders are rounded up
  const missing = 100 - withinPercent - rounded[0] - rounded[1];
  sides
    .map((share, i) => ({ i, rest: share - rounded[i] }))
    .sort((a, b) => b.rest - a.rest)
    .slice(0, missing)
    .forEach(({ i }) => rounded[i]++);
  return { withinPercent, louderPercent: rounded[0], quieterPercent: rounded[1] };
}

/** What else to look at before the map is believed, `null` when this band is enough. */
export function adviseRelativeBand(band: AnalysisBandSelection): string | null {
  if (band.kind === 'single') {
    return resolveBandwidthOctaves(band) === 0
      ? 'A tone shows interference stripes: choose 1/3 octave or wider to judge the coverage.'
      : null;
  }
  return band.maxHz >= 4000
    ? 'Also look at 4 kHz, 1/3 octave: broadband hides missing highs.'
    : null;
}

/** `unit` is that of the band: `dB`, `dBA`, … */
export function formatRelativeReading(reading: RelativeReading, unit: string): string {
  const { averageDb, toleranceDb, withinPercent, louderPercent, quieterPercent } = reading;
  return (
    `Average ${averageDb.toFixed(1)} ${unit}. Within ±${toleranceDb} dB: ${withinPercent} % ` +
    `of the audience, louder: ${louderPercent} %, quieter: ${quieterPercent} %`
  );
}
