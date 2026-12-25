// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import type { LayoutImage } from '../model/layout-images.js';
import { createLayoutPicture } from '../model/layout-pictures.js';
import { ProjectStore } from '../model/project-store.js';
import {
  canGoOn,
  describeScaleObstacle,
  pickScalePoint,
  scaledPicture,
  startScaleSetting,
  type ScaleSetting,
} from './scale-setting.js';

/** The model never looks at the bytes. */
const image: LayoutImage = {
  id: `img-${'c3'.repeat(16)}`,
  mimeType: 'image/jpeg',
  widthPx: 2000,
  heightPx: 1000,
  bytes: new Uint8Array(),
};

function setUp() {
  const store = new ProjectStore();
  store.addLayoutImage(image);
  store.setLayoutPicture('plan', createLayoutPicture('a.jpg', image, store.scene, 'plan'));
  return { store, setting: startScaleSetting(store, 'plan', 'split') as ScaleSetting };
}

describe('setting the scale of a layout picture', () => {
  it('takes A, then B, then moves the nearer one', () => {
    const { store, setting } = setUp();
    const a = pickScalePoint(setting, { x: 500, y: 500 });
    const both = pickScalePoint(a, { x: 1400, y: 500 });
    expect(scaledPicture(store.scene, { ...both, distanceM: null })).toBeNull();
    const moved = pickScalePoint(both, { x: 1500, y: 500 });
    expect([moved.a?.x, moved.b?.x]).toEqual([500, 1500]);
    expect(pickScalePoint(moved, { x: 480, y: 500 }).a?.x).toBe(480);
    const scaled = scaledPicture(store.scene, { ...moved, distanceM: 20 });
    expect(scaled?.metersPerPixel).toBeCloseTo(0.02, 9);
    expect(scaled?.anchorWorldM.u).toBeCloseTo(1.25, 9);
  });

  it('gets out of two points at the same place: the next click moves B', () => {
    const { setting } = setUp();
    const point = { x: 500, y: 500 };
    const same = pickScalePoint(pickScalePoint(setting, point), point);
    expect(describeScaleObstacle(same)).toContain('too close');
    expect(pickScalePoint(same, { x: 900, y: 500 })).toMatchObject({ a: point, b: { x: 900 } });
  });

  it('names a distance out of the limits', () => {
    const { store, setting } = setUp();
    const both = { ...setting, a: { x: 0, y: 0 }, b: { x: 9, y: 0 } };
    expect(scaledPicture(store.scene, { ...both, distanceM: 5 })).toBeNull();
    for (const distanceM of [0.09, 10_001, -3]) {
      const far = { ...both, b: { x: 100, y: 0 }, distanceM };
      expect(scaledPicture(store.scene, far)).toBeNull();
      expect(describeScaleObstacle(far)).toBe('The distance must be between 0.1 and 10000 m.');
    }
    expect(describeScaleObstacle({ ...both, b: null, distanceM: 5 })).toBeNull();
  });

  it('ends with the picture, its selection, its lock or its view', () => {
    const { store, setting } = setUp();
    expect(canGoOn(setting, store, 'split')).toBe(true);
    expect(canGoOn(setting, store, 'section')).toBe(false);
    store.updateLayoutPicture('plan', { locked: true });
    expect(canGoOn(setting, store, 'split')).toBe(false);
    expect(startScaleSetting(store, 'plan', 'split')).toBeNull();
    store.undo();
    expect(canGoOn(setting, store, 'split')).toBe(true);
    store.setSelection({ kind: 'environment' });
    expect(canGoOn(setting, store, 'split')).toBe(false);
  });

  it('does not start without the image', () => {
    const { store } = setUp();
    store.updateLayoutPicture('plan', { imageId: `img-${'d4'.repeat(16)}` });
    expect(startScaleSetting(store, 'plan', 'split')).toBeNull();
  });
});
