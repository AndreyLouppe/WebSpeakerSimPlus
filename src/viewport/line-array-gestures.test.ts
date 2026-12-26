// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** The pointer on line arrays: selection, drag, direction and tilt handles, and a drag with others. */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { getBuiltinSpeakerMap } from '../library/builtin-speakers.js';
import { applySplayPreset, placeLineArrayBoxes } from '../physics/line-array.js';
import { readLineArrays } from '../model/line-arrays.js';
import { ProjectStore } from '../model/project-store.js';
import type { LineArrayInstance } from '../model/project-types.js';
import { resolveSectionPlane } from '../model/section-plane.js';
import type { Vec3 } from '../physics/transform3d.js';
import { layOutLineArray } from './line-array-layout.js';
import { listDraggablePoints } from './section-line.js';
import { worldToScreen, type ViewportCamera2D } from './viewport-coords.js';
import { ViewportGestureController } from './viewport-interaction.js';

const WIDTH = 1000;
const HEIGHT = 800;
const CAMERA: ViewportCamera2D = { centerX: 5, centerV: 4, pixelsPerMeter: 50 };
const J8 = applySplayPreset(
  new Array(8).fill({ speakerId: 'builtin-line-8-100', splayDeg: 0 }),
  'J',
  20,
);
type Mode = 'plan' | 'section';

function setUp(mode: Mode, partial: Partial<LineArrayInstance> = {}) {
  const store = new ProjectStore();
  store.updateScene((s) => ({ ...s, pointSources: [], subArrays: [], virtualMics: [] }));
  const { id } = store.addLineArray({ boxes: J8, position: { x: 1, y: 3, z: 6 }, ...partial });
  store.setSelection(null);
  const gestures = new ViewportGestureController(
    mode,
    store,
    () => undefined,
    () => undefined,
  );
  const line = (): LineArrayInstance => readLineArrays(store.scene).find((la) => la.id === id)!;
  const down = (px: number, py: number, ev = {}): void =>
    gestures.onPointerDown({ button: 0, ...ev } as PointerEvent, CAMERA, WIDTH, HEIGHT, px, py);
  const move = (px: number, py: number): void =>
    gestures.onPointerMove(CAMERA, WIDTH, HEIGHT, px, py);
  const at = (u: number, v: number): [number, number] => {
    const { px, py } = worldToScreen(CAMERA, WIDTH, HEIGHT, u, v);
    return [px, py];
  };
  const layOut = () =>
    layOutLineArray(line(), {
      mode,
      plane: resolveSectionPlane(store.scene),
      speakerMap: store.getSpeakerMap(),
      camera: CAMERA,
      cssWidth: WIDTH,
      cssHeight: HEIGHT,
    });
  const drag = (from: readonly [number, number], dx: number, dy: number): void => {
    down(...from);
    for (let i = 1; i <= 10; i++) move(from[0] + (dx * i) / 10, from[1] + (dy * i) / 10);
    gestures.onPointerUp();
  };
  return { store, gestures, id, line, down, move, at, layOut, drag };
}

afterEach(() => vi.restoreAllMocks());

const rounded = ({ x, y, z }: Vec3): number[] => [x, y, z].map((v) => Number(v.toFixed(6)));

describe('a press on a line array', () => {
  it('selects it from each of its boxes, in the section and in the plan', () => {
    for (const mode of ['section', 'plan'] as const) {
      const { store, gestures, id, layOut, down, line } = setUp(mode);
      const before = line();
      for (const [i, { outline }] of layOut().boxes.entries()) {
        store.setSelection(null);
        const mean = (axis: 0 | 1): number =>
          outline.reduce((sum, point) => sum + point[axis], 0) / outline.length;
        down(mean(0), mean(1));
        gestures.onPointerUp();
        expect(store.selectedEntity, `${mode}, box ${i + 1}`).toEqual({ kind: 'line-array', id });
      }
      expect(line()).toBe(before);
    }
  });

  it('hits nothing beside the boxes', () => {
    const { store, gestures, layOut, down } = setUp('section');
    const [x, y] = layOut().boxes[7].outline.reduce((a, b) => (b[1] > a[1] ? b : a));
    down(x, y + 8);
    gestures.onPointerUp();
    expect(store.selectedEntity).toBeNull();
  });

  it('takes the size of the boxes from the loudspeakers of the user', () => {
    const { store, gestures, id, line, down, at } = setUp('section');
    const [box] = getBuiltinSpeakerMap().values();
    const tall = { ...box, id: 'tall', dimensionsMeters: { width: 1, height: 1.5, depth: 0.5 } };
    store.upsertCustomSpeaker(tall);
    store.updateLineArray(id, { boxes: [{ speakerId: 'tall', splayDeg: 0 }] });
    store.setSelection(null);
    const { x, z } = line().position;
    down(...at(x - 0.25, z - 1.4));
    gestures.onPointerUp();
    expect(store.selectedEntity).toEqual({ kind: 'line-array', id });
  });

  it('is no drag until the pointer has moved by 3 px', () => {
    const { store, gestures, line, down, move, at } = setUp('plan', {
      position: { x: 1.02, y: 3.01, z: 6 },
    });
    const { scene } = store;
    const [px, py] = at(1.02, 3.01);
    down(px, py);
    move(px + 2, py + 2);
    gestures.onPointerUp();
    expect(store.scene).toBe(scene);
    down(px, py);
    move(px + 3, py);
    gestures.onPointerUp();
    expect(rounded(line().position)).toEqual([1.1, 3, 6]);
  });
});

describe('a drag of a line array', () => {
  it('goes in steps of 5 cm, as one undo step, from any box', () => {
    const { store, line, layOut, drag } = setUp('section');
    const before = line();
    const [x, y] = layOut().boxes[6].outline[0];
    // 1.13 m along and 0.52 m down
    drag([x, y], 56.5, 26);
    expect(rounded(line().position)).toEqual([2.15, 3, 5.5]);
    expect({ ...line(), position: before.position }).toEqual(before);
    store.undo();
    expect(line()).toEqual(before);
  });

  it('stays one undo step when the pointer rests on the way, also at the handle', () => {
    for (const part of ['box', 'handle'] as const) {
      const { store, gestures, line, layOut, down, move } = setUp('section');
      const before = line();
      const { reference, handle } = layOut();
      const [x, y] = part === 'box' ? reference : handle!.to;
      const start = performance.now();
      down(x, y);
      for (let i = 1; i <= 3; i++) {
        vi.spyOn(performance, 'now').mockReturnValue(start + 5000 * i);
        move(x, y + 25 * i);
      }
      gestures.onPointerUp();
      vi.restoreAllMocks();
      expect(line()).not.toEqual(before);
      store.undo();
      expect(line(), part).toEqual(before);
    }
  });

  it('stays on the ground as a stack, and a flown one above it', () => {
    const stack = setUp('section', { setup: 'stacked', position: { x: 1, y: 3, z: 0 } });
    stack.drag(stack.at(1, 0), 50, 0);
    expect(rounded(stack.line().position)).toEqual([2, 3, 0]);
    stack.drag(stack.at(2, 0), 0, 60);
    expect(rounded(stack.line().position)).toEqual([2, 3, 0]);

    const flown = setUp('section');
    flown.drag(flown.at(1, 6), 0, 500);
    expect(rounded(flown.line().position)).toEqual([1, 3, 0.05]);
  });

  it('moves in the plane of the section, which follows it', () => {
    const { store, id, line, drag, at } = setUp('section', { azimuthDeg: 90 });
    store.attachSection({ kind: 'line-array', id });
    expect(resolveSectionPlane(store.scene)).toMatchObject({ xM: 1, yM: 3, angleDeg: 90 });
    const { x, y } = line().position;
    drag(at(0, 6), 0, -50);
    expect(rounded(line().position)).toEqual([x, y, 7]);
  });

  it('takes the other selected objects along, and Ctrl adds or takes away', () => {
    const { store, gestures, id, line, down, at, drag } = setUp('plan');
    const mic = store.addVirtualMic({ position: { x: 5, y: -2, z: 1.6 } });
    down(...at(1, 3), { ctrlKey: true });
    gestures.onPointerUp();
    expect(store.selectedObjects.map((ref) => ref.id)).toEqual([mic.id, id]);
    drag(at(1, 3), 25, 50);
    expect(rounded(line().position)).toEqual([1.5, 2, 6]);
    expect(rounded(store.scene.virtualMics[0].position)).toEqual([5.5, -3, 1.6]);
    down(...at(1.5, 2), { ctrlKey: true });
    gestures.onPointerUp();
    expect(store.selectedObjects.map((ref) => ref.id)).toEqual([mic.id]);
  });
});

describe('the handle of a line array', () => {
  /** Drags the handle to where it would be at another angle. */
  function turnTo(rig: ReturnType<typeof setUp>, patch: Partial<LineArrayInstance>): void {
    const { store, id, layOut, drag, line } = rig;
    const [x, y] = layOut().handle!.to;
    const before = line();
    store.updateLineArray(id, patch);
    const [toX, toY] = layOut().handle!.to;
    store.updateLineArray(id, before);
    drag([x, y], toX - x, toY - y);
  }

  it('sets the direction in the plan and the tilt of the whole array in the section', () => {
    const plan = setUp('plan');
    const before = plan.line();
    turnTo(plan, { azimuthDeg: -40 });
    expect(plan.line()).toEqual({ ...before, azimuthDeg: -40 });
    plan.store.undo();
    expect(plan.line()).toEqual(before);

    for (const setup of ['flown', 'stacked'] as const) {
      const rig = setUp('section', { setup });
      const tilts = () =>
        placeLineArrayBoxes(rig.line(), rig.store.getSpeakerMap()).map(({ tiltDeg }) => tiltDeg);
      const old = tilts();
      turnTo(rig, { tiltDeg: -12.5 });
      expect(rig.line().tiltDeg, setup).toBe(-12.5);
      expect(tilts()).toEqual(old.map((tilt) => tilt - 12.5));
      expect(rig.line().position).toEqual({ x: 1, y: 3, z: 6 });
    }
  });

  it('starts at the box whose tilt is typed: the top one flown, the lowest one stacked', () => {
    for (const [setup, index] of [
      ['flown', 0],
      ['stacked', 7],
    ] as const) {
      const { at, layOut } = setUp('section', { setup });
      const { handle, placed } = layOut();
      const { x, z } = placed[index].position;
      expect(handle!.from, setup).toEqual(at(x, z));
    }
  });

  it('turns the array alone when others are selected too', () => {
    const rig = setUp('plan');
    const { store, id, line } = rig;
    const { id: micId } = store.addVirtualMic({ position: { x: 5, y: -2, z: 1.6 } });
    store.setSelectedObjects([
      { kind: 'virtual-mic', id: micId },
      { kind: 'line-array', id },
    ]);
    const before = line();
    const { virtualMics } = store.scene;
    turnTo(rig, { azimuthDeg: 30 });
    expect(line()).toEqual({ ...before, azimuthDeg: 30 });
    expect(store.scene.virtualMics).toEqual(virtualMics);
  });

  it('is a place that the handle of the section line keeps away from', () => {
    const { store, at, layOut } = setUp('plan', { azimuthDeg: 25 });
    const points = listDraggablePoints(store.scene).map(([x, y]) => at(x, y));
    const { reference, handle } = layOut();
    for (const [x, y] of [reference, handle!.to]) {
      expect(points.some(([px, py]) => Math.hypot(px - x, py - y) < 0.01)).toBe(true);
    }
  });

  it('turns the right way when the section sees the array from its other side, or at an angle', () => {
    for (const azimuthDeg of [180, 135, 60]) {
      const rig = setUp('section', { azimuthDeg });
      turnTo(rig, { tiltDeg: -20 });
      expect(rig.line().tiltDeg, `${azimuthDeg}°`).toBe(-20);
    }
  });

  it('is not there when the array points at the reader', () => {
    expect(setUp('section', { azimuthDeg: 90 }).layOut().handle).toBeNull();
    expect(setUp('plan', { azimuthDeg: 90 }).layOut().handle).not.toBeNull();
  });

  it('goes on past 180° and stops at 90° of tilt', () => {
    const plan = setUp('plan', { azimuthDeg: 170 });
    turnTo(plan, { azimuthDeg: -170 });
    expect(plan.line().azimuthDeg).toBe(-170);
    const section = setUp('section', { tiltDeg: -80 });
    turnTo(section, { tiltDeg: -110 });
    expect(section.line().tiltDeg).toBe(-90);
  });

  it('does not change by a click beside its middle', () => {
    const { store, gestures, down, move, layOut } = setUp('section');
    const { scene } = store;
    const [x, y] = layOut().handle!.to;
    down(x + 6, y + 6);
    move(x + 7, y + 7);
    gestures.onPointerUp();
    expect(store.scene).toBe(scene);
  });
});
