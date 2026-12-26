// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { getBuiltinSpeakerMap } from '../library/builtin-speakers.js';
import { DEMO_VENUE_PRESETS } from '../library/demo-presets.js';
import type { SummationMode } from '../model/project-types.js';
import {
  CELL_MASK_AUDIENCE,
  computeCoverageStatistics,
  evaluatePlanGrid,
} from '../physics/summation-solver.js';
import { evaluateVirtualMic } from '../physics/virtual-mic-solver.js';
import {
  buildMicLegend,
  buildWssChartScene,
  buildWssCursorReadoutModel,
  computeAdaptivePlotBounds,
  describeAboveWindow,
  computeAudienceDistribution,
  computeAudienceSplHistogram,
  formatFrequencyLabel,
  normXToValue,
  valueToNormX,
} from './wss-chart-adapter.js';

describe('wss-chart-adapter & SPL histogram', () => {
  it('round-trips logarithmic and linear X-axis mappings', () => {
    const nxLog = valueToNormX(1000, 20, 20000, true);
    expect(normXToValue(nxLog, 20, 20000, true)).toBeCloseTo(1000, 4);

    const nxLin = valueToNormX(45, 0, 120, false);
    expect(normXToValue(nxLin, 0, 120, false)).toBeCloseTo(45, 4);

    expect(formatFrequencyLabel(1000)).toBe('1k');
    expect(formatFrequencyLabel(250)).toBe('250');
  });

  it('computes Audience SPL histogram summing to 100% across audience cells', () => {
    const scene = DEMO_VENUE_PRESETS[0].createScene();
    const grid = evaluatePlanGrid(scene, getBuiltinSpeakerMap(), 1.0);
    const hist = computeAudienceSplHistogram(grid, 60, 130, 2);
    const sumPct = hist.reduce((acc, b) => acc + b.percentage, 0);
    expect(sumPct).toBeCloseTo(100, 3);
  });

  it('scales the group delay by the complex sum, whatever the summation between sources', () => {
    const scene = DEMO_VENUE_PRESETS[0].createScene();
    const respond = (mode: SummationMode) =>
      scene.virtualMics.map((mic) =>
        evaluateVirtualMic(
          mic,
          { ...scene, summation: { mode, transitionHz: 250 } },
          getBuiltinSpeakerMap(),
        ),
      );
    const [coherent, power] = [respond('coherent'), respond('power')];
    expect(power[0].magnitudeDbSpl).not.toEqual(coherent[0].magnitudeDbSpl);
    expect(computeAdaptivePlotBounds('group-delay', power, null)).toEqual(
      computeAdaptivePlotBounds('group-delay', coherent, null),
    );
  });

  it('auto-scales Magnitude, Group Delay, Arrivals, and Histogram bounds and builds interactive EQ scene', () => {
    const speakerMap = getBuiltinSpeakerMap();
    const scene = DEMO_VENUE_PRESETS[0].createScene();
    const hotScene = { ...scene, driveOffsetDb: 6 };
    const micResp = evaluateVirtualMic(hotScene.virtualMics[0], hotScene, speakerMap);
    const maxMag = Math.max(...micResp.magnitudeDbSpl);

    const magBounds = computeAdaptivePlotBounds('magnitude', [micResp], null, 'auto-60');
    expect(magBounds.yMax).toBeGreaterThanOrEqual(maxMag + 4);
    expect(magBounds.yMax - magBounds.yMin).toBe(60);

    const magZoomBounds = computeAdaptivePlotBounds('magnitude', [micResp], null, 'auto-30');
    expect(magZoomBounds.yMax - magZoomBounds.yMin).toBe(30);

    const arrBounds = computeAdaptivePlotBounds('arrivals', [micResp], null);
    const maxArrSpl = Math.max(...micResp.arrivals.map((a) => a.levelDbSpl));
    const maxArrTime = Math.max(...micResp.arrivals.map((a) => a.arrivalTimeMs));
    expect(arrBounds.yMax).toBeGreaterThan(maxArrSpl);
    expect(arrBounds.xMax).toBeGreaterThan(maxArrTime);

    const subScene = {
      ...hotScene,
      bandSelection: { kind: 'single' as const, frequencyHz: 63 },
    };
    const subGrid = evaluatePlanGrid(subScene, speakerMap, 1.0);
    const histBounds = computeAdaptivePlotBounds('histogram', [micResp], subGrid);
    expect(histBounds.xMin).toBeLessThan(subGrid.stats.minAudienceSplDb);
    expect(histBounds.xMax).toBeGreaterThan(subGrid.stats.maxAudienceSplDb);

    // Verify interactive EQ overlay when a DSP Group is selected on Magnitude
    const dspGroup = {
      ...hotScene.dspGroups[0],
      dsp: {
        ...hotScene.dspGroups[0].dsp,
        eqBands: [
          {
            id: 'eq1',
            type: 'peaking' as const,
            frequencyHz: 1000,
            q: 2,
            gainDb: -3,
            enabled: true,
          },
        ],
      },
    };
    const chartScene = buildWssChartScene({
      plotType: 'magnitude',
      magSpanMode: 'auto-60',
      mics: hotScene.virtualMics,
      responses: [micResp],
      planGrid: subGrid,
      activeDspGroup: dspGroup,
    });
    expect(chartScene.traces?.length).toBe(1);
    expect(chartScene.eqOverlay).toBeDefined();
    expect(chartScene.eqOverlay?.referenceZeroDbY).toBeGreaterThan(60);

    const cursor = buildWssCursorReadoutModel(
      'magnitude',
      1000,
      hotScene.virtualMics,
      [micResp],
      subGrid,
      chartScene.axis.bounds,
    );
    expect(cursor.headerText).toContain('1.00 kHz');
    expect(cursor.rows.length).toBe(1);
  });

  it('keeps the default histogram axis while no audience point has a level', () => {
    expect(computeAdaptivePlotBounds('histogram', [], null)).toEqual({
      xMin: 70,
      xMax: 114,
      yMin: 0,
      yMax: 45,
      yStep: 10,
    });
  });

  it('counts the same points as the statistics of the top bar, even near silence', () => {
    const splDb = Float32Array.of(-120, -114, -110, -109, 40, 80);
    const surfaceMask = new Uint8Array(splDb.length).fill(CELL_MASK_AUDIENCE);
    const planGrid = {
      ...evaluatePlanGrid(DEMO_VENUE_PRESETS[0].createScene(), getBuiltinSpeakerMap(), 4.0),
      splDb,
      surfaceMask,
    };
    const stats = computeCoverageStatistics(splDb, surfaceMask);
    expect(stats.audienceSampleCount).toBe(3);
    expect(computeAudienceDistribution(planGrid)).toMatchObject({
      pointCount: stats.audienceSampleCount,
      averageDb: stats.meanAudienceSplDb,
      minDb: stats.minAudienceSplDb,
      within3DbPercent: stats.homogeneityPlusMinus3DbPercent,
    });
  });

  it('reads the class nearer the average when the cursor is on a histogram class limit', () => {
    const planGrid = {
      ...evaluatePlanGrid(DEMO_VENUE_PRESETS[0].createScene(), getBuiltinSpeakerMap(), 4.0),
      splDb: Float32Array.of(96, 104),
      surfaceMask: Uint8Array.of(CELL_MASK_AUDIENCE, CELL_MASK_AUDIENCE),
    };
    const bounds = computeAdaptivePlotBounds('histogram', [], planGrid);
    for (const limitDb of [99, 101]) {
      const cursor = buildWssCursorReadoutModel('histogram', limitDb, [], [], planGrid, bounds);
      expect(cursor.headerText).toBe('99.0–101.0 dB · 0.0%');
    }
  });
});

/** F30, AC6. */
describe('the zoom of 30 dB', () => {
  const template = evaluateVirtualMic(
    DEMO_VENUE_PRESETS[0].createScene().virtualMics[0],
    DEMO_VENUE_PRESETS[0].createScene(),
    getBuiltinSpeakerMap(),
  );
  /**
   * 100 frequencies with even steps from 20 Hz to 20 kHz. The first `count` have `loudDb`. 27 of them are under
   * 125 Hz, and 7 of the 73 others are the tenth that may leave the window.
   */
  const curve = (count: number, loudDb: number, restDb: number, name = 'FOH') => ({
    ...template,
    micId: name,
    micName: name,
    frequenciesHz: Float32Array.from({ length: 100 }, (_, i) => 20 * 1000 ** (i / 99)),
    magnitudeDbSpl: Float32Array.from({ length: 100 }, (_, i) => (i < count ? loudDb : restDb)),
  });
  const zoom = (...responses: ReturnType<typeof curve>[]) => {
    const { yMin, yMax } = computeAdaptivePlotBounds('magnitude', responses, null, 'auto-30');
    expect(yMax - yMin).toBe(30);
    return yMax;
  };

  it.each([
    // At most 6 dB above 100 dB, in steps of 5: 105, whatever the bass does
    ['subs as loud as the rest', 26, 100, 100, 105],
    ['subs 10 dB above', 26, 110, 100, 105],
    ['subs 20 dB above', 26, 120, 100, 105],
    ['a tenth of the mids as loud', 34, 120, 100, 105],
    // No exception any more: the window has to show them
    ['more than a tenth', 35, 120, 100, 125],
    ['99 dB: 105 is just in reach', 26, 120, 99, 105],
    ['98.9 dB: 105 is not', 26, 120, 98.9, 100],
    ['104 dB', 26, 120, 104, 110],
    ['103.9 dB', 26, 120, 103.9, 105],
    ['mids 40 dB down', 26, 140, 100, 105],
    ['nothing but subs', 26, 141, 100, 150],
  ])('%s', (_name, count, loudDb, restDb, topDb) => {
    expect(zoom(curve(count, loudDb, restDb))).toBe(topDb);
  });

  it('shows the mids of a real project whose subs are far above them', () => {
    const { frequenciesHz } = template;
    const scene = DEMO_VENUE_PRESETS[0].createScene();
    for (const gainDb of [0, 10, 20]) {
      const dspGroups = scene.dspGroups.map((g) =>
        g.id === 'grp-subs' ? { ...g, dsp: { ...g.dsp, gainDb: g.dsp.gainDb + gainDb } } : g,
      );
      const loud = { ...scene, dspGroups };
      const response = evaluateVirtualMic(loud.virtualMics[0], loud, getBuiltinSpeakerMap());
      const { yMin, yMax } = computeAdaptivePlotBounds('magnitude', [response], null, 'auto-30');
      const mids = Array.from(response.magnitudeDbSpl).filter((_, i) => frequenciesHz[i] > 200);
      const inside = mids.filter((db) => db >= yMin && db <= yMax);
      expect(inside.length / mids.length).toBeGreaterThan(0.9);
    }
  });

  it('never cuts what 90 % of the curve stay under, and stays as it was for flat curves', () => {
    for (let restDb = 60; restDb <= 130; restDb += 0.7) {
      const topDb = zoom(curve(26, restDb + 25, restDb));
      expect(topDb).toBeGreaterThanOrEqual(restDb);
      expect(topDb - restDb).toBeLessThanOrEqual(6);
      expect(topDb % 5).toBe(0);
      expect(zoom(curve(0, 0, restDb))).toBeLessThanOrEqual(Math.ceil((restDb + 5) / 5) * 5);
    }
  });

  it('follows the loudest of several curves, and no silent one', () => {
    expect(zoom(curve(26, 120, 100), curve(26, 100, 80))).toBe(105);
    expect(zoom(curve(26, 100, 80), curve(26, 120, 100))).toBe(105);
    expect(zoom(curve(0, 0, -110), curve(26, 120, 100))).toBe(105);
    const silence = computeAdaptivePlotBounds('magnitude', [], null, 'auto-30');
    expect(zoom(curve(0, 0, -110))).toBe(silence.yMax);
    expect(zoom(curve(0, 0, NaN))).toBe(silence.yMax);
  });

  it('leaves the other spans alone', () => {
    const loud = [curve(26, 120, 100)];
    expect(computeAdaptivePlotBounds('magnitude', loud, null, 'auto-60').yMax).toBe(125);
    expect(computeAdaptivePlotBounds('magnitude', loud, null, 'auto-80').yMax).toBe(125);
  });

  it('keeps the names, and says in one note how high the curves go above the window', () => {
    const responses = [
      curve(26, 120.04, 100),
      curve(26, 126.2, 95, 'Rear'),
      curve(0, 0, 95, 'Side'),
    ];
    for (const { detail } of buildMicLegend([], responses)) expect(detail).toMatch(/^\(\d.*ms\)$/);
    expect(describeAboveWindow(responses, 'auto-30')).toBe(
      'Above the window: up to 126.2 dB at 20 Hz',
    );
    expect(describeAboveWindow([curve(0, 0, 95)], 'auto-30')).toBeNull();
    expect(describeAboveWindow(responses, 'auto-60')).toBeNull();
    expect(describeAboveWindow([], 'auto-30')).toBeNull();
  });
});
