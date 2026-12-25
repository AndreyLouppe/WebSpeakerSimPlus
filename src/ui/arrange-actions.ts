// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * The actions of the Arrange section and of its keys on the selected objects. A button and its key
 * share an undo step when they follow each other, so both come here.
 */

import { placeObjects, type BoxPlacement } from '../model/box-placement.js';
import {
  copyToOtherSide,
  duplicateObjects,
  flipObjects,
  moveObjects,
  removeObjects,
  rotateObjects,
  selectionCentre,
  spreadObjects,
  type CopyResult,
  type SceneObjectRef,
} from '../model/group-edit.js';
import type { ProjectStore } from '../model/project-store.js';
import type { ProjectScene } from '../model/project-types.js';
import type { AppShortcutHandlers } from './keyboard-shortcuts.js';

/** An axis of the venue. */
export type MoveAxis = 'x' | 'y' | 'z';
/** Forward along an axis or counter-clockwise, or the other way. */
export type Direction = 1 | -1;

/** Distances in metres, and an angle in degrees. */
export type ArrangeSteps = Readonly<Record<MoveAxis | 'angle', number>>;

/** The steps when the page opens. */
export const DEFAULT_ARRANGE_STEPS: ArrangeSteps = { x: 0.5, y: 0.5, z: 0.1, angle: 5 };

const STEP_LIMITS = { distance: [0.01, 100], angle: [0.1, 180] } as const;

/** The step of a typed text, within its limits. Null when it is not a number. */
export function readStep(kind: keyof ArrangeSteps, text: string): number | null {
  const value = text.trim() === '' ? Number.NaN : Number(text);
  if (!Number.isFinite(value)) return null;
  const [min, max] = STEP_LIMITS[kind === 'angle' ? 'angle' : 'distance'];
  return Math.max(min, Math.min(max, Math.round(value * 100) / 100));
}

/** An edit of the selected objects. */
export interface ArrangeAction {
  /** With a key, presses that follow each other quickly are one undo step. */
  readonly key?: string;
  /** Null when it is refused. */
  readonly edit: (
    scene: ProjectScene,
    refs: readonly SceneObjectRef[],
  ) => ProjectScene | CopyResult | null;
}

/** One step along an axis. */
export function moveAction(
  steps: ArrangeSteps,
  axis: MoveAxis,
  direction: Direction,
): ArrangeAction {
  const delta = { x: 0, y: 0, z: 0, [axis]: direction * steps[axis] };
  return {
    key: `move-${axis}${direction}`,
    edit: (scene, refs) => moveObjects(scene, refs, delta),
  };
}

/** 1 is counter-clockwise seen from above. */
export function rotateAction(steps: ArrangeSteps, direction: Direction): ArrangeAction {
  return {
    key: `rotate${direction}`,
    edit: (scene, refs) => rotateObjects(scene, refs, direction * steps.angle),
  };
}

/** Left and right change sides about the centre. Without a key: two flips would leave an empty step. */
export const FLIP_ACTION: ArrangeAction = { edit: flipObjects };

/** Three objects or more, at equal distances between the first and the last one. */
export const SPREAD_ACTION: ArrangeAction = { edit: spreadObjects };

/** A mirror image on the other side of the stage. */
export const OTHER_SIDE_ACTION: ArrangeAction = { edit: copyToOtherSide };

/** Puts the boxes against those of `target`, or on the ground. */
export function placeAction(
  store: ProjectStore,
  placement: BoxPlacement,
  target: SceneObjectRef | null,
): ArrangeAction {
  const speakers = store.getSpeakerMap();
  return { edit: (scene, refs) => placeObjects(scene, refs, placement, target, speakers) };
}

/** False for an action that is refused or would change nothing, such as a move below the floor. */
export function wouldChange(store: ProjectStore, { edit }: ArrangeAction): boolean {
  const result = edit(store.scene, store.selectedObjects);
  if (!result) return false;
  return ('created' in result ? result.scene : result) !== store.scene;
}

/** Applies an action to the selected objects. */
export function runAction(store: ProjectStore, { edit, key }: ArrangeAction): void {
  store.editSelection(edit, key);
}

/** Adds copies 1 m further along X and selects them. */
export function duplicateSelection(store: ProjectStore): void {
  store.editSelection((scene, refs) => duplicateObjects(scene, refs));
}

/** Removes the selected objects. */
export function deleteSelection(store: ProjectStore): void {
  store.editSelection(removeObjects);
}

type SelectionHandlers = Pick<
  AppShortcutHandlers,
  | 'moveSelection'
  | 'rotateSelection'
  | 'copySelection'
  | 'pasteCopies'
  | 'duplicateSelection'
  | 'deleteSelection'
  | 'needsDeleteKey'
>;

/**
 * Only the handlers that can act now: the browser keeps the other keys. `onDeleted` gets the number of
 * objects that a key removed. A layout picture can only be deleted: the other actions are for objects.
 */
export function selectionHandlers(
  store: ProjectStore,
  steps: ArrangeSteps,
  onDeleted?: (count: number) => void,
): SelectionHandlers {
  const paste = store.canPaste && { pasteCopies: () => void store.pasteCopies() };
  const { selectedEntity } = store;
  if (selectedEntity?.kind === 'layout-picture') {
    const deletePicture = (): void => {
      store.setLayoutPicture(selectedEntity.id, null);
      onDeleted?.(1);
    };
    return { ...paste, deleteSelection: deletePicture, needsDeleteKey: true };
  }
  if (store.selectedObjects.length === 0) return { ...paste };
  return {
    ...paste,
    moveSelection: (axis, direction) => runAction(store, moveAction(steps, axis, direction)),
    ...(selectionCentre(store.scene, store.selectedObjects) && {
      rotateSelection: (direction) => runAction(store, rotateAction(steps, direction)),
    }),
    copySelection: () => store.copySelection(),
    duplicateSelection: () => duplicateSelection(store),
    ...(store.isSelectionPicked && {
      deleteSelection: () => {
        const count = store.selectedObjects.length;
        deleteSelection(store);
        onDeleted?.(count);
      },
    }),
  };
}
