// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Reference tests of `docs/parity/features/F19-global-filter.md`: a global filter equals the same filter
 * in every group, a bypass equals a group without filters, and the response of each type of filter
 * equals the analog formula of the RBJ cookbook, written here.
 *
 * In the equal scene, the slopes of the global filter stand as equaliser bands of second order: a group
 * has one high-pass and one low-pass only, and uses its own.
 */

import * as fc from 'fast-check';
import {
  DEFAULT_SOURCE_DSP_CONFIG,
  evaluateCompiledDspAtFrequency,
  type BiquadFilterType,
  type ParametricEqBand,
} from 'stagebus/dsp';
import { describe, expect, it, vi } from 'vitest';
import { getBuiltinSpeakerMap } from '../../src/library/builtin-speakers.js';
import { getDemoPresetById } from '../../src/library/demo-presets.js';
import { compileGroupChain, type StoredGlobalFilter } from '../../src/model/filter-chain.js';
import { readLineArrays, withLineArrays } from '../../src/model/line-arrays.js';
import { ProjectStore } from '../../src/model/project-store.js';
import type { AnalysisBandSelection, ProjectScene } from '../../src/model/project-types.js';
import { proposeSplay } from '../../src/physics/auto-splay.js';
import { withBroadbandPrecision } from '../../src/physics/broadband-tones.js';
import { computeGroupAlignmentPreview } from '../../src/physics/group-alignment.js';
import {
  evaluatePlanGrid,
  evaluatePointLevels,
  evaluateSectionGrid,
} from '../../src/physics/summation-solver.js';
import { evaluateVirtualMic } from '../../src/physics/virtual-mic-solver.js';
import { anyListeners, anyScene, forRandom } from './random-scenes.js';
import { createSpeakerMap, singleBand } from './reference-field.js';

vi.setConfig({ testTimeout: 60_000 });

const TOLERANCE_DB = 0.001;
const speakers = getBuiltinSpeakerMap();

const band = (
  type: BiquadFilterType,
  frequencyHz: number,
  gainDb: number,
  q: number,
): ParametricEqBand => ({
  id: `${type}-${frequencyHz}-${q}`,
  enabled: true,
  type,
  frequencyHz,
  gainDb,
  q,
});

/** LR 24 at 45 Hz, BW 24 at 12 kHz, −4.5 dB, two bands and one that is off. */
const EQ_BANDS = [
  band('peaking', 160, -6, 2),
  band('highshelf', 5000, 4, 0.7),
  { ...band('peaking', 1000, 18, 1), enabled: false },
];
const GLOBAL: StoredGlobalFilter = {
  gainDb: -4.5,
  highPass: { topology: 'linkwitz-riley-24', frequencyHz: 45 },
  lowPass: { topology: 'butterworth-24', frequencyHz: 12000 },
  eqBands: EQ_BANDS,
};
const SAME_IN_A_GROUP = [
  band('highpass', 45, 0, Math.SQRT1_2),
  band('highpass', 45, 0, Math.SQRT1_2),
  band('lowpass', 12000, 0, 1 / (2 * Math.cos((3 * Math.PI) / 8))),
  band('lowpass', 12000, 0, 1 / (2 * Math.cos(Math.PI / 8))),
  ...EQ_BANDS,
];

const withGlobal = (scene: ProjectScene): ProjectScene => ({ ...scene, globalFilter: GLOBAL });
const inEveryGroup = (scene: ProjectScene): ProjectScene => ({
  ...scene,
  dspGroups: scene.dspGroups.map((group) => ({
    ...group,
    dsp: {
      ...group.dsp,
      gainDb: group.dsp.gainDb - 4.5,
      eqBands: [...group.dsp.eqBands, ...SAME_IN_A_GROUP],
    },
  })),
});

/** Every kind of source: the club with its cardioid sub array, and a line array of three boxes. */
function venue(): ProjectScene {
  const store = new ProjectStore(getDemoPresetById('club-cardioid-pa').createScene());
  store.addLineArray();
  const { scene } = store;
  const eqBands = [band('peaking', 2000, 5, 3)];
  return {
    ...withLineArrays(
      scene,
      readLineArrays(scene).map((array) => ({
        ...array,
        position: { x: 0, y: 1, z: 6 },
        boxes: array.boxes.slice(0, 3),
      })),
    ),
    dspGroups: scene.dspGroups.map((group) => ({ ...group, dsp: { ...group.dsp, eqBands } })),
  };
}

function expectSame(actual: ArrayLike<number>, wanted: ArrayLike<number>, where: string): void {
  expect(actual.length).toBe(wanted.length);
  let largest = 0;
  for (let i = 0; i < wanted.length; i++) {
    largest = Math.max(largest, Math.abs(actual[i] - wanted[i]));
  }
  expect(largest, where).toBeLessThan(TOLERANCE_DB);
}

const BROADBAND: AnalysisBandSelection = {
  kind: 'band-average',
  label: 'Broadband',
  minHz: 25,
  maxHz: 20000,
  weighting: 'A',
  spectrumShape: 'pink',
};
const SELECTIONS: readonly (readonly [string, AnalysisBandSelection])[] = [
  ['63 Hz alone', { ...singleBand(63), bandwidthOctaves: 0 } as AnalysisBandSelection],
  ['a third at 160 Hz', { ...singleBand(160), bandwidthOctaves: 1 / 3 } as AnalysisBandSelection],
  ['an octave at 8 kHz', { ...singleBand(8000), bandwidthOctaves: 1 } as AnalysisBandSelection],
  ['broadband', BROADBAND],
];
const SUMMATIONS = [
  { mode: 'coherent', transitionHz: 250 },
  { mode: 'power', transitionHz: 250 },
  { mode: 'hybrid', transitionHz: 250 },
] as const;

describe('F19 AC2: a global filter is the same filter in every group', () => {
  it.each(SELECTIONS)('on both maps, %s, however sources add up', (name, bandSelection) => {
    for (const summation of SUMMATIONS) {
      const scene = { ...venue(), bandSelection, summation };
      const [a, b] = [withGlobal(scene), inEveryGroup(scene)];
      const plan = evaluatePlanGrid(a, speakers, 2.5);
      expectSame(plan.splDb, evaluatePlanGrid(b, speakers, 2.5).splDb, `plan ${name}`);
      expectSame(
        evaluateSectionGrid(a, speakers, 2.5).splDb,
        evaluateSectionGrid(b, speakers, 2.5).splDb,
        `section ${name}`,
      );
      // It does something, or the test would pass without it
      const without = evaluatePlanGrid(scene, speakers, 2.5).splDb;
      expect(Math.abs(without[40] - plan.splDb[40])).toBeGreaterThan(1);
    }
  });

  it.each([1, 4, 8, 16, 32] as const)('at %i tones per third', (broadbandPrecision) => {
    const scene = withBroadbandPrecision(
      { ...venue(), bandSelection: BROADBAND },
      broadbandPrecision,
    );
    expectSame(
      evaluatePlanGrid(withGlobal(scene), speakers, 4).splDb,
      evaluatePlanGrid(inEveryGroup(scene), speakers, 4).splDb,
      'plan',
    );
  });

  it('at a microphone: level, phase, group delay', () => {
    const scene = venue();
    const mic = { ...scene.virtualMics[0], position: { x: 9, y: 2, z: 1.6 } };
    const [a, b] = [withGlobal, inEveryGroup].map((f) =>
      evaluateVirtualMic(mic, f(scene), speakers),
    );
    expectSame(a.magnitudeDbSpl, b.magnitudeDbSpl, 'level');
    expectSame(a.groupDelayMs, b.groupDelayMs, 'group delay');
    a.phaseDeg.forEach((phase, i) => {
      expect(Math.cos(((phase - b.phaseDeg[i]) * Math.PI) / 180)).toBeGreaterThan(1 - 1e-6);
    });
    expect(a.broadbandSplADb).toBeCloseTo(b.broadbandSplADb, 3);
  });

  it('in random scenes, also for a loudspeaker whose group is gone', async () => {
    const map = createSpeakerMap();
    await forRandom(fc.tuple(anyScene, anyListeners), ([scene, listeners]) => {
      const levels = (s: ProjectScene) => evaluatePointLevels(s, map, listeners);
      expectSame(levels(withGlobal(scene)), levels(inEveryGroup(scene)), 'levels');
    });
    const lost = { ...venue(), dspGroups: [] };
    const group = { id: 'x', name: 'x', color: '#ffffff', dsp: DEFAULT_SOURCE_DSP_CONFIG };
    const found = {
      ...lost,
      dspGroups: venue().dspGroups.map(({ id }) => ({ ...group, id })),
    };
    expectSame(
      evaluatePlanGrid(withGlobal(lost), speakers, 4).splDb,
      evaluatePlanGrid(inEveryGroup(found), speakers, 4).splDb,
      'lost group',
    );
  });

  it('for the auto splay and for the alignment of groups', () => {
    const scene = venue();
    const [array] = readLineArrays(scene);
    const zoneIds = scene.surfaces.filter(({ role }) => role === 'audience').map(({ id }) => id);
    const options = { zoneIds, strategy: 'free' } as unknown as Parameters<typeof proposeSplay>[3];
    const [a, b] = [withGlobal, inEveryGroup].map((f) =>
      proposeSplay(f(scene), array, speakers, options)!,
    );
    expect(a.array).toEqual(b.array);
    a.after.bands.forEach(({ meanDb }, i) =>
      expect(meanDb).toBeCloseTo(b.after.bands[i].meanDb, 3),
    );

    const [first, second] = scene.dspGroups;
    const at = { x: 12, y: 0, z: 1.6 };
    const [c, d] = [withGlobal, inEveryGroup].map((f) =>
      computeGroupAlignmentPreview(f(scene), speakers, first.id, second.id, at, null),
    );
    expect(c.frequencyHz).toBe(d.frequencyHz);
    expect(c.after?.target.invertPolarity).toBe(d.after?.target.invertPolarity);
    expect(c.after?.target.delayMs).toBeCloseTo(d.after!.target.delayMs, 2);
  });
});

describe('F19 AC2: a bypass is a group without filters', () => {
  const off = { topology: 'off', frequencyHz: 100 } as const;
  const bypass = (scene: ProjectScene, isBypass: boolean): ProjectScene => ({
    ...scene,
    dspGroups: scene.dspGroups.map((group, i) => {
      const dsp = { ...group.dsp, gainDb: -3, delayMs: 2.5, invertPolarity: true };
      if (i > 0) return { ...group, dsp };
      return isBypass
        ? { ...group, dsp, bypassed: true as const }
        : { ...group, dsp: { ...dsp, highPass: off, lowPass: off, eqBands: [] } };
    }),
  });

  it.each(SELECTIONS)('%s, with its gain, delay and polarity', (_name, bandSelection) => {
    const scene = { ...venue(), bandSelection };
    const levels = [true, false].map(
      (isBypass) => evaluatePlanGrid(bypass(scene, isBypass), speakers, 3).splDb,
    );
    expect(levels[0]).toEqual(levels[1]);
  });

  it('of the global filter turns all of it off, the gain too', () => {
    const scene = { ...venue(), globalFilter: { ...GLOBAL, bypassed: true as const } };
    expect(evaluatePlanGrid(scene, speakers, 3).splDb).toEqual(
      evaluatePlanGrid(venue(), speakers, 3).splDb,
    );
  });
});

/** Coefficients of numerator and denominator in s, highest power last: the analog prototypes. */
function prototype(type: BiquadFilterType, gainDb: number, q: number): [number[], number[]] {
  const A = 10 ** (gainDb / 40);
  const root = Math.sqrt(A) / q;
  switch (type) {
    case 'lowpass':
      return [
        [1, 0, 0],
        [1, 1 / q, 1],
      ];
    case 'highpass':
      return [
        [0, 0, 1],
        [1, 1 / q, 1],
      ];
    case 'bandpass':
      return [
        [0, 1 / q, 0],
        [1, 1 / q, 1],
      ];
    case 'notch':
      return [
        [1, 0, 1],
        [1, 1 / q, 1],
      ];
    case 'allpass':
      return [
        [1, -1 / q, 1],
        [1, 1 / q, 1],
      ];
    case 'peaking':
      return [
        [1, A / q, 1],
        [1, 1 / (A * q), 1],
      ];
    case 'lowshelf':
      return [
        [A * A, A * root, A],
        [1, root, A],
      ];
    case 'highshelf':
      return [
        [A, A * root, A * A],
        [A, root, 1],
      ];
  }
}

function analogResponse(
  type: BiquadFilterType,
  frequencyHz: number,
  { gainDb, q }: { gainDb: number; q: number },
  hz: number,
): { db: number; phaseRad: number } {
  const w = hz / frequencyHz;
  const at = ([c0, c1, c2]: number[]) => ({ re: c0 - c2 * w * w, im: c1 * w });
  const [n, d] = prototype(type, gainDb, q).map(at);
  return {
    db: 20 * Math.log10(Math.hypot(n.re, n.im) / Math.hypot(d.re, d.im)),
    phaseRad: Math.atan2(n.im, n.re) - Math.atan2(d.im, d.re),
  };
}

describe('F19: each type of filter against its analog formula', () => {
  const types = [
    ...(['peaking', 'lowshelf', 'highshelf', 'highpass'] as const),
    ...(['lowpass', 'notch', 'bandpass', 'allpass'] as const),
  ];
  it.each(types)('%s, from 20 Hz to 5 kHz', (type) => {
    for (const [frequencyHz, gainDb, q] of [
      [40, -9, 0.7],
      [250, 6, 4],
      [2500, -3.5, 1.41],
    ]) {
      const globalFilter = { eqBands: [band(type, frequencyHz, gainDb, q)] };
      const chain = compileGroupChain({ globalFilter }, undefined);
      for (let hz = 20; hz < 5000; hz *= 1.07) {
        const { re, im } = evaluateCompiledDspAtFrequency(chain, hz);
        const wanted = analogResponse(type, frequencyHz, { gainDb, q }, hz);
        if (wanted.db < -60) continue;
        expect(Math.abs(20 * Math.log10(Math.hypot(re, im)) - wanted.db)).toBeLessThan(0.05);
        expect(Math.cos(Math.atan2(im, re) - wanted.phaseRad)).toBeGreaterThan(0.9999);
      }
    }
  });
});
