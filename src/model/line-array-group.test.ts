// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Line arrays among the selected objects: group edits (F06), placement by the real outline, and the section (F09). */

import { describe, expect, it } from 'vitest';
import { getBuiltinSpeakerMap } from '../library/builtin-speakers.js';
import { DEMO_VENUE_PRESETS } from '../library/demo-presets.js';
import { applySplayPreset, placeLineArrayBoxes } from '../physics/line-array.js';
import { listBoxCorners } from '../physics/line-array-figures.js';
import { expandSceneRadiators } from '../physics/radiator-expander.js';
import type { Vec3 } from '../physics/transform3d.js';
import { listTargets, nearestTarget, placeObjects } from './box-placement.js';
import {
  aimObjects,
  copyObjects,
  copyToOtherSide,
  duplicateObjects,
  flipObjects,
  moveObjects,
  removeObjects,
  rotateObjects,
  selectionCentre,
  spreadObjects,
  type SceneObjectRef,
} from './group-edit.js';
import { ProjectStore } from './project-store.js';
import type { LineArrayInstance, ProjectScene } from './project-types.js';
import { resolveSectionPlane } from './section-plane.js';

const CLUB = DEMO_VENUE_PRESETS[0].createScene();
const SPEAKERS = getBuiltinSpeakerMap();
const BOX = { speakerId: 'builtin-line-8-100', splayDeg: 0 };

function line(id: string, position: Vec3, more: Partial<LineArrayInstance> = {}) {
  const base: LineArrayInstance = {
    id,
    name: id,
    dspGroupId: CLUB.dspGroups[0].id,
    setup: 'flown',
    position,
    azimuthDeg: 0,
    tiltDeg: 0,
    mirrorLeftRight: false,
    trimGainDb: 0,
    trimDelayMs: 0,
    invertPolarity: false,
    muted: false,
    boxes: applySplayPreset(new Array<typeof BOX>(4).fill(BOX), 'curved', 6),
  };
  return { ...base, ...more };
}

const EMPTY: ProjectScene = { ...CLUB, pointSources: [], subArrays: [], virtualMics: [] };
const withLines = (...lineArrays: LineArrayInstance[]): ProjectScene => ({ ...EMPTY, lineArrays });
const ref = (id: string): SceneObjectRef => ({ kind: 'line-array', id });
const get = (scene: ProjectScene, id: string): LineArrayInstance =>
  scene.lineArrays!.find((la) => la.id === id)!;
const near = (point: Vec3, x: number, y: number, z: number): void => {
  expect(point.x).toBeCloseTo(x, 9);
  expect(point.y).toBeCloseTo(y, 9);
  expect(point.z).toBeCloseTo(z, 9);
};
const outline = (la: LineArrayInstance): Vec3[] =>
  placeLineArrayBoxes(la, SPEAKERS).flatMap((box, i) =>
    listBoxCorners(box, SPEAKERS.get(la.boxes[i].speakerId)),
  );
const lowest = (la: LineArrayInstance): number => Math.min(...outline(la).map(({ z }) => z));

describe('group edits of line arrays', () => {
  const scene = withLines(
    line('main', { x: 1, y: 4, z: 6 }, { azimuthDeg: -10, tiltDeg: -5, mirrorLeftRight: true }),
    line('fill', { x: 3, y: 0, z: 5 }),
  );
  const both = [ref('main'), ref('fill')];

  it('moves, turns, flips and aims', () => {
    near(get(moveObjects(scene, both, { x: 1, y: -1, z: 0.5 }), 'main').position, 2, 3, 6.5);
    expect(selectionCentre(scene, both)).toEqual({ x: 2, y: 2 });
    const turned = rotateObjects(scene, both, 90);
    near(get(turned, 'main').position, 0, 1, 6);
    expect(get(turned, 'main')).toMatchObject({ azimuthDeg: 80, tiltDeg: -5 });
    const flipped = flipObjects(scene, both);
    near(get(flipped, 'main').position, 1, 0, 6);
    expect(get(flipped, 'main')).toMatchObject({ azimuthDeg: 10, tiltDeg: -5 });
    expect(get(aimObjects(scene, both, 33), 'fill').azimuthDeg).toBe(33);
    const one = moveObjects(scene, [ref('fill')], { x: 1, y: 0, z: 0 });
    expect(get(one, 'main')).toBe(get(scene, 'main'));
  });

  it('gives the same scene when nothing changes, also with a damaged array', () => {
    const damaged = withLines({ ...line('a', { x: 0, y: 0, z: 5 }), tiltDeg: Number.NaN });
    for (const s of [scene, damaged, EMPTY]) {
      expect(moveObjects(s, both, { x: 0, y: 0, z: 0 })).toBe(s);
      expect(removeObjects(s, [])).toBe(s);
    }
  });

  it('lets a stack down to the ground, and everything else to 5 cm', () => {
    const stack = withLines(line('s', { x: 0, y: 0, z: 0.3 }, { setup: 'stacked' }));
    const down = { x: 0, y: 0, z: -1 };
    expect(get(moveObjects(stack, [ref('s')], down), 's').position.z).toBe(0);
    const flown = withLines(line('f', { x: 0, y: 0, z: 0.3 }));
    expect(get(moveObjects(flown, [ref('f')], down), 'f').position.z).toBeCloseTo(0.05, 9);
  });

  it('spreads a row of arrays and microphones', () => {
    const row = withLines(
      line('a', { x: 0, y: -4, z: 5 }),
      line('b', { x: 0, y: 1, z: 5 }),
      line('c', { x: 0, y: 4, z: 5 }),
    );
    const spread = spreadObjects(row, [ref('a'), ref('b'), ref('c')]);
    near(get(spread, 'b').position, 0, 0, 5);
  });

  it('copies with free names, and removes the field with the last array', () => {
    expect(copyObjects(scene, [])).not.toHaveProperty('lineArrays');
    const copy = duplicateObjects(scene, [ref('main')]);
    expect(copy.created).toEqual([ref('main-2')]);
    expect(get(copy.scene, 'main-2')).toEqual({
      ...get(scene, 'main'),
      id: 'main-2',
      name: 'main (2)',
      position: { x: 2, y: 4, z: 6 },
    });
    expect(removeObjects(scene, [ref('main')]).lineArrays).toEqual([get(scene, 'fill')]);
    expect(removeObjects(scene, both)).not.toHaveProperty('lineArrays');
  });

  it('makes two arrays of a pair on the other side, with the same sound', () => {
    const copy = copyToOtherSide(scene, both);
    // `fill` hangs on the centre line
    expect(copy.created).toEqual([ref('main-2')]);
    expect(get(copy.scene, 'main').mirrorLeftRight).toBe(false);
    expect(get(copy.scene, 'main-2')).toMatchObject({
      azimuthDeg: 10,
      mirrorLeftRight: false,
      position: { x: 1, y: -4, z: 6 },
    });
    const places = (s: ProjectScene): string[] =>
      expandSceneRadiators(s, SPEAKERS)
        .map(({ position, basis }) => JSON.stringify([position, [...basis]].flat()))
        .sort();
    expect(places(copy.scene)).toEqual(places(scene));
    expect(copyToOtherSide(copy.scene, [ref('main')]).created).toEqual([]);
  });

  it('works through the store: keys delete, copy and undo', () => {
    const store = new ProjectStore(scene);
    store.setSelectedObjects(both);
    expect(store.selectedObjects).toEqual(both);
    store.copySelection();
    expect(store.pasteCopies()).toBe(true);
    expect(store.scene.lineArrays).toHaveLength(4);
    expect(store.selectedObjects).toEqual([ref('main-2'), ref('fill-2')]);
    store.editSelection(removeObjects);
    store.undo();
    store.undo();
    expect(store.scene).toEqual(scene);
  });
});

describe('a line array against other boxes', () => {
  const subs = {
    ...CLUB.subArrays[0],
    id: 'subs',
    mode: 'broadside' as const,
    boxCount: 1,
    boxesPerColumn: 1,
    origin: { x: 2, y: -3, z: 0.4 },
    azimuthDeg: 15,
  };
  const subHeight = SPEAKERS.get(subs.speakerId)!.dimensionsMeters.height;
  const stack = line(
    'stack',
    { x: 0, y: 3, z: 0 },
    {
      setup: 'stacked',
      tiltDeg: -4,
    },
  );
  const scene: ProjectScene = { ...withLines(stack), subArrays: [subs] };
  const target: SceneObjectRef = { kind: 'sub-array', id: 'subs' };

  it('stands on a subwoofer with its lowest corner, turned like it', () => {
    const placed = placeObjects(scene, [ref('stack')], 'on-top', target, SPEAKERS)!;
    const moved = get(placed, 'stack');
    expect(moved.azimuthDeg).toBe(15);
    expect(lowest(moved)).toBeCloseTo(subs.origin.z + subHeight / 2, 6);
    const points = outline(moved);
    const middle = (axis: 'x' | 'y'): number =>
      (Math.max(...points.map((p) => p[axis])) + Math.min(...points.map((p) => p[axis]))) / 2;
    expect(Math.hypot(middle('x') - 2, middle('y') + 3)).toBeLessThan(0.1);
  });

  it('goes to the ground with its lowest corner, not with its reference point', () => {
    const flown = withLines(line('f', { x: 0, y: 3, z: 6 }, { tiltDeg: -20 }));
    const placed = get(placeObjects(flown, [ref('f')], 'ground', null, SPEAKERS)!, 'f');
    expect(lowest(placed)).toBeCloseTo(0, 9);
    expect(placed.position.z).toBeGreaterThan(0.9);
  });

  it('is a target with its counterpart, whose real outline counts', () => {
    const pair: ProjectScene = {
      ...withLines(line('main', { x: 0, y: 4, z: 6 }, { mirrorLeftRight: true })),
      subArrays: [subs],
    };
    const selected = [target];
    expect(listTargets(pair, selected)).toEqual([
      { ref: ref('main'), name: 'main' },
      { ref: ref('main-mirror'), name: 'main (Mirror)' },
    ]);
    expect(nearestTarget(pair, selected)).toEqual(ref('main-mirror'));
    const below = placeObjects(pair, selected, 'below', ref('main-mirror'), SPEAKERS)!;
    const { origin } = below.subArrays[0];
    expect(origin.y).toBeCloseTo(-4, 6);
    expect(origin.z + subHeight / 2).toBeCloseTo(lowest(get(pair, 'main')), 6);
  });

  it('refuses a place where a pair would hang in its own counterpart', () => {
    const pair: ProjectScene = {
      ...withLines({ ...stack, mirrorLeftRight: true }),
      subArrays: [{ ...subs, origin: { x: 2, y: 0.1, z: 0.4 }, azimuthDeg: 0 }],
    };
    expect(placeObjects(pair, [ref('stack')], 'on-top', target, SPEAKERS)).toBeNull();
  });
});

describe('the section through a line array', () => {
  it('goes through its reference point along its aim, follows it, and stays when it is deleted', () => {
    const store = new ProjectStore(withLines(line('main', { x: 1, y: 4, z: 6 })));
    store.updateLineArray('main', { azimuthDeg: -12 });
    store.attachSection({ kind: 'line-array', id: 'main' });
    expect(resolveSectionPlane(store.scene)).toMatchObject({
      xM: 1,
      yM: 4,
      angleDeg: -12,
      attachedTo: { kind: 'line-array', id: 'main', name: 'main' },
    });
    store.updateLineArray('main', { position: { x: 2, y: 5, z: 6 }, azimuthDeg: 7 });
    expect(resolveSectionPlane(store.scene)).toMatchObject({ xM: 2, yM: 5, angleDeg: 7 });
    store.removeLineArray('main');
    expect(resolveSectionPlane(store.scene)).toMatchObject({
      xM: 2,
      yM: 5,
      angleDeg: 7,
      attachedTo: null,
    });
  });
});
