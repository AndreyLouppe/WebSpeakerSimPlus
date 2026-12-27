// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { DEFAULT_SOURCE_DSP_CONFIG, type SourceDspConfig } from 'stagebus/dsp';
import { describe, expect, it } from 'vitest';
import { getBuiltinSpeakerMap } from '../library/builtin-speakers.js';
import { DEMO_VENUE_PRESETS, getDemoPresetById } from '../library/demo-presets.js';
import type { ProjectScene } from '../model/project-types.js';
import { computeGroupAlignmentPreview, type GroupAlignmentPreview } from './group-alignment.js';
import { observeGroup } from './group-sound.js';
import { expandSceneRadiators } from './radiator-expander.js';
import { evaluateVirtualMic } from './virtual-mic-solver.js';

const speakers = getBuiltinSpeakerMap();
const MIC = { x: 12, y: 0, z: 1.6 };

const lr24 = (frequencyHz: number) => ({ topology: 'linkwitz-riley-24', frequencyHz }) as const;

interface Box {
  readonly speakerId: string;
  readonly x?: number;
  readonly z?: number;
  readonly azimuthDeg?: number;
  readonly muted?: boolean;
  readonly dsp?: Partial<SourceDspConfig>;
}

/** One group per box, named like it, at X = 0 if not given, in free field. */
function system(boxes: Readonly<Record<string, Box>>): ProjectScene {
  const club = getDemoPresetById('club-cardioid-pa').createScene();
  const entries = Object.entries(boxes);
  return {
    ...club,
    reflectors: [],
    subArrays: [],
    dspGroups: entries.map(([id, { dsp }]) => ({
      id,
      name: id,
      color: '#ffffff',
      dsp: { ...DEFAULT_SOURCE_DSP_CONFIG, ...dsp },
    })),
    pointSources: entries.map(
      ([id, { speakerId, x = 0, z = 0.4, azimuthDeg = 0, muted = false }]) => ({
        ...club.pointSources[0],
        id: `box-${id}`,
        name: id,
        speakerId,
        dspGroupId: id,
        position: { x, y: 0, z },
        orientation: { azimuthDeg, tiltDeg: 0, rollDeg: 0 },
        trimGainDb: 0,
        trimDelayMs: 0,
        invertPolarity: false,
        mirrorLeftRight: false,
        muted,
      }),
    ),
  };
}

/** The system of the spec. */
const threeWay = (dsp: Readonly<Record<string, Partial<SourceDspConfig>>> = {}): ProjectScene =>
  system({
    sub18: { speakerId: 'builtin-sub-18-reflex', dsp: { lowPass: lr24(70), ...dsp.sub18 } },
    sub15: {
      speakerId: 'builtin-sub-15-reflex',
      z: 1.1,
      dsp: { highPass: lr24(70), lowPass: lr24(175), ...dsp.sub15 },
    },
    top: {
      speakerId: 'builtin-top-12-90x60',
      z: 2.1,
      dsp: { highPass: lr24(175), ...dsp.top },
    },
  });

const align = (
  scene: ProjectScene,
  reference: string,
  target: string,
  frequencyHz: number | null = null,
  at = MIC,
): GroupAlignmentPreview =>
  computeGroupAlignmentPreview(scene, speakers, reference, target, at, frequencyHz);

function setGroup(scene: ProjectScene, id: string, dsp: Partial<SourceDspConfig>): ProjectScene {
  return {
    ...scene,
    dspGroups: scene.dspGroups.map((g) => (g.id === id ? { ...g, dsp: { ...g.dsp, ...dsp } } : g)),
  };
}

function apply(scene: ProjectScene, { after, ...preview }: GroupAlignmentPreview): ProjectScene {
  if (!after) throw new Error('Nothing to apply.');
  const changed = preview.followers.reduce(
    (current, { group, after: moved }) => setGroup(current, group.id, moved),
    setGroup(scene, preview.refGroupId, after.reference),
  );
  return setGroup(changed, preview.targetGroupId, after.target);
}

/** Energy of the listed groups alone at the microphone in the octave, from the solver of the charts. */
function energyOf(
  scene: ProjectScene,
  ids: readonly string[],
  centerHz: number,
  at = MIC,
): number[] {
  const frequenciesHz = Float32Array.from({ length: 49 }, (_, k) => centerHz * 2 ** (k / 48 - 0.5));
  const alone = {
    ...scene,
    pointSources: scene.pointSources.filter(({ dspGroupId }) => ids.includes(dspGroupId)),
    subArrays: scene.subArrays.filter(({ dspGroupId }) => ids.includes(dspGroupId)),
  };
  const mic = { id: 'm', name: 'm', color: '#fff', position: at, enabled: true };
  const { complexMagnitudeDbSpl } = evaluateVirtualMic(mic, alone, speakers, frequenciesHz);
  return Array.from(complexMagnitudeDbSpl, (level) => 10 ** (level / 10));
}

const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0);

function levelOf(scene: ProjectScene, pair: readonly string[], centerHz: number, at = MIC): number {
  return 10 * Math.log10(sum(energyOf(scene, pair, centerHz, at)));
}

function lossOf(scene: ProjectScene, [a, b]: readonly string[], centerHz: number): number {
  const [alone, other] = [[a], [b]].map((ids) => energyOf(scene, ids, centerHz));
  const inPhase = alone.map((energy, k) => (Math.sqrt(energy) + Math.sqrt(other[k])) ** 2);
  return levelOf(scene, [a, b], centerHz) - 10 * Math.log10(sum(inPhase));
}

function directArrivalMs(scene: ProjectScene, groupId: string, at: typeof MIC): number {
  const mic = { id: 'm', name: 'm', color: '#fff', position: at, enabled: true };
  const { arrivals } = evaluateVirtualMic(mic, scene, speakers, Float32Array.of(1000));
  const direct = arrivals.filter((a) => a.dspGroupId === groupId && !a.isReflection);
  return Math.min(...direct.map(({ arrivalTimeMs }) => arrivalTimeMs));
}

describe('computeGroupAlignmentPreview at a crossover', () => {
  it.each([
    ['sub18', 'sub15', 70],
    ['sub15', 'sub18', 70],
    ['sub15', 'top', 175],
    ['top', 'sub15', 175],
  ])('with %s, no other setting of %s is louder (F28 AC1)', (reference, target, crossoverHz) => {
    const pair = [reference, target];
    const scene = threeWay({ sub15: { delayMs: 3 }, top: { delayMs: 1, invertPolarity: true } });
    const preview = align(scene, reference, target);
    expect(preview.frequencyHz).toBeCloseTo(crossoverHz, 9);
    const applied = apply(scene, preview);
    const level = levelOf(applied, pair, crossoverHz);

    // The reference waits long enough here for one period on each side
    const periodMs = 1000 / crossoverHz;
    const late = setGroup(applied, reference, {
      delayMs: applied.dspGroups.find(({ id }) => id === reference)!.dsp.delayMs + periodMs,
    });
    const centerMs = applied.dspGroups.find(({ id }) => id === target)!.dsp.delayMs + periodMs;
    let loudest = -Infinity;
    for (let shiftMs = -periodMs; shiftMs <= periodMs; shiftMs += 0.02) {
      for (const invertPolarity of [false, true]) {
        const tried = setGroup(late, target, { delayMs: centerMs + shiftMs, invertPolarity });
        loudest = Math.max(loudest, levelOf(tried, pair, crossoverHz));
      }
    }
    expect(loudest - level).toBeLessThan(0.05);

    const { beforeDb, afterDb } = preview.loss!;
    expect(Math.abs(beforeDb - lossOf(scene, pair, crossoverHz))).toBeLessThan(0.05);
    expect(Math.abs(afterDb - lossOf(applied, pair, crossoverHz))).toBeLessThan(0.05);
    expect(afterDb).toBeGreaterThan(-0.2);
  });

  it('follows a reference inverted by hand (F28 AC2)', () => {
    const scene = threeWay();
    const inverted = setGroup(scene, 'sub18', { invertPolarity: true });
    const [plain, flipped] = [scene, inverted].map((s) => align(s, 'sub18', 'sub15'));
    expect(flipped.after!.target.invertPolarity).toBe(!plain.after!.target.invertPolarity);
    expect(flipped.after!.reference.invertPolarity).toBe(true);
    const [a, b] = [apply(scene, plain), apply(inverted, flipped)].map((s) =>
      levelOf(s, ['sub18', 'sub15'], 70),
    );
    expect(Math.abs(a - b)).toBeLessThan(0.01);
  });

  it('has nothing left to do the second time (F28 AC3)', () => {
    let waited = 0;
    for (const [reference, target] of [
      ['sub18', 'sub15'],
      ['sub15', 'sub18'],
      ['sub15', 'top'],
      ['top', 'sub15'],
    ]) {
      for (const delayMs of [0, 0.37, 6.2, 20]) {
        const scene = setGroup(threeWay(), reference, { delayMs });
        const first = align(scene, reference, target);
        const applied = apply(scene, first);
        const second = align(applied, reference, target);
        expect(second.obstacle).toBe('aligned');
        expect(apply(applied, second)).toEqual(applied);
        expect(first.after!.target.delayMs).toBeGreaterThanOrEqual(0);
        if (first.after!.reference.delayMs > delayMs) {
          waited++;
          expect(first.after!.target.delayMs).toBe(0);
        } else {
          expect(first.after!.reference.delayMs).toBe(delayMs);
        }
      }
    }
    expect(waited).toBeGreaterThan(2);
  });

  it('aligns around a typed frequency', () => {
    const { frequencyHz, loss, after } = align(threeWay(), 'sub18', 'sub15', 90);
    expect(frequencyHz).toBe(90);
    expect(loss!.afterDb).toBeGreaterThanOrEqual(loss!.beforeDb);
    expect(after).not.toEqual(align(threeWay(), 'sub18', 'sub15').after);
    // Far outside what both groups play, the answer is still a setting
    for (const farHz of [20, 20000]) {
      const far = align(threeWay(), 'sub18', 'sub15', farHz);
      expect(Number.isFinite(far.after!.target.delayMs)).toBe(true);
      expect(Number.isFinite(far.loss!.afterDb)).toBe(true);
    }
  });
});

describe('computeGroupAlignmentPreview without a crossover', () => {
  it.each([false, true])(
    'brings the first arrivals of main and front fill together, main inverted: %s (F28 AC4)',
    (invertPolarity) => {
      const club = getDemoPresetById('club-cardioid-pa').createScene();
      const scene = setGroup(club, 'grp-mains', { invertPolarity });
      const at = scene.virtualMics.find(({ id }) => id === 'mic-front')!.position;
      for (const [reference, target] of [
        ['grp-mains', 'grp-fills'],
        ['grp-fills', 'grp-mains'],
      ]) {
        const preview = align(scene, reference, target, null, at);
        expect(preview).toMatchObject({ frequencyHz: null, obstacle: null });
        const applied = apply(scene, preview);
        const gap = directArrivalMs(applied, target, at) - directArrivalMs(applied, reference, at);
        expect(Math.abs(gap)).toBeLessThanOrEqual(0.01);
        const inverted = (s: ProjectScene) => s.dspGroups.map(({ dsp }) => dsp.invertPolarity);
        expect(inverted(applied)).toEqual(inverted(scene));
      }
    },
  );
});

describe('what an alignment does to the other groups', () => {
  /** Front and rear subwoofers in two groups, delayed by hand for a cardioid, and a flown top. */
  const cardioid = (topDelayMs: number): ProjectScene =>
    system({
      front: { speakerId: 'builtin-sub-18-reflex', dsp: { lowPass: lr24(90) } },
      rear: {
        speakerId: 'builtin-sub-18-reflex',
        x: -0.8,
        azimuthDeg: 180,
        dsp: { lowPass: lr24(90), delayMs: 3.5, invertPolarity: true },
      },
      top: {
        speakerId: 'builtin-top-12-90x60',
        x: -1,
        z: 5,
        dsp: { highPass: lr24(90), delayMs: topDelayMs },
      },
    });
  const frontToBack = (scene: ProjectScene): number =>
    levelOf(scene, ['front', 'rear'], 60) -
    levelOf(scene, ['front', 'rear'], 60, { x: -8, y: 0, z: 1.6 });

  it.each([
    ['top', 'front', 8],
    ['top', 'rear', 8],
    ['top', 'front', 0],
    ['front', 'top', 0],
    ['rear', 'top', 20],
  ])('keeps a cardioid of two groups: %s, then %s, top at %d ms', (reference, target, delayMs) => {
    const scene = cardioid(delayMs);
    const preview = align(scene, reference, target);
    expect(preview.obstacle).toBeNull();
    const applied = apply(scene, preview);
    expect(frontToBack(applied)).toBeCloseTo(frontToBack(scene), 1);
    expect(applied.dspGroups.every(({ dsp }) => dsp.delayMs >= 0)).toBe(true);
    // Both halves together are in phase with the top, as the solver hears it
    const both =
      10 *
      Math.log10(
        sum(
          energyOf(applied, ['front', 'rear'], 90).map(
            (energy, k) => (Math.sqrt(energy) + Math.sqrt(energyOf(applied, ['top'], 90)[k])) ** 2,
          ),
        ),
      );
    expect(both - levelOf(applied, ['front', 'rear', 'top'], 90)).toBeLessThan(0.2);
    expect(align(applied, reference, target).obstacle).toBe('aligned');
  });

  const hide = (scene: ProjectScene, id: string, how: 'group' | 'source'): ProjectScene =>
    how === 'group'
      ? setGroup(scene, id, { muted: true })
      : {
          ...scene,
          pointSources: scene.pointSources.map((source) =>
            source.dspGroupId === id ? { ...source, muted: true } : source,
          ),
        };

  describe.each(['group', 'source'] as const)('with a muted %s', (how) => {
    it.each([
      ['top', 'front', 8, 'rear'],
      ['top', 'front', 0, 'rear'],
      ['front', 'top', 0, 'rear'],
      ['rear', 'top', 20, 'front'],
    ])('keeps the cardioid: %s, then %s, top at %d ms', (reference, target, delayMs, hidden) => {
      const scene = cardioid(delayMs);
      const muted = hide(scene, hidden, how);
      const preview = align(muted, reference, target);
      expect(preview.obstacle).toBeNull();
      const applied = apply(muted, preview);
      const heard = { ...applied, pointSources: scene.pointSources };
      const all = setGroup(heard, hidden, { muted: false });
      expect(frontToBack(all)).toBeCloseTo(frontToBack(scene), 1);
      expect(applied.dspGroups.every(({ dsp }) => dsp.delayMs >= 0)).toBe(true);
      const known = align(scene, reference, target).followers.map(({ group }) => [group.id, true]);
      expect(preview.followers.map(({ group, isMuted }) => [group.id, isMuted])).toEqual(known);
    });

    it('leaves a muted group out of the sound that is aligned', () => {
      const muted = hide(cardioid(8), 'rear', how);
      const without = {
        ...muted,
        dspGroups: muted.dspGroups.filter(({ id }) => id !== 'rear'),
        pointSources: muted.pointSources.filter(({ dspGroupId }) => dspGroupId !== 'rear'),
      };
      const [a, b] = [align(muted, 'top', 'front'), align(without, 'top', 'front')];
      expect([a.after, a.loss]).toEqual([b.after, b.loss]);
    });

    it('names a muted group that falls out of phase', () => {
      const scene = threeWay({ top: { delayMs: 6 } });
      const lower = apply(scene, align(scene, 'sub18', 'sub15'));
      const [heard] = align(lower, 'top', 'sub15').disturbed;
      const [muted] = align(hide(lower, 'sub18', how), 'top', 'sub15').disturbed;
      expect(heard.isMuted).toBe(false);
      expect(muted).toMatchObject({ isMuted: true, beforeDb: heard.beforeDb });
      expect([muted.group.id, muted.afterDb]).toEqual(['sub18', heard.afterDb]);
    });

    it('still needs the two chosen groups to be heard', () => {
      expect(align(hide(cardioid(8), 'front', how), 'top', 'front').obstacle).toBe('silent');
    });
  });

  it('names a group that falls out of phase with the one that moves', () => {
    const scene = threeWay({ top: { delayMs: 6 } });
    const lower = apply(scene, align(scene, 'sub18', 'sub15'));
    const preview = align(lower, 'top', 'sub15');
    expect(preview.disturbed).toHaveLength(1);
    const [{ group, from, aroundHz, beforeDb, afterDb }] = preview.disturbed;
    expect([group.id, from.id, Math.round(aroundHz)]).toEqual(['sub18', 'sub15', 70]);
    expect(beforeDb).toBeCloseTo(lossOf(lower, ['sub18', 'sub15'], 70), 2);
    expect(afterDb).toBeCloseTo(lossOf(apply(lower, preview), ['sub18', 'sub15'], 70), 2);
    expect(afterDb).toBeLessThan(beforeDb - 0.5);
    // The top moves alone: the subwoofers stay together
    expect(align(lower, 'sub15', 'top').disturbed).toEqual([]);
  });
});

describe('bands that overlap', () => {
  it.each([
    [100, 40],
    [90, 45],
    [100, 50],
  ])('aligns in phase subwoofers up to %d Hz and kicks from %d Hz', (lowPassHz, highPassHz) => {
    const scene = system({
      sub: {
        speakerId: 'builtin-sub-18-reflex',
        dsp: { highPass: lr24(30), lowPass: lr24(lowPassHz) },
      },
      kick: {
        speakerId: 'builtin-sub-15-reflex',
        z: 1.1,
        dsp: { highPass: lr24(highPassHz), lowPass: lr24(175) },
      },
    });
    const centerHz = Math.sqrt(lowPassHz * highPassHz);
    const preview = align(scene, 'sub', 'kick');
    expect(preview.frequencyHz).toBeCloseTo(centerHz, 9);
    expect(lossOf(apply(scene, preview), ['sub', 'kick'], centerHz)).toBeGreaterThan(-0.1);
  });

  it('does not cancel two subwoofers of which one is inverted', () => {
    const sub = { speakerId: 'builtin-sub-18-reflex', dsp: { lowPass: lr24(90) } };
    const rear = { ...sub, x: -1, dsp: { ...sub.dsp, delayMs: 2.9, invertPolarity: true } };
    const scene = system({ front: sub, rear });
    expect(align(scene, 'front', 'rear')).toMatchObject({ frequencyHz: null, obstacle: 'worse' });
    const typed = align(scene, 'front', 'rear', 60);
    expect(typed.obstacle).toBeNull();
    expect(lossOf(apply(scene, typed), ['front', 'rear'], 60)).toBeGreaterThan(-0.1);
    // Side by side: in line, and silent. The loss says so
    const silent = align(
      system({ front: sub, rear: { ...rear, x: 0, dsp: { ...rear.dsp, delayMs: 0 } } }),
      'front',
      'rear',
    );
    expect(silent.obstacle).toBe('aligned');
    expect(silent.loss!.afterDb).toBeLessThan(-20);
  });

  it('says which group is too quiet at a typed frequency', () => {
    const { inaudible } = align(threeWay(), 'sub18', 'top', 1000);
    expect(inaudible?.group.id).toBe('sub18');
    expect(align(threeWay(), 'sub18', 'sub15').inaudible).toBeNull();
  });
});

describe('what stands in the way of an alignment', () => {
  const sub = { speakerId: 'builtin-sub-18-reflex', dsp: { lowPass: lr24(90) } };

  it('leaves two subwoofers back to back alone (F28 AC5)', () => {
    const scene = system({ front: sub, rear: { ...sub, azimuthDeg: 180 } });
    for (const frequencyHz of [null, 63]) {
      expect(align(scene, 'front', 'rear', frequencyHz).obstacle).toBe('turned-away');
    }
    const sideBySide = system({ front: sub, rear: sub });
    expect(align(sideBySide, 'front', 'rear').obstacle).toBe('aligned');
  });

  it('aligns two tops that face each other: they are no cardioid', () => {
    const top = { speakerId: 'builtin-top-12-90x60', dsp: { highPass: lr24(120) } };
    const scene = system({ a: top, b: { ...top, x: 6, azimuthDeg: 180 } });
    expect(align(scene, 'a', 'b').obstacle).toBeNull();
  });

  it('needs two groups that make a sound', () => {
    const nothing = { after: null, loss: null, frequencyHz: null, recommendation: null };
    const silent = { ...nothing, obstacle: 'silent' };
    expect(align(system({ a: sub, b: { ...sub, muted: true } }), 'a', 'b')).toMatchObject(silent);
    expect(align(system({ a: sub, b: { speakerId: '?' } }), 'a', 'b')).toMatchObject(silent);
    const same = { ...nothing, obstacle: 'same-group' };
    expect(align(system({ a: sub }), 'a', 'b')).toMatchObject({ ...same, targetGroupId: 'a' });
    expect(align(system({}), 'a', 'b')).toMatchObject({ ...same, refGroupId: '' });
  });
});

it('computes the preview in less than 20 ms on the demo venues (F28 AC8)', () => {
  for (const preset of DEMO_VENUE_PRESETS) {
    const scene = preset.createScene();
    const ids = scene.dspGroups.map(({ id }) => id);
    for (const [reference, target] of ids.flatMap((a) => ids.map((b) => [a, b]))) {
      const times = Array.from({ length: 5 }, () => {
        const start = performance.now();
        align(scene, reference, target, null, scene.virtualMics[0].position);
        return performance.now() - start;
      });
      expect(Math.min(...times)).toBeLessThan(20);
    }
  }
});

describe('with a global filter and a bypass (F19)', () => {
  it('leaves the filters of the whole system out of the crossover', () => {
    const plain = align(threeWay(), 'sub15', 'top');
    const globalFilter = { highPass: lr24(30), lowPass: lr24(16000), gainDb: -3 };
    const filtered = align({ ...threeWay(), globalFilter }, 'sub15', 'top');
    expect(filtered.frequencyHz).toBe(plain.frequencyHz);
    expect(filtered.after?.target.delayMs).toBeCloseTo(plain.after!.target.delayMs, 1);
    expect(filtered.after?.target.invertPolarity).toBe(plain.after?.target.invertPolarity);
  });

  it('takes a bypassed group as one without filters', () => {
    const off = { topology: 'off', frequencyHz: 100 } as const;
    const open = threeWay({ top: { highPass: off } });
    const scene = threeWay();
    const bypassed = {
      ...scene,
      dspGroups: scene.dspGroups.map((g) =>
        g.id === 'top' ? { ...g, bypassed: true as const } : g,
      ),
    };
    const [a, b] = [bypassed, open].map((s) => align(s, 'sub18', 'top'));
    expect(a.frequencyHz).toBe(b.frequencyHz);
    expect(a.after).toEqual(b.after);
    expect(a.loss).toEqual(b.loss);
  });

  it('knows the range of a group with what the global filter cuts, and without its own when bypassed', () => {
    const scene = threeWay();
    const edgesOf = (globalFilter?: ProjectScene['globalFilter'], bypassed?: true): number[] => {
      const group = { ...scene.dspGroups.find(({ id }) => id === 'sub15')!, bypassed };
      const dspGroups = scene.dspGroups.map((g) => (g.id === 'sub15' ? group : g));
      const seen = observeGroup({ ...scene, globalFilter, dspGroups }, speakers, group, MIC)!;
      return [seen.lowEdgeHz, seen.highEdgeHz];
    };
    expect(edgesOf()).toEqual([70, 175]);
    expect(edgesOf({ highPass: lr24(90), lowPass: lr24(140) })).toEqual([90, 140]);
    expect(edgesOf({ highPass: lr24(90), lowPass: lr24(140), bypassed: true })).toEqual([70, 175]);
    // A filter that cuts everything leaves no range: the own one of the group stays
    expect(edgesOf({ highPass: lr24(500) })).toEqual([70, 175]);
    // Then the box alone limits it
    const [{ speaker }] = expandSceneRadiators(threeWay(), speakers).filter(
      ({ speaker: { id } }) => id === 'builtin-sub-15-reflex',
    );
    const { low3dB, high3dB } = speaker.passbandHz;
    expect(edgesOf(undefined, true)).toEqual([low3dB, high3dB]);
  });
});
