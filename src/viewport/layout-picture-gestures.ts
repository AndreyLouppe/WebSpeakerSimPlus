// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * The drag of the selected layout picture. Loudspeakers, microphones and handles come before it, zones
 * after: a drag that starts in a zone moves the picture, a click there still selects the zone.
 */

import {
  isOnLayoutPicture,
  resolveLayoutPicture,
  type LayoutPicture,
  type LayoutPictureView,
} from '../model/layout-pictures.js';
import type { ProjectStore } from '../model/project-store.js';
import type { WorldPoint2D } from './viewport-coords.js';
import type { HitTarget } from './viewport-interaction.js';

/** A press that stays closer than this is a click. */
const CLICK_RADIUS_PX = 4;
const SNAP_M = 0.05;

/** A press on the picture, which becomes a drag once the pointer is far enough. */
export interface PicturePress {
  readonly view: LayoutPictureView;
  readonly imageId: string;
  /** The zone under the pointer, that a click selects. */
  readonly zoneId: string | null;
  readonly startPx: number;
  readonly startPy: number;
  /** From the pointer to point A, in metres. */
  readonly offset: WorldPoint2D;
  isDrag: boolean;
}

/** The picture of the view when a drag can move it: selected, visible and not locked. */
export function draggablePicture(
  store: ProjectStore,
  view: LayoutPictureView,
): LayoutPicture | null {
  const { selectedEntity } = store;
  if (selectedEntity?.kind !== 'layout-picture' || selectedEntity.id !== view) return null;
  const picture = resolveLayoutPicture(store.scene, view);
  return picture?.visible && !picture.locked ? picture : null;
}

/** The press to follow, or null when it is not for the picture. `hit` is what else is there. */
export function pressOnPicture(
  store: ProjectStore,
  view: LayoutPictureView,
  hit: HitTarget | null,
  ev: Pick<PointerEvent, 'button' | 'ctrlKey' | 'metaKey'>,
  pointer: { readonly px: number; readonly py: number; readonly world: WorldPoint2D },
): PicturePress | null {
  if (ev.button !== 0 || ev.ctrlKey || ev.metaKey) return null;
  if (hit && hit.kind !== 'surface') return null;
  const picture = draggablePicture(store, view);
  if (!picture || !isOnLayoutPicture(picture, pointer.world)) return null;
  const { anchorWorldM, imageId } = picture;
  return {
    view,
    imageId,
    zoneId: hit?.id ?? null,
    startPx: pointer.px,
    startPy: pointer.py,
    offset: { u: anchorWorldM.u - pointer.world.u, v: anchorWorldM.v - pointer.world.v },
    isDrag: false,
  };
}

/** Moves point A, which snaps to 5 cm. */
export function dragPicture(
  store: ProjectStore,
  press: PicturePress,
  px: number,
  py: number,
  world: WorldPoint2D,
): void {
  press.isDrag ||= Math.hypot(px - press.startPx, py - press.startPy) >= CLICK_RADIUS_PX;
  if (!press.isDrag) return;
  // A key can lock, deselect or replace the picture during the drag
  const picture = draggablePicture(store, press.view);
  if (picture?.imageId !== press.imageId) return;
  const anchorWorldM = { u: snap(world.u + press.offset.u), v: snap(world.v + press.offset.v) };
  const { u, v } = picture.anchorWorldM;
  if (anchorWorldM.u === u && anchorWorldM.v === v) return;
  store.updateLayoutPicture(press.view, { anchorWorldM }, `drag-lp-${press.view}`);
}

/** A click selects the zone under the pointer, as it does without a picture. */
export function finishPicturePress(store: ProjectStore, { isDrag, zoneId }: PicturePress): void {
  if (!isDrag && zoneId) store.setSelection({ kind: 'surface', id: zoneId });
}

function snap(value: number): number {
  return Math.round(value / SNAP_M) * SNAP_M;
}
