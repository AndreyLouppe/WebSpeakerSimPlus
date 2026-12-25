// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { DEFAULT_SOURCE_DSP_CONFIG, type SourceDspConfig } from 'stagebus/dsp';
import { describe, expect, it } from 'vitest';
import { getBuiltinSpeakerMap } from '../library/builtin-speakers.js';
import { DEMO_VENUE_PRESETS, getDemoPresetById } from '../library/demo-presets.js';
import type { ProjectScene } from '../model/project-types.js';
import { computeGroupAlignmentPreview, type GroupAlignmentPreview } from './group-alignment.js';
import { evaluateVirtualMic } from './virtual-mic-solver.js';

const speakers = getBuiltinSpeakerMap();
const MIC = { x: 12, y: 0, z: 1.6 };

const lr24 = (frequencyHz: number) => ({ topology: 'linkwitz-riley-24', frequencyHz }) as const;

interface Box {
  readonly speakerId: string;
  readonly z?: number;
  readonly azimuthDeg?: number;
  readonly muted?: boolean;
  readonly dsp?: Partial<SourceDspConfig>;
}

/** One group per box, named like it, all at X = 0 in free field. */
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
    pointSources: entries.map(([id, { speakerId, z = 0.4, azimuthDeg = 0, muted = false }]) => ({
      ...club.pointSources[0],
      id: `box-${id}`,
      name: id,
      speakerId,
      dspGroupId: id,
      position: { x: 0, y: 0, z },
      orientation: { azimuthDeg, tiltDeg: 0, rollDeg: 0 },
      trimGainDb: 0,
      trimDelayMs: 0,
      invertPolarity: false,
      mirrorLeftRight: false,
      muted,
    })),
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
  const changed = setGroup(scene, preview.refGroupId, after.reference);
  return setGroup(changed, preview.targetGroupId, after.target);
}

/** Energy of the listed groups alone at the microphone in the octave, from the solver of the charts. */
function energyOf(scene: ProjectScene, ids: readonly string[], centerHz: number): number[] {
  const frequenciesHz = Float32Array.from({ length: 49 }, (_, k) => centerHz * 2 ** (k / 48 - 0.5));
  const alone = {
    ...scene,
    pointSources: scene.pointSources.filter(({ dspGroupId }) => ids.includes(dspGroupId)),
    subArrays: scene.subArrays.filter(({ dspGroupId }) => ids.includes(dspGroupId)),
  };
  const mic = { id: 'm', name: 'm', color: '#fff', position: MIC, enabled: true };
  const { complexMagnitudeDbSpl } = evaluateVirtualMic(mic, alone, speakers, frequenciesHz);
  return Array.from(complexMagnitudeDbSpl, (level) => 10 ** (level / 10));
}

const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0);

function levelOf(scene: ProjectScene, pair: readonly string[], centerHz: number): number {
  return 10 * Math.log10(sum(energyOf(scene, pair, centerHz)));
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
        expect(preview).toMatchObject({ frequencyHz: null, loss: null, obstacle: null });
        const applied = apply(scene, preview);
        const gap = directArrivalMs(applied, target, at) - directArrivalMs(applied, reference, at);
        expect(Math.abs(gap)).toBeLessThanOrEqual(0.01);
        const inverted = (s: ProjectScene) => s.dspGroups.map(({ dsp }) => dsp.invertPolarity);
        expect(inverted(applied)).toEqual(inverted(scene));
      }
    },
  );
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
