// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Pointer rules for several objects: AC8 of `docs/parity/features/F06-group-editing.md`. */

import { describe, expect, it, vi } from 'vitest';
import { duplicateObjects, type SceneObjectRef } from '../model/group-edit.js';
import { ProjectStore } from '../model/project-store.js';
import type { PointSourceInstance, ProjectScene } from '../model/project-types.js';
import { getAimHandleWorldPoint, paintViewportCadOverlay } from './canvas-cad-painter.js';
import { worldToScreen, type ViewportCamera2D } from './viewport-coords.js';
import { ViewportGestureController } from './viewport-interaction.js';

const A: SceneObjectRef = { kind: 'point-source', id: 'a' };
const B: SceneObjectRef = { kind: 'point-source', id: 'b' };
const S: SceneObjectRef = { kind: 'sub-array', id: 's' };
const M: SceneObjectRef = { kind: 'virtual-mic', id: 'm' };
const Z: SceneObjectRef = { kind: 'surface', id: 'z' };

const WIDTH = 1000;
const HEIGHT = 800;
/** 50 px for one metre. */
const CAMERA: ViewportCamera2D = { centerX: 5, centerV: 0, pixelsPerMeter: 50 };

function createScene(): ProjectScene {
  const { scene } = new ProjectStore();
  const source = (id: string, x: number, y: number): PointSourceInstance => ({
    ...scene.pointSources[0],
    id,
    name: id,
    position: { x, y, z: 2 },
    orientation: { azimuthDeg: 0, tiltDeg: 0, rollDeg: 0 },
    mirrorLeftRight: false,
  });
  return {
    ...scene,
    pointSources: [source('a', 1, 3), source('b', 1.03, 5)],
    subArrays: [{ ...scene.subArrays[0], id: 's', origin: { x: 1, y: -3, z: 0.35 } }],
    virtualMics: [{ ...scene.virtualMics[0], id: 'm', position: { x: 9, y: -5, z: 1.6 } }],
    surfaces: [
      { ...scene.surfaces[0], id: 'z', enabled: true, xStart: 6, xEnd: 14, yCenter: 0 },
    ].map((zone) => ({ ...zone, widthStart: 4, widthEnd: 4 })),
  };
}

type Modifiers = Partial<Pick<PointerEvent, 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>>;

function setUp(scene = createScene(), mode: 'plan' | 'section' = 'plan') {
  const store = new ProjectStore(scene);
  store.setSelection(null);
  let camera = CAMERA;
  const gestures = new ViewportGestureController(
    mode,
    store,
    (next) => (camera = next),
    () => undefined,
  );
  const at = (u: number, v: number) => worldToScreen(CAMERA, WIDTH, HEIGHT, u, v);
  const down = (u: number, v: number, ev: Modifiers = {}): void => {
    const { px, py } = at(u, v);
    gestures.onPointerDown({ button: 0, ...ev } as PointerEvent, camera, WIDTH, HEIGHT, px, py);
  };
  const move = (u: number, v: number): void => {
    const { px, py } = at(u, v);
    gestures.onPointerMove(camera, WIDTH, HEIGHT, px, py);
  };
  const click = (u: number, v: number, ev?: Modifiers): void => {
    down(u, v, ev);
    gestures.onPointerUp();
  };
  return { store, gestures, down, move, click, hasPanned: () => camera !== CAMERA };
}

const placesOf = ({ scene }: ProjectStore): number[][] =>
  [
    ...scene.pointSources.map((ps) => ps.position),
    ...scene.subArrays.map((sa) => sa.origin),
    ...scene.virtualMics.map((mic) => mic.position),
  ].map(({ x, y, z }) => [x, y, z].map((v) => Math.round(v * 1e6) / 1e6));

describe('selecting several objects with the pointer', () => {
  it('adds and takes away with Ctrl, Cmd or "Select several"', () => {
    const { store, click } = setUp();
    click(1, 3);
    expect(store.selectedObjects).toEqual([A]);
    click(1, -3, { ctrlKey: true });
    click(9, -5, { metaKey: true });
    click(8, 0, { ctrlKey: true });
    expect(store.selectedObjects).toEqual([A, S, M, Z]);
    click(1, -3, { ctrlKey: true });
    expect(store.selectedObjects).toEqual([A, M, Z]);

    store.setSelectSeveral(true);
    click(1.03, 5);
    click(8, 0);
    expect(store.selectedObjects).toEqual([A, M, B]);
  });

  it('never moves what is pressed with Ctrl or "Select several"', () => {
    const { store, gestures, down, move, hasPanned } = setUp();
    const { scene } = store;
    const handle = getAimHandleWorldPoint(
      'plan',
      scene.pointSources[0].position,
      scene.pointSources[0].orientation,
    );
    const presses: [number, number][] = [
      [1, 3],
      [handle.u, handle.v],
      [1, -3],
      [9, -5],
    ];
    for (const withKey of [true, false]) {
      store.setSelectedObjects([B, S]);
      store.setSelectSeveral(!withKey);
      for (const [u, v] of presses) {
        down(u, v, { ctrlKey: withKey });
        move(u + 2, v + 2);
        gestures.onPointerUp();
      }
      // A was added and taken away through its handle, S taken away, M added
      expect(store.selectedObjects).toEqual([B, M]);
    }
    expect(store.scene).toBe(scene);
    expect(hasPanned()).toBe(false);
  });

  it('counts only a click on a zone, and pans when the drag starts there', () => {
    const { store, gestures, down, move, hasPanned } = setUp();
    store.setSelectedObjects([A, Z]);
    down(8, 0);
    move(8.06, 0);
    expect(hasPanned(), '3 px').toBe(false);
    move(9, 0);
    gestures.onPointerUp();
    expect(hasPanned()).toBe(true);
    expect(store.selectedObjects).toEqual([A, Z]);

    down(8, 0, { ctrlKey: true });
    move(9, 0);
    gestures.onPointerUp();
    expect(store.selectedObjects).toEqual([A, Z]);
    expect(store.canUndo).toBe(false);

    const other = setUp();
    other.store.setSelectedObjects([A, B]);
    other.click(8, 0);
    expect(other.store.selectedObjects).toEqual([Z]);
  });

  it('keeps the selection when the view is panned from a zone, with one object too', () => {
    const { store, gestures, down, move, hasPanned } = setUp();
    store.setSelection(A);
    down(8, 0);
    move(9, 0);
    gestures.onPointerUp();
    expect(hasPanned()).toBe(true);
    expect(store.selectedObjects).toEqual([A]);
    const other = setUp();
    other.click(8, 0);
    expect(other.store.selectedObjects).toEqual([Z]);
  });

  it('does not take an interrupted press for a click', () => {
    const { store, gestures, down } = setUp();
    store.setSelectedObjects([A, B]);
    down(1, 3);
    gestures.onPointerCancel();
    expect(store.selectedObjects).toEqual([A, B]);
  });
});

describe('dragging several objects', () => {
  it('stops when a key makes copies during the drag', () => {
    const { store, gestures, down, move } = setUp();
    store.setSelectedObjects([A, M]);
    down(1, 3);
    move(2, 3);
    store.editSelection((scene, refs) => duplicateObjects(scene, refs));
    const places = placesOf(store);
    move(3, 3);
    move(4, 3);
    gestures.onPointerUp();
    expect(placesOf(store)).toEqual(places);
  });

  it('moves all of them from 4 px on, and snaps the one under the pointer', () => {
    const { store, gestures, down, move } = setUp();
    store.setSelectedObjects([B, A, M, Z]);
    down(1.03, 5);
    move(1.09, 5);
    expect(store.canUndo, '3 px').toBe(false);
    move(2.04, 4);
    // B goes from x 1.03 to 2.05: the others by 1.02 too
    expect(placesOf(store)).toEqual([
      [2.02, 2, 2],
      [2.05, 4, 2],
      [1, -3, 0.35],
      [10.02, -6, 1.6],
    ]);
    expect(store.scene.surfaces[0]).toMatchObject({ yCenter: -1 });
    move(1.09, 5);
    expect(placesOf(store)[1], 'back within 4 px is still a drag').toEqual([1.1, 5, 2]);
    gestures.onPointerUp();
    expect(store.selectedObjects).toEqual([B, A, M, Z]);
    store.undo();
    expect(store.canUndo, 'one step').toBe(false);
  });

  it('stops for all at the floor, and comes back with the pointer', () => {
    const { store, down, move } = setUp(undefined, 'section');
    store.setSelectedObjects([A, S]);
    down(1, 2);
    move(1, 0);
    expect(placesOf(store).map(([, , z]) => z)).toEqual([1.7, 2, 0.05, 1.6]);
    move(1, 3);
    expect(placesOf(store).map(([, , z]) => z)).toEqual([3, 2, 1.35, 1.6]);
  });

  it('selects one of them alone with a click, or another object with a press', () => {
    const { store, click, down, move } = setUp();
    store.setSelectedObjects([A, B, M]);
    click(1, 3);
    expect(store.selectedObjects).toEqual([A]);

    store.setSelectedObjects([A, B]);
    down(9, -5);
    move(10, -5);
    expect(store.selectedObjects).toEqual([M]);
    expect(placesOf(store)[3]).toEqual([10, -5, 1.6]);
    expect(placesOf(store)[0]).toEqual([1, 3, 2]);
  });

  it('aims one source alone, even when several are selected', () => {
    const { store, down, move } = setUp();
    const { position, orientation } = store.scene.pointSources[0];
    const handle = getAimHandleWorldPoint('plan', position, orientation);
    store.setSelectedObjects([A, B]);
    down(handle.u, handle.v);
    move(1, 6);
    expect(store.selectedObjects).toEqual([A]);
    expect(store.scene.pointSources.map((ps) => ps.orientation.azimuthDeg)).toEqual([90, 0]);
  });

  it('changes the scene once for each move of 20 objects', () => {
    const scene = createScene();
    const [source] = scene.pointSources;
    const pointSources = Array.from({ length: 20 }, (_, i) => ({
      ...source,
      id: `ps${i}`,
      position: { x: 1 + 0.4 * i, y: -7, z: 2 },
      orientation: { azimuthDeg: -90, tiltDeg: 0, rollDeg: 0 },
    }));
    const { store, down, move } = setUp({ ...scene, pointSources });
    store.setSelectedObjects(pointSources.map(({ id }) => ({ kind: 'point-source', id })));
    down(1, -7);
    const seen = vi.fn();
    store.subscribe(seen);
    for (let i = 1; i <= 10; i++) move(1 + i, -7);
    expect(seen.mock.calls).toEqual(Array(10).fill(['scene', true]));
    expect(placesOf(store)[19][0]).toBeCloseTo(18.6, 6);
  });
});

describe('highlighting several objects', () => {
  /** The styles set on the canvas while it draws, which tell a selected object from another. */
  function stylesOf(
    selected: SceneObjectRef | null,
    selectedObjects?: readonly SceneObjectRef[],
  ): string {
    const styles: string[] = [];
    const ctx = new Proxy(
      { measureText: () => ({ width: 50 }) },
      {
        get: (target, key) => Reflect.get(target, key) ?? (() => undefined),
        set: (_target, key, value) => styles.push(`${String(key)}=${value}`) > 0,
      },
    ) as unknown as CanvasRenderingContext2D;
    const store = new ProjectStore(createScene());
    paintViewportCadOverlay(ctx, {
      mode: 'plan',
      scene: store.scene,
      speakerMap: store.getSpeakerMap(),
      selected,
      selectedObjects,
      virtualMicResponses: [],
      camera: CAMERA,
      cssWidth: WIDTH,
      cssHeight: HEIGHT,
      ruler: null,
    });
    return styles.join('\n');
  }

  it('draws each selected object as it draws a single one', () => {
    const none = stylesOf(null);
    const all = [A, B, S, M, Z];
    for (const ref of all) {
      expect(stylesOf(ref), ref.id).not.toBe(none);
      expect(stylesOf(null, [ref]), ref.id).toBe(stylesOf(ref));
      expect(stylesOf(ref, all), ref.id).toBe(stylesOf(null, all));
      expect(
        stylesOf(
          null,
          all.filter((other) => other !== ref),
        ),
        `${ref.id} left out`,
      ).not.toBe(stylesOf(null, all));
    }
  });
});
