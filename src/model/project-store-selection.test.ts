// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Several selected objects in `ProjectStore`: AC6 of `docs/parity/features/F06-group-editing.md`. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  duplicateObjects,
  moveObjects,
  removeObjects,
  rotateObjects,
  type SceneObjectRef,
} from './group-edit.js';
import { ProjectStore } from './project-store.js';

const A: SceneObjectRef = { kind: 'point-source', id: 'a' };
const B: SceneObjectRef = { kind: 'point-source', id: 'b' };
const M: SceneObjectRef = { kind: 'virtual-mic', id: 'm' };

function createStore(): ProjectStore {
  const { scene } = new ProjectStore();
  const [source] = scene.pointSources;
  const [mic] = scene.virtualMics;
  return new ProjectStore({
    ...scene,
    pointSources: [
      { ...source, id: 'a', name: 'Main L', position: { x: 1, y: 3, z: 0.5 } },
      { ...source, id: 'b', name: 'Fill', position: { x: 1, y: 5, z: 0.5 } },
    ],
    virtualMics: [{ ...mic, id: 'm', name: 'Mic', position: { x: 4, y: 4, z: 1.6 } }],
  });
}

const xOf = (store: ProjectStore): (number | undefined)[] => [
  ...store.scene.pointSources.map((ps) => ps.position.x),
  store.scene.virtualMics[0]?.position.x,
];
const moveX = (store: ProjectStore, x: number, key?: string): boolean =>
  store.editSelection((scene, refs) => moveObjects(scene, refs, { x, y: 0, z: 0 }), key);

/** Undoes everything and tells how many steps there were. */
function countSteps(store: ProjectStore): number {
  let steps = 0;
  while (store.undo()) steps++;
  return steps;
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('selection of several objects', () => {
  it('keeps the order of the clicks, once each, and only what exists', () => {
    const store = createStore();
    store.setSelectedObjects([M, A, M, { kind: 'surface', id: 'gone' }]);
    expect(store.selectedObjects).toEqual([M, A]);
    expect(store.selectedEntity).toEqual(A);

    store.toggleSelectedObject(B);
    expect(store.selectedObjects).toEqual([M, A, B]);
    store.toggleSelectedObject(M);
    expect(store.selectedObjects).toEqual([A, B]);
  });

  it('leaves a DSP group or the venue alone', () => {
    const store = createStore();
    const group = { kind: 'dsp-group', id: store.scene.dspGroups[0].id } as const;
    store.setSelectedObjects([A, B]);
    store.setSelection(group);
    expect(store.selectedObjects).toEqual([]);
    expect(store.selectedEntity).toEqual(group);
    store.toggleSelectedObject(A);
    expect(store.selectedObjects).toEqual([A]);
    store.setSelection({ kind: 'environment' });
    expect(store.selectedEntity).toEqual({ kind: 'environment' });
  });

  it('ends "Select several" when no object is selected any more', () => {
    const store = createStore();
    const ends: Record<string, () => void> = {
      escape: () => store.setSelection(null),
      'last object taken away': () => store.toggleSelectedObject(A),
      'dsp group': () => store.setSelection({ kind: 'dsp-group', id: store.scene.dspGroups[0].id }),
      'another project': () => store.replaceProject(createStore().scene),
      deletion: () => store.removePointSource('a'),
    };
    for (const [name, end] of Object.entries(ends)) {
      store.setSelection(A);
      store.setSelectSeveral(true);
      expect(store.selectSeveral, name).toBe(true);
      end();
      expect(store.selectSeveral, name).toBe(false);
    }
    store.setSelection(null);
    store.setSelectSeveral(true);
    expect(store.selectSeveral, 'nothing selected').toBe(false);
  });
});

describe('undo steps of a group (AC6)', () => {
  it('makes one step for all objects, and none when nothing changes', () => {
    const store = createStore();
    store.setSelectedObjects([A, B, M]);
    const seen = vi.fn();
    store.subscribe(seen);
    expect(moveX(store, 0, 'k')).toBe(false);
    expect(store.editSelection(() => null)).toBe(false);
    expect(seen).not.toHaveBeenCalled();
    expect(store.canUndo).toBe(false);

    expect(moveX(store, 0.5)).toBe(true);
    expect(seen).toHaveBeenCalledTimes(1);
    expect(xOf(store)).toEqual([1.5, 1.5, 4.5]);
    expect(countSteps(store)).toBe(1);
    expect(xOf(store)).toEqual([1, 1, 4]);
  });

  it('continues the step within 0.8 s, with the same key and the same selection', () => {
    const store = createStore();
    const press = (key: string, waitMs: number): void => {
      vi.advanceTimersByTime(waitMs);
      moveX(store, 0.5, key);
    };
    store.setSelectedObjects([A, B]);
    press('x', 0);
    press('x', 700);
    press('x', 700);
    expect(countSteps(store)).toBe(1);

    press('x', 0);
    press('x', 900);
    expect(countSteps(store), 'after a pause').toBe(2);

    press('x', 0);
    press('y', 100);
    expect(countSteps(store), 'another button').toBe(2);

    press('x', 0);
    store.setSelectedObjects([A, M]);
    press('x', 100);
    expect(countSteps(store), 'another selection').toBe(2);
  });

  it('brings deleted objects and their selection back, and takes them away again', () => {
    const store = createStore();
    const before = store.scene;
    store.setSelectedObjects([A, M]);
    expect(store.editSelection(removeObjects)).toBe(true);
    expect(store.scene.pointSources.map(({ id }) => id)).toEqual(['b']);
    expect(store.selectedEntity).toBeNull();

    store.undo();
    expect(store.scene).toBe(before);
    expect(store.selectedObjects).toEqual([A, M]);
    store.redo();
    expect(store.selectedObjects).toEqual([]);
  });

  it('selects what was created, also after an undo and a redo', () => {
    const store = createStore();
    store.setSelectedObjects([A, B]);
    store.editSelection((scene, refs) => duplicateObjects(scene, refs));
    const copies = store.selectedObjects;
    expect(store.scene.pointSources.map(({ name }) => name)).toEqual([
      'Main L',
      'Fill',
      'Main L (2)',
      'Fill (2)',
    ]);
    expect(copies).toEqual(
      store.scene.pointSources.slice(2).map(({ id }) => ({ kind: 'point-source', id })),
    );
    store.undo();
    expect(store.selectedObjects).toEqual([]);
    store.redo();
    expect(store.selectedObjects).toEqual(copies);
  });

  it('pastes 1 m further each time, without the originals and in another project', () => {
    const store = createStore();
    store.setSelection(null);
    store.copySelection();
    expect(store.canPaste).toBe(false);
    expect(store.pasteCopies()).toBe(false);

    store.setSelectedObjects([A]);
    store.copySelection();
    store.editSelection(removeObjects);
    store.pasteCopies();
    store.pasteCopies();
    expect(store.scene.pointSources.map((ps) => [ps.name, ps.position.x])).toEqual([
      ['Fill', 1],
      ['Main L', 2],
      ['Main L (2)', 3],
    ]);
    expect(countSteps(store), 'deletion and two pastes').toBe(3);

    store.loadPreset('theater-raked-balcony');
    const count = store.scene.pointSources.length;
    expect(store.pasteCopies()).toBe(true);
    expect(store.scene.pointSources).toHaveLength(count + 1);
    expect(store.scene.pointSources.at(-1)?.position.x).toBe(4);

    store.copySelection();
    store.pasteCopies();
    expect(store.scene.pointSources.at(-1)?.position.x, 'a new copy starts again').toBe(5);
  });

  it('turns several objects in one step', () => {
    const store = createStore();
    store.setSelectedObjects([A, B, M]);
    store.editSelection((scene, refs) => rotateObjects(scene, refs, 30));
    expect(store.scene.pointSources[0].position.x).toBeCloseTo(1.634, 4);
    expect(countSteps(store)).toBe(1);
  });
});
