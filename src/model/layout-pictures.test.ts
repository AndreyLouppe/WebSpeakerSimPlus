// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { getDemoPresetById } from '../library/demo-presets.js';
import { layoutPictureMatrix } from '../viewport/layout-picture-painter.js';
import { worldToScreen } from '../viewport/viewport-coords.js';
import type { LayoutImage } from './layout-images.js';
import {
  calibrateLayoutPicture,
  createLayoutPicture,
  fitLayoutImageSize,
  layoutImageIdsInUse,
  isOnLayoutPicture,
  layoutPictureBounds,
  layoutPixelToWorld,
  resolveLayoutPicture,
  turnLayoutPicture,
  visibleLayoutPicture,
  worldToLayoutPixel,
  type LayoutPicture,
} from './layout-pictures.js';
import { ProjectStore } from './project-store.js';
import type { ProjectScene } from './project-types.js';

const club = (): ProjectScene => getDemoPresetById('club-cardioid-pa').createScene();
const image = (widthPx: number, heightPx: number): LayoutImage => ({
  id: `img-${'a1'.repeat(16)}`,
  mimeType: 'image/jpeg',
  widthPx,
  heightPx,
  bytes: new Uint8Array(),
});
const picture = (view: 'plan' | 'section' = 'plan'): LayoutPicture =>
  createLayoutPicture('site.jpg', image(1000, 500), club(), view);
const withPlan = (plan: unknown): ProjectScene =>
  ({ ...club(), layoutPictures: { plan } }) as unknown as ProjectScene;

it('knows what is on a turned picture, and the box around it', () => {
  const turned = {
    ...picture(),
    anchorWorldM: { u: 0, v: 0 },
    metersPerPixel: 0.1,
    rotationDeg: 90,
  };
  const { uMin, uMax, vMin, vMax } = layoutPictureBounds(turned);
  [uMin + 25, uMax - 25, vMin + 50, vMax - 50].forEach((rest) => expect(rest).toBeCloseTo(0, 9));
  expect(isOnLayoutPicture(turned, { u: 0, v: 49 })).toBe(true);
  expect(isOnLayoutPicture(turned, { u: 49, v: 0 })).toBe(false);
});

describe('scale and place of a layout picture', () => {
  const calibrated = calibrateLayoutPicture(
    picture(),
    { x: 100, y: 400 },
    { x: 400, y: 400 },
    60,
  ) as LayoutPicture;
  const placed = { ...calibrated, anchorWorldM: { u: 0, v: -10 } };

  it.each([
    [0, 0, 0, -20, 70],
    [0, 1000, 500, 180, -30],
    [90, 0, 0, -80, -30],
    [90, 400, 400, 0, 50],
    [30, 0, 0, -57.3205, 49.282],
    [30, 400, 400, 51.9615, 20],
  ])('at %d°, pixel (%d, %d) is at (%d, %d)', (rotationDeg, x, y, u, v) => {
    expect(calibrated.metersPerPixel).toBeCloseTo(0.2, 9);
    const rotated = { ...placed, rotationDeg };
    const world = layoutPixelToWorld(rotated, { x, y });
    expect(Math.abs(world.u - u)).toBeLessThan(1e-4);
    expect(Math.abs(world.v - v)).toBeLessThan(1e-4);
    const back = worldToLayoutPixel(rotated, world);
    expect(Math.hypot(back.x - x, back.y - y)).toBeLessThan(1e-6);

    const camera = { centerX: 3, centerV: -4, pixelsPerMeter: 7 };
    const [a, b, c, d, e, f] = layoutPictureMatrix(rotated, camera, 800, 300);
    const screen = worldToScreen(camera, 800, 300, world.u, world.v);
    expect(a * x + c * y + e).toBeCloseTo(screen.px, 6);
    expect(b * x + d * y + f).toBeCloseTo(screen.py, 6);
  });

  it('puts a new picture whole in the middle of the venue, and keeps A in place', () => {
    const created = createLayoutPicture('a.png', image(2000, 1000), club(), 'plan');
    expect(created.metersPerPixel).toBeCloseTo(0.0125, 9);
    expect(created.anchorPx).toEqual({ x: 1000, y: 500 });
    expect(created.anchorWorldM).toEqual({ u: 7.5, v: 0 });
    const scaled = calibrateLayoutPicture(created, { x: 500, y: 500 }, { x: 1500, y: 500 }, 20);
    expect(scaled?.metersPerPixel).toBeCloseTo(0.02, 9);
    expect(scaled?.anchorWorldM.u).toBeCloseTo(1.25, 9);
    expect(scaled?.anchorWorldM.v).toBeCloseTo(0, 9);

    const { zMin, zMax } = club().sectionBounds;
    expect(picture('section').anchorWorldM.v).toBeCloseTo((zMin + zMax) / 2, 9);
  });

  it('refuses points that are too close and distances out of the limits', () => {
    const scale = (bx: number, distanceM: number) =>
      calibrateLayoutPicture(picture(), { x: 0, y: 0 }, { x: bx, y: 0 }, distanceM);
    expect([scale(10, 0.1), scale(10, 10_000)]).not.toContain(null);
    for (const [bx, distanceM] of [
      [9.99, 5],
      [100, 0.09],
      [100, 10_001],
      [100, Number.NaN],
      [Number.NaN, 5],
      [Number.POSITIVE_INFINITY, 5],
    ]) {
      expect(scale(bx, distanceM)).toBeNull();
    }
  });

  it('limits the size of a stored image', () => {
    const size = (w: number, h: number) => Object.values(fitLayoutImageSize(w, h));
    expect(size(8064, 6048)).toEqual([4096, 3072]);
    expect(size(4032, 3024)).toEqual([4032, 3024]);
    expect(size(6000, 4000)).toEqual([4096, 2731]);
    expect(size(3, 90_000)).toEqual([1, 4096]);
  });
});

describe('resolveLayoutPicture', () => {
  it('returns a good picture as it is, and null without one', () => {
    expect(resolveLayoutPicture(withPlan(picture()), 'plan')).toEqual(picture());
    expect(resolveLayoutPicture(withPlan(picture()), 'section')).toBeNull();
    expect(resolveLayoutPicture(club(), 'plan')).toBeNull();
  });

  it('never throws on damaged data', () => {
    const junk = [undefined, null, 0, -1, 1.5, Number.NaN, 1e300, '', 'x', true, [], {}, [1]];
    for (const value of junk) {
      const broken = { ...club(), layoutPictures: value } as unknown as ProjectScene;
      expect(resolveLayoutPicture(broken, 'plan')).toBeNull();
      expect(resolveLayoutPicture(withPlan(value), 'plan')).toBeNull();
      for (const key of Object.keys(picture())) {
        const result = resolveLayoutPicture(withPlan({ ...picture(), [key]: value }), 'plan');
        const isNeeded = ['imageId', 'widthPx', 'heightPx', 'anchorPx', 'anchorWorldM'];
        if (isNeeded.includes(key)) expect(result, `${key} ${String(value)}`).toBeNull();
        if (result) {
          expect(result.opacity >= 0 && result.opacity <= 1).toBe(true);
          expect(result.mapOpacity >= 0 && result.mapOpacity <= 1).toBe(true);
          expect(Math.abs(result.rotationDeg)).toBeLessThanOrEqual(180);
          expect(result.metersPerPixel).toBeGreaterThan(0);
        }
      }
    }
  });

  it('gives bad optional values their default and limits opacities', () => {
    const { name, rotationDeg, opacity, mapOpacity, visible, locked, ...needed } = picture();
    const defaults = { rotationDeg, opacity, mapOpacity, visible, locked };
    expect(name).toBe('site.jpg');
    expect(defaults).toEqual({
      rotationDeg: 0,
      opacity: 0.5,
      mapOpacity: 0.6,
      visible: true,
      locked: false,
    });
    expect(resolveLayoutPicture(withPlan(needed), 'plan')).toEqual({
      ...needed,
      ...defaults,
      name: 'Picture',
    });
    const odd = { ...needed, opacity: 7, mapOpacity: -1, rotationDeg: 270 };
    expect(resolveLayoutPicture(withPlan(odd), 'plan')).toMatchObject({
      opacity: 1,
      mapOpacity: 0,
      rotationDeg: -90,
    });
  });
});

describe('layout pictures in the store', () => {
  it('adds, changes and removes a picture, one undo step each', () => {
    const store = new ProjectStore(club());
    const before = store.scene;
    const entity = { kind: 'layout-picture', id: 'plan' } as const;
    store.setLayoutPicture('plan', picture());
    expect(store.selectedEntity).toEqual(entity);
    expect(store.selectedObjects).toEqual([]);

    store.updateLayoutPicture('plan', { opacity: 0.2 }, 'lp-opacity');
    store.updateLayoutPicture('plan', { opacity: 0.3, visible: false }, 'lp-opacity');
    expect(visibleLayoutPicture(store.scene, 'plan')).toBeNull();
    expect(layoutImageIdsInUse(store.scene)).toEqual([picture().imageId]);

    store.setLayoutPicture('plan', null);
    expect(store.selectedEntity).toBeNull();
    expect(JSON.stringify(store.scene)).toBe(JSON.stringify(before));
    expect(store.scene).not.toHaveProperty('layoutPictures');

    store.undo();
    expect(resolveLayoutPicture(store.scene, 'plan')?.opacity).toBe(0.3);
    expect(store.selectedEntity).toEqual(entity);
    store.undo();
    expect(resolveLayoutPicture(store.scene, 'plan')).toEqual(picture());
    store.undo();
    expect(store.scene).toBe(before);
  });

  it('keeps the picture of the other view, and does nothing without a picture', () => {
    const store = new ProjectStore(club());
    store.setLayoutPicture('plan', null);
    store.updateLayoutPicture('section', { opacity: 1 });
    expect(store.canUndo).toBe(false);
    store.setLayoutPicture('plan', picture());
    store.setLayoutPicture('section', picture('section'));
    store.setLayoutPicture('plan', null);
    expect(store.scene.layoutPictures).toEqual({ section: picture('section') });
  });

  it('takes no part in what is done to several objects', () => {
    const store = new ProjectStore(club());
    store.setLayoutPicture('plan', picture());
    const { scene } = store;
    store.copySelection();
    expect(store.canPaste).toBe(false);
    expect(store.editSelection((s, refs) => (refs.length > 0 ? { ...s, name: 'x' } : null))).toBe(
      false,
    );
    expect(store.scene).toBe(scene);
    store.toggleSelectedObject({ kind: 'point-source', id: scene.pointSources[0].id });
    expect(store.selectedObjects).toHaveLength(1);
  });
});

describe('turnLayoutPicture', () => {
  it('keeps one point of the venue on its pixel', () => {
    const start = { ...picture(), rotationDeg: 20 };
    const pivot = { u: 3, v: -2 };
    const pixel = worldToLayoutPixel(start, pivot);
    const turned = turnLayoutPicture(start, -145, pivot);
    expect(turned.rotationDeg).toBe(-145);
    const place = layoutPixelToWorld(turned, pixel);
    expect(place.u).toBeCloseTo(3, 9);
    expect(place.v).toBeCloseTo(-2, 9);
  });
});
