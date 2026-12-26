// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * What has to hold for every project, tried on random ones that change at each run.
 *
 * The levels are compared with the separate calculation of `reference-field.ts` where it can follow,
 * and with a law of physics elsewhere. To run a failure again, copy its seed:
 *
 *   WSS_RANDOM_SEED=<seed> npx vitest run tests/parity/random-scenes.test.ts
 *
 * `WSS_RANDOM_RUNS=2000` tries more projects than the usual 60 per test. A failure is a defect, of the
 * application or of the test, never bad luck: keep its simplest case as a test of its own.
 */

import { describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { getBuiltinSpeakerMap } from '../../src/library/builtin-speakers.js';
import { DEFAULT_COLORMAP_CONFIG } from '../../src/model/colormap-config.js';
import {
  activateMembers,
  findCurrentSet,
  listActiveIds,
  listMemberIds,
  readObjectSets,
} from '../../src/model/object-sets.js';
import type { ProjectScene } from '../../src/model/project-types.js';
import {
  deserializeProjectBundle,
  serializeProjectBundle,
} from '../../src/model/session-storage.js';
import {
  computeGroupAlignmentPreview,
  type GroupAlignmentPreview,
} from '../../src/physics/group-alignment.js';
import { listActiveGroups, onlyGroup } from '../../src/physics/group-sound.js';
import { evaluateLevelProfile } from '../../src/physics/level-profile.js';
import { evaluatePointLevels } from '../../src/physics/summation-solver.js';
import type { Vec3 } from '../../src/physics/transform3d.js';
import {
  anyEmitters,
  anyGround,
  anyLineArrayScene,
  anyListener,
  anyListeners,
  anyScene,
  anyToneHz,
  forRandom,
  mirrorPoint,
  mirrorScene,
  splitPairs,
  withoutLoneBoxes,
} from './random-scenes.js';
import { meanOfTonesDb } from './line-array-tones.js';
import {
  compareLevels,
  computeReferenceLevelsDb,
  createBandStimulus,
  createReferenceScene,
  createSpeakerMap,
  createStimulus,
  singleBand,
  type Emitter,
} from './reference-field.js';

// Finding the simplest case takes longer than the test itself, and a timeout would hide it
vi.setConfig({ testTimeout: 60_000 });

const speakers = getBuiltinSpeakerMap();
const flatSpeakers = createSpeakerMap();

/** Share of the largest possible pressure that rounding may cost: 0.01 dB where all adds up. */
const ROUNDING = 0.0012;
/**
 * The few frequencies of a band differ between one source and all of them, and give its mean level to
 * a tenth of a decibel. Seed 66 gave 0.02 dB too much for a band at 20 Hz, a dense sum did not.
 */
const BAND_DB = 0.2;
/** The solver shows this level where nothing arrives. */
const SILENCE_DB = -120;

const levelsOf = (scene: ProjectScene, points: readonly Vec3[]): Float32Array =>
  evaluatePointLevels(scene, speakers, points);

const pressure = (levelDb: number): number => 10 ** (levelDb / 20);

/**
 * Compares pressures, not decibels: where the sources almost cancel, a rounding error of the phase
 * changes the level by many decibels and means nothing. `loudestDb` is the level with all in phase.
 */
function expectSameSound(
  actualDb: ArrayLike<number>,
  expectedDb: ArrayLike<number>,
  loudestDb: (index: number) => number,
  silenceDb: number = SILENCE_DB,
): void {
  expect(actualDb.length).toBe(expectedDb.length);
  for (let i = 0; i < expectedDb.length; i++) {
    const gap = Math.abs(pressure(actualDb[i]) - pressure(expectedDb[i]));
    const limit = ROUNDING * pressure(loudestDb(i)) + 1.01 * pressure(silenceDb);
    const text = `place ${i}: ${actualDb[i]} dB instead of ${expectedDb[i]} dB`;
    expect(gap, text).toBeLessThanOrEqual(limit);
  }
}

/** Level with every source in phase: the pressures of the sources one by one, added up. */
function loudestLevels(scene: ProjectScene, points: readonly Vec3[]): (index: number) => number {
  const alone = [
    ...scene.pointSources.map((source) => ({ pointSources: [source], subArrays: [] })),
    ...scene.subArrays.map((array) => ({ pointSources: [], subArrays: [array] })),
  ].map((sources) => levelsOf({ ...scene, ...sources }, points));
  return (i) => 20 * Math.log10(alone.reduce((sum, levels) => sum + pressure(levels[i]), 1e-9));
}

const withGain = (scene: ProjectScene, gainDb: number, delayMs: number): ProjectScene => ({
  ...scene,
  dspGroups: scene.dspGroups.map((group) => ({
    ...group,
    dsp: { ...group.dsp, gainDb: group.dsp.gainDb + gainDb, delayMs: group.dsp.delayMs + delayMs },
  })),
});

describe('the random tests themselves', () => {
  it('fail when one value breaks the rule, with the simplest value that does', async () => {
    const run = forRandom(fc.integer({ min: 0, max: 1000 }), (n) => expect(n).toBeLessThan(10));
    await expect(run).rejects.toThrow(/seed: [\s\S]*Counterexample: \[10\]/);
  });
});

describe('random loudspeakers against the separate calculation', () => {
  it('gives the level of a tone at every place', async () => {
    await forRandom(
      fc.record({
        emitters: anyEmitters,
        frequencyHz: anyToneHz,
        groundFactor: anyGround,
        listeners: anyListeners,
      }),
      ({ emitters, frequencyHz, groundFactor, listeners }) => {
        const stimulus = createStimulus([frequencyHz], [1]);
        const scene = createReferenceScene({
          emitters,
          band: singleBand(frequencyHz),
          groundFactor,
        });
        const reference = (from: readonly Emitter[], ground?: number): number[] =>
          computeReferenceLevelsDb(from, listeners, stimulus, { groundFactor: ground });
        // The reflected ray is never stronger than the direct one times the factor
        const alone = emitters.map((emitter) => reference([emitter]));
        const loudestDb = (i: number): number =>
          20 *
          Math.log10(
            (1 + (groundFactor ?? 0)) * alone.reduce((sum, levels) => sum + pressure(levels[i]), 0),
          );
        expectSameSound(
          evaluatePointLevels(scene, flatSpeakers, listeners),
          reference(emitters, groundFactor),
          loudestDb,
        );
      },
    );
  });

  it('gives the mean level of a band within 0.5 dB', async () => {
    await forRandom(
      fc.record({
        emitters: anyEmitters,
        frequencyHz: anyToneHz,
        octaves: fc.constantFrom(1 / 3, 1, 3),
        groundFactor: anyGround,
        listeners: anyListeners,
      }),
      ({ emitters, frequencyHz, octaves, groundFactor, listeners }) => {
        const scene = createReferenceScene({
          emitters,
          band: singleBand(frequencyHz, octaves),
          groundFactor,
        });
        const expected = computeReferenceLevelsDb(
          emitters,
          listeners,
          createBandStimulus(frequencyHz, octaves),
          { groundFactor },
        );
        const actual = evaluatePointLevels(scene, flatSpeakers, listeners);
        const gap = compareLevels(expected, actual, listeners, 25);
        expect(gap.worstDb, gap.report).toBeLessThan(0.5);
      },
    );
  });
});

/** Enough tones for the short delays of these projects: 6000 change no level by more than 0.002 dB. */
const TONES = 600;

describe('random line arrays against a dense sum of tones (F30)', () => {
  // With many projects from `WSS_RANDOM_RUNS`, and for the search for the simplest case
  const options = { timeout: 600_000 };

  it('gives the mean level of a band within 0.1 dB', options, async () => {
    await forRandom(
      fc.record({ scene: anyLineArrayScene, listeners: anyListeners }),
      ({ scene, listeners }) => {
        const places = listeners.slice(0, 5);
        const expected = meanOfTonesDb(scene, speakers, places, TONES);
        // Filters can leave next to nothing: near the level of silence there is no sound to compare
        if (Math.max(...expected) < SILENCE_DB + 90) return;
        const gap = compareLevels(expected, levelsOf(scene, places), places, 30);
        expect(gap.worstDb, gap.report).toBeLessThanOrEqual(0.1);
      },
    );
  });

  it(
    'keeps that for line arrays of one or two boxes, which have a way of their own',
    options,
    async () => {
      await forRandom(
        fc.record({ scene: anyLineArrayScene, listeners: anyListeners }),
        ({ scene, listeners }) => {
          // Without an array that is heard, the level comes from the other calculation (F01)
          const short: ProjectScene = {
            ...scene,
            lineArrays: scene.lineArrays?.map((array) => ({
              ...array,
              muted: false,
              boxes: array.boxes.slice(0, 2),
            })),
            dspGroups: scene.dspGroups.map((group) => ({
              ...group,
              dsp: { ...group.dsp, muted: false },
            })),
          };
          const places = listeners.slice(0, 5);
          const expected = meanOfTonesDb(short, speakers, places, TONES);
          if (Math.max(...expected) < SILENCE_DB + 90) return;
          const gap = compareLevels(expected, levelsOf(short, places), places, 30);
          expect(gap.worstDb, gap.report).toBeLessThanOrEqual(0.1);
        },
      );
    },
  );

  it(
    'keeps that with a notch on a round frequency, whose zero falls on a frequency of the calculation',
    options,
    async () => {
      await forRandom(
        fc.record({
          scene: anyLineArrayScene,
          listeners: anyListeners,
          roundHz: fc.constantFrom(
            1000,
            1250,
            1600,
            2000,
            2500,
            3150,
            4000,
            5000,
            6300,
            8000,
            10000,
          ),
          q: fc.constantFrom(1, 4, 10, 30),
          isCentred: fc.boolean(),
        }),
        ({ scene, listeners, roundHz, q, isCentred }) => {
          const notch = {
            id: 'notch',
            enabled: true,
            type: 'notch',
            frequencyHz: roundHz,
            gainDb: 0,
            q,
          } as const;
          const bandwidthOctaves = isCentred ? 1 / 3 : 1;
          // Without an array that is heard, the level comes from the other calculation (F01)
          const notched: ProjectScene = {
            ...scene,
            lineArrays: scene.lineArrays?.map((array) => ({ ...array, muted: false })),
            bandSelection: {
              kind: 'single',
              frequencyHz: isCentred ? roundHz : roundHz * 1.2,
              bandwidthOctaves,
            },
            dspGroups: scene.dspGroups.map((group) => ({
              ...group,
              dsp: { ...group.dsp, muted: false, eqBands: [notch] },
            })),
          };
          const places = listeners.slice(0, 5);
          const expected = meanOfTonesDb(notched, speakers, places, TONES);
          if (Math.max(...expected) < SILENCE_DB + 90) return;
          const gap = compareLevels(expected, levelsOf(notched, places), places, 30);
          expect(gap.worstDb, gap.report).toBeLessThanOrEqual(0.1);
        },
      );
    },
  );
});

describe('laws that hold for every project', () => {
  it('never gives a level that is not a number, nor one above all sources in phase', async () => {
    await forRandom(
      fc.record({ scene: anyScene, listeners: anyListeners }),
      ({ scene, listeners }) => {
        const loudestDb = loudestLevels(scene, listeners);
        levelsOf(scene, listeners).forEach((level, i) => {
          expect(Number.isFinite(level), `place ${i}: ${level} dB`).toBe(true);
          expect(level).toBeLessThanOrEqual(Math.max(SILENCE_DB, loudestDb(i)) + BAND_DB);
        });
      },
    );
  });

  it('does not depend on the order of the sources', async () => {
    await forRandom(
      fc.record({ scene: anyScene, listeners: anyListeners }),
      ({ scene, listeners }) => {
        const reversed = {
          ...scene,
          dspGroups: [...scene.dspGroups].reverse(),
          pointSources: [...scene.pointSources].reverse(),
          subArrays: [...scene.subArrays].reverse(),
        };
        expectSameSound(
          levelsOf(reversed, listeners),
          levelsOf(scene, listeners),
          loudestLevels(scene, listeners),
        );
      },
    );
  });

  it('treats what is muted like what is not there', async () => {
    await forRandom(
      fc.record({ scene: anyScene, listeners: anyListeners }),
      ({ scene, listeners }) => {
        const isHeard = (source: { muted: boolean; dspGroupId: string }): boolean =>
          !source.muted && !scene.dspGroups.some((g) => g.id === source.dspGroupId && g.dsp.muted);
        const removed = {
          ...scene,
          pointSources: scene.pointSources.filter(isHeard),
          subArrays: scene.subArrays.filter(isHeard),
        };
        expect(levelsOf(removed, listeners)).toEqual(levelsOf(scene, listeners));
      },
    );
  });

  it('switches on the existing members of a chosen set, and finds a set only when it is on', async () => {
    await forRandom(anyScene, (scene) => {
      for (const kind of ['source', 'area'] as const) {
        const members = listMemberIds(scene, kind);
        const existing = (ids: readonly string[]): string[] =>
          members.filter((id) => ids.includes(id));
        const current = findCurrentSet(scene, kind);
        if (current) expect(existing(current.memberIds)).toEqual(listActiveIds(scene, kind));
        for (const { memberIds } of readObjectSets(scene, kind)) {
          const chosen = activateMembers(scene, kind, memberIds);
          if (existing(memberIds).length === 0) expect(chosen).toBe(scene);
          else expect(listActiveIds(chosen, kind)).toEqual(existing(memberIds));
          expect(activateMembers(chosen, kind, memberIds)).toBe(chosen);
        }
      }
    });
  });

  it('gives as many decibels more as all groups get, whatever delay they all get', async () => {
    await forRandom(
      fc.record({
        scene: anyScene,
        listeners: anyListeners,
        gainDb: fc.integer({ min: -10, max: 10 }),
        delayMs: fc.integer({ min: 0, max: 50 }),
      }),
      ({ scene, listeners, gainDb, delayMs }) => {
        const loudestDb = loudestLevels(scene, listeners);
        expectSameSound(
          levelsOf(withGain(scene, gainDb, delayMs), listeners),
          levelsOf(scene, listeners).map((level) => level + gainDb),
          (i) => loudestDb(i) + gainDb,
          SILENCE_DB + Math.max(0, gainDb),
        );
      },
    );
  });

  it('hears a symmetric pair as two separate boxes', async () => {
    await forRandom(
      fc.record({ scene: anyScene, listeners: anyListeners }),
      ({ scene, listeners }) => {
        expectSameSound(
          levelsOf(splitPairs(scene), listeners),
          levelsOf(scene, listeners),
          loudestLevels(scene, listeners),
        );
      },
    );
  });

  it('gives a mirrored project mirrored levels', async () => {
    await forRandom(fc.record({ scene: anyScene, listeners: anyListeners }), (random) => {
      const { listeners } = random;
      const scene = withoutLoneBoxes(random.scene);
      expectSameSound(
        levelsOf(mirrorScene(scene), listeners.map(mirrorPoint)),
        levelsOf(scene, listeners),
        loudestLevels(scene, listeners),
      );
    });
  });
});

describe('what is made from the levels of random projects', () => {
  it('shows along the audience the levels of the maps, in all and group by group', async () => {
    await forRandom(anyScene, (scene) => {
      const { areas } = evaluateLevelProfile(scene, speakers, 40);
      const active = listActiveGroups(scene);
      for (const area of areas) {
        const steps = area.xM.length - 1;
        // Laid out here again: the function under test must not say itself where its points are
        const points = Array.from(area.xM, (_, i) => ({
          x: area.xStart + ((area.xEnd - area.xStart) * i) / steps,
          y: scene.sectionBounds.sliceYM,
          z: area.zStart + ((area.zEnd - area.zStart) * i) / steps,
        }));
        area.xM.forEach((x, i) => expect(x).toBeCloseTo(points[i].x, 4));
        expectSameSound(area.allDb, levelsOf(scene, points), loudestLevels(scene, points));
        expect(area.groups.map(({ groupId }) => groupId)).toEqual(active.length > 1 ? active : []);
        for (const { groupId, levelsDb } of area.groups) {
          const alone = onlyGroup(scene, groupId);
          expectSameSound(levelsDb, levelsOf(alone, points), loudestLevels(alone, points));
        }
      }
    });
  });

  it('brings a saved project back unchanged', async () => {
    await forRandom(anyScene, (scene) => {
      const saved = serializeProjectBundle(scene, DEFAULT_COLORMAP_CONFIG, []);
      expect(deserializeProjectBundle(saved).scene).toEqual(scene);
    });
  });

  it('aligns two groups with delays that exist, and changes nothing the second time', async () => {
    await forRandom(
      fc.record({ scene: anyScene, microphone: anyListener }),
      ({ scene, microphone }) => {
        const align = (from: ProjectScene): GroupAlignmentPreview =>
          computeGroupAlignmentPreview(from, speakers, 'group-1', 'group-2', microphone, null);
        const first = align(scene);
        if (!first.after || !first.refGroup || !first.targetGroup) return;
        const settings = new Map([
          [first.refGroup.id, first.after.reference],
          [first.targetGroup.id, first.after.target],
          ...first.followers.map(({ group, after }) => [group.id, after] as const),
        ]);
        for (const { delayMs } of settings.values()) {
          expect(Number.isFinite(delayMs)).toBe(true);
          expect(delayMs).toBeGreaterThanOrEqual(0);
        }
        const second = align({
          ...scene,
          dspGroups: scene.dspGroups.map((group) => ({
            ...group,
            dsp: { ...group.dsp, ...settings.get(group.id) },
          })),
        });
        expect(second.after).toEqual(first.after);
        // Also when the target would have needed a negative delay
        if (first.obstacle !== 'turned-away') expect(second.obstacle).toBe('aligned');
      },
    );
  });
});
