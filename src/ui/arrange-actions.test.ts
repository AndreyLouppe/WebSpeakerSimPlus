// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { createLayoutPicture } from '../model/layout-pictures.js';
import { ProjectStore } from '../model/project-store.js';
import {
  DEFAULT_ARRANGE_STEPS,
  moveAction,
  readStep,
  FLIP_ACTION,
  rotateAction,
  runAction,
  selectionHandlers,
  wouldChange,
  placeAction,
} from './arrange-actions.js';

const steps = DEFAULT_ARRANGE_STEPS;
const handlerNames = (store: ProjectStore): string[] =>
  Object.keys(selectionHandlers(store, steps)).sort();

describe('actions of the Arrange section', () => {
  it('keeps the steps within their limits', () => {
    expect(readStep('x', '0.25')).toBe(0.25);
    expect(readStep('z', '0')).toBe(0.01);
    expect(readStep('y', '-3')).toBe(0.01);
    expect(readStep('x', '1000')).toBe(100);
    expect(readStep('angle', '22.5')).toBe(22.5);
    expect(readStep('angle', '0.01')).toBe(0.1);
    expect(readStep('angle', '270')).toBe(180);
    expect(readStep('x', '')).toBeNull();
    expect(readStep('x', 'one')).toBeNull();
  });

  it('lets no key delete the object that was selected when the project opened', () => {
    const store = new ProjectStore();
    expect(store.selectedObjects).toHaveLength(1);
    expect(handlerNames(store)).not.toContain('deleteSelection');
    store.setSelection(store.selectedEntity);
    expect(handlerNames(store)).toContain('deleteSelection');
    store.loadPreset('club-cardioid-pa');
    expect(handlerNames(store)).not.toContain('deleteSelection');
  });

  it('says how many objects a key deleted', () => {
    const store = new ProjectStore();
    const { pointSources, virtualMics } = store.scene;
    store.setSelectedObjects([
      { kind: 'point-source', id: pointSources[0].id },
      { kind: 'virtual-mic', id: virtualMics[0].id },
    ]);
    const counts: number[] = [];
    const onDeleted = (count: number): void => void counts.push(count);
    selectionHandlers(store, DEFAULT_ARRANGE_STEPS, onDeleted).deleteSelection?.();
    expect(counts).toEqual([2]);
    expect(store.scene.pointSources).toHaveLength(pointSources.length - 1);
  });

  it('deletes a layout picture with a key, and leaves the other keys alone', () => {
    const store = new ProjectStore();
    const image = {
      id: `img-${'e5'.repeat(16)}`,
      mimeType: 'image/jpeg' as const,
      widthPx: 200,
      heightPx: 100,
      bytes: new Uint8Array(),
    };
    store.setLayoutPicture('plan', createLayoutPicture('a.jpg', image, store.scene, 'plan'));
    // With `Delete` alone: `Backspace` often follows a typed distance
    expect(handlerNames(store)).toEqual(['deleteSelection', 'needsDeleteKey']);
    selectionHandlers(store, steps).deleteSelection?.();
    expect(store.scene.layoutPictures).toBeUndefined();
    expect(handlerNames(store)).toEqual([]);
    store.undo();
    expect(store.scene.layoutPictures?.plan?.name).toBe('a.jpg');
  });

  it('gives the keys only the handlers that can act', () => {
    const store = new ProjectStore();
    store.setSelection({ kind: 'dsp-group', id: store.scene.dspGroups[0].id });
    expect(handlerNames(store)).toEqual([]);

    const zone = [
      'copySelection',
      'deleteSelection',
      'duplicateSelection',
      'moveSelection',
      'rotateSelection',
    ];
    store.setSelection({ kind: 'surface', id: store.scene.surfaces[0].id });
    expect(handlerNames(store)).toEqual(zone);
    store.copySelection();
    store.setSelection({ kind: 'point-source', id: store.scene.pointSources[0].id });
    expect(handlerNames(store)).toEqual([...zone, 'pasteCopies'].sort());
    store.setSelection(null);
    expect(handlerNames(store)).toEqual(['pasteCopies']);
  });

  it('continues the undo step of a button with its key, but not with another one', () => {
    const store = new ProjectStore();
    const [{ id, position }] = store.scene.pointSources;
    store.setSelection({ kind: 'point-source', id });
    runAction(store, moveAction(steps, 'x', 1));
    selectionHandlers(store, steps).moveSelection?.('x', 1);
    expect(store.scene.pointSources[0].position.x).toBeCloseTo(position.x + 1, 9);
    runAction(store, moveAction(steps, 'x', -1));
    store.undo();
    expect(store.scene.pointSources[0].position.x).toBeCloseTo(position.x + 1, 9);
    store.undo();
    expect(store.scene.pointSources[0].position).toEqual(position);
    expect(store.canUndo).toBe(false);
  });

  it('knows what would change nothing', () => {
    const store = new ProjectStore();
    const [{ id }] = store.scene.pointSources;
    store.updatePointSource(id, { position: { x: 1, y: 0, z: 0.05 } });
    store.setSelection({ kind: 'point-source', id });
    expect(wouldChange(store, moveAction(steps, 'z', -1))).toBe(false);
    expect(wouldChange(store, moveAction(steps, 'z', 1))).toBe(true);
    store.setSelection({ kind: 'surface', id: store.scene.surfaces[0].id });
    expect(wouldChange(store, rotateAction(steps, 1))).toBe(true);
    // About its own middle, a zone along X stays as it is
    expect(wouldChange(store, FLIP_ACTION)).toBe(false);
  });

  it('refuses to put a box below without room, and leaves no undo step (F27)', () => {
    const store = new ProjectStore();
    const [top] = store.scene.pointSources;
    const [subs] = store.scene.subArrays;
    store.setSelectedObjects([{ kind: 'point-source', id: top.id }]);
    const target = { kind: 'sub-array', id: subs.id } as const;
    const { scene } = store;
    const below = placeAction(store, 'below', target);
    expect(wouldChange(store, below)).toBe(false);
    runAction(store, below);
    expect(store.scene).toBe(scene);
    expect(store.canUndo).toBe(false);

    const onTop = placeAction(store, 'on-top', target);
    expect(wouldChange(store, onTop)).toBe(true);
    runAction(store, onTop);
    // A second press finds the box in its place
    expect(wouldChange(store, onTop)).toBe(false);
    store.undo();
    expect(store.scene).toEqual(scene);
    expect(store.canUndo).toBe(false);
  });
});
