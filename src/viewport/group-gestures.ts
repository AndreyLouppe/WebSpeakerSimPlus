// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * What a press does when several objects are, or are being, selected: Ctrl or Cmd, `Select several`,
 * and the drag of a whole group. The gesture controller handles a single object itself.
 */

import { moveObjects, type SceneObjectRef } from '../model/group-edit.js';
import { readLineArrays } from '../model/line-arrays.js';
import { isSameEntity } from '../model/object-selection.js';
import type { ProjectStore } from '../model/project-store.js';
import type { ProjectScene } from '../model/project-types.js';
import { moveInView, placeInView, resolveSectionPlane } from '../model/section-plane.js';
import type { Vec3 } from '../physics/transform3d.js';
import type { ViewportMode } from './canvas-cad-painter.js';
import type { WorldPoint2D } from './viewport-coords.js';
import type { HitTarget } from './viewport-interaction.js';

/** A press that stays closer than this is a click. */
const CLICK_RADIUS_PX = 4;
const SNAP_M = 0.05;

/** A press that ends as a click, or becomes a drag once the pointer is far enough. */
export interface PendingPress {
  readonly ref: SceneObjectRef;
  /** From a zone, a drag moves the view and selects nothing. */
  readonly drag: 'group' | 'pan';
  readonly startPx: number;
  readonly startPy: number;
  /** From the pointer to the object, in metres. */
  readonly offset: WorldPoint2D;
  readonly isAdding: boolean;
  isDrag: boolean;
}

/** The object under the pointer, whose aim handle counts too. Null for the section and the handles of a zone. */
function objectOf(hit: HitTarget): SceneObjectRef | null {
  if (hit.kind === 'slice-line' || hit.kind === 'slice-handle' || hit.kind === 'zone-handle') {
    return null;
  }
  if (hit.kind === 'line-array-handle') return { kind: 'line-array', id: hit.id };
  return hit.kind === 'aim-handle' ? { kind: 'point-source', id: hit.sourceId } : hit;
}

function referencePoint(scene: ProjectScene, { kind, id }: SceneObjectRef): Vec3 | undefined {
  switch (kind) {
    case 'point-source':
      return scene.pointSources.find((ps) => ps.id === id)?.position;
    case 'sub-array':
      return scene.subArrays.find((sa) => sa.id === id)?.origin;
    case 'line-array':
      return readLineArrays(scene).find((la) => la.id === id)?.position;
    case 'virtual-mic':
      return scene.virtualMics.find((mic) => mic.id === id)?.position;
    case 'surface':
      return undefined;
  }
}

/**
 * Handles a press on an object when it concerns a group. Returns the press to follow, `'done'` when
 * nothing is left to do, or null when the press concerns one object alone.
 */
export function pressInGroup(
  store: ProjectStore,
  mode: ViewportMode,
  hit: HitTarget,
  ev: Pick<PointerEvent, 'ctrlKey' | 'metaKey'>,
  pointer: { readonly px: number; readonly py: number; readonly world: WorldPoint2D },
): PendingPress | 'done' | null {
  const ref = objectOf(hit);
  if (!ref) return null;
  const isAdding = ev.ctrlKey || ev.metaKey || store.selectSeveral;
  const selected = store.selectedObjects;
  const press = { ref, startPx: pointer.px, startPy: pointer.py, isAdding, isDrag: false };

  if (ref.kind === 'surface') {
    return { ...press, drag: 'pan', offset: { u: 0, v: 0 } };
  }
  if (isAdding) {
    store.toggleSelectedObject(ref);
    return 'done';
  }
  const isInGroup = selected.length > 1 && selected.some((other) => isSameEntity(other, ref));
  const at = referencePoint(store.scene, ref);
  const isHandle = hit.kind === 'aim-handle' || hit.kind === 'line-array-handle';
  if (!isInGroup || !at || isHandle) return null;
  const shown = placeInView(mode, resolveSectionPlane(store.scene), at);
  const offset = { u: shown.u - pointer.world.u, v: shown.v - pointer.world.v };
  return { ...press, drag: 'group', offset };
}

/** Whether the pointer has moved far enough, now or before, for the press to be a drag. */
export function becomesDrag(press: PendingPress, px: number, py: number): boolean {
  press.isDrag ||= Math.hypot(px - press.startPx, py - press.startPy) >= CLICK_RADIUS_PX;
  return press.isDrag;
}

/** Moves the selection with the pressed object, which snaps to 5 cm; the others keep their distance. */
export function dragGroup(
  store: ProjectStore,
  mode: ViewportMode,
  { ref, offset }: PendingPress,
  world: WorldPoint2D,
): void {
  // A duplicate made during the drag took the selection: moving it would carry it away
  if (!store.selectedObjects.some((other) => isSameEntity(other, ref))) return;
  const at = referencePoint(store.scene, ref);
  if (!at) return;
  const to = { u: snap(world.u + offset.u), v: snap(world.v + offset.v) };
  const moved = moveInView(mode, resolveSectionPlane(store.scene), at, to);
  const delta = { x: moved.x - at.x, y: moved.y - at.y, z: moved.z - at.z };
  store.editSelection((scene, refs) => moveObjects(scene, refs, delta), 'drag-group');
}

/** A click on one of several objects selects it alone; with Ctrl it adds or takes away. */
export function finishClick(store: ProjectStore, { ref, isAdding }: PendingPress): void {
  if (isAdding) store.toggleSelectedObject(ref);
  else store.setSelection(ref);
}

function snap(value: number): number {
  return Math.round(value / SNAP_M) * SNAP_M;
}
