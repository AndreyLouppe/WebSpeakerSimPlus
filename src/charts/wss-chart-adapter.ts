// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Pure scene adapter mapping WebSpeakerSim Virtual Mic responses, Audience SPL grid,
 * and selected DSP Group EQ bands into `stagebus/charts` `ChartScene` descriptors.
 */

import {
  computeAdaptiveGroupDelayBounds,
  computeAdaptiveMagnitudeBounds,
  formatFrequencyLabel,
  normXToValue,
  valueToNormX,
  valueToNormY,
  type ChartAxisBounds,
  type ChartScene,
  type CursorReadoutModel,
  type CursorReadoutRow,
  type HistogramSeries,
  type MagnitudeSpanMode,
  type StemPoint,
  type TraceSeries,
} from 'stagebus/charts';
import type { DspGroup, ProjectScene, VirtualMicInstance } from '../model/project-types.js';
import { SILENCE_SPL_DB } from '../physics/coverage-stats.js';
import { CELL_MASK_AUDIENCE, type PlanGridResult } from '../physics/summation-solver.js';
import type { LevelProfile } from '../physics/level-profile.js';
import type { VirtualMicResponse } from '../physics/virtual-mic-solver.js';
import {
  EMPTY_LEVEL_DISTANCE_BOUNDS,
  buildLevelTraces,
  computeLevelDistanceBounds,
  listLevelLines,
} from './level-distance-chart.js';

export { formatFrequencyLabel, normXToValue, valueToNormX, valueToNormY, type MagnitudeSpanMode };

/** Plot view identifiers supported by the WebSpeakerSim acoustic chart panel. */
export type SimPlotType =
  'magnitude' | 'phase' | 'group-delay' | 'arrivals' | 'histogram' | 'level-distance';

/** Fully specified axis bounds (`xMin`, `xMax`, `yMin`, `yMax`, `yStep`) for a chart plot. */
export type ComputedPlotBounds = Required<ChartAxisBounds>;

/** Static axis scale, unit, and default bound metadata for a simulation plot type. */
export interface SimPlotMeta {
  readonly label: string;
  readonly xLog: boolean;
  readonly xUnit: 'Hz' | 'ms' | 'dB' | 'm';
  readonly defaultXMin: number;
  readonly defaultXMax: number;
  readonly defaultYMin: number;
  readonly defaultYMax: number;
  readonly yStep: number;
  readonly yUnit: string;
}

/** Default axis metadata and fallback bounds indexed by `SimPlotType`. */
export const SIM_PLOT_METADATA: Record<SimPlotType, SimPlotMeta> = {
  magnitude: {
    label: 'Magnitude (dB SPL)',
    xLog: true,
    xUnit: 'Hz',
    defaultXMin: 20,
    defaultXMax: 20000,
    defaultYMin: 55,
    defaultYMax: 115,
    yStep: 10,
    yUnit: 'dB',
  },
  phase: {
    label: 'Phase (°)',
    xLog: true,
    xUnit: 'Hz',
    defaultXMin: 20,
    defaultXMax: 20000,
    defaultYMin: -180,
    defaultYMax: 180,
    yStep: 60,
    yUnit: '°',
  },
  'group-delay': {
    label: 'Group Delay (ms)',
    xLog: true,
    xUnit: 'Hz',
    defaultXMin: 20,
    defaultXMax: 20000,
    defaultYMin: -15,
    defaultYMax: 25,
    yStep: 5,
    yUnit: 'ms',
  },
  arrivals: {
    label: 'Impulse Arrivals',
    xLog: false,
    xUnit: 'ms',
    defaultXMin: 0,
    defaultXMax: 120,
    defaultYMin: 50,
    defaultYMax: 115,
    yStep: 10,
    yUnit: 'dB',
  },
  histogram: {
    label: 'Audience SPL Histogram',
    xLog: false,
    xUnit: 'dB',
    defaultXMin: 70,
    defaultXMax: 114,
    defaultYMin: 0,
    defaultYMax: 45,
    yStep: 10,
    yUnit: '%',
  },
  'level-distance': {
    label: 'Level / Distance',
    xLog: false,
    xUnit: 'm',
    defaultXMin: EMPTY_LEVEL_DISTANCE_BOUNDS.xMin,
    defaultXMax: EMPTY_LEVEL_DISTANCE_BOUNDS.xMax,
    defaultYMin: EMPTY_LEVEL_DISTANCE_BOUNDS.yMin,
    defaultYMax: EMPTY_LEVEL_DISTANCE_BOUNDS.yMax,
    yStep: EMPTY_LEVEL_DISTANCE_BOUNDS.yStep,
    yUnit: 'dB',
  },
};

/** One microphone in the legend of a chart. */
export interface MicLegendEntry {
  readonly color: string;
  /** `FOH Mix Position` */
  readonly name: string;
  /** `(108.0 dBA · t₀ 36.8 ms)` */
  readonly detail: string;
}

/** Legend of the charts that draw one trace per microphone. */
export function buildMicLegend(
  mics: readonly VirtualMicInstance[],
  responses: readonly VirtualMicResponse[],
): MicLegendEntry[] {
  const colorMap = new Map(mics.map((m) => [m.id, m.color]));
  return responses.map((r) => ({
    color: colorMap.get(r.micId) ?? '#38bdf8',
    name: r.micName,
    detail: `(${r.broadbandSplADb.toFixed(1)} dBA · t₀ ${r.referenceDelayMs.toFixed(1)} ms)`,
  }));
}

/**
 * `Above the window: up to 136.2 dB at 63 Hz`, when a curve of the magnitudes leaves the zoom at the top: one
 * note for all, so that the names keep their room.
 */
export function describeAboveWindow(
  responses: readonly VirtualMicResponse[],
  magSpanMode: MagnitudeSpanMode | undefined,
): string | null {
  if (magSpanMode !== 'auto-30') return null;
  const { yMax } = computeAdaptivePlotBounds('magnitude', responses, null, magSpanMode);
  let peakDb = -Infinity;
  let peakHz = 0;
  for (const { magnitudeDbSpl, frequenciesHz } of responses) {
    magnitudeDbSpl.forEach((db, i) => {
      if (db > peakDb) [peakDb, peakHz] = [db, frequenciesHz[i]];
    });
  }
  if (!(peakDb > yMax)) return null;
  // `63` or `1.2k`
  const peakAt = formatFrequencyLabel(Math.round(peakHz));
  const unit = peakAt.endsWith('k') ? 'Hz' : ' Hz';
  return `Above the window: up to ${peakDb.toFixed(1)} dB at ${peakAt}${unit}`;
}

/** Single SPL histogram bin holding the dB range and audience cell percentage. */
export interface SplHistogramBin {
  readonly binCenterDb: number;
  readonly binMinDb: number;
  readonly binMaxDb: number;
  readonly percentage: number;
}

/**
 * Computes an audience-cell SPL distribution histogram from `planGrid` across `[minDb, maxDb]`
 * using `binWidthDb`-wide bins.
 */
export function computeAudienceSplHistogram(
  planGrid: PlanGridResult | null,
  minDb: number = 70,
  maxDb: number = 114,
  binWidthDb: number = 2,
): SplHistogramBin[] {
  const binCount = Math.max(1, Math.round((maxDb - minDb) / binWidthDb));
  const counts = new Uint32Array(binCount);
  let total = 0;

  if (planGrid) {
    const { splDb, surfaceMask } = planGrid;
    for (let i = 0; i < splDb.length; i++) {
      if (surfaceMask[i] !== CELL_MASK_AUDIENCE || splDb[i] <= -110) continue;
      total++;
      const idx = Math.min(binCount - 1, Math.max(0, Math.floor((splDb[i] - minDb) / binWidthDb)));
      counts[idx]++;
    }
  }

  const out: SplHistogramBin[] = [];
  for (let b = 0; b < binCount; b++) {
    const bMin = minDb + b * binWidthDb;
    const bMax = bMin + binWidthDb;
    out.push({
      binCenterDb: bMin + binWidthDb * 0.5,
      binMinDb: bMin,
      binMaxDb: bMax,
      percentage: total > 0 ? (counts[b] / total) * 100 : 0,
    });
  }
  return out;
}

/** Class widths offered for the audience distribution, in dB. */
export const DISTRIBUTION_CLASS_WIDTHS_DB = [1, 2, 3, 6] as const;

/** Width of one class of the audience distribution, in dB. */
export type DistributionClassWidthDb = (typeof DISTRIBUTION_CLASS_WIDTHS_DB)[number];

/** Class width used when none is given, in dB. */
export const DEFAULT_DISTRIBUTION_CLASS_WIDTH_DB: DistributionClassWidthDb = 2;

/** One class of the audience distribution. */
export interface DistributionClass {
  /** 0 around the average, -1 for the next class below, 1 for the next one above. */
  readonly index: number;
  readonly minDb: number;
  readonly maxDb: number;
  /** Share of all audience points, in percent. */
  readonly sharePercent: number;
}

/** Spread of the level over the audience points, as figures and as classes around the average. */
export interface AudienceDistribution {
  readonly classWidthDb: DistributionClassWidthDb;
  readonly pointCount: number;
  readonly averageDb: number;
  readonly stdDevDb: number;
  readonly minDb: number;
  readonly maxDb: number;
  readonly within3DbPercent: number;
  readonly within6DbPercent: number;
  readonly includedPercent: number;
  readonly abovePercent: number;
  readonly belowPercent: number;
  /** All classes of the graph, from the lowest to the highest, empty ones included. */
  readonly classes: readonly DistributionClass[];
}

function readAudienceLevels({ splDb, surfaceMask }: PlanGridResult): number[] {
  const levels: number[] = [];
  for (let i = 0; i < splDb.length; i++) {
    if (surfaceMask[i] === CELL_MASK_AUDIENCE && splDb[i] > SILENCE_SPL_DB) levels.push(splDb[i]);
  }
  return levels;
}

/** A deviation exactly on the limit of two classes belongs to the one nearer the average. */
function distributionClassIndex(deviationDb: number, classWidthDb: number): number {
  const distance = Math.max(0, Math.ceil(Math.abs(deviationDb) / classWidthDb - 0.5));
  return Math.sign(deviationDb) * distance;
}

/** The graph follows the points on each side of the average, within 12 to 24 dB. */
function clampDistributionReach(distanceDb: number): number {
  return Math.min(24, Math.max(12, distanceDb));
}

/**
 * Computes how the level is spread over the audience points of `planGrid`, in classes centered on
 * the average. Null when no audience point has a level.
 */
export function computeAudienceDistribution(
  planGrid: PlanGridResult | null,
  classWidthDb: DistributionClassWidthDb = DEFAULT_DISTRIBUTION_CLASS_WIDTH_DB,
): AudienceDistribution | null {
  const levels = planGrid ? readAudienceLevels(planGrid) : [];
  const pointCount = levels.length;
  if (pointCount === 0) return null;

  let sumDb = 0;
  let minDb = Number.POSITIVE_INFINITY;
  let maxDb = Number.NEGATIVE_INFINITY;
  for (const level of levels) {
    sumDb += level;
    if (level < minDb) minDb = level;
    if (level > maxDb) maxDb = level;
  }
  const averageDb = sumDb / pointCount;

  const reachBelowDb = clampDistributionReach(averageDb - minDb);
  const reachAboveDb = clampDistributionReach(maxDb - averageDb);
  const firstIndex = distributionClassIndex(-reachBelowDb, classWidthDb);
  const lastIndex = distributionClassIndex(reachAboveDb, classWidthDb);

  const counts = new Uint32Array(lastIndex - firstIndex + 1);
  let below = 0;
  let above = 0;
  let within3Db = 0;
  let within6Db = 0;
  let sqDiffSum = 0;
  for (const level of levels) {
    const deviationDb = level - averageDb;
    sqDiffSum += deviationDb * deviationDb;
    if (Math.abs(deviationDb) <= 3) within3Db++;
    if (Math.abs(deviationDb) <= 6) within6Db++;

    const index = distributionClassIndex(deviationDb, classWidthDb);
    if (index < firstIndex) below++;
    else if (index > lastIndex) above++;
    else counts[index - firstIndex]++;
  }

  const toPercent = (count: number) => (count / pointCount) * 100;
  const classes = Array.from(counts, (count, i) => {
    const index = firstIndex + i;
    return {
      index,
      minDb: averageDb + (index - 0.5) * classWidthDb,
      maxDb: averageDb + (index + 0.5) * classWidthDb,
      sharePercent: toPercent(count),
    };
  });

  return {
    classWidthDb,
    pointCount,
    averageDb,
    stdDevDb: Math.sqrt(sqDiffSum / pointCount),
    minDb,
    maxDb,
    within3DbPercent: toPercent(within3Db),
    within6DbPercent: toPercent(within6Db),
    includedPercent: toPercent(pointCount - below - above),
    abovePercent: toPercent(above),
    belowPercent: toPercent(below),
    classes,
  };
}

/** The zoom keeps the mids and highs in view: its top is at most this far above most of the curve. */
const ZOOM_HEADROOM_DB = 6;
const ZOOM_SHARE_BELOW = 0.9;
const ZOOM_STEP_DB = 5;
/** Subwoofers fill a sixth of the axis: they would be most of the curve themselves. */
const ZOOM_FROM_HZ = 125;
/** With less than that above `ZOOM_FROM_HZ`, only subwoofers play, and the window is for them. */
const ZOOM_MAX_DROP_DB = 40;

/** The level that 90 % of the mids and highs stay under; null for silence, and when only subwoofers play. */
function findUsualTopDb({ magnitudeDbSpl, frequenciesHz }: VirtualMicResponse): number | null {
  const all = Array.from(magnitudeDbSpl, (db) => (Number.isNaN(db) ? -Infinity : db));
  const peakDb = all.reduce((max, db) => Math.max(max, db), -Infinity);
  // The frequencies have even steps per octave
  const levels = all.filter((_, i) => frequenciesHz[i] >= ZOOM_FROM_HZ).sort((a, b) => a - b);
  const usualTopDb = levels[Math.ceil(ZOOM_SHARE_BELOW * levels.length) - 1];
  const isHeard = peakDb > SILENCE_SPL_DB && usualTopDb >= peakDb - ZOOM_MAX_DROP_DB;
  return isHeard ? usualTopDb : null;
}

/**
 * The window of 30 dB. Under subwoofers far above the rest, the peak alone would push the mids out at the
 * bottom. With several curves, the loudest one counts.
 */
function computeZoomBounds(
  bounds: ComputedPlotBounds,
  responses: readonly VirtualMicResponse[],
): ComputedPlotBounds {
  const usualTopDb = Math.max(...responses.map((r) => findUsualTopDb(r) ?? -Infinity));
  if (!Number.isFinite(usualTopDb)) return bounds;
  const highestDb = Math.floor((usualTopDb + ZOOM_HEADROOM_DB) / ZOOM_STEP_DB) * ZOOM_STEP_DB;
  const yMax = Math.min(bounds.yMax, highestDb);
  return { ...bounds, yMax, yMin: yMax - (bounds.yMax - bounds.yMin) };
}

/** Computes adaptive X/Y axis bounds for `plotType` from current virtual mic responses and audience grid data. */
export function computeAdaptivePlotBounds(
  plotType: SimPlotType,
  responses: readonly VirtualMicResponse[],
  planGrid: PlanGridResult | null,
  magSpanMode: MagnitudeSpanMode = 'auto-60',
  classWidthDb?: DistributionClassWidthDb,
): ComputedPlotBounds {
  const meta = SIM_PLOT_METADATA[plotType];

  if (plotType === 'phase') {
    return {
      xMin: meta.defaultXMin,
      xMax: meta.defaultXMax,
      yMin: -180,
      yMax: 180,
      yStep: 60,
    };
  }

  if (plotType === 'magnitude') {
    const bounds = computeAdaptiveMagnitudeBounds(
      responses.map((r) => r.magnitudeDbSpl),
      magSpanMode,
      meta.defaultXMin,
      meta.defaultXMax,
      105,
    );
    return magSpanMode === 'auto-30' ? computeZoomBounds(bounds, responses) : bounds;
  }

  if (plotType === 'group-delay') {
    return computeAdaptiveGroupDelayBounds(
      responses.map((r) => ({
        magnitudeDb: r.complexMagnitudeDbSpl,
        groupDelayMs: r.groupDelayMs,
      })),
      meta.defaultXMin,
      meta.defaultXMax,
    );
  }

  if (plotType === 'arrivals') {
    let maxTimeMs = 0;
    let maxSpl = Number.NEGATIVE_INFINITY;
    let minSpl = Number.POSITIVE_INFINITY;
    for (const r of responses) {
      for (const a of r.arrivals) {
        if (Number.isFinite(a.arrivalTimeMs) && a.arrivalTimeMs > maxTimeMs) {
          maxTimeMs = a.arrivalTimeMs;
        }
        if (Number.isFinite(a.levelDbSpl) && a.levelDbSpl > -110) {
          if (a.levelDbSpl > maxSpl) maxSpl = a.levelDbSpl;
          if (a.levelDbSpl < minSpl) minSpl = a.levelDbSpl;
        }
      }
    }
    const xMax = Math.max(30, Math.ceil((maxTimeMs * 1.15 + 3) / 10) * 10);
    const hiSpl = Number.isFinite(maxSpl) ? maxSpl : 105;
    const yMax = Math.ceil((hiSpl + 6) / 10) * 10;
    const rawMin = Number.isFinite(minSpl) ? Math.floor((minSpl - 6) / 10) * 10 : yMax - 60;
    const yMin = Math.min(yMax - 50, Math.max(yMax - 90, rawMin));
    const yStep = yMax - yMin > 70 ? 20 : 10;
    return { xMin: 0, xMax, yMin, yMax, yStep };
  }

  const distribution = computeAudienceDistribution(planGrid, classWidthDb);
  if (distribution) {
    const { classes } = distribution;
    const maxPct = Math.max(...classes.map((c) => c.sharePercent));
    const yMax = Math.min(100, Math.max(30, Math.ceil((maxPct + 8) / 10) * 10));
    const yStep = yMax > 60 ? 20 : 10;
    return {
      xMin: classes[0].minDb,
      xMax: classes[classes.length - 1].maxDb,
      yMin: 0,
      yMax,
      yStep,
    };
  }

  return {
    xMin: meta.defaultXMin,
    xMax: meta.defaultXMax,
    yMin: meta.defaultYMin,
    yMax: meta.defaultYMax,
    yStep: meta.yStep,
  };
}

/** Computes the 0 dB EQ overlay baseline in dB SPL anchored to active broadband mic levels or plot midpoint. */
export function computeEqReferenceSplDb(
  responses: readonly VirtualMicResponse[],
  bounds: ChartAxisBounds,
): number {
  let sum = 0;
  let count = 0;
  for (const r of responses) {
    if (Number.isFinite(r.broadbandSplADb) && r.broadbandSplADb > -80) {
      sum += r.broadbandSplADb;
      count++;
    }
  }
  const mid = 0.5 * (bounds.yMin + bounds.yMax);
  if (count === 0) return Math.round(mid * 2) / 2;
  const mean = sum / count;
  const clamped = Math.max(bounds.yMin + 8, Math.min(bounds.yMax - 8, mean));
  return Math.round(clamped * 2) / 2;
}

/** Bars of the distribution, green when the whole class lies within 3 dB of the average. */
/** Says why there is no distribution; nothing before the first map has arrived. */
export function explainMissingDistribution(
  scene: ProjectScene,
  planGrid: PlanGridResult | null,
): string {
  if (!planGrid) return '';
  if (!scene.surfaces.some((zone) => zone.enabled && zone.role === 'audience')) {
    return 'No audience zone';
  }
  return planGrid.surfaceMask.includes(CELL_MASK_AUDIENCE)
    ? 'No sound in the audience'
    : 'No point of the map in the audience zone';
}

function buildHistogramSeries(distribution: AudienceDistribution | null): HistogramSeries {
  if (!distribution) return { bins: [] };
  const { averageDb, classWidthDb, classes } = distribution;
  return {
    bins: classes.map((c) => ({
      binCenter: averageDb + c.index * classWidthDb,
      binMin: c.minDb,
      binMax: c.maxDb,
      value: c.sharePercent,
      highlighted: (Math.abs(c.index) + 0.5) * classWidthDb <= 3,
    })),
    meanMarkerX: averageDb,
  };
}

/** Input data required to construct a `stagebus/charts` `ChartScene` for WebSpeakerSim. */
export interface WssChartSceneInput {
  readonly plotType: SimPlotType;
  readonly magSpanMode: MagnitudeSpanMode;
  readonly mics: readonly VirtualMicInstance[];
  readonly responses: readonly VirtualMicResponse[];
  readonly planGrid: PlanGridResult | null;
  /** The group whose bands get handles, or the global filter in its place. */
  readonly activeDspGroup: { readonly dsp: Pick<DspGroup['dsp'], 'eqBands'> } | null;
  /** Class width of the histogram, 2 dB when absent. */
  readonly classWidthDb?: DistributionClassWidthDb;
  /** Names and colors of the lines of `level-distance`; no line without it. */
  readonly scene?: ProjectScene;
  readonly levelProfile?: LevelProfile | null;
}

/** Builds a complete `stagebus/charts` `ChartScene` from virtual mic responses, plan grid statistics, and active DSP EQ bands. */
export function buildWssChartScene(input: WssChartSceneInput): ChartScene {
  const { plotType, magSpanMode, mics, responses, planGrid, activeDspGroup, classWidthDb } = input;
  const meta = SIM_PLOT_METADATA[plotType];
  const levelLines =
    plotType === 'level-distance' && input.scene
      ? listLevelLines(input.scene, input.levelProfile)
      : null;
  const bounds = levelLines
    ? computeLevelDistanceBounds(levelLines)
    : computeAdaptivePlotBounds(plotType, responses, planGrid, magSpanMode, classWidthDb);
  const micColorMap = new Map(mics.map((m) => [m.id, m.color]));

  let traces: TraceSeries[] | undefined;
  let stems: StemPoint[] | undefined;
  let histogram: ChartScene['histogram'];

  if (plotType === 'magnitude' || plotType === 'phase' || plotType === 'group-delay') {
    traces = responses.map((resp) => ({
      id: resp.micId,
      color: micColorMap.get(resp.micId) ?? '#38bdf8',
      x: resp.frequenciesHz,
      y:
        plotType === 'magnitude'
          ? resp.magnitudeDbSpl
          : plotType === 'phase'
            ? resp.phaseDeg
            : resp.groupDelayMs,
      unwrapPhaseBreaks: plotType === 'phase',
      phaseBreakThresholdDeg: 165,
    }));
  } else if (plotType === 'arrivals') {
    stems = [];
    for (const resp of responses) {
      const baseColor = micColorMap.get(resp.micId) ?? '#38bdf8';
      for (const arr of resp.arrivals) {
        stems.push({
          x: arr.arrivalTimeMs,
          y: arr.levelDbSpl,
          color: arr.polaritySign < 0 ? '#ef4444' : baseColor,
          dashed: arr.isReflection,
          opacity: arr.isReflection ? 0.55 : 0.95,
          lineWidth: arr.isReflection ? 1.5 : 2.25,
        });
      }
    }
  } else if (plotType === 'level-distance') {
    traces = buildLevelTraces(levelLines ?? []);
  } else {
    histogram = buildHistogramSeries(computeAudienceDistribution(planGrid, classWidthDb));
  }

  const eqOverlay =
    plotType === 'magnitude' && activeDspGroup && activeDspGroup.dsp.eqBands.length > 0
      ? {
          bands: activeDspGroup.dsp.eqBands,
          referenceZeroDbY: computeEqReferenceSplDb(responses, bounds),
        }
      : undefined;

  return {
    axis: {
      xScale: meta.xLog ? 'log' : 'linear',
      // `stagebus` knows no meter, but its painter prints the unit as it is
      xUnit: meta.xUnit as ChartScene['axis']['xUnit'],
      yUnit: meta.yUnit,
      bounds,
    },
    traces,
    stems,
    histogram,
    eqOverlay,
  };
}

function formatDeviationDb(deviationDb: number): string {
  return `${deviationDb < 0 ? '−' : '+'}${Math.abs(deviationDb).toFixed(1)}`;
}

/** Cursor text at `levelDb`: the class with its share, or the level alone outside the classes. */
function describeDistributionAt(
  distribution: AudienceDistribution | null,
  levelDb: number,
): Pick<CursorReadoutModel, 'headerText' | 'subHeaderText'> {
  const levelOnly = { headerText: `${levelDb.toFixed(1)} dB SPL` };
  if (!distribution) return levelOnly;

  const { averageDb, classWidthDb, classes } = distribution;
  const index = distributionClassIndex(levelDb - averageDb, classWidthDb);
  const hit = classes.find((c) => c.index === index);
  if (!hit) return levelOnly;

  const from = formatDeviationDb((hit.index - 0.5) * classWidthDb);
  const to = formatDeviationDb((hit.index + 0.5) * classWidthDb);
  return {
    headerText: `${hit.minDb.toFixed(1)}–${hit.maxDb.toFixed(1)} dB · ${hit.sharePercent.toFixed(1)}%`,
    subHeaderText: `${from} … ${to} dB from the average`,
  };
}

/**
 * Builds a canvas cursor readout model at `domainX` for the active WebSpeakerSim plot mode, except
 * `level-distance`: see `buildLevelDistanceReadout()`.
 */
export function buildWssCursorReadoutModel(
  plotType: SimPlotType,
  domainX: number,
  mics: readonly VirtualMicInstance[],
  responses: readonly VirtualMicResponse[],
  planGrid: PlanGridResult | null,
  _bounds: ChartAxisBounds,
  classWidthDb?: DistributionClassWidthDb,
): CursorReadoutModel {
  const meta = SIM_PLOT_METADATA[plotType];
  const micColorMap = new Map(mics.map((m) => [m.id, m.color]));
  const rows: CursorReadoutRow[] = [];
  let headerText: string;

  if (meta.xLog) {
    headerText =
      domainX >= 1000 ? `${(domainX / 1000).toFixed(2)} kHz` : `${domainX.toFixed(1)} Hz`;
    for (const resp of responses) {
      if (resp.frequenciesHz.length === 0) continue;
      let bestIdx = 0;
      let bestDiff = Number.POSITIVE_INFINITY;
      for (let i = 0; i < resp.frequenciesHz.length; i++) {
        const d = Math.abs(resp.frequenciesHz[i] - domainX);
        if (d < bestDiff) {
          bestDiff = d;
          bestIdx = i;
        }
      }
      const yVal =
        plotType === 'magnitude'
          ? resp.magnitudeDbSpl[bestIdx]
          : plotType === 'phase'
            ? resp.phaseDeg[bestIdx]
            : resp.groupDelayMs[bestIdx];
      const color = micColorMap.get(resp.micId) ?? '#38bdf8';
      rows.push({
        color,
        text: `${resp.micName}: ${yVal.toFixed(1)} ${meta.yUnit}`,
        highlightDomainY: yVal,
      });
    }
  } else if (plotType === 'arrivals') {
    headerText = `t = ${domainX.toFixed(1)} ms`;
  } else {
    const distribution = computeAudienceDistribution(planGrid, classWidthDb);
    return { domainX, ...describeDistributionAt(distribution, domainX), rows };
  }

  return {
    domainX,
    headerText,
    rows,
  };
}
