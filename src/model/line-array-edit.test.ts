// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { getBuiltinSpeakerMap } from '../library/builtin-speakers.js';
import { placeLineArrayBoxes } from '../physics/line-array.js';
import { computeLineArrayFigures, listBoxCorners } from '../physics/line-array-figures.js';
import { prepareAimEnd } from './aim-distance.js';
import {
  addLineArrayBox,
  choosePreset,
  findSplayPreset,
  removeLineArrayBox,
  switchLineArraySetup,
} from './line-array-edit.js';
import { ProjectStore } from './project-store.js';
import type { AudienceSurface, LineArrayBox, LineArrayInstance } from './project-types.js';

const speakers = getBuiltinSpeakerMap();
const boxesOf = (...splays: number[]): LineArrayBox[] =>
  splays.map((splayDeg) => ({ speakerId: 'builtin-line-8-100', splayDeg }));
const splaysOf = (boxes: readonly LineArrayBox[]): number[] => boxes.map((box) => box.splayDeg);
const base = new ProjectStore().addLineArray();
const arrayOf = (patch: Partial<LineArrayInstance>): LineArrayInstance => ({ ...base, ...patch });
const zoneOf = (patch: Partial<AudienceSurface> = {}): AudienceSurface => ({
  id: 'z',
  name: 'Floor',
  role: 'audience',
  enabled: true,
  xStart: 5,
  xEnd: 25,
  yCenter: 0,
  widthStart: 10,
  widthEnd: 10,
  zStart: 0,
  zEnd: 0,
  earHeightM: 1.5,
  ...patch,
});

describe('boxes and presets', () => {
  it('names the preset of the angles, or none when set by hand', () => {
    expect(findSplayPreset(boxesOf(0, 0, 0))).toBe('straight');
    expect(findSplayPreset(boxesOf(0, 2, 2, 2))).toBe('curved');
    expect(findSplayPreset(boxesOf(0, 0, 0, 0, 5, 10))).toBe('J');
    expect(findSplayPreset(boxesOf(0, 3, 0, 1))).toBeNull();
  });

  it('keeps the total angle for another preset, or takes 2° for each gap', () => {
    expect(splaysOf(choosePreset(boxesOf(0, 3, 3, 3, 3, 3), 'J'))).toEqual([0, 0, 0, 0, 5, 10]);
    expect(splaysOf(choosePreset(boxesOf(0, 0, 0), 'curved'))).toEqual([0, 2, 2]);
  });

  it('adds a box below, or on top of a stack, and spreads a preset anew', () => {
    const add = (setup: 'flown' | 'stacked', boxes: LineArrayBox[]) =>
      splaysOf(addLineArrayBox({ setup, boxes }));
    expect(add('flown', boxesOf(0, 3, 0, 1))).toEqual([0, 3, 0, 1, 1]);
    expect(add('stacked', boxesOf(0, 3, 0, 1))).toEqual([0, 3, 3, 0, 1]);
    expect(add('flown', boxesOf(0, 3, 3))).toEqual([0, 2, 2, 2]);
    expect(add('stacked', boxesOf(0))).toEqual([0, 0]);
    // Of the kind of its neighbour, also when the angles are those of a preset
    const mixed = [...boxesOf(0, 3), { speakerId: 'builtin-line-12-90', splayDeg: 3 }];
    const kinds = (setup: 'flown' | 'stacked'): string[] =>
      addLineArrayBox({ setup, boxes: mixed }).map(({ speakerId }) => speakerId.slice(13, 15));
    expect(kinds('flown')).toEqual(['8-', '8-', '12', '12']);
    expect(kinds('stacked')).toEqual(['8-', '8-', '8-', '12']);
    const full = boxesOf(...new Array<number>(24).fill(0));
    expect(addLineArrayBox({ setup: 'flown', boxes: full })).toBe(full);
  });

  it('removes a box; the new top box has no angle, and the last box stays', () => {
    expect(splaysOf(removeLineArrayBox(boxesOf(0, 3, 4), 0))).toEqual([0, 4]);
    expect(splaysOf(removeLineArrayBox(boxesOf(0, 3, 4), 1))).toEqual([0, 4]);
    expect(removeLineArrayBox(boxesOf(0), 0)).toHaveLength(1);
  });

  it('keeps the aims when the setup changes, and puts a stack on the ground', () => {
    const flown = arrayOf({ position: { x: 1, y: 3, z: 6 }, tiltDeg: -2, boxes: boxesOf(0, 3, 4) });
    const stacked = switchLineArraySetup(flown, 'stacked', speakers);
    expect(stacked).toMatchObject({ setup: 'stacked', tiltDeg: -9 });
    expect(stacked.position.z).toBe(0);
    const tilts = (array: LineArrayInstance): number[] =>
      placeLineArrayBoxes(array, speakers).map(({ tiltDeg }) => tiltDeg);
    expect(tilts(stacked)).toEqual(tilts(flown));
    const back = switchLineArraySetup(stacked, 'flown', speakers);
    expect(tilts(back)).toEqual(tilts(flown));
    expect(back.position).toMatchObject({ x: 1, y: 3 });
    expect(back.position.z).toBeCloseTo(0.75, 1);
    expect(switchLineArraySetup(flown, 'flown', speakers)).toBe(flown);
  });
});

describe('where an aim meets the ears', () => {
  const at = { x: 0, y: 0, z: 6.5 };

  it('measures along the aim', () => {
    // 5 m down at 30°: 10 m along the aim, 8.66 m along X
    const end = prepareAimEnd({ surfaces: [zoneOf()] })(at, 0, -30);
    expect(end).toMatchObject({ kind: 'hit', zoneName: 'Floor' });
    if (end.kind !== 'hit') return;
    expect(end.distanceM).toBeCloseTo(10, 3);
    expect(end.point.x).toBeCloseTo(8.66, 2);
    expect(end.point.z).toBeCloseTo(1.5, 3);
  });

  it('says over, below or beside', () => {
    const endOf = prepareAimEnd({ surfaces: [zoneOf()] });
    expect(endOf(at, 0, -5).kind).toBe('over');
    expect(endOf(at, 0, 0).kind).toBe('over');
    expect(endOf(at, 0, -60).kind).toBe('below');
    expect(endOf(at, 180, -20).kind).toBe('beside');
    expect(endOf(at, 90, -20).kind).toBe('beside');
    expect(prepareAimEnd({ surfaces: [zoneOf({ enabled: false })] })(at, 0, -30).kind).toBe(
      'beside',
    );
    expect(prepareAimEnd({ surfaces: [zoneOf({ role: 'stage' })] })(at, 0, -30).kind).toBe(
      'beside',
    );
  });

  it('takes the nearest zone, a slope and a step', () => {
    const balcony = zoneOf({ id: 'b', name: 'Balcony', xStart: 6, zStart: 1, zEnd: 1 });
    const both = prepareAimEnd({ surfaces: [zoneOf(), balcony] })(at, 0, -30);
    expect(both).toMatchObject({ kind: 'hit', zoneName: 'Balcony' });
    expect(both.kind === 'hit' && both.distanceM).toBeCloseTo(8, 3);
    // The floor rises 1 m in 5 m: 6.5 − x·tan 30° = 1.5 + (x − 5) / 5
    const slope = prepareAimEnd({ surfaces: [zoneOf({ zEnd: 4 })] })(at, 0, -30);
    const x = 6 / (Math.tan(Math.PI / 6) + 0.2);
    expect(slope.kind === 'hit' && slope.point.x).toBeCloseTo(x, 3);
    // A step of 2 m at X = 8, where the aim is 1.88 m above the floor: it hits the front of the step
    const breaks = [
      { d: 3, z: 0 },
      { d: 3, z: 2 },
    ];
    const step = prepareAimEnd({ surfaces: [zoneOf({ breaks, zEnd: 2 })] })(at, 0, -30);
    expect(step.kind === 'hit' && step.point.x).toBeCloseTo(8, 2);
  });

  it('follows a turned zone, and rises to the ears from a stack', () => {
    const turned = zoneOf({ xStart: 0, yCenter: 5, orientationDeg: 90 });
    const end = prepareAimEnd({ surfaces: [turned] })(at, 90, -30);
    expect(end.kind === 'hit' && end.point.y).toBeCloseTo(8.66, 2);
    const low = prepareAimEnd({ surfaces: [zoneOf()] })({ x: 0, y: 0, z: 0.5 }, 0, 5);
    expect(low.kind === 'hit' && low.point.x).toBeCloseTo(1 / Math.tan(Math.PI / 36), 2);
  });
});

describe('figures and warnings', () => {
  const figures = (patch: Partial<LineArrayInstance>, surfaces: AudienceSurface[] = []) =>
    computeLineArrayFigures(arrayOf(patch), speakers, { surfaces });

  it('measures a straight array', () => {
    const result = figures({ position: { x: 0, y: 0, z: 6 }, boxes: boxesOf(0, 0, 0, 0) });
    expect(result.clearanceM).toBeCloseTo(5, 9);
    expect(result.heightM).toBeCloseTo(1, 9);
    expect(result).toMatchObject({ totalDeg: 0, warnings: [] });
  });

  it('warns below the ground, and under 2.5 m above an audience when flown', () => {
    const boxes = boxesOf(0, 0);
    expect(figures({ position: { x: 0, y: 0, z: 0.2 }, boxes }).warnings).toEqual([
      'The lowest edge is 0.30 m below the ground.',
    ]);
    const low = { position: { x: 10, y: 0, z: 2.9 }, boxes };
    expect(figures(low, [zoneOf()]).warnings.join()).toMatch(/hangs 2\.40 m above "Floor"/);
    expect(figures(low).warnings).toEqual([]);
    expect(figures(low, [zoneOf({ role: 'stage' })]).warnings).toEqual([]);
    expect(figures({ ...low, position: { x: 10, y: 0, z: 3 } }, [zoneOf()]).warnings).toEqual([]);
    // The floor counts, not Z = 0
    const high = zoneOf({ zStart: 2, zEnd: 2 });
    expect(figures({ ...low, position: { x: 10, y: 0, z: 4 } }, [high]).clearanceM).toBeCloseTo(
      1.5,
    );
    const stack = { setup: 'stacked' as const, position: { x: 10, y: 0, z: 0 }, boxes };
    expect(figures(stack, [zoneOf()]).warnings).toEqual([]);
  });

  it('names wide angles, unknown boxes and boxes without a waveguide', () => {
    const boxes = [
      ...boxesOf(12, 10, 10.5),
      { speakerId: 'gone', splayDeg: 0 },
      { speakerId: 'builtin-top-8-90x70', splayDeg: 0 },
    ];
    expect(figures({ boxes }).warnings).toEqual([
      'Splay angle too wide: box 3 (10.5°, at most 10°).',
      'Box 4: loudspeaker not in the library, so without sound.',
      'Box 5: no line array element (no waveguide height).',
    ]);
  });

  it('gives a box its real front and a narrower back', () => {
    const [box] = placeLineArrayBoxes(
      arrayOf({ position: { x: 0, y: 0, z: 6 }, azimuthDeg: 0, tiltDeg: 0, boxes: boxesOf(0) }),
      speakers,
    );
    const corners = listBoxCorners(box, speakers.get('builtin-line-8-100'));
    expect(corners[0]).toMatchObject({ x: 0, y: 0.35, z: 6 });
    expect(corners[5].z).toBeCloseTo(5.75, 9);
    expect(corners[2].x).toBeCloseTo(-0.42, 9);
    expect(corners[3].z - corners[2].z).toBeCloseTo(0.25 - 0.84 * Math.tan(Math.PI / 36), 9);
  });
});
