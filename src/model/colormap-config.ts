// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * SPL colormap configuration, contour settings, and adaptive audience-anchored range resolver.
 */

import type { WssColormapConfig } from 'stagebus/contracts';

/** SPL heatmap color palette identifier. */
export type ColormapPaletteId = WssColormapConfig['palette'];

/** SPL color range scaling strategy, either audience-anchored auto span or manual min/max bounds. */
export type ColormapRangeMode = WssColormapConfig['rangeMode'];

/** SPL isoline contour spacing in dB (`0` disables contour lines). */
export type IsolineStepDb = WssColormapConfig['isolineStepDb'];

/** Tolerances of the relative map, in dB around the average level of the audience. */
export const RELATIVE_TOLERANCES_DB = [2, 3, 4, 6] as const;

/** One of these tolerances. */
export type RelativeToleranceDb = (typeof RELATIVE_TOLERANCES_DB)[number];

/** Configuration controlling SPL heatmap palette, range window, isolines, and surface masking. */
export type ColormapConfig = WssColormapConfig & {
  /** The map shows what lies outside this distance of the average. Read it with its resolver. */
  readonly relativeToleranceDb?: RelativeToleranceDb;
};

/** The tolerance of the relative map, `null` when it is off. A file can hold anything. */
export function resolveRelativeToleranceDb(colormap: ColormapConfig): RelativeToleranceDb | null {
  return RELATIVE_TOLERANCES_DB.find((db) => db === colormap.relativeToleranceDb) ?? null;
}

/** Levels at both ends of the colours. With `relative`, the colours are those of the relative map. */
export interface SplRange {
  readonly minSplDb: number;
  readonly maxSplDb: number;
  readonly relative?: { readonly averageDb: number; readonly toleranceDb: RelativeToleranceDb };
}

/** What the map is painted with: its colour table, and whether its levels go in steps. */
export function resolveMapColors(
  colormap: ColormapConfig,
  range: SplRange,
): {
  readonly palette: ColormapPaletteId | 'relative';
  readonly stepped: boolean;
  readonly isolineStepDb: IsolineStepDb;
} {
  const { palette = 'turbo', stepped, isolineStepDb } = colormap;
  return range.relative
    ? { palette: 'relative', stepped: false, isolineStepDb }
    : { palette, stepped, isolineStepDb };
}

/** Default SPL colormap configuration (`turbo`, `auto-21` range, 3 dB isolines). */
export const DEFAULT_COLORMAP_CONFIG: ColormapConfig = {
  palette: 'turbo',
  rangeMode: 'auto-21',
  stepped: false,
  minSplDb: 84,
  maxSplDb: 114,
  isolineStepDb: 3,
  showOutsideSurfaces: true,
};

/**
 * Resolves the effective `[minSplDb, maxSplDb]` display window from `ColormapConfig`
 * and the latest audience coverage statistics.
 */
export function resolveEffectiveSplRange(
  colormap: ColormapConfig,
  stats?: {
    readonly audienceSampleCount: number;
    readonly meanAudienceSplDb: number;
    readonly maxAudienceSplDb: number;
  } | null,
): SplRange {
  const toleranceDb = resolveRelativeToleranceDb(colormap);
  if (
    toleranceDb !== null &&
    stats &&
    stats.audienceSampleCount > 0 &&
    Number.isFinite(stats.meanAudienceSplDb)
  ) {
    // Not rounded, so that the shares are those of `computeCoverageStatistics()`
    const averageDb = stats.meanAudienceSplDb;
    return {
      minSplDb: averageDb - 2 * toleranceDb,
      maxSplDb: averageDb + 2 * toleranceDb,
      relative: { averageDb, toleranceDb },
    };
  }

  if (
    colormap.rangeMode === 'manual' ||
    !stats ||
    stats.audienceSampleCount <= 0 ||
    !Number.isFinite(stats.meanAudienceSplDb)
  ) {
    const lo = colormap.minSplDb;
    const hi = Math.max(lo + 2, colormap.maxSplDb);
    return { minSplDb: lo, maxSplDb: hi };
  }

  const mean = Math.round(stats.meanAudienceSplDb * 2) / 2;
  const peak = Math.round(stats.maxAudienceSplDb * 2) / 2;

  switch (colormap.rangeMode) {
    case 'auto-6':
      return { minSplDb: mean - 3, maxSplDb: mean + 3 };
    case 'auto-12':
      return { minSplDb: mean - 6, maxSplDb: mean + 6 };
    case 'auto-21': {
      const top = Math.max(mean + 3, peak + 1.5);
      return { minSplDb: top - 21, maxSplDb: top };
    }
    case 'auto-36': {
      const top = Math.max(mean + 3, peak + 1.5);
      return { minSplDb: top - 36, maxSplDb: top };
    }
  }
}
