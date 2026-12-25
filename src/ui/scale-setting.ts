// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** `Set scale` of a layout picture, from the button to `Apply`: what is chosen so far. No DOM. */

import {
  calibrateLayoutPicture,
  MAX_CALIBRATION_M,
  MIN_CALIBRATION_M,
  MIN_CALIBRATION_PX,
  resolveLayoutPicture,
  type LayoutPicture,
  type LayoutPictureView,
  type LayoutPixel,
} from '../model/layout-pictures.js';
import type { ProjectStore } from '../model/project-store.js';
import type { ProjectScene } from '../model/project-types.js';
import type { ViewportLayoutMode } from '../model/url-state.js';

/** Kept by the application: it outlives the inspector and the view (L06). */
export interface ScaleSetting {
  readonly view: LayoutPictureView;
  readonly imageId: string;
  readonly a: LayoutPixel | null;
  readonly b: LayoutPixel | null;
  /** Null until a number is typed. */
  readonly distanceM: number | null;
  /** The layout to go back to when it is cancelled. */
  readonly layoutBefore: ViewportLayoutMode;
}

/** Whether `layout` shows `view`. */
export function showsView(layout: ViewportLayoutMode, view: LayoutPictureView): boolean {
  return layout === 'split' || layout === view;
}

/** The start for the picture of `view`. Null when it is locked, or its image is missing. */
export function startScaleSetting(
  store: ProjectStore,
  view: LayoutPictureView,
  layoutBefore: ViewportLayoutMode,
): ScaleSetting | null {
  const picture = resolveLayoutPicture(store.scene, view);
  if (!picture || picture.locked || !store.getLayoutImage(picture.imageId)) return null;
  const { imageId } = picture;
  return { view, imageId, a: null, b: null, distanceM: null, layoutBefore };
}

/** False once the picture is gone, locked or no longer selected, or its view is hidden. */
export function canGoOn(
  { view, imageId }: ScaleSetting,
  { scene, selectedEntity }: Pick<ProjectStore, 'scene' | 'selectedEntity'>,
  layout: ViewportLayoutMode,
): boolean {
  const picture = resolveLayoutPicture(scene, view);
  return (
    picture?.imageId === imageId &&
    !picture.locked &&
    selectedEntity?.kind === 'layout-picture' &&
    selectedEntity.id === view &&
    showsView(layout, view)
  );
}

/** A, then B. Afterwards the nearer point moves, B when it cannot be told. */
export function pickScalePoint(setting: ScaleSetting, pixel: LayoutPixel): ScaleSetting {
  const { a, b } = setting;
  if (!a) return { ...setting, a: pixel };
  if (!b) return { ...setting, b: pixel };
  const distanceTo = ({ x, y }: LayoutPixel) => Math.hypot(pixel.x - x, pixel.y - y);
  return distanceTo(a) < distanceTo(b) ? { ...setting, a: pixel } : { ...setting, b: pixel };
}

/** The picture at its new scale. Null while something is missing or out of the limits. */
export function scaledPicture(
  scene: ProjectScene,
  { view, a, b, distanceM }: ScaleSetting,
): LayoutPicture | null {
  const picture = resolveLayoutPicture(scene, view);
  if (!picture || !a || !b || distanceM === null) return null;
  return calibrateLayoutPicture(picture, a, b, distanceM);
}

/** Why the scale cannot be applied, once the user has done what was asked. */
export function describeScaleObstacle({ a, b, distanceM }: ScaleSetting): string | null {
  if (a && b && Math.hypot(b.x - a.x, b.y - a.y) < MIN_CALIBRATION_PX) {
    return 'A and B are too close together. Click again to move one of them.';
  }
  if (distanceM !== null && !(distanceM >= MIN_CALIBRATION_M && distanceM <= MAX_CALIBRATION_M)) {
    return `The distance must be between ${MIN_CALIBRATION_M} and ${MAX_CALIBRATION_M} m.`;
  }
  return null;
}
