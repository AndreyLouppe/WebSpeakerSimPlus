// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Reference tests of `docs/parity/features/F02-summation-mode.md`, written from the spec before the
 * feature exists. Never adjust them to an implementation.
 *
 * AC1 default unchanged · AC2 known values · AC3 hybrid · AC4 arrays are one source · AC5 ground
 * reflection · AC6 one source · AC7 microphone and map · AC8 what stays complex · AC10 the parts
 * without a browser (store, undo, files). AC9 (speed) is in `F01-F02-speed.test.ts`. Expected levels
 * come from `reference-field.ts` or from a closed form.
 */

import { DEFAULT_ATMOSPHERE, computeAirAbsorptionDbPerMeter } from 'stagebus/acoustics';
import { validateWssProjectV1 } from 'stagebus/contracts';
import { DEFAULT_SOURCE_DSP_CONFIG } from 'stagebus/dsp';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_COLORMAP_CONFIG, ProjectStore } from '../../src/model/project-store.js';
import type {
  AnalysisBandSelection,
  ProjectScene,
  SubArrayInstance,
  SubArrayMode,
  SummationMode,
  SummationSettings,
} from '../../src/model/project-types.js';
import {
  deserializeProjectBundle,
  serializeProjectBundle,
} from '../../src/model/session-storage.js';
import { loadWorkspaceSession, saveWorkspaceSession } from '../../src/model/workspace-session.js';
import { computeGroupAlignmentPreview } from '../../src/physics/group-alignment.js';
import { SimulationController } from '../../src/physics/sim-controller.js';
import {
  SimulationWorkerEngine,
  collectResponseTransferables,
} from '../../src/physics/sim-worker-core.js';
import {
  evaluatePlanGrid,
  evaluateSectionGrid,
  expandSceneRadiators,
} from '../../src/physics/summation-solver.js';
import {
  evaluateVirtualMic,
  exportVirtualMicToFrd,
  type VirtualMicResponse,
} from '../../src/physics/virtual-mic-solver.js';
import type { Vec3 } from '../../src/physics/transform3d.js';
import {
  FLAT_SPEAKER_ID,
  LISTENER_HEIGHT_M,
  REFERENCE_DRIVE_DB,
  REFERENCE_GROUP_ID,
  STANDARD_STEP_M,
  compareLevels,
  computeReferenceLevelsDb,
  createBandStimulus,
  createReferenceScene,
  createSpeakerMap,
  createStimulus,
  listPlanReceptors,
  listSectionReceptors,
  requirePart,
  singleBand,
  type Emitter,
  type LevelComparison,
  type ReferenceStimulus,
} from './reference-field.js';

vi.setConfig({ testTimeout: 60_000 });

const MODES: readonly SummationMode[] = ['coherent', 'hybrid', 'power'];
/** AC6: three ways to add up the same single source may only differ by rounding. */
const SAME_DB = 0.01;
/**
 * Points further below the maximum are deep cancellations, where the 32-bit phases of the maps
 * decide the level. F01 uses the same window.
 */
const WINDOW_DB = 25;

const flatSpeakers = createSpeakerMap();

/** Share of the spec, written out again: expected values must not come from the feature. */
function createShare(mode: SummationMode, transitionHz: number): (frequencyHz: number) => number {
  if (mode === 'coherent') return () => 1;
  if (mode === 'power') return () => 0;
  return (frequencyHz) => {
    const u = Math.log2(frequencyHz / transitionHz);
    if (u <= -0.5) return 1;
    return u >= 0.5 ? 0 : 0.5 * (1 - Math.sin(Math.PI * u));
  };
}

function withMode(scene: ProjectScene, mode: SummationMode, transitionHz = 250): ProjectScene {
  return { ...scene, summation: { mode, transitionHz } };
}

/** Level of one flat box at 100 dB: spreading and absorption of the air, at one frequency. */
function computeLoneLevelDb(from: Vec3, to: Vec3, frequencyHz: number): number {
  const r = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
  const alpha = computeAirAbsorptionDbPerMeter(frequencyHz, DEFAULT_ATMOSPHERE);
  return REFERENCE_DRIVE_DB - 20 * Math.log10(r) - alpha * r;
}

function createPinkBand(weighting: 'A' | 'Z'): AnalysisBandSelection {
  return {
    kind: 'band-average',
    label: `Pink ${weighting}`,
    minHz: 31.5,
    maxHz: 16000,
    weighting,
    spectrumShape: 'pink',
  };
}

function placeMic(position: Vec3): ProjectScene['virtualMics'][number] {
  return { id: 'mic', name: 'Mic', color: '#f8fafc', position, enabled: true };
}

/** Levels of the plan, of the section and of a microphone. */
function computeEverything(scene: ProjectScene): Record<'plan' | 'section' | 'mic', number[]> {
  return {
    plan: Array.from(evaluatePlanGrid(scene, flatSpeakers, STANDARD_STEP_M).splDb),
    section: Array.from(evaluateSectionGrid(scene, flatSpeakers, STANDARD_STEP_M).splDb),
    mic: Array.from(
      evaluateVirtualMic(placeMic({ x: 9, y: 2, z: 1.5 }), scene, flatSpeakers).magnitudeDbSpl,
    ),
  };
}

function computeWorstGapDb(a: ArrayLike<number>, b: ArrayLike<number>): number {
  expect(a.length).toBe(b.length);
  // A level that is not a number gives NaN, which no limit accepts.
  return Array.from(a, (level, i) => Math.abs(level - b[i])).reduce((x, y) => Math.max(x, y), 0);
}

/** Two sources with unequal levels, distances and delays. */
const unequalPair: readonly Emitter[] = [
  { id: 'a', position: { x: 0, y: -5, z: 6 } },
  { id: 'b', position: { x: 2, y: 7, z: 4 }, gainDb: -4, delayMs: 3 },
];

function createSubArray(mode: SubArrayMode, change: Partial<SubArrayInstance> = {}) {
  return {
    id: 'subs',
    name: 'Subs',
    speakerId: FLAT_SPEAKER_ID,
    dspGroupId: REFERENCE_GROUP_ID,
    mode,
    boxCount: 4,
    origin: { x: 0, y: 1, z: 0.5 },
    azimuthDeg: 0,
    spacingM: 1.2,
    cardioidDepthOffsetM: 1.2,
    tuningFrequencyHz: 70,
    arcAngleDeg: 60,
    muted: false,
    ...change,
  } satisfies SubArrayInstance;
}

describe('F02 · contract of summation-mode.ts', () => {
  const empty = createReferenceScene({ emitters: [], band: singleBand(1000) });

  it('resolves the settings of a scene', async () => {
    const { DEFAULT_TRANSITION_HZ, resolveSummationSettings } =
      await import('../../src/physics/summation-mode.js');
    const resolve = (mode: unknown, transitionHz: unknown): SummationSettings =>
      resolveSummationSettings({
        ...empty,
        summation: { mode, transitionHz } as unknown as SummationSettings,
      });
    expect(DEFAULT_TRANSITION_HZ).toBe(250);
    expect(resolveSummationSettings(empty)).toEqual({ mode: 'coherent', transitionHz: 250 });

    for (const mode of MODES) expect(resolve(mode, 400)).toEqual({ mode, transitionHz: 400 });
    // 'toString' exists on every object: a lookup in a table would accept it.
    for (const mode of ['loud', '', 'toString', 'HYBRID', undefined, null]) {
      expect(resolve(mode, 400).mode, String(mode)).toBe('coherent');
    }
    // `null` is what a number that is not finite becomes in a project file.
    for (const transition of [NaN, Infinity, -Infinity, undefined, null]) {
      expect(resolve('hybrid', transition).transitionHz, String(transition)).toBe(250);
    }
    const limits = [
      [20, 20],
      [19.9, 20],
      [0, 20],
      [-300, 20],
      [63.5, 63.5],
      [20000, 20000],
      [20001, 20000],
    ];
    for (const [given, expected] of limits) {
      expect(resolve('hybrid', given).transitionHz, String(given)).toBe(expected);
    }
  });

  it('moves from phase to power over one octave', async () => {
    const { computeCoherentShare } = await import('../../src/physics/summation-mode.js');
    // 0.5 · (1 − sin(π·u)), with sin(π/4) = 0.707107.
    const table = [
      [-4, 1],
      [-0.5, 1],
      [-0.25, 0.853553],
      [0, 0.5],
      [0.25, 0.146447],
      [0.5, 0],
      [4, 0],
    ];
    for (const transitionHz of [63, 250, 4000]) {
      for (const [u, expected] of table) {
        const frequencyHz = transitionHz * 2 ** u;
        const share = (mode: SummationMode): number =>
          computeCoherentShare(frequencyHz, { mode, transitionHz });
        expect(share('hybrid'), `${frequencyHz} Hz around ${transitionHz}`).toBeCloseTo(
          expected,
          5,
        );
        expect(share('coherent')).toBe(1);
        expect(share('power')).toBe(0);
      }
    }
  });
});

describe('F02 · sources of the radiators', () => {
  it('names the source, its twin and the array', () => {
    const scene: ProjectScene = {
      ...createReferenceScene({
        emitters: [
          { id: 'side', position: { x: 0, y: 4, z: 3 } },
          { id: 'centre', position: { x: 0, y: 0, z: 3 } },
        ],
        band: singleBand(1000),
        groundFactor: 0.8,
      }),
      subArrays: [createSubArray('cardioid-csa'), createSubArray('end-fire', { id: 'more-subs' })],
    };
    const mirrored = scene.pointSources.map((ps) => ({ ...ps, mirrorLeftRight: true }));
    const radiators = expandSceneRadiators({ ...scene, pointSources: mirrored }, flatSpeakers);
    requirePart(radiators[0].sourceId, 'ActiveRadiator.sourceId');
    const counts = new Map<string, number>();
    for (const r of radiators) counts.set(r.sourceId, (counts.get(r.sourceId) ?? 0) + 1);
    // A source on the centre line has no twin.
    expect(Object.fromEntries(counts)).toEqual({
      side: 1,
      'side:mirror': 1,
      centre: 1,
      subs: 4,
      'more-subs': 4,
    });
  });
});

describe('F02 · AC1: the default is the sum with phase', () => {
  const scene = createReferenceScene({
    emitters: unequalPair,
    groundFactor: 0.8,
    band: singleBand(250),
  });

  it('gives the map without the setting for `coherent` and for an unknown mode', () => {
    const before = computeEverything(scene);
    expect(computeEverything(withMode(scene, 'coherent'))).toEqual(before);
    expect(computeEverything(withMode(scene, 'loud' as SummationMode))).toEqual(before);
    // Control: a known mode changes the maps and the microphone.
    const power = computeEverything(withMode(scene, 'power'));
    for (const part of ['plan', 'section', 'mic'] as const) {
      expect(power[part], `power must change the ${part}`).not.toEqual(before[part]);
    }
  });

  it('uses the resolved transition: 250 Hz by default, never under 20 Hz', () => {
    const at = (transitionHz: number) => computeEverything(withMode(scene, 'hybrid', transitionHz));
    const byDefault = at(250);
    expect(at(NaN)).toEqual(byDefault);
    expect(at(null as unknown as number)).toEqual(byDefault);
    expect(at(1)).toEqual(at(20));
    // Control: the transition matters.
    expect(at(20).plan, 'the transition must change the map').not.toEqual(byDefault.plan);
  });
});

describe('F02 · AC2: two equal sources at the same distance', () => {
  const FREQUENCY_HZ = 250;
  const boxes = (invertPolarity: boolean): Emitter[] => [
    { id: 'a', position: { x: 0, y: -3, z: 4 } },
    { id: 'b', position: { x: 0, y: 3, z: 4 }, invertPolarity },
  ];
  /** On the centre line, every receptor is at the same distance of both. */
  const createScene = (invertPolarity: boolean, mode: SummationMode): ProjectScene =>
    withMode(
      createReferenceScene({
        emitters: boxes(invertPolarity),
        plan: { xMin: 1, xMax: 21, yMin: 0, yMax: 0 },
        section: { xMin: 1, xMax: 21, zMin: 0, zMax: 8, sliceYM: 0 },
        band: singleBand(FREQUENCY_HZ),
      }),
      mode,
      FREQUENCY_HZ,
    );
  const from = boxes(false)[0].position;

  /** Gains over one box, from the spec. */
  const known = [
    { mode: 'coherent', samePolarityDb: 6.0206, oppositeDb: -Infinity },
    { mode: 'hybrid', samePolarityDb: 4.7712, oppositeDb: 0 },
    { mode: 'power', samePolarityDb: 3.0103, oppositeDb: 3.0103 },
  ] as const;

  it.each(known)('on both maps, $mode', ({ mode, samePolarityDb, oppositeDb }) => {
    for (const invertPolarity of [false, true]) {
      const gainDb = invertPolarity ? oppositeDb : samePolarityDb;
      const scene = createScene(invertPolarity, mode);
      const plan = evaluatePlanGrid(scene, flatSpeakers, 2);
      const section = evaluateSectionGrid(scene, flatSpeakers, 2);
      const levels = [...plan.splDb, ...section.splDb];
      const receptors = [...listPlanReceptors(plan), ...listSectionReceptors(section)];
      const lone = receptors.map((p) => computeLoneLevelDb(from, p, FREQUENCY_HZ));
      if (gainDb === -Infinity) {
        // "Falls to the floor": 80 dB below one box is far beyond any real cancellation.
        levels.forEach((level, i) => expect(level).toBeLessThan(lone[i] - 80));
      } else {
        const expected = lone.map((level) => level + gainDb);
        const gap = compareLevels(expected, levels, receptors);
        expect(gap.worstDb, `${gainDb} dB: ${gap.report}`).toBeLessThan(0.05);
      }
    }
  });

  const mic = placeMic({ x: 10, y: 0, z: LISTENER_HEIGHT_M });
  /** Bin 80 of the microphone grid, 20 Hz · 10^(bin / 80). */
  const TRANSITION_HZ = 200;
  const respond = (invertPolarity: boolean, mode: SummationMode): VirtualMicResponse =>
    evaluateVirtualMic(
      mic,
      withMode(createScene(invertPolarity, mode), mode, TRANSITION_HZ),
      flatSpeakers,
    );
  const gainsAt = (res: VirtualMicResponse, bins: readonly number[]): number[] =>
    bins.map(
      (k) => res.magnitudeDbSpl[k] - computeLoneLevelDb(from, mic.position, res.frequenciesHz[k]),
    );

  it('at a microphone: phase in the lows, power in the highs, half and half at 200 Hz', () => {
    // 63.2 Hz, 200 Hz and 2 kHz.
    const bins = [40, 80, 160];
    const cases = [
      {
        mode: 'coherent',
        same: [6.0206, 6.0206, 6.0206],
        opposite: [-Infinity, -Infinity, -Infinity],
      },
      { mode: 'hybrid', same: [6.0206, 4.7712, 3.0103], opposite: [-Infinity, 0, 3.0103] },
      { mode: 'power', same: [3.0103, 3.0103, 3.0103], opposite: [3.0103, 3.0103, 3.0103] },
    ] as const;
    for (const { mode, same, opposite } of cases) {
      const gains = [gainsAt(respond(false, mode), bins), gainsAt(respond(true, mode), bins)];
      [same, opposite].forEach((expected, polarity) =>
        expected.forEach((gainDb, i) => {
          const label = `${mode}, ${polarity ? 'opposite' : 'same'} polarity, bin ${bins[i]}`;
          if (gainDb === -Infinity) expect(gains[polarity][i], label).toBeLessThan(-80);
          else expect(Math.abs(gains[polarity][i] - gainDb), label).toBeLessThan(0.05);
        }),
      );
    }
  });

  it('follows the curve of the spec at every frequency of the microphone', () => {
    const share = createShare('hybrid', TRANSITION_HZ);
    const res = respond(false, 'hybrid');
    const bins = Array.from(res.frequenciesHz, (_, k) => k);
    const expected = bins.map((k) => 10 * Math.log10(2 + 2 * share(res.frequenciesHz[k])));
    expect(bins).toHaveLength(241);
    expect(computeWorstGapDb(gainsAt(res, bins), expected)).toBeLessThan(0.05);
  });

  it('moves the overall levels of the microphone and the statistics of the map', () => {
    const zone = {
      id: 'zone',
      name: 'Zone',
      role: 'audience',
      enabled: true,
      xStart: 1,
      xEnd: 21,
      yCenter: 0,
      widthStart: 4,
      widthEnd: 4,
      zStart: 0,
      zEnd: 0,
      earHeightM: LISTENER_HEIGHT_M,
    } as const;
    const read = (mode: SummationMode): number[] => {
      const scene = { ...createScene(false, mode), surfaces: [zone] };
      const { stats } = evaluatePlanGrid(scene, flatSpeakers, 2);
      const res = respond(false, mode);
      return [
        stats.meanAudienceSplDb,
        stats.minAudienceSplDb,
        stats.maxAudienceSplDb,
        res.broadbandSplZDb,
        res.broadbandSplADb,
        res.broadbandSplCDb,
      ];
    };
    const [coherent, power] = [read('coherent'), read('power')];
    // The statistics are rounded for display to 0.1 dB at worst.
    coherent.forEach((level, i) => expect(Math.abs(level - power[i] - 3.0103)).toBeLessThan(0.11));
  });
});

interface ModeCase {
  readonly mode: SummationMode;
  readonly transitionHz: number;
  readonly emitters: readonly Emitter[];
  readonly band: AnalysisBandSelection;
  readonly stimulus: ReferenceStimulus;
  readonly groundFactor?: number;
  /** Builds the same sources in another way: an array, a mirrored source. */
  readonly prepare?: (scene: ProjectScene) => ProjectScene;
}

/** Computes the plan map of a case with the solver and compares it with the brute-force sum. */
function comparePlanWithReference(c: ModeCase): LevelComparison {
  const scene = createReferenceScene(c);
  const map = evaluatePlanGrid(
    withMode(c.prepare?.(scene) ?? scene, c.mode, c.transitionHz),
    flatSpeakers,
    STANDARD_STEP_M,
  );
  const receptors = listPlanReceptors(map);
  const expected = computeReferenceLevelsDb(c.emitters, receptors, c.stimulus, {
    groundFactor: c.groundFactor,
    coherentShare: createShare(c.mode, c.transitionHz),
  });
  return compareLevels(expected, map.splDb, receptors, WINDOW_DB);
}

const toneCase = (
  frequencyHz: number,
): { readonly band: AnalysisBandSelection; readonly stimulus: ReferenceStimulus } => ({
  band: singleBand(frequencyHz),
  stimulus: createStimulus([frequencyHz], [1]),
});

describe('F02 · AC3: hybrid around the transition, unequal sources', () => {
  // The factors of the spec, and one on each side of the transition where the curve is steep.
  const factors = [0.5, 0.7, 0.85, 1, 1.2, 1.41, 2];
  it.each([250, 2000].flatMap((transitionHz) => factors.map((f) => ({ transitionHz, f }))))(
    '$f times $transitionHz Hz',
    ({ transitionHz, f }) => {
      const gap = comparePlanWithReference({
        mode: 'hybrid',
        transitionHz,
        emitters: unequalPair,
        ...toneCase(f * transitionHz),
      });
      expect(gap.compared).toBeGreaterThan(100);
      expect(gap.worstDb, gap.report).toBeLessThan(0.1);
    },
  );
});

describe('F02 · reference method, on scenes with several boxes per source', () => {
  /** A pair of subs side by side is one source; the left and right boxes are two. */
  const mixed: readonly Emitter[] = [
    { id: 'sub-1', sourceId: 'subs', position: { x: 1, y: -1, z: 0.5 } },
    { id: 'sub-2', sourceId: 'subs', position: { x: 1, y: 1, z: 0.5 } },
    { id: 'left', position: { x: 0, y: 5, z: 6 }, gainDb: -2, delayMs: 4 },
    { id: 'right', position: { x: 0, y: -5, z: 6 }, gainDb: -2, delayMs: 4 },
  ];
  const buildMixed = (scene: ProjectScene): ProjectScene => ({
    ...scene,
    broadbandPrecision: 1,
    pointSources: scene.pointSources
      .filter((ps) => ps.id === 'left')
      .map((ps) => ({ ...ps, mirrorLeftRight: true })),
    subArrays: [
      createSubArray('broadside', { boxCount: 2, spacingM: 2, origin: { x: 1, y: 0, z: 0.5 } }),
    ],
  });
  const mixedCase = { emitters: mixed, prepare: buildMixed, groundFactor: 0.9, transitionHz: 250 };

  it.each(MODES)('adds two subs, a mirrored pair and the ground, %s', (mode) => {
    for (const frequencyHz of [63, 220, 1000]) {
      const gap = comparePlanWithReference({ mode, ...mixedCase, ...toneCase(frequencyHz) });
      expect(gap.worstDb, `${frequencyHz} Hz: ${gap.report}`).toBeLessThan(0.1);
    }
  });

  it.each(MODES)('weighs the broadband sum frequency by frequency, %s', (mode) => {
    // Flat pink noise: the 28 third-octave centres from 31.5 Hz to 16 kHz, with equal energy.
    const centersHz = [
      31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600,
      2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000,
    ];
    const gap = comparePlanWithReference({
      mode,
      ...mixedCase,
      band: createPinkBand('Z'),
      stimulus: createStimulus(
        centersHz,
        centersHz.map(() => 1 / centersHz.length),
      ),
    });
    expect(gap.worstDb, gap.report).toBeLessThan(0.1);
  });

  it.each(MODES)('averages over an octave around the transition, %s', (mode) => {
    const gap = comparePlanWithReference({
      mode,
      ...mixedCase,
      band: singleBand(250, 1),
      stimulus: createBandStimulus(250, 1),
    });
    // Limit of F01 for a band.
    expect(gap.worstDb, gap.report).toBeLessThan(0.5);
  });
});

describe('F02 · AC4: an array is one source', () => {
  const FREQUENCY_HZ = 70;
  const arrays = [
    createSubArray('cardioid-csa'),
    createSubArray('cardioid-csa', { boxCount: 3 }),
    createSubArray('end-fire'),
    createSubArray('delay-arc'),
  ];
  const createScene = (subArrays: SubArrayInstance[], octaves?: number): ProjectScene => ({
    ...createReferenceScene({
      emitters: [],
      plan: { xMin: -20, xMax: 20, yMin: -14, yMax: 16 },
      groundFactor: 0.9,
      band: singleBand(FREQUENCY_HZ, octaves),
    }),
    subArrays,
  });

  it.each(arrays)('$mode of $boxCount boxes: same maps in the three modes', (array) => {
    for (const octaves of [undefined, 1]) {
      const scene = createScene([array], octaves);
      const before = computeEverything(scene);
      for (const mode of MODES) {
        const levels = computeEverything(withMode(scene, mode, FREQUENCY_HZ));
        for (const part of ['plan', 'section', 'mic'] as const) {
          const worst = computeWorstGapDb(levels[part], before[part]);
          expect(worst, `${part}, ${mode}`).toBeLessThan(SAME_DB);
        }
      }
    }
    // Control: with a second array, the modes differ.
    const two = createScene([array, { ...array, id: 'twin', origin: { x: 0, y: -9, z: 0.5 } }]);
    const withPhase = evaluatePlanGrid(two, flatSpeakers, STANDARD_STEP_M).splDb;
    for (const mode of ['hybrid', 'power'] as const) {
      const map = evaluatePlanGrid(
        withMode(two, mode, FREQUENCY_HZ),
        flatSpeakers,
        STANDARD_STEP_M,
      );
      expect(computeWorstGapDb(map.splDb, withPhase), `two arrays, ${mode}`).toBeGreaterThan(3);
    }
  });

  it('a left/right pair is two sources', () => {
    const emitters: Emitter[] = [
      { id: 'left', position: { x: 0, y: 5, z: 6 } },
      { id: 'right', position: { x: 0, y: -5, z: 6 } },
    ];
    for (const mode of ['hybrid', 'power'] as const) {
      const gap = comparePlanWithReference({
        mode,
        transitionHz: 250,
        emitters,
        ...toneCase(250),
        prepare: (scene) => ({
          ...scene,
          pointSources: [{ ...scene.pointSources[0], mirrorLeftRight: true }],
        }),
      });
      expect(gap.worstDb, `${mode}: ${gap.report}`).toBeLessThan(0.1);
    }
  });
});

describe('F02 · AC5 and AC6: one source gives the same levels in the three modes', () => {
  const flown: Emitter = { id: 'a', position: { x: 0, y: 3, z: 5 } };
  const other: Emitter = { id: 'b', position: { x: 0, y: -4, z: 5 } };

  it.each([
    { name: 'alone', groundFactor: undefined },
    { name: 'with its ground reflection', groundFactor: 0.9 },
  ])('$name', ({ groundFactor }) => {
    const bands: AnalysisBandSelection[] = [
      singleBand(250),
      singleBand(250, 1),
      createPinkBand('A'),
    ];
    for (const band of bands) {
      const scene = {
        ...createReferenceScene({ emitters: [flown], groundFactor, band }),
        broadbandPrecision: 1 as const,
      };
      // A muted source does not count.
      const silent = createReferenceScene({ emitters: [other], band }).pointSources[0];
      const crowded: ProjectScene = {
        ...scene,
        pointSources: [...scene.pointSources, { ...silent, muted: true }],
      };
      const before = computeEverything(scene);
      for (const mode of MODES) {
        const levels = computeEverything(withMode(crowded, mode));
        for (const part of ['plan', 'section', 'mic'] as const) {
          const worst = computeWorstGapDb(levels[part], before[part]);
          expect(worst, `${part}, ${mode}, ${JSON.stringify(band)}`).toBeLessThan(SAME_DB);
        }
      }
      // Control: once the second source is heard, power changes everything.
      const both = { ...scene, pointSources: [...scene.pointSources, silent] };
      const [withPhase, power] = [
        computeEverything(both),
        computeEverything(withMode(both, 'power')),
      ];
      for (const part of ['plan', 'section', 'mic'] as const) {
        const change = computeWorstGapDb(power[part], withPhase[part]);
        expect(change, `two sources, ${part}`).toBeGreaterThan(0.5);
      }
    }
  });

  it('reflects one source with its phase', () => {
    for (const mode of MODES) {
      const gap = comparePlanWithReference({
        mode,
        transitionHz: 250,
        emitters: [flown],
        groundFactor: 0.9,
        ...toneCase(250),
      });
      expect(gap.worstDb, `${mode}: ${gap.report}`).toBeLessThan(0.1);
    }
  });

  it('keeps an empty scene at the floor', () => {
    const empty = createReferenceScene({ emitters: [], band: singleBand(250) });
    for (const mode of MODES) {
      const { plan, section, mic } = computeEverything(withMode(empty, mode));
      expect([...plan, ...section, ...mic].every((level) => level === -120)).toBe(true);
    }
    const res = evaluateVirtualMic(placeMic({ x: 1, y: 0, z: 1 }), empty, flatSpeakers);
    const complex = requirePart(
      res.complexMagnitudeDbSpl,
      'VirtualMicResponse.complexMagnitudeDbSpl',
    );
    expect(complex).toHaveLength(res.frequenciesHz.length);
    expect(complex.every((level) => level === -120)).toBe(true);
  });
});

describe('F02 · AC7: a microphone and the map at the same point', () => {
  it.each(MODES)('agree at 200 Hz and at 2 kHz, %s', (mode) => {
    for (const [bin, frequencyHz] of [
      [80, 200],
      [160, 2000],
    ]) {
      const scene = withMode(
        createReferenceScene({
          emitters: unequalPair,
          groundFactor: 0.8,
          band: singleBand(frequencyHz),
        }),
        mode,
        frequencyHz,
      );
      const map = evaluatePlanGrid(scene, flatSpeakers, STANDARD_STEP_M);
      const receptors = listPlanReceptors(map);
      const mics = receptors.map((position) => {
        const res = evaluateVirtualMic(placeMic(position), scene, flatSpeakers);
        expect(res.frequenciesHz[bin]).toBeCloseTo(frequencyHz, 2);
        return res.magnitudeDbSpl[bin];
      });
      const gap = compareLevels(mics, map.splDb, receptors, WINDOW_DB);
      expect(gap.worstDb, `${frequencyHz} Hz: ${gap.report}`).toBeLessThan(0.1);
      // Agreement is not enough: both could ignore the mode.
      const reference = computeReferenceLevelsDb(
        unequalPair,
        receptors,
        createStimulus([frequencyHz], [1]),
        { groundFactor: 0.8, coherentShare: createShare(mode, frequencyHz) },
      );
      const truth = compareLevels(reference, mics, receptors, WINDOW_DB);
      expect(truth.worstDb, `microphones, ${frequencyHz} Hz: ${truth.report}`).toBeLessThan(0.1);
    }
  });
});

describe('F02 · AC8: what always stays the complex sum', () => {
  const mic = placeMic({ x: 9, y: 2, z: LISTENER_HEIGHT_M });
  const scene = createReferenceScene({
    emitters: unequalPair,
    groundFactor: 0.8,
    band: singleBand(250),
  });
  const respond = (mode: SummationMode): VirtualMicResponse =>
    evaluateVirtualMic(mic, withMode(scene, mode), flatSpeakers);
  const coherent = evaluateVirtualMic(mic, scene, flatSpeakers);

  it.each(MODES)(
    'phase, group delay, arrivals and complex magnitude of a microphone, %s',
    (mode) => {
      const res = respond(mode);
      expect(Array.from(res.phaseDeg)).toEqual(Array.from(coherent.phaseDeg));
      expect(Array.from(res.groupDelayMs)).toEqual(Array.from(coherent.groupDelayMs));
      expect(res.referenceDelayMs).toBe(coherent.referenceDelayMs);
      expect(res.arrivals).toEqual(coherent.arrivals);
      const complex = requirePart(
        res.complexMagnitudeDbSpl,
        'VirtualMicResponse.complexMagnitudeDbSpl',
      );
      expect(Array.from(complex)).toEqual(Array.from(coherent.magnitudeDbSpl));
      // Control: outside the default mode, the displayed magnitude is another one.
      const change = computeWorstGapDb(res.magnitudeDbSpl, complex);
      if (mode === 'coherent') expect(change).toBe(0);
      else expect(change, 'displayed magnitude').toBeGreaterThan(1);
    },
  );

  it.each(['hybrid', 'power'] as const)('the curve of the .frd export, %s', (mode) => {
    const listCurve = (res: VirtualMicResponse): string[] =>
      exportVirtualMicToFrd(res)
        .split('\n')
        .filter((row) => /^\s*\d/.test(row));
    const res = respond(mode);
    expect(listCurve(coherent)).toHaveLength(241);
    expect(listCurve(res)).toEqual(listCurve(coherent));
    expect(Array.from(res.magnitudeDbSpl), 'displayed magnitude').not.toEqual(
      Array.from(coherent.magnitudeDbSpl),
    );
  });

  it.each(['hybrid', 'power'] as const)('the header of the .frd export, %s', (mode) => {
    // It quotes an overall level: next to a complex curve, that of the complex sum.
    const res = respond(mode);
    expect(exportVirtualMicToFrd(res)).toBe(exportVirtualMicToFrd(coherent));
    expect(res.broadbandSplZDb, 'displayed level').not.toBe(coherent.broadbandSplZDb);
  });

  it('the time alignment of two groups', () => {
    const late = { id: 'late', name: 'Late', color: '#f59e0b', dsp: DEFAULT_SOURCE_DSP_CONFIG };
    const grouped: ProjectScene = {
      ...scene,
      dspGroups: [...scene.dspGroups, late],
      pointSources: scene.pointSources.map((ps) =>
        ps.id === 'b' ? { ...ps, dspGroupId: late.id } : ps,
      ),
    };
    const align = (s: ProjectScene) =>
      computeGroupAlignmentPreview(s, flatSpeakers, REFERENCE_GROUP_ID, late.id, mic.position, 250);
    const before = align(grouped);
    expect(before.recommendation).not.toBeNull();
    for (const mode of MODES) expect(align(withMode(grouped, mode))).toEqual(before);
  });

  it('leaves the worker as transferable data, in the three modes', () => {
    const engine = new SimulationWorkerEngine(true);
    engine.handleMessage({ type: 'UPSERT_SPEAKERS', speakers: [...flatSpeakers.values()] });
    for (const mode of MODES) {
      const res = engine.handleMessage({
        type: 'EVALUATE_SCENE',
        requestId: 1,
        scene: { ...withMode(scene, mode), virtualMics: [mic] },
        planStepM: 5,
        sectionStepM: 5,
      })!;
      // Fails if the same buffer is listed twice, or if a listed buffer is read again afterwards.
      const received = structuredClone(res, { transfer: collectResponseTransferables(res) });
      const complex = received.virtualMics[0].complexMagnitudeDbSpl;
      requirePart(complex, 'VirtualMicResponse.complexMagnitudeDbSpl');
      expect(Array.from(complex)).toEqual(Array.from(coherent.magnitudeDbSpl));
    }
  });
});

describe('F02 · AC10: store, undo and files', () => {
  const scene = createReferenceScene({ emitters: unequalPair, band: singleBand(250) });

  function createStore(): ProjectStore {
    const store = new ProjectStore(scene);
    requirePart(store.setSummation, 'ProjectStore.setSummation');
    return store;
  }

  it('changes one setting and keeps the other', () => {
    const store = createStore();
    store.setSummation({ mode: 'hybrid' });
    expect(store.scene.summation).toEqual({ mode: 'hybrid', transitionHz: 250 });
    store.setSummation({ transitionHz: 400 });
    expect(store.scene.summation).toEqual({ mode: 'hybrid', transitionHz: 400 });
    store.setSummation({ mode: 'power' });
    store.setSummation({ mode: 'hybrid' });
    expect(store.scene.summation).toEqual({ mode: 'hybrid', transitionHz: 400 });
  });

  it('undoes and redoes a change in one step', async () => {
    const store = createStore();
    const { resolveSummationSettings } = await import('../../src/physics/summation-mode.js');
    const modeInForce = (): SummationMode => resolveSummationSettings(store.scene).mode;
    store.setSummation({ mode: 'power' });
    expect(modeInForce()).toBe('power');
    store.undo();
    expect(modeInForce()).toBe('coherent');
    store.redo();
    expect(modeInForce()).toBe('power');
    // A project saved without the setting opens with the default.
    store.replaceProject(scene, true);
    expect(modeInForce()).toBe('coherent');
  });

  it('recomputes the maps when the mode changes', async () => {
    const boxes = scene.pointSources.map((ps) => ({ ...ps, speakerId: 'builtin-top-8-90x70' }));
    const store = new ProjectStore({ ...scene, pointSources: boxes });
    requirePart(store.setSummation, 'ProjectStore.setSummation');
    const controller = new SimulationController(store, false);
    try {
      await controller.whenIdle();
      const before = Array.from(controller.snapshot.planGrid!.splDb);
      store.setSummation({ mode: 'power' });
      await controller.whenIdle();
      expect(Array.from(controller.snapshot.planGrid!.splDb)).not.toEqual(before);
    } finally {
      controller.dispose();
    }
  });

  it('goes through a project file: same settings, same maps, valid file', () => {
    const saved = withMode(scene, 'hybrid', 315);
    const speakers = [...flatSpeakers.values()];
    const text = serializeProjectBundle(saved, DEFAULT_COLORMAP_CONFIG, speakers);
    expect(validateWssProjectV1(JSON.parse(text)).issues).toEqual([]);
    const opened = deserializeProjectBundle(text);
    expect(opened.scene).toEqual(saved);
    const maps = computeEverything(opened.scene);
    expect(maps).toEqual(computeEverything(saved));
    // Control: the mode is in the maps, so losing it on the way would show.
    expect(maps.plan, 'hybrid must change the map').not.toEqual(computeEverything(scene).plan);
  });

  it('survives a reload of the page', () => {
    const stored = new Map<string, string>();
    const storage = {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
      removeItem: (key: string) => void stored.delete(key),
    };
    const saved = withMode(scene, 'hybrid', 315);
    const view = { layoutMode: 'split', chartDrawerExpanded: true } as const;
    saveWorkspaceSession({ scene: saved, colormap: DEFAULT_COLORMAP_CONFIG, ...view }, storage);
    expect(loadWorkspaceSession(storage)?.scene.summation).toEqual(saved.summation);
  });
});
