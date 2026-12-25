// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Reference tests of `docs/parity/features/F04-level-distance.md`, written from the spec before the
 * feature exists. Never adjust them to an implementation.
 *
 * AC1 cuts · AC2 known levels · AC3 phase and bands · AC4 areas one above the other · AC5 number of
 * points · AC6 muted groups · AC8 the worker. Expected levels come from the closed form written here
 * or from `reference-field.ts`. AC5 compares the profile with a much finer one of itself, as the
 * criterion says. AC9 is in `F04-speed.test.ts`, AC7 and AC12 in `F04-level-chart.test.ts`.
 */

import { DEFAULT_SOURCE_DSP_CONFIG } from 'stagebus/dsp';
import { describe, expect, it, vi } from 'vitest';
import { getBuiltinSpeakerMap } from '../../src/library/builtin-speakers.js';
import { getDemoPresetById } from '../../src/library/demo-presets.js';
import type { AudienceSurface, ProjectScene } from '../../src/model/project-types.js';
import { listActiveGroups } from '../../src/physics/group-sound.js';
import {
  COARSE_PROFILE_STEPS,
  FINE_PROFILE_STEPS,
  cutAudienceAreas,
  evaluateLevelProfile,
  shareProfileSteps,
  type AudienceCut,
  type LevelProfile,
  type LevelProfileArea,
} from '../../src/physics/level-profile.js';
import { SimulationController } from '../../src/physics/sim-controller.js';
import {
  SimulationWorkerEngine,
  collectResponseTransferables,
  type SimulationWorkerRequest,
} from '../../src/physics/sim-worker-core.js';
import { ProjectStore } from '../../src/model/project-store.js';
import {
  computeReferenceLevelsDb,
  createBandStimulus,
  createReferenceScene,
  createSpeakerMap,
  createStimulus,
  compareLevels,
  singleBand,
  type Emitter,
  type ReferenceOptions,
} from './reference-field.js';

vi.setConfig({ testTimeout: 60_000 });

/** Accepted error of the spec: the air takes less than 0.01 dB at 63 Hz over these distances. */
const LEVEL_DB = 0.02;
/** Cuts are plain geometry; `xM` is a 32-bit array, good to a few micrometres here. */
const METRE_DIGITS = 4;
const SILENT_DB = -110;

const flatSpeakers = createSpeakerMap();
const builtin = getBuiltinSpeakerMap();

function zone(id: string, shape: Partial<AudienceSurface> = {}): AudienceSurface {
  return {
    id,
    name: id,
    role: 'audience',
    enabled: true,
    xStart: 2,
    xEnd: 22,
    yCenter: 0,
    widthStart: 4,
    widthEnd: 16,
    zStart: 0,
    zEnd: 2,
    earHeightM: 1.65,
    ...shape,
  };
}

/** The same zone, entered from the back to the front. */
function backwards(s: AudienceSurface): AudienceSurface {
  return {
    ...s,
    xStart: s.xEnd,
    xEnd: s.xStart,
    widthStart: s.widthEnd,
    widthEnd: s.widthStart,
    zStart: s.zEnd,
    zEnd: s.zStart,
  };
}

/** `Subs` 120 dB at 1 m, `Tops` 110 dB at 1 m: the flat box of the reference gives 100 dB. */
const BOXES = {
  subs: { id: 'sub', position: { x: 0, y: 0, z: 0.5 }, gainDb: 20, dspGroupId: 'subs' },
  tops: { id: 'top', position: { x: 0, y: 0, z: 4 }, gainDb: 10, dspGroupId: 'tops' },
} as const satisfies Record<string, Emitter>;

function group(id: string, muted = false): ProjectScene['dspGroups'][number] {
  return { id, name: id, color: '#38bdf8', dsp: { ...DEFAULT_SOURCE_DSP_CONFIG, muted } };
}

/** The scene of the table of levels: two groups added in power, a 63 Hz tone, no ground. */
function tableScene(surfaces: readonly AudienceSurface[], sliceYM = 0): ProjectScene {
  const scene = createReferenceScene({
    emitters: [BOXES.subs, BOXES.tops],
    band: singleBand(63),
    section: { xMin: -2, xMax: 30, zMin: 0, zMax: 10, sliceYM },
  });
  return {
    ...scene,
    surfaces,
    dspGroups: [group('subs'), group('tops')],
    summation: { mode: 'power', transitionHz: 250 },
  };
}

function loneLevelDb(box: keyof typeof BOXES, x: number, y: number, z: number): number {
  const { position, gainDb } = BOXES[box];
  return 100 + gainDb - 20 * Math.log10(Math.hypot(x - position.x, y - position.y, z - position.z));
}

const powerSumDb = (...levels: number[]): number =>
  10 * Math.log10(levels.reduce((sum, level) => sum + 10 ** (level / 10), 0));

/** Ear height of a zone at `x`. */
function earZ(s: AudienceSurface, x: number): number {
  return s.zStart + ((s.zEnd - s.zStart) * (x - s.xStart)) / (s.xEnd - s.xStart) + s.earHeightM;
}

function only<T>(list: readonly T[]): T {
  expect(list).toHaveLength(1);
  return list[0];
}

function groupLevels(area: LevelProfileArea, groupId: string): Float32Array {
  const found = area.groups.find((g) => g.groupId === groupId);
  if (!found) throw new Error(`No line of ${groupId}`);
  return found.levelsDb;
}

function expectCut(cut: AudienceCut, x: readonly number[], z: readonly number[]): void {
  expect(cut.xStart).toBeCloseTo(x[0], METRE_DIGITS);
  expect(cut.xEnd).toBeCloseTo(x[1], METRE_DIGITS);
  expect(cut.zStart).toBeCloseTo(z[0], METRE_DIGITS);
  expect(cut.zEnd).toBeCloseTo(z[1], METRE_DIGITS);
}

/** Every point against a level given as a function of `x`; both ends of the area are included. */
function expectLevels(
  xM: Float32Array,
  levels: Float32Array,
  expected: (x: number) => number,
  name: string,
): void {
  expect(levels, name).toHaveLength(xM.length);
  let worst = 0;
  xM.forEach((x, i) => (worst = Math.max(worst, Math.abs(levels[i] - expected(x)) || 0)));
  expect(levels.some(Number.isNaN), name).toBe(false);
  expect(worst, name).toBeLessThan(LEVEL_DB);
}

describe('F04: the closed form of these tests', () => {
  it('gives +6.02 dB in phase, +3.01 dB in power, −6.02 dB per doubling', () => {
    const at = (emitters: Emitter[], x: number, options?: ReferenceOptions): number =>
      computeReferenceLevelsDb(
        emitters,
        [{ x, y: 0, z: 0 }],
        createStimulus([63], [1]),
        options,
      )[0];
    const one: Emitter = { id: 'a', position: { x: 0, y: 1, z: 0 } };
    const two: Emitter[] = [one, { id: 'b', position: { x: 0, y: -1, z: 0 } }];
    expect(at(two, 10) - at([one], 10)).toBeCloseTo(6.0206, 3);
    expect(at(two, 10, { coherentShare: () => 0 }) - at([one], 10)).toBeCloseTo(3.0103, 3);
    expect(loneLevelDb('subs', 20, 0, 0.5) - loneLevelDb('subs', 10, 0, 0.5)).toBeCloseTo(
      -6.0206,
      3,
    );
    expect(powerSumDb(90, 90)).toBeCloseTo(93.0103, 3);
  });

  it.each([
    ['subs', 0, [112.739, 98.377, 93.14]],
    ['tops', 0, [100.212, 88.253, 83.102]],
    ['all', 0, [112.975, 98.779, 93.55]],
    ['subs', 2, [112.739, 98.279, 93.063]],
    ['tops', 2, [100.212, 88.362, 83.15]],
  ] as const)('reproduces the table of the spec: %s, deck rising %i m', (line, rise, table) => {
    [2, 12, 22].forEach((x, i) => {
      const z = 1.65 + (rise * (x - 2)) / 20;
      const subs = loneLevelDb('subs', x, 0, z);
      const tops = loneLevelDb('tops', x, 0, z);
      const level = line === 'all' ? powerSumDb(subs, tops) : line === 'subs' ? subs : tops;
      expect(Math.abs(level - table[i])).toBeLessThan(0.001);
    });
  });
});

describe('F04 · AC1: the cuts', () => {
  const cutsAt = (surfaces: AudienceSurface[], sliceYM: number): AudienceCut[] =>
    cutAudienceAreas(tableScene(surfaces, sliceYM));

  it.each([
    [0, [2, 22], [1.65, 3.65]],
    [2, [2, 22], [1.65, 3.65]],
    [-2, [2, 22], [1.65, 3.65]],
    [5, [12, 22], [2.65, 3.65]],
    [-5, [12, 22], [2.65, 3.65]],
  ])('at Y = %f m, entered forwards or backwards', (y, x, z) => {
    for (const s of [zone('floor'), backwards(zone('floor'))]) {
      const cut = only(cutsAt([s], y));
      expect(cut.surfaceId).toBe('floor');
      expectCut(cut, x, z);
    }
  });

  it('a zone that narrows is cut in front', () => {
    const narrowing = zone('floor', { widthStart: 16, widthEnd: 4 });
    expectCut(only(cutsAt([narrowing], 5)), [2, 12], [1.65, 2.65]);
    expectCut(only(cutsAt([backwards(narrowing)], 5)), [2, 12], [1.65, 2.65]);
  });

  it.each([8, 8.5, -8.5])('nothing at Y = %f m', (y) => {
    expect(cutsAt([zone('floor')], y)).toEqual([]);
    expect(cutsAt([backwards(zone('floor'))], y)).toEqual([]);
  });

  it('cuts a zone on its edge, on either side, and not beyond', () => {
    const box = zone('box', { yCenter: 3, widthStart: 10, widthEnd: 10 });
    for (const y of [8, -2]) expectCut(only(cutsAt([box], y)), [2, 22], [1.65, 3.65]);
    for (const y of [8.001, -2.001]) expect(cutsAt([box], y)).toEqual([]);
  });

  it('leaves out a cut shorter than 0.1 m', () => {
    // Half width 2 + 0.3 (x − 2): 9 cm are left at Y = 7.973 m, 11 cm at Y = 7.967 m.
    expect(cutsAt([zone('floor')], 7.973)).toEqual([]);
    expectCut(only(cutsAt([zone('floor')], 7.967)), [21.89, 22], [3.639, 3.65]);
  });

  it('leaves out disabled, stage and empty zones, and keeps the order of the project', () => {
    const surfaces = [
      zone('back', { xStart: 30, xEnd: 40 }),
      zone('off', { enabled: false }),
      zone('stage', { role: 'stage' }),
      zone('no-length', { xStart: 5, xEnd: 5 }),
      zone('front'),
    ];
    expect(cutsAt(surfaces, 0).map((c) => c.surfaceId)).toEqual(['back', 'front']);
    expect(cutsAt([], 0)).toEqual([]);
  });
});

describe('F04: steps of each area', () => {
  const cuts = (...lengths: number[]): AudienceCut[] =>
    lengths.map((length, i) => ({
      surfaceId: `s${i}`,
      xStart: 0,
      xEnd: length,
      zStart: 0,
      zEnd: 0,
    }));

  it('shares them by length, 8 at least', () => {
    expect([FINE_PROFILE_STEPS, COARSE_PROFILE_STEPS]).toEqual([240, 60]);
    expect(shareProfileSteps(cuts(20, 10), 240)).toEqual([160, 80]);
    expect(shareProfileSteps(cuts(100, 1), 240)).toEqual([238, 8]);
    expect(shareProfileSteps(cuts(0.1), 60)).toEqual([60]);
    expect(shareProfileSteps(cuts(4, 4, 4, 4, 4), 240)).toEqual([48, 48, 48, 48, 48]);
    expect(shareProfileSteps([], 240)).toEqual([]);
  });
});

describe('F04 · AC2: the table of levels', () => {
  it.each([
    { deck: 'flat', zEnd: 0, y: 0 },
    { deck: 'rising', zEnd: 2, y: 0 },
    { deck: 'flat, beside the axis', zEnd: 0, y: 5 },
    { deck: 'rising, beside the axis', zEnd: 2, y: -5 },
  ])('$deck', ({ zEnd, y }) => {
    const floor = zone('floor', { zEnd, widthStart: 16 });
    for (const surface of [floor, backwards(floor)]) {
      const profile = evaluateLevelProfile(tableScene([surface], y), flatSpeakers);
      expect(profile.sliceYM).toBe(y);
      const area = only(profile.areas);
      expectCut(area, [2, 22], [1.65, 1.65 + zEnd]);
      expect(area.xM).toHaveLength(FINE_PROFILE_STEPS + 1);
      area.xM.forEach((x, i) => expect(x).toBeCloseTo(2 + (20 * i) / 240, METRE_DIGITS));
      expect(area.groups.map((g) => g.groupId)).toEqual(['subs', 'tops']);

      const lone = (box: keyof typeof BOXES) => (x: number) =>
        loneLevelDb(box, x, y, earZ(floor, x));
      expectLevels(area.xM, groupLevels(area, 'subs'), lone('subs'), 'subs');
      expectLevels(area.xM, groupLevels(area, 'tops'), lone('tops'), 'tops');
      const all = (x: number): number => powerSumDb(lone('subs')(x), lone('tops')(x));
      expectLevels(area.xM, area.allDb, all, 'all');
    }
  });

  it('has 61 points during a drag, with the same ends', () => {
    const scene = tableScene([zone('floor')]);
    const area = only(evaluateLevelProfile(scene, flatSpeakers, COARSE_PROFILE_STEPS).areas);
    expect(area.xM).toHaveLength(61);
    expect([area.xM[0], area.xM[60]]).toEqual([2, 22]);
    expectLevels(
      area.xM,
      area.allDb,
      (x) => {
        const z = earZ(zone('floor'), x);
        return powerSumDb(loneLevelDb('subs', x, 0, z), loneLevelDb('tops', x, 0, z));
      },
      'all',
    );
  });
});

describe('F04 · AC3: phase, ground and bands', () => {
  const emitters: readonly Emitter[] = [
    { id: 'left', position: { x: 0, y: 4, z: 4 }, dspGroupId: 'tops' },
    { id: 'right', position: { x: 0, y: -4, z: 4 }, dspGroupId: 'tops' },
    { id: 'sub', position: { x: 1, y: 0, z: 0.5 }, dspGroupId: 'subs', gainDb: 3 },
  ];
  const GROUND = 0.9;
  const WINDOW_DB = 25;
  const floor = zone('floor', { widthStart: 20, widthEnd: 20 });

  it.each([
    // Limit of F01 for a band, limit of F02 for a tone.
    { name: '1/3 octave at 1 kHz', hz: 1000, octaves: 1 / 3, transitionHz: null, limitDb: 0.5 },
    { name: 'hybrid, the same band', hz: 1000, octaves: 1 / 3, transitionHz: 1000, limitDb: 0.5 },
    { name: 'hybrid at 250 Hz, a tone', hz: 250, octaves: 0, transitionHz: 250, limitDb: 0.1 },
  ])('$name', ({ hz, octaves, transitionHz, limitDb }) => {
    const base = createReferenceScene({
      emitters,
      band: singleBand(hz, octaves || undefined),
      groundFactor: GROUND,
      section: { xMin: -2, xMax: 30, zMin: 0, zMax: 10, sliceYM: 3 },
    });
    const scene: ProjectScene = {
      ...base,
      surfaces: [floor],
      dspGroups: [group('tops'), group('subs')],
      ...(transitionHz !== null && { summation: { mode: 'hybrid', transitionHz } }),
    };
    // Share of the energy added with phase, as F02 defines it.
    const coherentShare = (f: number): number => {
      if (transitionHz === null) return 1;
      const u = Math.min(0.5, Math.max(-0.5, Math.log2(f / transitionHz)));
      return 0.5 * (1 - Math.sin(Math.PI * u));
    };
    const area = only(evaluateLevelProfile(scene, flatSpeakers).areas);
    const receptors = Array.from(area.xM, (x) => ({ x, y: 3, z: earZ(floor, x) }));
    const stimulus = createBandStimulus(hz, octaves);
    const lines = [
      { name: 'all', boxes: emitters, levels: area.allDb },
      ...['tops', 'subs'].map((id) => ({
        name: id,
        boxes: emitters.filter((e) => e.dspGroupId === id),
        levels: groupLevels(area, id),
      })),
    ];
    for (const { name, boxes, levels } of lines) {
      const expected = computeReferenceLevelsDb(boxes, receptors, stimulus, {
        groundFactor: GROUND,
        coherentShare,
      });
      const gap = compareLevels(expected, levels, receptors, WINDOW_DB);
      expect(gap.compared, name).toBeGreaterThan(150);
      expect(gap.worstDb, `${name}: ${gap.report}`).toBeLessThan(limitDb);
    }
  });
});

describe('F04 · AC4: two areas one above the other', () => {
  const floor = zone('floor', { widthStart: 20, widthEnd: 20, zEnd: 0 });
  const balcony = zone('balcony', {
    xStart: 12,
    widthStart: 20,
    widthEnd: 20,
    zStart: 5,
    zEnd: 6,
    earHeightM: 1.2,
  });

  it('gives each its lines at its own ear height', () => {
    const { areas } = evaluateLevelProfile(tableScene([floor, balcony]), flatSpeakers);
    expect(areas.map((a) => a.surfaceId)).toEqual(['floor', 'balcony']);
    // 240 steps shared by 20 m and 10 m.
    expect(areas.map((a) => a.xM.length)).toEqual([161, 81]);
    areas.forEach((area, i) => {
      const s = [floor, balcony][i];
      expectCut(area, [s.xStart, s.xEnd], [s.zStart + s.earHeightM, s.zEnd + s.earHeightM]);
      expectLevels(
        area.xM,
        groupLevels(area, 'subs'),
        (x) => loneLevelDb('subs', x, 0, earZ(s, x)),
        `${s.id}, subs`,
      );
      expectLevels(
        area.xM,
        groupLevels(area, 'tops'),
        (x) => loneLevelDb('tops', x, 0, earZ(s, x)),
        `${s.id}, tops`,
      );
    });
  });

  it('keeps the lower lines when the upper area moves', () => {
    const at = (rise: number): readonly LevelProfileArea[] =>
      evaluateLevelProfile(
        tableScene([floor, { ...balcony, zStart: 5 + rise, zEnd: 6 + rise }]),
        flatSpeakers,
      ).areas;
    const [before, after] = [at(0), at(1.5)];
    expect(after[0]).toEqual(before[0]);
    expect(after[1].allDb).not.toEqual(before[1].allDb);
  });
});

describe('F04 · AC5: straight lines between the points', () => {
  it.each(['club-cardioid-pa', 'festival-endfire-delays', 'theater-raked-balcony'] as const)(
    '%s, 1/3 octave at 1 and 8 kHz',
    (id) => {
      const demo = getDemoPresetById(id).createScene();
      for (const { hz, limitDb } of [
        { hz: 1000, limitDb: 0.25 },
        { hz: 8000, limitDb: 0.75 },
      ]) {
        const scene = { ...demo, bandSelection: singleBand(hz, 1 / 3) };
        const drawn = evaluateLevelProfile(scene, builtin);
        const fine = evaluateLevelProfile(scene, builtin, 4000);
        expect(drawn.areas.length).toBeGreaterThan(0);
        expect(fine.areas.length).toBe(drawn.areas.length);
        drawn.areas.forEach((area, a) => {
          const truth = fine.areas[a];
          expect(truth.xM.length).toBeGreaterThan(5 * area.xM.length);
          const step = (area.xEnd - area.xStart) / (area.xM.length - 1);
          const errors = Array.from(truth.xM, (x, k) => {
            const u = (x - area.xStart) / step;
            const i = Math.min(area.xM.length - 2, Math.max(0, Math.floor(u)));
            const line = area.allDb[i] + (area.allDb[i + 1] - area.allDb[i]) * (u - i);
            return Math.abs(line - truth.allDb[k]);
          }).sort((p, q) => p - q);
          const p95 = errors[Math.floor(0.95 * (errors.length - 1))];
          expect(p95, `${area.surfaceId} at ${hz} Hz`).toBeLessThanOrEqual(limitDb);
        });
      }
    },
  );
});

describe('F04 · AC6: muted groups and sources', () => {
  const floor = zone('floor', { widthStart: 16, zEnd: 0 });
  const subsAt = (x: number): number => loneLevelDb('subs', x, 0, 1.65);
  const topsAt = (x: number): number => loneLevelDb('tops', x, 0, 1.65);
  const areaOf = (scene: ProjectScene): LevelProfileArea =>
    only(evaluateLevelProfile(scene, flatSpeakers).areas);
  const muteSources = (scene: ProjectScene, groupId: string): ProjectScene => ({
    ...scene,
    pointSources: scene.pointSources.map((p) =>
      p.dspGroupId === groupId ? { ...p, muted: true } : p,
    ),
  });
  const base = tableScene([floor]);

  it.each([
    ['a muted group', { ...base, dspGroups: [group('subs', true), group('tops')] }],
    ['a group whose sources are all muted', muteSources(base, 'subs')],
  ])('%s: no line, and All without it; one group left gives All only', (_, scene) => {
    expect(listActiveGroups(scene)).toEqual(['tops']);
    const area = areaOf(scene);
    expect(area.groups).toEqual([]);
    expectLevels(area.xM, area.allDb, topsAt, 'all');
  });

  it('of three groups, the muted one has no line', () => {
    const scene: ProjectScene = {
      ...base,
      dspGroups: [group('subs'), group('kicks', true), group('tops')],
      pointSources: [
        ...base.pointSources,
        { ...base.pointSources[0], id: 'kick', dspGroupId: 'kicks' },
      ],
    };
    const area = areaOf(scene);
    expect(area.groups.map((g) => g.groupId)).toEqual(['subs', 'tops']);
    expectLevels(area.xM, area.allDb, (x) => powerSumDb(subsAt(x), topsAt(x)), 'all');
  });

  it('a group with one source left still has its line', () => {
    const second = { ...base.pointSources[0], id: 'sub-2', muted: true };
    const area = areaOf({ ...base, pointSources: [...base.pointSources, second] });
    expectLevels(area.xM, groupLevels(area, 'subs'), subsAt, 'subs');
  });

  it('everything muted, or no source: silent levels and no group', () => {
    for (const scene of [
      muteSources(muteSources(base, 'subs'), 'tops'),
      { ...base, pointSources: [] },
    ]) {
      const area = areaOf(scene);
      expect(area.groups).toEqual([]);
      expect(area.allDb.every((level) => level <= SILENT_DB)).toBe(true);
    }
  });

  it('no area, no line', () => {
    const profile = evaluateLevelProfile(tableScene([floor], 30), flatSpeakers);
    expect(profile).toEqual({ sliceYM: 30, areas: [] });
  });
});

describe('F04 · AC8: the worker and the controller', () => {
  const scene = getDemoPresetById('club-cardioid-pa').createScene();
  const engine = new SimulationWorkerEngine(true);
  const request: SimulationWorkerRequest = {
    type: 'EVALUATE_SCENE',
    requestId: 1,
    scene,
    planStepM: 1,
    sectionStepM: 1,
    maxBandSamples: 8,
  };

  it('gives the same maps and microphones with or without a profile', () => {
    const without = engine.handleMessage(request)!;
    const withProfile = engine.handleMessage({ ...request, profileSteps: 60 })!;
    expect(without.levelProfile ?? null).toBeNull();
    expect(withProfile.planGrid).toEqual(without.planGrid);
    expect(withProfile.sectionGrid).toEqual(without.sectionGrid);
    expect(withProfile.virtualMics).toEqual(without.virtualMics);
    const profile = withProfile.levelProfile as LevelProfile;
    expect(profile).toEqual(evaluateLevelProfile(scene, builtin, 60, { maxBandSamples: 8 }));

    const buffers = collectResponseTransferables(withProfile);
    for (const area of profile.areas) {
      for (const array of [area.xM, area.allDb, ...area.groups.map((g) => g.levelsDb)]) {
        expect(buffers).toContain(array.buffer);
      }
    }
    expect(new Set(buffers).size).toBe(buffers.length);
  });

  it('asks for 240 steps, and for 60 during a drag', () => {
    const steps: (number | undefined)[] = [];
    const spy = vi
      .spyOn(SimulationWorkerEngine.prototype, 'handleMessage')
      .mockImplementation((msg) => {
        if (msg.type !== 'EVALUATE_SCENE') return null;
        steps.push(msg.profileSteps);
        return {
          type: 'SCENE_RESULT',
          requestId: msg.requestId,
          computeTimeMs: 0,
          planGrid: null,
          sectionGrid: null,
          virtualMics: [],
        };
      });
    try {
      const controller = new SimulationController(new ProjectStore(scene), false);
      controller.scheduleEvaluation(true);
      controller.dispose();
    } finally {
      spy.mockRestore();
    }
    expect(steps).toEqual([240, 60]);
  });
});
