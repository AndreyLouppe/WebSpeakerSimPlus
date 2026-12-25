// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';

import { getBuiltinSpeakerMap } from '../library/builtin-speakers.js';
import { DEMO_VENUE_PRESETS } from '../library/demo-presets.js';
import { expandSubwooferArray, SUB_ARRAY_FALLBACK_BOX } from '../physics/sub-array-designer.js';
import { buildOrientationMatrix, localToWorldVec3 } from '../physics/transform3d.js';
import { listTargets, nearestTarget, placeObjects } from './box-placement.js';
import { duplicateObjects, type SceneObjectRef } from './group-edit.js';
import type {
  PointSourceInstance,
  ProjectScene,
  SubArrayInstance,
  SubArrayMode,
} from './project-types.js';

const CLUB = DEMO_VENUE_PRESETS[0].createScene();
const SPEAKERS = getBuiltinSpeakerMap();
const TOP = 'builtin-top-12-90x60';
const SUB15 = 'builtin-sub-15-reflex';
const SUB18 = 'builtin-sub-18-reflex';

type Triple = readonly [number, number, number];

function source(
  id: string,
  speakerId: string,
  [x, y, z]: Triple,
  orientation: Partial<PointSourceInstance['orientation']> = {},
): PointSourceInstance {
  return {
    ...CLUB.pointSources[0],
    id,
    name: id,
    speakerId,
    position: { x, y, z },
    orientation: { azimuthDeg: 0, tiltDeg: 0, rollDeg: 0, ...orientation },
    mirrorLeftRight: false,
  };
}

function subs(id: string, at: Triple, more: Partial<SubArrayInstance> = {}): SubArrayInstance {
  const [x, y, z] = at;
  return {
    ...CLUB.subArrays[0],
    id,
    name: id,
    speakerId: SUB18,
    mode: 'broadside',
    boxCount: 4,
    spacingM: 1.4,
    origin: { x, y, z },
    azimuthDeg: 0,
    ...more,
  };
}

function sceneOf(
  pointSources: PointSourceInstance[],
  subArrays: SubArrayInstance[] = [],
): ProjectScene {
  return { ...CLUB, pointSources, subArrays, surfaces: [], virtualMics: [] };
}

const src = (id: string): SceneObjectRef => ({ kind: 'point-source', id });
const arr = (id: string): SceneObjectRef => ({ kind: 'sub-array', id });
const TARGET = source('t', SUB18, [0.4, 2, 0.345], { azimuthDeg: -5 });

function expectAt(actual: { x: number; y: number; z: number }, expected: Triple): void {
  expect(Math.abs(actual.x - expected[0])).toBeLessThanOrEqual(1e-4);
  expect(Math.abs(actual.y - expected[1])).toBeLessThanOrEqual(1e-4);
  expect(Math.abs(actual.z - expected[2])).toBeLessThanOrEqual(1e-4);
}

describe('F27 AC1: the table of boxes on and beside an 18-inch sub', () => {
  const cases = [
    ['top, level', TOP, {}, [0.4, 2, 1], [0.4405, 2.4632, 0.31], 0.31],
    ['top, tilted', TOP, { tiltDeg: -10 }, [0.4, 2, 1.0265], [0.4405, 2.4632, 0.3365], 0.3365],
    ['sub', SUB15, {}, [0.4, 2, 0.97], [0.4444, 2.5081, 0.28], 0.28],
    ['sub on its side', SUB15, { rollDeg: 90 }, [0.4, 2, 0.92], [0.4488, 2.5579, 0.23], 0.23],
  ] as const;

  it.each(cases)('%s', (_, speakerId, turn, onTop, left, ground) => {
    const box = source('b', speakerId, [3, 0, 1.2], { azimuthDeg: 30, ...turn });
    const scene = sceneOf([TARGET, box]);
    const place = (placement: 'on-top' | 'left' | 'ground'): PointSourceInstance =>
      placeObjects(scene, [src('b')], placement, src('t'), SPEAKERS)!.pointSources[1];
    for (const [placement, expected] of [
      ['on-top', onTop],
      ['left', left],
    ] as const) {
      const placed = place(placement);
      expectAt(placed.position, expected);
      expect(placed.orientation).toEqual({ ...box.orientation, azimuthDeg: -5 });
    }
    expectAt(place('ground').position, [3, 0, ground]);
    expect(place('ground').orientation).toEqual(box.orientation);
  });

  it('puts right as far as left, on the other side', () => {
    const scene = sceneOf([TARGET, source('b', TOP, [3, 0, 1])]);
    const right = placeObjects(scene, [src('b')], 'right', src('t'), SPEAKERS)!;
    expectAt(right.pointSources[1].position, [0.8 - 0.4405, 4 - 2.4632, 0.31]);
  });
});

describe('F27 AC1: the list', () => {
  it('moves two subs as one block', () => {
    const scene = sceneOf([
      TARGET,
      source('a', SUB15, [3, -0.23, 0.28]),
      source('b', SUB15, [3, 0.23, 0.28]),
    ]);
    const placed = placeObjects(scene, [src('a'), src('b')], 'on-top', src('t'), SPEAKERS)!;
    expectAt(placed.pointSources[1].position, [0.4, 1.77, 0.97]);
    expectAt(placed.pointSources[2].position, [0.4, 2.23, 0.97]);
    expect(placed.pointSources[2].orientation.azimuthDeg).toBe(0);
  });

  const lower = subs('low', [0.4, 0, 0.345]);

  it('centres a row on a row', () => {
    const upper = subs('up', [3, 1, 0.28], { speakerId: SUB15 });
    const scene = sceneOf([], [lower, upper]);
    const placed = placeObjects(scene, [arr('up')], 'on-top', arr('low'), SPEAKERS)!;
    expectAt(placed.subArrays[1].origin, [0.4, 0, 0.97]);
  });

  it('puts a single box on the nearest pile', () => {
    const scene = sceneOf([source('b', TOP, [1, 1.9, 2])], [lower]);
    const placed = placeObjects(scene, [src('b')], 'on-top', arr('low'), SPEAKERS)!;
    expectAt(placed.pointSources[0].position, [0.4, 2.1, 1]);
  });

  it('puts a box below another one, if there is room', () => {
    const under = (height: number): ProjectScene | null => {
      const scene = sceneOf([source('t', TOP, [0.4, 2, height]), source('b', SUB15, [3, 0, 1])]);
      return placeObjects(scene, [src('b')], 'below', src('t'), SPEAKERS);
    };
    expectAt(under(4)!.pointSources[1].position, [0.4, 2, 3.41]);
    expect(under(0.81)).toBeNull();
    // 0.5 mm under the ground is rounding, 2 mm is not
    expect(under(0.8695)).not.toBeNull();
    expect(under(0.868)).toBeNull();
  });

  it('builds a pile with Duplicate and On top', () => {
    let scene = sceneOf([source('a', SUB15, [3, 0, 1])]);
    let selection = src('a');
    scene = placeObjects(scene, [selection], 'ground', null, SPEAKERS)!;
    for (let i = 0; i < 2; i++) {
      const copy = duplicateObjects(scene, [selection]);
      selection = copy.created[0];
      const target = nearestTarget(copy.scene, [selection]);
      scene = placeObjects(copy.scene, [selection], 'on-top', target, SPEAKERS)!;
    }
    scene.pointSources.forEach((s, i) => expectAt(s.position, [3, 0, [0.28, 0.84, 1.4][i]]));
  });
});

describe('F27: the nearest target', () => {
  it('counts the height, and takes the highest of those as near', () => {
    const scene = sceneOf(
      [
        source('high', TOP, [1, 0, 2]),
        source('low', TOP, [1, 0, 0.3]),
        source('far', TOP, [5, 0, 9]),
      ],
      [subs('row', [0, 8, 0.3])],
    );
    expect(nearestTarget({ ...scene }, [src('far')])).toEqual(src('high'));
    const between = sceneOf([...scene.pointSources, source('mid', TOP, [2, 0, 1.15])]);
    expect(nearestTarget(between, [src('mid')])).toEqual(src('high'));
    expect(nearestTarget(scene, [src('high')])).toEqual(src('low'));
    expect(nearestTarget(scene, [arr('row')])).toEqual(src('low'));
  });

  it('measures to the nearest box of an array', () => {
    const scene = sceneOf(
      [source('b', TOP, [0, 2.1, 2]), source('c', TOP, [0, 3.5, 1])],
      [subs('row', [0, 0, 0.3])],
    );
    expect(nearestTarget(scene, [src('b')])).toEqual(arr('row'));
  });

  it('gives null without a box on either side', () => {
    const scene = sceneOf([source('a', TOP, [0, 0, 1])]);
    expect(nearestTarget(scene, [src('a')])).toBeNull();
    expect(nearestTarget(scene, [])).toBeNull();
    expect(nearestTarget(scene, [{ kind: 'virtual-mic', id: 'm' }])).toBeNull();
  });
});

describe('F27 AC2: refusals and actions that change nothing', () => {
  const scene: ProjectScene = {
    ...CLUB,
    pointSources: [TARGET, source('b', TOP, [3, 0, 1])],
    subArrays: [],
  };
  const mic: SceneObjectRef = { kind: 'virtual-mic', id: CLUB.virtualMics[0].id };
  const zone: SceneObjectRef = { kind: 'surface', id: CLUB.surfaces[0].id };

  it('gives null', () => {
    const on = (refs: SceneObjectRef[], target: SceneObjectRef | null): ProjectScene | null =>
      placeObjects(scene, refs, 'on-top', target, SPEAKERS);
    expect(on([], src('t'))).toBeNull();
    expect(on([mic, zone], src('t'))).toBeNull();
    expect(placeObjects(scene, [mic], 'ground', null, SPEAKERS)).toBeNull();
    expect(on([src('b')], null)).toBeNull();
    expect(on([src('b')], src('gone'))).toBeNull();
    expect(on([src('b')], zone)).toBeNull();
    expect(on([src('b')], src('b'))).toBeNull();
    expect(on([src('b'), src('t')], src('t'))).toBeNull();
  });

  it('gives the same scene when the boxes are there already', () => {
    for (const placement of ['on-top', 'left', 'right', 'ground'] as const) {
      const once = placeObjects(scene, [src('b')], placement, src('t'), SPEAKERS)!;
      expect(placeObjects(once, [src('b')], placement, src('t'), SPEAKERS)).toBe(once);
    }
  });

  it('takes zones and microphones along, and counts no twin', () => {
    const pair = { ...source('b', TOP, [3, 1, 1]), mirrorLeftRight: true };
    const withPair = { ...scene, pointSources: [TARGET, pair] };
    const placed = placeObjects(withPair, [src('b'), mic, zone], 'ground', null, SPEAKERS)!;
    expect(placed.pointSources[1].position.z).toBeCloseTo(0.31, 9);
    expect(placed.virtualMics[0].position.z).toBeCloseTo(CLUB.virtualMics[0].position.z - 0.69, 9);
    expect(placed.surfaces[0].zStart).toBeCloseTo(CLUB.surfaces[0].zStart - 0.69, 9);
  });

  it('uses the fallback box for an unknown loudspeaker', () => {
    const unknown = sceneOf([source('b', 'gone', [0, 0, 2])]);
    const placed = placeObjects(unknown, [src('b')], 'ground', null, SPEAKERS)!;
    expect(placed.pointSources[0].position.z).toBeCloseTo(SUB_ARRAY_FALLBACK_BOX.height / 2, 9);
  });
});

/** Mulberry32: the same cases at every run. */
function generator(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Least and greatest corner along the direction of the target, to its left and upwards. */
function bounds(scene: ProjectScene, refs: SceneObjectRef[], azimuthDeg: number): number[][] {
  const az = (azimuthDeg * Math.PI) / 180;
  type Posed = Pick<PointSourceInstance, 'speakerId' | 'position' | 'orientation'>;
  const boxes = refs.flatMap(({ kind, id }): readonly Posed[] => {
    if (kind === 'point-source') return [scene.pointSources.find((s) => s.id === id)!];
    const array = scene.subArrays.find((a) => a.id === id)!;
    const size = SPEAKERS.get(array.speakerId)!.dimensionsMeters;
    return expandSubwooferArray(array, undefined, size);
  });
  const points = boxes.flatMap((box) => {
    const { width, height, depth } = SPEAKERS.get(box.speakerId)!.dimensionsMeters;
    const basis = buildOrientationMatrix(box.orientation);
    return Array.from({ length: 8 }, (_, i) => {
      const c = localToWorldVec3(basis, {
        x: (i & 1 ? 0.5 : -0.5) * depth,
        y: (i & 2 ? 0.5 : -0.5) * width,
        z: (i & 4 ? 0.5 : -0.5) * height,
      });
      const x = box.position.x + c.x;
      const y = box.position.y + c.y;
      return [
        x * Math.cos(az) + y * Math.sin(az),
        y * Math.cos(az) - x * Math.sin(az),
        box.position.z + c.z,
      ];
    });
  });
  return [0, 1, 2].map((axis) => {
    const values = points.map((p) => p[axis]);
    return [Math.min(...values), Math.max(...values)];
  });
}

describe('F27: random boxes touch without overlapping', () => {
  const random = generator(27);
  const between = (min: number, max: number): number => min + random() * (max - min);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)];
  const modes: SubArrayMode[] = ['broadside', 'cardioid-csa', 'end-fire', 'delay-arc'];
  const spot = (): Triple => [between(-5, 5), between(-5, 5), between(5, 9)];
  const turn = (): PointSourceInstance['orientation'] => ({
    azimuthDeg: between(-180, 180),
    tiltDeg: pick([0, between(-40, 40)]),
    rollDeg: pick([0, 90, between(-180, 180)]),
  });
  const array = (id: string): SubArrayInstance =>
    subs(id, spot(), {
      speakerId: pick([SUB15, SUB18]),
      mode: pick(modes),
      boxCount: pick([1, 2, 3, 4, 6]),
      boxesPerColumn: pick([undefined, 1, 2, 3]),
      rowPlacement: pick(['centered', 'left', 'right'] as const),
      spacingM: between(0.7, 2),
      azimuthDeg: between(-180, 180),
    });

  it.each(Array.from({ length: 200 }, (_, i) => i))('case %i', () => {
    const targetArray = random() < 0.4 ? array('t') : null;
    const target = targetArray ? arr('t') : src('t');
    const own = random() < 0.4 ? array('a') : null;
    const count = own ? 1 : pick([1, 1, 2, 3]);
    const moving = own ? [arr('a')] : Array.from({ length: count }, (_, i) => src(`b${i}`));
    const scene = sceneOf(
      [
        ...(targetArray ? [] : [source('t', pick([TOP, SUB18]), spot(), turn())]),
        ...(own ? [] : moving.map((r) => source(r.id, pick([TOP, SUB15]), spot(), turn()))),
      ],
      [...(targetArray ? [targetArray] : []), ...(own ? [own] : [])],
    );
    const azimuth = targetArray
      ? targetArray.azimuthDeg
      : scene.pointSources[0].orientation.azimuthDeg;
    const placement = pick(['on-top', 'below', 'left', 'right'] as const);
    const placed = placeObjects(scene, moving, placement, target, SPEAKERS)!;
    const block = bounds(placed, moving, azimuth);
    const under = bounds(placed, [target], azimuth);

    const axis = placement === 'on-top' || placement === 'below' ? 2 : 1;
    const after = placement === 'on-top' || placement === 'left';
    const gap = after ? block[axis][0] - under[axis][1] : under[axis][0] - block[axis][1];
    const places = own ? expandSubwooferArray(own).map((box) => box.position) : [];
    const isPile = own
      ? places.every(({ x, y }) => Math.hypot(x - places[0].x, y - places[0].y) < 1e-3)
      : count === 1;
    const isSingleOnArray = axis === 2 && targetArray !== null && isPile;
    // All piles of an array are as high, so the contact holds for a single pile too
    expect(Math.abs(gap)).toBeLessThanOrEqual(1e-9);
    if (axis === 1) expect(block[2][0]).toBeCloseTo(under[2][0], 9);
    if (!isSingleOnArray) {
      expect(block[0][0] + block[0][1]).toBeCloseTo(under[0][0] + under[0][1], 9);
      if (axis === 2) expect(block[1][0] + block[1][1]).toBeCloseTo(under[1][0] + under[1][1], 9);
    }
    const grounded = placeObjects(scene, moving, 'ground', null, SPEAKERS)!;
    expect(bounds(grounded, moving, 0)[2][0]).toBeCloseTo(0, 9);
  });
});

describe('F27: what the review found', () => {
  const sub = (id: string, x: number, y: number, floor = 0): PointSourceInstance =>
    source(id, SUB18, [x, y, 0.345 + 0.69 * floor]);
  const heights = (scene: ProjectScene | null, ...ids: string[]): number[] =>
    ids.map((id) => scene!.pointSources.find((s) => s.id === id)!.position.z);

  it('puts a pile beside a pile, both on the ground, whichever box is the target', () => {
    const scene = sceneOf([
      sub('a1', 0, 2),
      sub('a2', 0, 2, 1),
      sub('b1', 3, 0),
      sub('b2', 3, 0, 1),
    ]);
    for (const target of ['a1', 'a2']) {
      const placed = placeObjects(scene, [src('b1'), src('b2')], 'right', src(target), SPEAKERS);
      expect(heights(placed, 'b1', 'b2')).toEqual([
        expect.closeTo(0.345, 9),
        expect.closeTo(1.035, 9),
      ]);
      expect(placed!.pointSources[2].position.y).toBeCloseTo(2 - 0.56, 9);
    }
  });

  it('puts a box above the whole pile, never inside, and refuses it below', () => {
    const scene = sceneOf([sub('a1', 0, 2), sub('a2', 0, 2, 1), sub('k', 2, 2)]);
    for (const target of ['a1', 'a2']) {
      const onTop = placeObjects(scene, [src('k')], 'on-top', src(target), SPEAKERS);
      expect(heights(onTop, 'k')[0]).toBeCloseTo(0.345 + 1.38, 9);
      expect(placeObjects(scene, [src('k')], 'below', src(target), SPEAKERS)).toBeNull();
    }
  });

  it('leaves out a top flown above', () => {
    const scene = sceneOf([sub('a', 0, 3), source('top', TOP, [0, 3, 5]), sub('copy', 1, 3)]);
    const target = nearestTarget(scene, [src('copy')]);
    expect(target).toEqual(src('a'));
    const placed = placeObjects(scene, [src('copy')], 'on-top', target, SPEAKERS);
    expect(heights(placed, 'copy')[0]).toBeCloseTo(1.035, 9);
  });

  it('knows the twin of a pair, as a target and beside another one', () => {
    const pair = { ...sub('subL', 0, 3), name: 'Sub L', mirrorLeftRight: true };
    const scene = sceneOf([pair, source('top', TOP, [0.2, -3, 2])]);
    expect(listTargets(scene, [src('top')])).toEqual([
      { ref: src('subL'), name: 'Sub L' },
      { ref: src('subL:mirror'), name: 'Sub R' },
    ]);
    const target = nearestTarget(scene, [src('top')]);
    expect(target).toEqual(src('subL:mirror'));
    const placed = placeObjects(scene, [src('top')], 'on-top', target, SPEAKERS)!;
    expectAt(placed.pointSources[1].position, [0, -3, 1]);
    expect(listTargets(scene, [src('subL')])).toEqual([{ ref: src('top'), name: 'top' }]);
  });

  it('refuses a place where the two boxes of a pair would meet', () => {
    const pair = { ...sub('p', 3, 3), mirrorLeftRight: true };
    for (const y of [0, 0.05, -0.2]) {
      const scene = sceneOf([sub('c', 0, y), pair]);
      expect(placeObjects(scene, [src('p')], 'on-top', src('c'), SPEAKERS), `y ${y}`).toBeNull();
    }
    const beside = placeObjects(
      sceneOf([sub('c', 0, 0), pair]),
      [src('p')],
      'left',
      src('c'),
      SPEAKERS,
    );
    expect(beside!.pointSources[1].position.y).toBeCloseTo(0.56, 9);
  });

  it('puts a pile of two on one pile of a row, not over the gap', () => {
    const scene = sceneOf(
      [sub('a', 3, 1.2), source('b', TOP, [3, 1.2, 1])],
      [subs('row', [0, 0, 0.345], { boxCount: 2, spacingM: 2 })],
    );
    const placed = placeObjects(scene, [src('a'), src('b')], 'on-top', arr('row'), SPEAKERS)!;
    expect(Math.abs(placed.pointSources[0].position.y)).toBeCloseTo(1, 9);
  });
});
