// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Reference tests of `docs/parity/features/F01-mapping-bandwidth.md`, written from the spec before
 * the feature exists. Never adjust them to an implementation.
 *
 * AC1 pure tone unchanged · AC2 one source · AC3 two sources 10 m apart · AC4 electronic delay ·
 * AC5 sources far apart · AC6 off-axis phase and crossover inside the band · AC8 the parts without a
 * browser (list, memory of the width, undo, page address) · AC9 project file. AC7 (speed) is in
 * `F01-speed.test.ts`. Expected levels come from `reference-field.ts` or from a closed form.
 */

import { DEFAULT_ATMOSPHERE, computeAirAbsorptionDbPerMeter } from 'stagebus/acoustics';
import { validateWssProjectV1 } from 'stagebus/contracts';
import {
  DEFAULT_SOURCE_DSP_CONFIG,
  compileDspChain,
  evaluateCompiledDspAtFrequency,
  type SourceDspConfig,
} from 'stagebus/dsp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SpeakerDefinition } from '../../src/library/speaker-schema.js';
import { DEFAULT_COLORMAP_CONFIG, ProjectStore } from '../../src/model/project-store.js';
import type { AnalysisBandSelection, ProjectScene } from '../../src/model/project-types.js';
import {
  deserializeProjectBundle,
  serializeProjectBundle,
} from '../../src/model/session-storage.js';
import { parseUrlState, serializeUrlState } from '../../src/model/url-state.js';
import { loadWorkspaceSession, saveWorkspaceSession } from '../../src/model/workspace-session.js';
import { sampleDirectivityBalloon } from '../../src/physics/directivity-balloon.js';
import { SimulationController } from '../../src/physics/sim-controller.js';
import {
  SimulationWorkerEngine,
  type SimulationWorkerRequest,
} from '../../src/physics/sim-worker-core.js';
import { evaluatePlanGrid, evaluateSectionGrid } from '../../src/physics/summation-solver.js';
import {
  ANALYSIS_BAND_OPTIONS,
  BANDWIDTH_OPTIONS,
  SINGLE_BAND_FREQUENCIES_HZ,
  matchBandOptionKey,
} from '../../src/ui/topbar/analysis-band-options.js';
import {
  LISTENER_HEIGHT_M,
  REFERENCE_DRIVE_DB,
  REFERENCE_GROUP_ID,
  SPEED_OF_SOUND_MPS,
  STANDARD_PLAN,
  STANDARD_STEP_M,
  compareLevels,
  computeReferenceLevelsDb,
  createBandStimulus,
  createReferenceScene,
  createSpeakerMap,
  createTestSpeaker,
  listPlanReceptors,
  listSectionReceptors,
  requirePart,
  singleBand,
  type Emitter,
  type LevelComparison,
  type ReferenceSceneSetup,
} from './reference-field.js';

// The dense integrals take up to one second each, more when the machine is busy.
vi.setConfig({ testTimeout: 60_000 });

const THIRD = 1 / 3;
/** AC3, AC4 and AC6 look at the points within 25 dB of the maximum. */
const WINDOW_DB = 25;
/** Sums of the same few terms in 64 bits, stored in 32 bits: differences stay under 0.001 dB. */
const EXACT_DB = 0.01;

const flatSpeakers = createSpeakerMap();

/** Two flat boxes side by side, flown at 6 m, `spacingM` apart. */
function createPair(spacingM: number, second: Partial<Emitter> = {}): Emitter[] {
  return [
    { id: 'a', position: { x: 0, y: -spacingM / 2, z: 6 } },
    { id: 'b', position: { x: 0, y: spacingM / 2, z: 6 }, ...second },
  ];
}

interface BandCase extends Omit<ReferenceSceneSetup, 'band'> {
  readonly centerHz: number;
  readonly octaves: number;
  readonly stepM?: number;
  readonly speakers?: ReadonlyMap<string, SpeakerDefinition>;
  /** Changes the scene without changing what the reference should hear. */
  readonly prepare?: (scene: ProjectScene) => ProjectScene;
}

/** Computes the plan map of a case with the solver and compares it with the dense integral. */
function comparePlanWithReference(c: BandCase): LevelComparison {
  const scene = createReferenceScene({ ...c, band: singleBand(c.centerHz, c.octaves) });
  const map = evaluatePlanGrid(
    c.prepare?.(scene) ?? scene,
    c.speakers ?? flatSpeakers,
    c.stepM ?? STANDARD_STEP_M,
  );
  const receptors = listPlanReceptors(map);
  const expected = computeReferenceLevelsDb(
    c.emitters,
    receptors,
    createBandStimulus(c.centerHz, c.octaves),
    { groundFactor: c.groundFactor },
  );
  return compareLevels(expected, map.splDb, receptors, WINDOW_DB);
}

function formatWidth(octaves: number): string {
  return octaves === THIRD ? '1/3 octave' : `${octaves} octave${octaves === 1 ? '' : 's'}`;
}

/** Adds the width in words, for the titles of the tests. */
function named<T extends { readonly octaves: number }>(cases: readonly T[]) {
  return cases.map((c) => ({ ...c, width: formatWidth(c.octaves) }));
}

describe('F01 · contract of analysis-bands.ts', () => {
  it('resolves the width: absent, not finite or not positive is a pure tone, 3 is the limit', async () => {
    const { resolveBandwidthOctaves } = await import('../../src/physics/analysis-bands.js');
    const resolve = (octaves?: number): number =>
      resolveBandwidthOctaves(singleBand(1000, octaves));
    // `null` is what a number that is not finite becomes in a project file.
    for (const tone of [undefined, 0, -1, NaN, Infinity, -Infinity, null as unknown as number]) {
      expect(resolve(tone), String(tone)).toBe(0);
    }
    expect(resolve(THIRD)).toBeCloseTo(THIRD, 12);
    expect(resolve(1)).toBe(1);
    expect(resolve(2)).toBe(2);
    expect(resolve(3)).toBe(3);
    expect(resolve(3.01)).toBe(3);
    expect(resolve(10)).toBe(3);
  });

  it('places the edges at the same ratio on both sides of the centre', async () => {
    const { resolveBandEdgesHz } = await import('../../src/physics/analysis-bands.js');
    // 1000 · 2^(±1/6), 1000 · 2^(±1/2), 100 · 2^(±3/2), written out; 1e-3 Hz is their rounding.
    const cases = [
      [1000, THIRD, 890.899, 1122.462],
      [1000, 1, 707.107, 1414.214],
      [100, 3, 35.355, 282.843],
      [1000, 0, 1000, 1000],
    ];
    for (const [centerHz, octaves, lowHz, highHz] of cases) {
      const edges = resolveBandEdgesHz(centerHz, octaves);
      expect(Math.abs(edges.lowHz - lowHz)).toBeLessThan(1e-3);
      expect(Math.abs(edges.highHz - highHz)).toBeLessThan(1e-3);
    }
  });

  it('keeps the edges within 20 Hz to 20 kHz, where the loudspeaker data end', async () => {
    const { resolveBandEdgesHz } = await import('../../src/physics/analysis-bands.js');
    const upper = resolveBandEdgesHz(16000, 3);
    expect(upper.lowHz).toBeCloseTo(16000 / 2 ** 1.5, 3);
    expect(upper.highHz).toBe(20000);
    const lower = resolveBandEdgesHz(25, 3);
    expect(lower.lowHz).toBe(20);
    expect(lower.highHz).toBeCloseTo(25 * 2 ** 1.5, 3);
    const last = resolveBandEdgesHz(20000, THIRD);
    expect(last.lowHz).toBeCloseTo(20000 / 2 ** (1 / 6), 3);
    expect(last.highHz).toBe(20000);
  });
});

describe('F01 · AC1: without a bandwidth, a map is the pure tone it was', () => {
  it.each([63, 1000, 16000])('follows two sources and the ground at %d Hz', (centerHz) => {
    const gap = comparePlanWithReference({
      emitters: createPair(10, { gainDb: -3, delayMs: 2.5, invertPolarity: true }),
      groundFactor: 0.8,
      centerHz,
      octaves: 0,
    });
    // 32-bit wave numbers leave up to 0.001 rad at 16 kHz, 0.1 dB at the bottom of the window.
    expect(gap.worstDb, gap.report).toBeLessThan(0.1);
  });

  it('treats an unusable width as absent, down to the last bit', () => {
    const evaluate = (octaves?: number): number[][] => {
      const scene = createReferenceScene({
        emitters: createPair(10),
        groundFactor: 0.8,
        band: singleBand(1000, octaves),
      });
      return [
        Array.from(evaluatePlanGrid(scene, flatSpeakers, STANDARD_STEP_M).splDb),
        Array.from(evaluateSectionGrid(scene, flatSpeakers, STANDARD_STEP_M).splDb),
      ];
    };
    const tone = evaluate();
    for (const octaves of [0, -1, NaN, Infinity, null as unknown as number]) {
      expect(evaluate(octaves), String(octaves)).toEqual(tone);
    }
    // Control: a usable width does change both maps.
    const [plan, section] = evaluate(1);
    expect(plan, 'one octave must change the plan map').not.toEqual(tone[0]);
    expect(section, 'one octave must change the section map').not.toEqual(tone[1]);
  });
});

describe('F01 · AC2: level convention, one source', () => {
  /** Receptors 0.26 to 0.29 m in front of a source, where the air takes nothing. */
  const near = { xMin: 0.26, xMax: 0.28, yMin: 0, yMax: 0.05 };
  const lone: Emitter = { id: 'a', position: { x: 0, y: 0, z: LISTENER_HEIGHT_M } };

  it.each([63, 1000, 8000])('gives a flat source its tone level in every width at %d Hz', (hz) => {
    for (const octaves of [0, THIRD, 1, 2, 3]) {
      const scene = createReferenceScene({
        emitters: [lone],
        plan: near,
        band: singleBand(hz, octaves),
      });
      const map = evaluatePlanGrid(scene, flatSpeakers, STANDARD_STEP_M);
      const receptors = listPlanReceptors(map);
      const alpha = computeAirAbsorptionDbPerMeter(hz, DEFAULT_ATMOSPHERE);
      const expected = receptors.map(({ x, y }) => {
        const r = Math.hypot(x, y);
        return REFERENCE_DRIVE_DB - 20 * Math.log10(r) - alpha * r;
      });
      const gap = compareLevels(expected, map.splDb, receptors);
      // Limit of the spec. At 8 kHz, the air takes 0.013 dB more from 3 octaves than from the tone.
      expect(gap.worstDb, `${formatWidth(octaves)}: ${gap.report}`).toBeLessThan(0.05);
    }
  });

  /**
   * Energy ∝ f^±2 (±6.02 dB per octave) averaged with equal energy per octave, relative to the
   * centre: (h² − h⁻²) / (2 · ln h²) with h = 2^(width/2). A mean per hertz gives +4.83 dB over
   * 3 octaves for the rising slope, a tone gives 0 dB.
   */
  const slopes = named([
    { octaves: THIRD, gainDb: 0.0386 },
    { octaves: 1, gainDb: 0.3422 },
    { octaves: 3, gainDb: 2.7728 },
  ]);
  /**
   * Same slope in a band cut at 20 Hz or at 20 kHz: (h² − l²) / (2 · ln(h / l)), with l and h the
   * edges that are left, relative to the centre.
   */
  const cutSlopes = named([
    { centerHz: 25, octaves: 3, gainDb: 4.6449 },
    { centerHz: 16000, octaves: 3, gainDb: -2.4478 },
    { centerHz: 20000, octaves: THIRD, gainDb: -0.4921 },
  ]);
  const DB_PER_OCTAVE = 20 * Math.log10(2);
  const tableHz = [62.5, 250, 1000, 4000, 16000];

  it.each([...slopes.map((s) => ({ centerHz: 1000, ...s })), ...cutSlopes])(
    'averages a rising response per octave ($width at $centerHz Hz)',
    ({ centerHz, octaves, gainDb }) => {
      const rising = createTestSpeaker({
        id: 'rising',
        // Data beyond both limits: only the band decides where the mean stops.
        frequenciesHz: [5, 80000],
        onAxisDb: (f) => DB_PER_OCTAVE * Math.log2(f / centerHz),
      });
      const scene = createReferenceScene({
        emitters: [{ ...lone, speakerId: rising.id }],
        plan: near,
        band: singleBand(centerHz, octaves),
      });
      const map = evaluatePlanGrid(scene, createSpeakerMap(rising), STANDARD_STEP_M);
      const receptors = listPlanReceptors(map);
      const alpha = computeAirAbsorptionDbPerMeter(centerHz, DEFAULT_ATMOSPHERE);
      const expected = receptors.map(({ x, y }) => {
        const r = Math.hypot(x, y);
        return REFERENCE_DRIVE_DB - 20 * Math.log10(r) - alpha * r + gainDb;
      });
      const gap = compareLevels(expected, map.splDb, receptors);
      // The response is computed at every frequency: a smooth slope needs few of them. The air of the
      // band differs from that of the centre by 0.02 dB at most.
      expect(gap.worstDb, gap.report).toBeLessThan(0.1);
    },
  );

  it.each(slopes)('follows a directivity that narrows inside the band ($width)', (slope) => {
    // Same loss at every angle from 10° on: the result does not depend on how angles are interpolated.
    const narrowing = createTestSpeaker({
      id: 'narrowing',
      frequenciesHz: tableHz,
      polarAnglesDeg: [0, 10, 180],
      offAxisDb: (f, polarDeg) => (polarDeg === 0 ? 0 : -DB_PER_OCTAVE * Math.log2(f / 62.5)),
    });
    const scene = createReferenceScene({
      emitters: [{ ...lone, speakerId: narrowing.id }],
      plan: { xMin: 0.1, xMax: 0.15, yMin: 0.25, yMax: 0.27 },
      band: singleBand(1000, slope.octaves),
    });
    const map = evaluatePlanGrid(scene, createSpeakerMap(narrowing), STANDARD_STEP_M);
    const receptors = listPlanReceptors(map);
    const centerLossDb = DB_PER_OCTAVE * Math.log2(1000 / 62.5);
    const expected = receptors.map(
      ({ x, y }) =>
        REFERENCE_DRIVE_DB - centerLossDb - 20 * Math.log10(Math.hypot(x, y)) + slope.gainDb,
    );
    const gap = compareLevels(expected, map.splDb, receptors);
    // Limit of AC6: the directivity may be computed once per sub-band.
    expect(gap.worstDb, gap.report).toBeLessThan(0.5);
  });
});

describe('F01 · AC3: two sources 10 m apart', () => {
  it.each(
    named([
      { centerHz: 63, octaves: THIRD },
      { centerHz: 250, octaves: THIRD },
      { centerHz: 1000, octaves: THIRD },
      { centerHz: 4000, octaves: THIRD },
      { centerHz: 8000, octaves: THIRD },
      { centerHz: 16000, octaves: THIRD },
      { centerHz: 1000, octaves: 1 },
      { centerHz: 100, octaves: 3 },
      { centerHz: 1000, octaves: 3 },
      // Not in the list of the interface, but a legal value of the field.
      { centerHz: 2000, octaves: 2 },
    ]),
  )('$centerHz Hz, $width: every point within 0.5 dB', (c) => {
    const gap = comparePlanWithReference({ emitters: createPair(10), ...c });
    expect(gap.compared).toBeGreaterThan(100);
    expect(gap.worstDb, gap.report).toBeLessThan(0.5);
  });

  it.each(
    named([
      { centerHz: 1000, octaves: THIRD },
      { centerHz: 8000, octaves: THIRD },
      { centerHz: 1000, octaves: 3 },
    ]),
  )('$centerHz Hz, $width, with the ground reflection', (c) => {
    const gap = comparePlanWithReference({ emitters: createPair(10), groundFactor: 0.9, ...c });
    expect(gap.compared).toBeGreaterThan(100);
    expect(gap.worstDb, gap.report).toBeLessThan(0.5);
  });

  it('counts the ground reflection of a single source in the spread of arrival times', () => {
    // 12 m above the ground, heard at 11 m: the reflection arrives up to 22 m after the direct sound.
    const emitters: Emitter[] = [{ id: 'a', position: { x: 0, y: 0, z: 12 } }];
    const section = { xMin: 2, xMax: 22, zMin: 1, zMax: 11, sliceYM: 0 };
    const scene = createReferenceScene({
      emitters,
      section,
      groundFactor: 0.9,
      band: singleBand(8000, THIRD),
    });
    const map = evaluateSectionGrid(scene, flatSpeakers, 1);
    const receptors = listSectionReceptors(map);
    const expected = computeReferenceLevelsDb(
      emitters,
      receptors,
      createBandStimulus(8000, THIRD),
      { groundFactor: 0.9 },
    );
    const gap = compareLevels(expected, map.splDb, receptors, WINDOW_DB);
    expect(gap.compared).toBeGreaterThan(200);
    expect(gap.worstDb, gap.report).toBeLessThan(0.5);
  });

  it.each(
    named([
      { centerHz: 8000, octaves: THIRD },
      { centerHz: 1000, octaves: 3 },
    ]),
  )('$centerHz Hz, $width, on the section map', ({ centerHz, octaves }) => {
    const emitters = createPair(10);
    const section = { xMin: 1, xMax: 25, zMin: 0, zMax: 10, sliceYM: 17 };
    const band = singleBand(centerHz, octaves);
    const map = evaluateSectionGrid(
      createReferenceScene({ emitters, section, band }),
      flatSpeakers,
      2,
    );
    const receptors = listSectionReceptors(map);
    const expected = computeReferenceLevelsDb(
      emitters,
      receptors,
      createBandStimulus(centerHz, octaves),
    );
    const gap = compareLevels(expected, map.splDb, receptors, WINDOW_DB);
    expect(gap.compared).toBeGreaterThan(60);
    expect(gap.worstDb, gap.report).toBeLessThan(0.5);
  });
});

describe('F01 · AC4: a 20 ms electronic delay on one source', () => {
  const delayed = { emitters: createPair(10, { delayMs: 20 }), centerHz: 4000, octaves: THIRD };

  it('set on the source', () => {
    const gap = comparePlanWithReference(delayed);
    expect(gap.compared).toBeGreaterThan(100);
    expect(gap.worstDb, gap.report).toBeLessThan(0.5);
  });

  it('set on its DSP group', () => {
    const gap = comparePlanWithReference({
      ...delayed,
      prepare: (scene) => ({
        ...scene,
        dspGroups: [
          ...scene.dspGroups,
          {
            id: 'late',
            name: 'Late',
            color: '#f59e0b',
            dsp: { ...DEFAULT_SOURCE_DSP_CONFIG, delayMs: 20 },
          },
        ],
        pointSources: scene.pointSources.map((ps) =>
          ps.id === 'b' ? { ...ps, trimDelayMs: 0, dspGroupId: 'late' } : ps,
        ),
      }),
    });
    expect(gap.compared).toBeGreaterThan(100);
    expect(gap.worstDb, gap.report).toBeLessThan(0.5);
  });

  it('counts for boxes side by side, where the paths alone are almost equal', () => {
    // 1 m apart, the paths differ by 3 ms at most: a sampling that forgets the delay sees no comb.
    const gap = comparePlanWithReference({
      emitters: createPair(1, { delayMs: 20 }),
      centerHz: 4000,
      octaves: 1,
    });
    expect(gap.compared).toBeGreaterThan(100);
    // One octave at 4 kHz: limit of AC5, "any width".
    expect(gap.percentWithin(1), gap.report).toBeGreaterThanOrEqual(99);
  });
});

describe('F01 · AC5: sources far apart', () => {
  it.each(
    named([
      { spacingM: 60, centerHz: 16000, octaves: THIRD },
      { spacingM: 60, centerHz: 16000, octaves: 1 },
      { spacingM: 60, centerHz: 16000, octaves: 3 },
      // The widest band in hertz: 2.8 to 20 kHz.
      { spacingM: 60, centerHz: 8000, octaves: 3 },
      { spacingM: 60, centerHz: 4000, octaves: 3 },
      { spacingM: 60, centerHz: 1000, octaves: 3 },
      { spacingM: 60, centerHz: 2000, octaves: 2 },
      { spacingM: 30, centerHz: 16000, octaves: 3 },
    ]),
  )('$spacingM m, $centerHz Hz, $width: 99 % within 1 dB', ({ spacingM, ...c }) => {
    const gap = comparePlanWithReference({
      emitters: createPair(spacingM),
      // Between the sources and in front of them, where both are heard at similar levels.
      plan: { xMin: 5, xMax: 45, yMin: -18, yMax: 20 },
      stepM: 2,
      ...c,
    });
    // One point is worth 0.3 % at most: the share does not hang on two unlucky points.
    expect(gap.compared).toBeGreaterThan(300);
    expect(gap.percentWithin(1), gap.report).toBeGreaterThanOrEqual(99);
  });
});

describe('F01 · AC6: off-axis phase, and a crossover inside the band', () => {
  const CROSSOVER_HZ = 1000;
  /**
   * Acoustic centre 0.15 m above and 0.1 m behind the reference point of the box: the phase depends
   * on the angle and on the frequency, by up to 1.6 rad from one tabulated frequency to the next.
   */
  const phased = createTestSpeaker({
    id: 'phased',
    frequenciesHz: [250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000],
    polarAnglesDeg: Array.from({ length: 19 }, (_, i) => i * 10),
    meridianAnglesDeg: Array.from({ length: 8 }, (_, i) => i * 45),
    offAxisDb: (f, polarDeg) => -5 * (polarDeg / 90) ** 2 * (f / 1000) ** 0.4,
    offAxisPhaseRad: (f, polarDeg, meridianDeg) => {
      const polar = (polarDeg * Math.PI) / 180;
      const up = Math.sin(polar) * Math.sin((meridianDeg * Math.PI) / 180);
      const extraPathM = 0.1 * (1 - Math.cos(polar)) - 0.15 * up;
      return (-2 * Math.PI * f * extraPathM) / SPEED_OF_SOUND_MPS;
    },
  });
  const lowDsp: SourceDspConfig = {
    ...DEFAULT_SOURCE_DSP_CONFIG,
    lowPass: { topology: 'linkwitz-riley-24', frequencyHz: CROSSOVER_HZ },
  };
  const highDsp: SourceDspConfig = {
    ...DEFAULT_SOURCE_DSP_CONFIG,
    highPass: { topology: 'linkwitz-riley-24', frequencyHz: CROSSOVER_HZ },
  };
  const withCrossover = (scene: ProjectScene): ProjectScene => ({
    ...scene,
    dspGroups: [
      { id: 'low', name: 'Low', color: '#f59e0b', dsp: lowDsp },
      { id: 'high', name: 'High', color: '#38bdf8', dsp: highDsp },
    ],
  });

  /**
   * Existing functions, not the ones under test. Interpolation of the balloon: decibels between
   * angles and between the logarithms of the frequencies, unit phasors between angles, shortest arc
   * between frequencies.
   */
  function createResponse(
    speaker: SpeakerDefinition,
    dsp: SourceDspConfig,
  ): NonNullable<Emitter['response']> {
    const chain = compileDspChain(dsp);
    return (frequencyHz, polarDeg, meridianDeg) => {
      const d = sampleDirectivityBalloon(
        speaker.balloon,
        polarDeg,
        meridianDeg,
        frequencyHz,
      ).linearComplex;
      const h = evaluateCompiledDspAtFrequency(chain, frequencyHz);
      return { re: d.re * h.re - d.im * h.im, im: d.re * h.im + d.im * h.re };
    };
  }

  const phasedPair: Emitter[] = [
    {
      id: 'low-box',
      position: { x: 0, y: -1.5, z: 3 },
      speakerId: phased.id,
      dspGroupId: 'low',
      response: createResponse(phased, lowDsp),
    },
    {
      id: 'high-box',
      position: { x: 0.4, y: 1.5, z: 4 },
      speakerId: phased.id,
      dspGroupId: 'high',
      response: createResponse(phased, highDsp),
    },
  ];

  it.each(
    named([
      { octaves: 0, limitDb: 0.1 },
      { octaves: THIRD, limitDb: 0.5 },
      { octaves: 1, limitDb: 0.5 },
      { octaves: 3, limitDb: 0.5 },
    ]),
  )('follows the reference in a band of $width', ({ octaves, limitDb }) => {
    const gap = comparePlanWithReference({
      emitters: phasedPair,
      groundFactor: 0.8,
      centerHz: CROSSOVER_HZ,
      octaves,
      stepM: 5,
      speakers: createSpeakerMap(phased),
      prepare: withCrossover,
    });
    expect(gap.compared).toBeGreaterThan(30);
    expect(gap.worstDb, gap.report).toBeLessThan(limitDb);
  });

  /** Found by the review: a filter narrower than the spacing of the computed frequencies. */
  it.each([
    { type: 'notch', q: 20 },
    { type: 'peaking', q: 30 },
    { type: 'highpass', q: 10 },
  ] as const)('follows a narrow $type filter, Q $q, on one of two boxes', ({ type, q }) => {
    const narrowDsp: SourceDspConfig = {
      ...DEFAULT_SOURCE_DSP_CONFIG,
      eqBands: [{ id: 'narrow', enabled: true, type, frequencyHz: 1080, gainDb: 12, q }],
    };
    const flat = createTestSpeaker({ id: 'flat' });
    const gap = comparePlanWithReference({
      emitters: [
        { id: 'plain', position: { x: 0, y: 3, z: 2 }, speakerId: flat.id },
        {
          id: 'filtered',
          position: { x: 0, y: -3, z: 2 },
          speakerId: flat.id,
          dspGroupId: 'narrow',
          response: createResponse(flat, narrowDsp),
        },
      ],
      centerHz: CROSSOVER_HZ,
      octaves: THIRD,
      stepM: 2.5,
      speakers: createSpeakerMap(flat),
      prepare: (scene) => ({
        ...scene,
        dspGroups: [
          ...scene.dspGroups,
          { id: 'narrow', name: 'Narrow', color: '#38bdf8', dsp: narrowDsp },
        ],
      }),
    });
    expect(gap.compared).toBeGreaterThan(30);
    expect(gap.worstDb, gap.report).toBeLessThan(0.15);
  });

  it('adds both sides of a Linkwitz-Riley crossover to a flat response', () => {
    // At equal distance the two halves add up to an all-pass filter: the level of one flat box.
    const halves: Emitter[] = [
      { id: 'low-half', position: { x: 0, y: -1, z: LISTENER_HEIGHT_M }, dspGroupId: 'low' },
      { id: 'high-half', position: { x: 0, y: 1, z: LISTENER_HEIGHT_M }, dspGroupId: 'high' },
    ];
    for (const octaves of [THIRD, 1, 3]) {
      const scene = createReferenceScene({
        emitters: halves,
        plan: { xMin: 0, xMax: 1, yMin: 0, yMax: 0 },
        band: singleBand(CROSSOVER_HZ, octaves),
      });
      const map = evaluatePlanGrid(withCrossover(scene), flatSpeakers, 0.25);
      const receptors = listPlanReceptors(map);
      const expected = receptors.map(({ x }) => REFERENCE_DRIVE_DB - 10 * Math.log10(x * x + 1));
      const gap = compareLevels(expected, map.splDb, receptors);
      // 0.02 dB are lost in 1.4 m of air.
      expect(gap.worstDb, `${formatWidth(octaves)}: ${gap.report}`).toBeLessThan(0.05);
    }
  });
});

describe('F01 · refusals and limits', () => {
  const evaluate = (scene: ProjectScene): number[] =>
    Array.from(evaluatePlanGrid(scene, flatSpeakers, STANDARD_STEP_M).splDb);

  it('counts a width above 3 octaves as 3', () => {
    const map = (octaves: number): number[] =>
      evaluate(createReferenceScene({ emitters: createPair(10), band: singleBand(500, octaves) }));
    expect(map(7)).toEqual(map(3));
    // Control: 3 octaves are not a tone.
    expect(map(3), 'three octaves must change the map').not.toEqual(map(0));
  });

  it('keeps an empty scene at the floor', () => {
    const scene = createReferenceScene({ emitters: [], band: singleBand(1000, 1) });
    const map = evaluatePlanGrid(scene, flatSpeakers, STANDARD_STEP_M);
    expect(Array.from(map.splDb).every((level) => level === -120)).toBe(true);
    expect(map.stats.audienceSampleCount).toBe(0);
    expect(evaluateSectionGrid(scene, flatSpeakers, STANDARD_STEP_M).splDb[0]).toBe(-120);
  });

  it('ignores a muted source and a source whose loudspeaker is missing', () => {
    const [heard, silent] = createPair(10);
    const gap = comparePlanWithReference({
      emitters: [heard],
      centerHz: 2000,
      octaves: 1,
      prepare: (scene) => ({
        ...scene,
        pointSources: [
          ...scene.pointSources,
          { ...scene.pointSources[0], id: 'muted', position: silent.position, muted: true },
          { ...scene.pointSources[0], id: 'lost', speakerId: 'gone', position: silent.position },
        ],
      }),
    });
    expect(gap.worstDb, gap.report).toBeLessThan(0.05);
  });

  it('survives a map and an audience zone of zero size', () => {
    const emitters = createPair(10);
    const scene: ProjectScene = {
      ...createReferenceScene({
        emitters,
        plan: { xMin: 9, xMax: 9, yMin: 4, yMax: 4 },
        band: singleBand(4000, THIRD),
      }),
      surfaces: [
        {
          id: 'thin',
          name: 'Thin',
          role: 'audience',
          enabled: true,
          xStart: 9,
          xEnd: 9,
          yCenter: 4,
          widthStart: 0,
          widthEnd: 0,
          zStart: 0,
          zEnd: 0,
          earHeightM: LISTENER_HEIGHT_M,
        },
      ],
    };
    const map = evaluatePlanGrid(scene, flatSpeakers, STANDARD_STEP_M);
    const receptors = listPlanReceptors(map);
    const expected = computeReferenceLevelsDb(emitters, receptors, createBandStimulus(4000, THIRD));
    const gap = compareLevels(expected, map.splDb, receptors);
    expect(gap.worstDb, gap.report).toBeLessThan(0.5);
    expect(Object.values(map.stats).every((v) => v === null || Number.isFinite(v))).toBe(true);
  });

  it.each([25, 16000, 20000])('computes what is left of 3 octaves around %d Hz', (centerHz) => {
    const gap = comparePlanWithReference({ emitters: createPair(10), centerHz, octaves: 3 });
    // AC5 covers "any width": 99 % of the points within 1 dB.
    expect(gap.percentWithin(1), gap.report).toBeGreaterThanOrEqual(99);
  });
});

describe('F01 · limit on the number of frequencies, worker and controller', () => {
  /** Two sources 60 m apart, 5.7 to 20 kHz: the rule of the spec asks for 3000 frequencies. */
  const demanding = createReferenceScene({
    emitters: createPair(60),
    plan: { xMin: 5, xMax: 45, yMin: -18, yMax: 20 },
    band: singleBand(16000, 3),
  });

  /** Low enough to change the map of a solver that needs few frequencies too. */
  const LOW_LIMIT = 8;

  it('keeps the level of a flat source, however low the limit', () => {
    const lone: Emitter = { id: 'a', position: { x: 0, y: 0, z: LISTENER_HEIGHT_M } };
    const plan = { xMin: 0.26, xMax: 0.28, yMin: 0, yMax: 0.05 };
    for (const maxBandSamples of [1, 5, 12, 100, 1e6]) {
      const scene = createReferenceScene({ emitters: [lone], plan, band: singleBand(1000, 3) });
      const map = evaluatePlanGrid(scene, flatSpeakers, STANDARD_STEP_M, { maxBandSamples });
      const receptors = listPlanReceptors(map);
      const expected = receptors.map(
        ({ x, y }) => REFERENCE_DRIVE_DB - 20 * Math.log10(Math.hypot(x, y)),
      );
      const gap = compareLevels(expected, map.splDb, receptors);
      expect(gap.worstDb, `limit ${maxBandSamples}: ${gap.report}`).toBeLessThan(0.05);
    }
  });

  it('applies the limit to both maps, and stays right on average', () => {
    const plan = evaluatePlanGrid(demanding, flatSpeakers, 2);
    const limited = evaluatePlanGrid(demanding, flatSpeakers, 2, { maxBandSamples: LOW_LIMIT });
    expect(Array.from(limited.splDb), 'plan').not.toEqual(Array.from(plan.splDb));
    const section = evaluateSectionGrid(demanding, flatSpeakers, 2);
    const limitedSection = evaluateSectionGrid(demanding, flatSpeakers, 2, {
      maxBandSamples: LOW_LIMIT,
    });
    expect(Array.from(limitedSection.splDb), 'section').not.toEqual(Array.from(section.splDb));

    const receptors = listPlanReceptors(limited);
    const expected = computeReferenceLevelsDb(
      createPair(60),
      receptors,
      createBandStimulus(16000, 3),
    );
    const gap = compareLevels(expected, limited.splDb, receptors);
    // A preview may be rough at a point, not biased: weights that do not add up to 1 show here.
    expect(Math.abs(gap.meanDb), gap.report).toBeLessThan(0.5);
  });

  it('leaves a pure tone alone', () => {
    const scene = { ...demanding, bandSelection: singleBand(1000) };
    const free = evaluatePlanGrid(scene, flatSpeakers, 5);
    const limited = evaluatePlanGrid(scene, flatSpeakers, 5, { maxBandSamples: 1 });
    expect(Array.from(limited.splDb)).toEqual(Array.from(free.splDb));
  });

  it('passes the limit of a worker request to the plan and to the section', () => {
    const engine = new SimulationWorkerEngine(true);
    engine.handleMessage({ type: 'UPSERT_SPEAKERS', speakers: [...flatSpeakers.values()] });
    const request = {
      type: 'EVALUATE_SCENE',
      requestId: 1,
      scene: demanding,
      planStepM: 4,
      sectionStepM: 4,
      includeVirtualMics: false,
    } as const;
    const free = engine.handleMessage(request);
    const limited = engine.handleMessage({ ...request, requestId: 2, maxBandSamples: LOW_LIMIT });
    const options = { maxBandSamples: LOW_LIMIT };
    const plan = evaluatePlanGrid(demanding, flatSpeakers, 4, options);
    const section = evaluateSectionGrid(demanding, flatSpeakers, 4, options);
    expect(Array.from(limited!.planGrid!.splDb)).toEqual(Array.from(plan.splDb));
    expect(Array.from(limited!.sectionGrid!.splDb)).toEqual(Array.from(section.splDb));
    // Control: without the limit, both maps are different.
    expect(Array.from(free!.planGrid!.splDb)).not.toEqual(Array.from(plan.splDb));
    expect(Array.from(free!.sectionGrid!.splDb)).not.toEqual(Array.from(section.splDb));
  });

  describe('controller', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    const createStore = (): ProjectStore =>
      new ProjectStore(
        createReferenceScene({
          emitters: createPair(10).map((e) => ({ ...e, speakerId: 'builtin-top-8-90x70' })),
          band: singleBand(1000, 1),
        }),
      );

    it('limits the coarse map only', async () => {
      const requests: SimulationWorkerRequest[] = [];
      const compute = SimulationWorkerEngine.prototype.handleMessage;
      vi.spyOn(SimulationWorkerEngine.prototype, 'handleMessage').mockImplementation(function (
        this: SimulationWorkerEngine,
        msg,
      ) {
        requests.push(msg);
        return compute.call(this, msg);
      });
      const store = createStore();
      const controller = new SimulationController(store, false);
      store.setDriveOffsetDb(-9, 'drag');
      await controller.whenIdle();
      controller.dispose();

      const evaluations = requests.flatMap((r) => (r.type === 'EVALUATE_SCENE' ? [r] : []));
      expect(evaluations).toHaveLength(3);
      const [first, coarse, refined] = evaluations;
      expect(coarse.planStepM).toBeGreaterThan(refined.planStepM);
      expect(coarse.maxBandSamples, 'limit of the coarse map').toBeTypeOf('number');
      expect(coarse.maxBandSamples).toBeGreaterThan(0);
      expect(first.maxBandSamples, 'limit of the first fine map').toBeUndefined();
      expect(refined.maxBandSamples, 'limit of the refined map').toBeUndefined();
    });

    it('computes a new map when the width changes', async () => {
      const store = createStore();
      requirePart(store.setAnalysisBandwidth, 'ProjectStore.setAnalysisBandwidth');
      const controller = new SimulationController(store, false);
      await controller.whenIdle();
      const octave = Array.from(controller.snapshot.planGrid!.splDb);
      store.setAnalysisBandwidth(0);
      await controller.whenIdle();
      const tone = Array.from(controller.snapshot.planGrid!.splDb);
      controller.dispose();
      expect(tone).not.toEqual(octave);
    });
  });
});

describe('F01 · AC8: option lists', () => {
  // ISO 266 centres, written out so that the list is not compared with itself.
  const CENTERS_HZ = [
    25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600,
    2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000,
  ];

  it('offers the 30 third-octave centres, in order, with short labels', () => {
    expect([...SINGLE_BAND_FREQUENCIES_HZ]).toEqual(CENTERS_HZ);
    const singles = ANALYSIS_BAND_OPTIONS.filter((o) => o.selection.kind === 'single');
    expect(singles.map((o) => o.key)).toEqual(CENTERS_HZ.map((hz) => `hz-${hz}`));
    expect(singles.map((o) => o.label)).toEqual(
      CENTERS_HZ.map((hz) => (hz >= 1000 ? `${hz / 1000} kHz` : `${hz} Hz`)),
    );
    expect(singles.find((o) => String(o.key) === 'hz-1250')?.label).toBe('1.25 kHz');
  });

  it('keeps the meaning of every key that existed before', () => {
    const broadband = (
      spectrumShape: string,
      weighting: string,
      maxHz = 16000,
    ): Record<string, unknown> => ({
      kind: 'band-average',
      minHz: 31.5,
      maxHz,
      weighting,
      spectrumShape,
    });
    const before: Record<string, Record<string, unknown>> = {
      'pink-A': broadband('pink', 'A'),
      'pink-C': broadband('pink', 'C'),
      'pink-Z': broadband('pink', 'Z'),
      'music-A': broadband('music', 'A'),
      'music-C': broadband('music', 'C'),
      'sub-band': broadband('pink', 'C', 100),
    };
    for (const hz of [31.5, 63, 80, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]) {
      before[`hz-${hz}`] = { kind: 'single', frequencyHz: hz };
    }
    for (const [key, selection] of Object.entries(before)) {
      const found = ANALYSIS_BAND_OPTIONS.find((o) => o.key === key);
      expect(found?.selection, key).toMatchObject(selection);
      expect(matchBandOptionKey(found!.selection)).toBe(key);
    }
  });

  it('finds the entry of a centre whatever the width of the band', () => {
    for (const hz of CENTERS_HZ) {
      expect(matchBandOptionKey(singleBand(hz)), `${hz} Hz`).toBe(`hz-${hz}`);
      expect(matchBandOptionKey(singleBand(hz, THIRD)), `${hz} Hz, 1/3 octave`).toBe(`hz-${hz}`);
    }
  });

  it('does not take a frequency outside the list for a listed one', () => {
    // The extra entry itself belongs to the interface; here, only that 70 Hz is not "1 kHz".
    for (const hz of [70, 1001, 12000]) {
      const key = matchBandOptionKey(singleBand(hz));
      const listed = ANALYSIS_BAND_OPTIONS.find((o) => o.key === key);
      expect(listed?.label, `${hz} Hz is shown as`).toBeUndefined();
    }
  });

  it('offers four widths', () => {
    const options = requirePart(BANDWIDTH_OPTIONS, 'BANDWIDTH_OPTIONS in analysis-band-options.ts');
    expect(options.map((o) => o.key)).toEqual(['tone', 'third', 'octave', 'three']);
    const octaves = options.map((o) => o.octaves);
    expect(octaves[0]).toBe(0);
    expect(octaves[1]).toBeCloseTo(THIRD, 9);
    expect(octaves.slice(2)).toEqual([1, 3]);
    const patterns = [/tone/i, /1\/3 oct/i, /^1 oct/i, /3 oct/i];
    patterns.forEach((pattern, i) => expect(options[i].label).toMatch(pattern));
  });
});

/** Width in force for a selection, in octaves: 0 is a pure tone, `null` a broadband selection. */
function readWidth(selection: AnalysisBandSelection): number | null {
  if (selection.kind !== 'single') return null;
  const octaves = selection.bandwidthOctaves ?? 0;
  return Number.isFinite(octaves) && octaves > 0 ? Math.min(3, octaves) : 0;
}

describe('F01 · AC8: memory of the width, undo and redo', () => {
  const PINK_A = ANALYSIS_BAND_OPTIONS.find((o) => o.key === 'pink-A')!.selection;

  function createStore(band: AnalysisBandSelection): ProjectStore {
    const store = new ProjectStore(createReferenceScene({ emitters: createPair(10), band }));
    requirePart(store.setAnalysisBandwidth, 'ProjectStore.setAnalysisBandwidth');
    return store;
  }
  const inForce = (store: ProjectStore): number | null => readWidth(store.scene.bandSelection);

  it('starts with a pure tone', () => {
    const store = createStore(PINK_A);
    store.setBandSelection(singleBand(1000));
    expect(store.scene.bandSelection).toMatchObject({ kind: 'single', frequencyHz: 1000 });
    expect(inForce(store)).toBe(0);
  });

  it('changes the width of the current band without touching its centre', () => {
    const store = createStore(singleBand(1250));
    for (const octaves of [THIRD, 1, 3]) {
      store.setAnalysisBandwidth(octaves);
      expect(store.scene.bandSelection).toMatchObject({ kind: 'single', frequencyHz: 1250 });
      expect(inForce(store)).toBeCloseTo(octaves, 9);
    }
    store.setAnalysisBandwidth(0);
    expect(inForce(store)).toBe(0);
    expect(store.scene.bandSelection).toMatchObject({ kind: 'single', frequencyHz: 1250 });
  });

  it('keeps the width when the centre changes, also after a broadband selection', () => {
    const store = createStore(singleBand(1000));
    store.setAnalysisBandwidth(THIRD);
    store.setBandSelection(singleBand(2500));
    expect(store.scene.bandSelection).toMatchObject({ kind: 'single', frequencyHz: 2500 });
    expect(inForce(store)).toBeCloseTo(THIRD, 9);

    store.setBandSelection(PINK_A);
    expect(store.scene.bandSelection).toEqual(PINK_A);
    store.setBandSelection(singleBand(63));
    expect(store.scene.bandSelection).toMatchObject({ kind: 'single', frequencyHz: 63 });
    expect(inForce(store)).toBeCloseTo(THIRD, 9);

    // Back to a pure tone: that is remembered too.
    store.setAnalysisBandwidth(0);
    store.setBandSelection(PINK_A);
    store.setBandSelection(singleBand(125));
    expect(inForce(store)).toBe(0);
  });

  it('takes over the width of a selection that has one', () => {
    const store = createStore(singleBand(1000));
    store.setBandSelection(singleBand(2000, 3));
    expect(inForce(store)).toBe(3);
    store.setBandSelection(singleBand(4000));
    expect(inForce(store)).toBe(3);
  });

  it('leaves a broadband selection as it is, where the control is disabled', () => {
    const store = createStore(PINK_A);
    store.setAnalysisBandwidth(1);
    expect(store.scene.bandSelection).toEqual(PINK_A);
  });

  it('undoes and redoes a change of width in one step', () => {
    const store = createStore(singleBand(1000));
    store.setAnalysisBandwidth(1);
    expect(store.canUndo).toBe(true);
    store.undo();
    expect(inForce(store)).toBe(0);
    store.redo();
    expect(inForce(store)).toBe(1);
  });

  it('continues from the width on screen after an undo, not from the one undone', () => {
    const store = createStore(singleBand(1000));
    store.setAnalysisBandwidth(THIRD);
    store.setAnalysisBandwidth(3);
    store.undo();
    expect(inForce(store)).toBeCloseTo(THIRD, 9);
    store.setBandSelection(singleBand(2000));
    expect(inForce(store)).toBeCloseTo(THIRD, 9);
  });

  it('continues from the width of a project that was just opened', () => {
    const store = createStore(singleBand(1000));
    store.setAnalysisBandwidth(THIRD);
    const open = (band: AnalysisBandSelection): void =>
      store.replaceProject(createReferenceScene({ emitters: createPair(10), band }), true);
    open(singleBand(500, 1));
    store.setBandSelection(singleBand(2000));
    expect(inForce(store)).toBe(1);
    open(singleBand(500));
    store.setBandSelection(singleBand(2000));
    expect(inForce(store)).toBe(0);
  });
});

describe('F01 · AC8: page address', () => {
  const CODES = [
    { code: 'third', octaves: THIRD },
    { code: 'octave', octaves: 1 },
    { code: 'three', octaves: 3 },
  ];

  it.each(CODES)('writes and reads bw=$code', ({ code, octaves }) => {
    const query = serializeUrlState({ bandSelection: singleBand(1250, octaves) });
    const params = new URLSearchParams(query);
    expect(params.get('bw')).toBe(code);
    expect(params.get('band')).toBe('1250');

    const selection = parseUrlState(query).bandSelection!;
    expect(selection).toMatchObject({ kind: 'single', frequencyHz: 1250 });
    expect(readWidth(selection)).toBeCloseTo(octaves, 9);
  });

  it('writes no bw for a pure tone or a broadband selection', () => {
    const selections = [
      ...[undefined, 0, -1, NaN].map((octaves) => singleBand(1000, octaves)),
      ...ANALYSIS_BAND_OPTIONS.filter((o) => o.selection.kind !== 'single').map((o) => o.selection),
    ];
    for (const bandSelection of selections) {
      const params = new URLSearchParams(serializeUrlState({ bandSelection }));
      expect(params.has('band')).toBe(true);
      expect(params.has('bw'), JSON.stringify(bandSelection)).toBe(false);
    }
    // Control: a band has one.
    expect(serializeUrlState({ bandSelection: singleBand(1000, 1) })).toContain('bw=octave');
  });

  it('ignores an unknown value, and a width without a single band', () => {
    for (const bw of ['wide', '0.33', '']) {
      const selection = parseUrlState(`?band=1000&bw=${bw}`).bandSelection!;
      expect(selection, bw).toMatchObject({ kind: 'single', frequencyHz: 1000 });
      expect(readWidth(selection), bw).toBe(0);
    }
    expect(parseUrlState('?band=broadband&bw=third').bandSelection?.kind).toBe('band-average');
    expect(parseUrlState('?bw=third').bandSelection).toBeUndefined();
    // Control: a known value is not ignored.
    expect(readWidth(parseUrlState('?band=1000&bw=octave').bandSelection!)).toBe(1);
  });

  it('keeps a frequency that is not in the list', () => {
    const selection = parseUrlState('?band=70&bw=third').bandSelection!;
    expect(selection).toMatchObject({ kind: 'single', frequencyHz: 70 });
    expect(readWidth(selection)).toBeCloseTo(THIRD, 9);
  });
});

describe('F01 · AC9: a project saved with a band', () => {
  const scene = createReferenceScene({
    emitters: createPair(10),
    groundFactor: 0.8,
    band: singleBand(2500, THIRD),
  });
  const evaluate = (s: ProjectScene, speakers: ReadonlyMap<string, SpeakerDefinition>) => [
    Array.from(evaluatePlanGrid(s, speakers, STANDARD_STEP_M).splDb),
    Array.from(evaluateSectionGrid(s, speakers, STANDARD_STEP_M).splDb),
  ];

  it('passes the validator and opens again with the same map', () => {
    const speakers = [...flatSpeakers.values()];
    const text = serializeProjectBundle(scene, DEFAULT_COLORMAP_CONFIG, speakers);
    expect(validateWssProjectV1(JSON.parse(text)).issues).toEqual([]);

    const opened = deserializeProjectBundle(text);
    expect(opened.scene).toEqual(scene);
    const reopened = new Map(opened.customSpeakers.map((s) => [s.id, s]));
    const saved = evaluate(scene, flatSpeakers);
    expect(evaluate(opened.scene, reopened)).toEqual(saved);
    // Control: the band is in the map, so losing it on the way would show.
    const tone = evaluate({ ...scene, bandSelection: singleBand(2500) }, flatSpeakers);
    expect(saved, 'a third of an octave must change the maps').not.toEqual(tone);
  });

  it('survives a reload of the page', () => {
    const stored = new Map<string, string>();
    const storage = {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
      removeItem: (key: string) => void stored.delete(key),
    };
    const view = { layoutMode: 'split', chartDrawerExpanded: true } as const;
    saveWorkspaceSession({ scene, colormap: DEFAULT_COLORMAP_CONFIG, ...view }, storage);
    expect(loadWorkspaceSession(storage)?.scene.bandSelection).toEqual(scene.bandSelection);
  });
});

// Keeps the fixture honest: a change of the standard grid would weaken the comparisons above.
it('F01 · the standard map has the receptors the reference was checked on', () => {
  const scene = createReferenceScene({ emitters: createPair(10), band: singleBand(1000) });
  const map = evaluatePlanGrid(scene, flatSpeakers, STANDARD_STEP_M);
  expect([map.cols, map.rows]).toEqual([11, 13]);
  expect(map.bounds).toEqual(STANDARD_PLAN);
  expect(scene.pointSources.every((ps) => ps.dspGroupId === REFERENCE_GROUP_ID)).toBe(true);
  // Exact sum of two cosines at the first receptor, to tie scene and reference together.
  const [receptor] = listPlanReceptors(map);
  const [level] = computeReferenceLevelsDb(createPair(10), [receptor], createBandStimulus(1000, 0));
  expect(Math.abs(map.splDb[0] - level)).toBeLessThan(EXACT_DB);
});
