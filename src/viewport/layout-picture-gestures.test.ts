// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LayoutImage } from '../model/layout-images.js';
import { createLayoutPicture, type LayoutPicture } from '../model/layout-pictures.js';
import { ProjectStore } from '../model/project-store.js';
import { ScalePicker } from './scale-picker.js';
import { worldToScreen, type ViewportCamera2D } from './viewport-coords.js';
import { ViewportGestureController } from './viewport-interaction.js';

const [WIDTH, HEIGHT] = [800, 600];
const CAMERA: ViewportCamera2D = { centerX: 7.5, centerV: 0, pixelsPerMeter: 20 };

/** The club demo with a picture of 40 × 20 m around X 7.5, Y 0. */
function setUp(patch: Partial<LayoutPicture> = {}) {
  const store = new ProjectStore();
  const image: LayoutImage = {
    id: `img-${'b2'.repeat(16)}`,
    mimeType: 'image/jpeg',
    widthPx: 4000,
    heightPx: 2000,
    bytes: new Uint8Array(),
  };
  const picture = createLayoutPicture('a.jpg', image, store.scene, 'plan');
  store.setLayoutPicture('plan', {
    ...picture,
    anchorWorldM: { u: 7.5, v: 0 },
    metersPerPixel: 0.01,
    ...patch,
  });
  let camera = CAMERA;
  const gestures = new ViewportGestureController(
    'plan',
    store,
    (next) => (camera = next),
    () => undefined,
  );
  const at = (u: number, v: number) => worldToScreen(CAMERA, WIDTH, HEIGHT, u, v);
  const down = (u: number, v: number, ev: Partial<PointerEvent> = {}): void => {
    const { px, py } = at(u, v);
    gestures.onPointerDown({ button: 0, ...ev } as PointerEvent, CAMERA, WIDTH, HEIGHT, px, py);
  };
  const move = (u: number, v: number): void => {
    const { px, py } = at(u, v);
    gestures.onPointerMove(CAMERA, WIDTH, HEIGHT, px, py);
  };
  const place = () => store.scene.layoutPictures?.plan?.anchorWorldM;
  return { store, gestures, down, move, place, hasPanned: () => camera !== CAMERA };
}

/** On the picture of `setUp`, away from every object and zone of the demo. */
const FREE = [-10, 8] as const;

afterEach(() => void vi.restoreAllMocks());

describe('dragging a layout picture', () => {
  it('moves it by steps of 5 cm, in one undo step even when the pointer rests', () => {
    const { store, gestures, down, move, place } = setUp();
    const now = vi.spyOn(performance, 'now');
    now.mockReturnValue(1000);
    down(...FREE);
    move(FREE[0] + 1, FREE[1]);
    now.mockReturnValue(9000);
    move(FREE[0] + 2.02, FREE[1] - 1.01);
    gestures.onPointerUp();
    expect(place()?.u).toBeCloseTo(9.5, 9);
    expect(place()?.v).toBeCloseTo(-1, 9);
    down(...FREE);
    move(FREE[0] + 1, FREE[1]);
    gestures.onPointerUp();
    store.undo();
    expect(place()?.u).toBeCloseTo(9.5, 9);
    store.undo();
    expect(place()).toEqual({ u: 7.5, v: 0 });
  });

  it.each([
    ['hidden', { visible: false }],
    ['locked', { locked: true }],
    ['elsewhere', { anchorWorldM: { u: 200, v: 0 } }],
  ])('moves the view when the picture is %s', (_name, patch) => {
    const { down, move, place, hasPanned } = setUp(patch);
    const before = place();
    down(...FREE);
    move(FREE[0] + 2, FREE[1]);
    expect(place()).toEqual(before);
    expect(hasPanned()).toBe(true);
  });

  it('moves the view when the picture is not selected, and with Alt', () => {
    const { store, gestures, down, move, place, hasPanned } = setUp();
    down(...FREE, { altKey: true });
    move(FREE[0] + 2, FREE[1]);
    gestures.onPointerUp();
    expect(hasPanned()).toBe(true);
    store.setSelection(null);
    down(...FREE);
    move(FREE[0] + 2, FREE[1]);
    expect(place()).toEqual({ u: 7.5, v: 0 });
  });

  it('comes after a loudspeaker and before a zone, that a click still selects', () => {
    const { store, gestures, down, move, place } = setUp();
    const zone = store.scene.surfaces.find(({ role }) => role === 'audience')!;
    // Off the middle, where microphones stand
    const inZone = [zone.xEnd - 0.3, zone.yCenter + 0.35 * zone.widthEnd] as const;
    down(...inZone);
    move(inZone[0] + 1, inZone[1]);
    gestures.onPointerUp();
    expect(place()?.u).toBeCloseTo(8.5, 9);
    down(...inZone);
    gestures.onPointerUp();
    expect(store.selectedEntity).toEqual({ kind: 'surface', id: zone.id });

    store.setSelection({ kind: 'layout-picture', id: 'plan' });
    const { id, position } = store.scene.pointSources[0];
    down(position.x, position.y);
    move(position.x + 1, position.y);
    expect(place()?.u).toBeCloseTo(8.5, 9);
    expect(store.selectedEntity).toEqual({ kind: 'point-source', id });
  });

  it('stops when a key takes the picture away during the drag', () => {
    const { store, down, move } = setUp();
    down(...FREE);
    move(FREE[0] + 1, FREE[1]);
    store.setLayoutPicture('plan', null);
    move(FREE[0] + 2, FREE[1]);
    expect(store.scene.layoutPictures).toBeUndefined();
  });
});

describe('ScalePicker', () => {
  function setUpPicker() {
    const picked: number[][] = [];
    const pans: ViewportCamera2D[] = [];
    const picker = new ScalePicker(
      (camera) => pans.push(camera),
      (...point) => picked.push(point),
    );
    const press = (pointerType: string, distance: number, altKey = false): void => {
      picker.onPointerDown({ button: 0, altKey, pointerType }, 100, 100);
      picker.onPointerMove(CAMERA, 100 + distance, 100);
      picker.onPointerUp();
    };
    return { picker, picked, pans, press };
  }

  it('takes a press that hardly moves for a click, with more tolerance for a finger', () => {
    const { picked, pans, press } = setUpPicker();
    press('mouse', 3);
    press('touch', 8);
    expect(picked).toEqual([
      [100, 100],
      [100, 100],
    ]);
    expect(pans).toHaveLength(0);
    press('mouse', 8);
    press('touch', 12);
    press('mouse', 1, true);
    expect(picked).toHaveLength(2);
    expect(pans).toHaveLength(3);
  });

  it('forgets a press that is cancelled', () => {
    const { picker, picked } = setUpPicker();
    picker.onPointerDown({ button: 0, altKey: false, pointerType: 'touch' }, 1, 1);
    picker.cancel();
    picker.onPointerUp();
    expect(picked).toHaveLength(0);
  });
});
