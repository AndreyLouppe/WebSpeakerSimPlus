// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { ProjectStore } from '../model/project-store.js';
import {
  DEFAULT_ARRANGE_STEPS,
  moveAction,
  readStep,
  rotateAction,
  runAction,
  selectionHandlers,
  wouldChange,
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

  it('gives the keys only the handlers that can act', () => {
    const store = new ProjectStore();
    store.setSelection({ kind: 'dsp-group', id: store.scene.dspGroups[0].id });
    expect(handlerNames(store)).toEqual([]);

    const zone = ['copySelection', 'deleteSelection', 'duplicateSelection', 'moveSelection'];
    store.setSelection({ kind: 'surface', id: store.scene.surfaces[0].id });
    expect(handlerNames(store)).toEqual(zone);
    store.copySelection();
    store.setSelection({ kind: 'point-source', id: store.scene.pointSources[0].id });
    expect(handlerNames(store)).toEqual([...zone, 'pasteCopies', 'rotateSelection'].sort());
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
    expect(wouldChange(store, rotateAction(steps, 1))).toBe(false);
  });
});
