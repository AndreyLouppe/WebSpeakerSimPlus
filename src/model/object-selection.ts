// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Questions about what is selected, shared by the store, the painters and the scene tree. */

import type { SceneObjectRef } from './group-edit.js';
import { resolveLayoutPicture } from './layout-pictures.js';
import { readLineArrays } from './line-arrays.js';
import type { SelectedEntity } from './project-store.js';
import type { ProjectScene } from './project-types.js';

/** Whether several of its kind can be selected: not a DSP group, the global filter, a layout picture, nor the venue. */
export function isSceneObject(entity: SelectedEntity): entity is SceneObjectRef {
  return (
    entity.kind !== 'dsp-group' &&
    entity.kind !== 'global-filter' &&
    entity.kind !== 'layout-picture' &&
    entity.kind !== 'environment'
  );
}

/** Whether both name the same object, or both the venue or the global filter. */
export function isSameEntity(a: SelectedEntity, b: SelectedEntity): boolean {
  return a.kind === b.kind && ('id' in a ? a.id : '') === ('id' in b ? b.id : '');
}

/** False for what an undo has taken away. */
export function isInScene(scene: ProjectScene, entity: SelectedEntity): boolean {
  if (entity.kind === 'environment' || entity.kind === 'global-filter') return true;
  if (entity.kind === 'layout-picture') return resolveLayoutPicture(scene, entity.id) !== null;
  const lists = {
    'point-source': scene.pointSources,
    'sub-array': scene.subArrays,
    'line-array': readLineArrays(scene),
    surface: scene.surfaces,
    'virtual-mic': scene.virtualMics,
    'dsp-group': scene.dspGroups,
  } satisfies Record<typeof entity.kind, readonly { readonly id: string }[]>;
  return lists[entity.kind].some(({ id }) => id === entity.id);
}

/** What a view highlights: `selectedObjects` or, without it, `selected` alone. */
export interface HighlightOptions {
  readonly selected: SelectedEntity | null;
  readonly selectedObjects?: readonly SceneObjectRef[];
}

/** Whether a view draws this object as selected. */
export function isHighlighted(
  { selected, selectedObjects }: HighlightOptions,
  ref: SceneObjectRef,
): boolean {
  if (selectedObjects) return selectedObjects.some((other) => isSameEntity(other, ref));
  return selected !== null && isSameEntity(selected, ref);
}
