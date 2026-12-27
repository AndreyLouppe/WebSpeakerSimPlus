// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CELL_MASK_AUDIENCE,
  CELL_MASK_BACKGROUND,
  CELL_MASK_STAGE,
  computeCoverageStatistics,
  computeToleranceShares,
} from '../physics/coverage-stats.js';
import {
  buildPictureCaption,
  paintPictureCaption,
  pictureCaptionHeight,
} from '../export/picture-caption.js';
import type { SimulationSnapshot } from '../physics/sim-controller.js';
import { drawColormapLegendBar } from '../viewport/cad-grid-ruler.js';
import { evaluateSplLutRgb } from '../viewport/heatmap-palettes.js';
import { renderHeatmapPixels, type HeatmapGridInput } from '../viewport/software-heatmap.js';
import { fitCameraToWorldBox } from '../viewport/viewport-coords.js';
import {
  DEFAULT_COLORMAP_CONFIG,
  resolveEffectiveSplRange,
  resolveMapColors,
  resolveRelativeToleranceDb,
  type ColormapConfig,
} from './colormap-config.js';
import { getDemoPresetById } from '../library/demo-presets.js';
import { importProjectBundleText } from './project-io.js';
import { ProjectStore } from './project-store.js';
import { adviseRelativeBand, formatRelativeReading, readRelativeMap } from './relative-reading.js';
import { deserializeProjectBundle, serializeProjectBundle } from './session-storage.js';

const STATS = { audienceSampleCount: 10, meanAudienceSplDb: 102.04, maxAudienceSplDb: 108 };
const RELATIVE: ColormapConfig = { ...DEFAULT_COLORMAP_CONFIG, relativeToleranceDb: 3 };

/** 3 × 2 cells: four of audience (one silent), one of stage, one of background. */
const GRID = {
  splDb: Float32Array.from([105, 102, 98.9, -120, 130, 60]),
  surfaceMask: Uint8Array.from([
    CELL_MASK_AUDIENCE,
    CELL_MASK_AUDIENCE,
    CELL_MASK_AUDIENCE,
    CELL_MASK_AUDIENCE,
    CELL_MASK_STAGE,
    CELL_MASK_BACKGROUND,
  ]),
};

describe('relative map', () => {
  it('reads the tolerance, and nothing else as one', () => {
    expect(resolveRelativeToleranceDb(DEFAULT_COLORMAP_CONFIG)).toBeNull();
    for (const value of [0, 5, '3', null, true]) {
      const colormap = { ...DEFAULT_COLORMAP_CONFIG, relativeToleranceDb: value };
      expect(resolveRelativeToleranceDb(colormap as ColormapConfig)).toBeNull();
    }
    expect(resolveRelativeToleranceDb(RELATIVE)).toBe(3);
  });

  it('spans twice the tolerance around the average, as it is', () => {
    expect(resolveEffectiveSplRange(RELATIVE, STATS)).toEqual({
      minSplDb: 102.04 - 6,
      maxSplDb: 102.04 + 6,
      relative: { averageDb: 102.04, toleranceDb: 3 },
    });
  });

  it('gives the share within ±3 dB as the top bar writes it, and shares that add up to 100', async () => {
    const level = fc.integer({ min: 900, max: 1100 }).map((tenths) => tenths / 10);
    await fc.assert(
      fc.property(fc.array(level, { minLength: 1, maxLength: 250 }), (levels) => {
        const splDb = Float32Array.from(levels);
        const surfaceMask = new Uint8Array(levels.length).fill(CELL_MASK_AUDIENCE);
        const stats = computeCoverageStatistics(splDb, surfaceMask);
        const reading = readRelativeMap(RELATIVE, { splDb, surfaceMask, stats })!;
        const { withinPercent, louderPercent, quieterPercent } = reading;
        expect(String(withinPercent)).toBe(stats.homogeneityPlusMinus3DbPercent.toFixed(0));
        expect(withinPercent + louderPercent + quieterPercent).toBe(100);
        expect(Math.min(louderPercent, quieterPercent)).toBeGreaterThanOrEqual(0);
      }),
      { numRuns: 500 },
    );
  });

  it('advises 4 kHz for broadband with highs, and a wider band for a pure tone', () => {
    const broad = { kind: 'band-average', label: 'x', minHz: 31.5, weighting: 'A' } as const;
    expect(adviseRelativeBand({ ...broad, maxHz: 16000, spectrumShape: 'pink' })).toBe(
      'Also look at 4 kHz, 1/3 octave: broadband hides missing highs.',
    );
    expect(adviseRelativeBand({ ...broad, maxHz: 100, spectrumShape: 'pink' })).toBeNull();
    expect(adviseRelativeBand({ kind: 'single', frequencyHz: 4000 })).toBe(
      'A tone shows interference stripes: choose 1/3 octave or wider to judge the coverage.',
    );
    const third = { kind: 'single', frequencyHz: 4000, bandwidthOctaves: 1 / 3 } as const;
    expect(adviseRelativeBand(third)).toBeNull();
  });

  it('writes ≤ and ≥ at the ends of both colour bars, the minus on the left', () => {
    const written: { text: string; x: number }[] = [];
    const ctx = new Proxy(
      {
        fillText: (text: string, x: number) => written.push({ text, x }),
        measureText: (text: string) => ({ width: 5 * text.length }),
      } as Record<string, unknown>,
      { get: (target, key: string) => target[key] ?? (() => {}), set: () => true },
    ) as unknown as CanvasRenderingContext2D;
    const labels = (): string[] =>
      written
        .filter(({ text }) => /^([≤≥] )?[−+]?\d+( dB)?$/.test(text))
        .sort((a, b) => a.x - b.x)
        .map(({ text }) => text);
    const range = resolveEffectiveSplRange(RELATIVE, STATS);
    drawColormapLegendBar(ctx, RELATIVE, range, 800, 500);
    expect(labels()).toEqual(['≤ −6', '−3', '0', '+3', '≥ +6 dB']);

    written.length = 0;
    const scene = getDemoPresetById('club-cardioid-pa').createScene();
    const splDb = Float32Array.from([106, 102, 98, -120, 130, 60]);
    const planGrid = { ...GRID, splDb, stats: computeCoverageStatistics(splDb, GRID.surfaceMask) };
    const snapshot = { planGrid, virtualMics: [] } as unknown as SimulationSnapshot;
    const content = { scene, snapshot, colormap: RELATIVE, now: new Date(2026, 11, 25) };
    paintPictureCaption(ctx, buildPictureCaption(content, 'plan'), 800);
    expect(labels()).toEqual(['≤ −6', '−3', '0', '+3', '≥ +6 dB']);
  });

  it('turns off when a project file without the field is opened', async () => {
    const store = new ProjectStore();
    store.setColormap({ relativeToleranceDb: 3 });
    const scene = getDemoPresetById('club-cardioid-pa').createScene();
    const text = serializeProjectBundle(scene, DEFAULT_COLORMAP_CONFIG, []);
    const repository = { saveSpeaker: async () => {}, saveLayoutImage: async () => true };
    await importProjectBundleText(text, store, repository as never);
    expect(store.colormap).not.toHaveProperty('relativeToleranceDb');
  });

  it('keeps the usual range without the field, with a wrong one, or without an average', () => {
    const usual = resolveEffectiveSplRange(DEFAULT_COLORMAP_CONFIG, STATS);
    const wrong = { ...DEFAULT_COLORMAP_CONFIG, relativeToleranceDb: 7 } as unknown;
    expect(resolveEffectiveSplRange(wrong as ColormapConfig, STATS)).toEqual(usual);
    const silent = { ...STATS, audienceSampleCount: 0 };
    expect(resolveEffectiveSplRange(RELATIVE, silent)).toEqual(
      resolveEffectiveSplRange(DEFAULT_COLORMAP_CONFIG, silent),
    );
    expect(resolveMapColors(RELATIVE, resolveEffectiveSplRange(RELATIVE, silent)).palette).toBe(
      'turbo',
    );
  });

  it('has a calm band with a clear step to orange above and to blue below', () => {
    const at = (db: number): number[] => evaluateSplLutRgb((db - 96) / 12, 'relative');
    const calm = at(102);
    for (const db of [99.1, 100, 104, 104.9]) expect(at(db)).toEqual(calm);
    const [redAbove, , blueAbove] = at(105.1);
    expect(redAbove - blueAbove).toBeGreaterThan(100);
    const [redBelow, , blueBelow] = at(98.9);
    expect(blueBelow - redBelow).toBeGreaterThan(80);
    // Darker further away, and no change beyond twice the tolerance
    const luma = ([r, g, b]: number[]): number => r * 0.299 + g * 0.587 + b * 0.114;
    expect(luma(at(108))).toBeLessThan(luma(at(105.1)));
    expect(luma(at(96))).toBeLessThan(luma(at(98.9)));
    expect(at(120)).toEqual(at(108));
  });

  it('draws the cells of the border in their colours, and ignores stepped colours', () => {
    const camera = fitCameraToWorldBox(0, 10, 0, 5, 400, 200);
    const draw = (level: number, colormap: ColormapConfig): number[] => {
      const grid: HeatmapGridInput = {
        ...{ cols: 2, rows: 2, uMin: 0, uMax: 10, vMin: 0, vMax: 5 },
        splDb: new Float32Array(4).fill(level),
      };
      const range = resolveEffectiveSplRange(colormap, STATS);
      const image = renderHeatmapPixels(grid, camera, colormap, range, 400, 200);
      const at = (100 * 400 + 200) * 4;
      return [...image.data.slice(at, at + 3)];
    };
    for (const t of [2, 3, 4, 6] as const) {
      const colormap = { ...RELATIVE, isolineStepDb: 0 as const, relativeToleranceDb: t };
      const calm = draw(102, colormap);
      expect(draw(102 + t - 0.1, colormap)).toEqual(calm);
      expect(draw(102 - t + 0.1, colormap)).toEqual(calm);
      const above = draw(102 + t + 0.1, colormap);
      const below = draw(102 - t - 0.1, colormap);
      expect(above[0] - above[2]).toBeGreaterThan(80);
      expect(below[2] - below[0]).toBeGreaterThan(60);
      expect(draw(102 + t - 0.1, { ...colormap, stepped: true })).toEqual(calm);
    }
  });

  it('counts the shares of the audience, a level on the border being within', () => {
    const shares = computeToleranceShares(GRID.splDb, GRID.surfaceMask, 102, 3);
    expect(shares.withinPercent).toBeCloseTo(200 / 3);
    expect(shares.louderPercent).toBe(0);
    expect(shares.quieterPercent).toBeCloseTo(100 / 3);
  });

  it('writes the reading with shares that add up to 100', () => {
    const splDb = Float32Array.from([106, 102, 98, -120, 130, 60]);
    const planGrid = { ...GRID, splDb, stats: computeCoverageStatistics(splDb, GRID.surfaceMask) };
    const reading = readRelativeMap(RELATIVE, planGrid)!;
    const { withinPercent, louderPercent, quieterPercent } = reading;
    expect(withinPercent + louderPercent + quieterPercent).toBe(100);
    expect(formatRelativeReading(reading, 'dBA')).toBe(
      'Average 102.0 dBA. Within ±3 dB: 33 % of the audience, louder: 34 %, quieter: 33 %',
    );
    expect(readRelativeMap(DEFAULT_COLORMAP_CONFIG, planGrid)).toBeNull();
  });

  it('removes the field when turned off', () => {
    const store = new ProjectStore();
    store.setColormap({ relativeToleranceDb: 4 });
    expect(store.colormap.relativeToleranceDb).toBe(4);
    store.setColormap({ relativeToleranceDb: undefined });
    expect(Object.hasOwn(store.colormap, 'relativeToleranceDb')).toBe(false);
  });

  it('gives the same pixels as before without the field or with a wrong one', () => {
    const camera = fitCameraToWorldBox(0, 10, 0, 5, 200, 100);
    const splDb = Float32Array.from({ length: 4 }, (_, i) => 98 + 3 * i);
    const grid = { cols: 2, rows: 2, uMin: 0, uMax: 10, vMin: 0, vMax: 5, splDb };
    const draw = (colormap: ColormapConfig): Uint8ClampedArray => {
      const range = resolveEffectiveSplRange(colormap, STATS);
      return renderHeatmapPixels(grid, camera, colormap, range, 200, 100).data;
    };
    const wrong = { ...DEFAULT_COLORMAP_CONFIG, relativeToleranceDb: '3' } as unknown;
    expect(draw(wrong as ColormapConfig)).toEqual(draw(DEFAULT_COLORMAP_CONFIG));
    expect(draw(RELATIVE)).not.toEqual(draw(DEFAULT_COLORMAP_CONFIG));
  });

  it('writes the reading and the numbers from the average under a saved picture', () => {
    const scene = getDemoPresetById('club-cardioid-pa').createScene();
    const splDb = Float32Array.from([106, 102, 98, -120, 130, 60]);
    const planGrid = { ...GRID, splDb, stats: computeCoverageStatistics(splDb, GRID.surfaceMask) };
    const snapshot = { planGrid, virtualMics: [] } as unknown as SimulationSnapshot;
    const content = { scene, snapshot, colormap: RELATIVE, now: new Date(2026, 11, 25) };
    const caption = buildPictureCaption(content, 'plan');
    expect(caption.reading).toContain('Average 102.0 dBA. Within ±3 dB: 33 %');

    const written: string[] = [];
    const ctx = new Proxy(
      {
        fillText: (text: string) => written.push(text),
        measureText: (text: string) => ({ width: 5 * text.length }),
      } as Record<string, unknown>,
      { get: (target, key: string) => target[key] ?? (() => {}), set: () => true },
    );
    paintPictureCaption(ctx as unknown as CanvasRenderingContext2D, caption, 800);
    expect(written).toEqual(expect.arrayContaining(['≤ −6', '−3', '0', '+3', '≥ +6 dB']));
    expect(written).toContain(caption.reading);

    const plain = buildPictureCaption({ ...content, colormap: DEFAULT_COLORMAP_CONFIG }, 'plan');
    expect(plain).not.toHaveProperty('reading');
    expect(pictureCaptionHeight(caption, 800)).toBe(pictureCaptionHeight(plain, 800) + 15);
  });

  it('keeps the field through a project file, and drops it for a file without it', () => {
    const scene = getDemoPresetById('club-cardioid-pa').createScene();
    const reopen = (colormap: ColormapConfig): ColormapConfig =>
      deserializeProjectBundle(serializeProjectBundle(scene, colormap, [])).colormap;
    expect(reopen(RELATIVE).relativeToleranceDb).toBe(3);
    expect(reopen(DEFAULT_COLORMAP_CONFIG)).not.toHaveProperty('relativeToleranceDb');
  });
});
