// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it, vi } from 'vitest';
import { getDemoPresetById } from '../library/demo-presets.js';
import { createLayoutPicture } from '../model/layout-pictures.js';
import { ProjectStore } from '../model/project-store.js';
import { SimulationWorkerEngine } from './sim-worker-core.js';
import { SimulationController } from './sim-controller.js';

describe('SimulationController.whenIdle', () => {
  it('resolves immediately after synchronous fallback evaluation and waits across interactive refine', async () => {
    vi.useFakeTimers();
    try {
      const store = new ProjectStore(getDemoPresetById('club-cardioid-pa').createScene());
      const controller = new SimulationController(store, false);

      expect(controller.isIdle).toBe(true);
      await expect(controller.whenIdle()).resolves.toBeUndefined();

      // Trigger interactive evaluation (schedules 95 ms fine refinement timer)
      controller.scheduleEvaluation(true);
      expect(controller.isIdle).toBe(false);

      let settled = false;
      const idlePromise = controller.whenIdle().then(() => {
        settled = true;
      });

      await Promise.resolve();
      expect(settled).toBe(false);

      await vi.advanceTimersByTimeAsync(100);
      await idlePromise;
      expect(settled).toBe(true);
      expect(controller.isIdle).toBe(true);

      controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('SimulationController and layout pictures', () => {
  it('computes nothing for a picture, and never sends it to the solver', () => {
    const store = new ProjectStore(getDemoPresetById('club-cardioid-pa').createScene());
    const messages = vi.spyOn(SimulationWorkerEngine.prototype, 'handleMessage');
    const controller = new SimulationController(store, false);
    const snapshots = vi.fn();
    controller.subscribe(snapshots);
    const [sent, published] = [messages.mock.calls.length, snapshots.mock.calls.length];
    const { snapshot } = controller;

    const image = { id: `img-${'0'.repeat(32)}`, mimeType: 'image/png', widthPx: 800 } as const;
    const picture = createLayoutPicture(
      'plan.png',
      { ...image, heightPx: 600, bytes: new Uint8Array() },
      store.scene,
      'plan',
    );
    store.setLayoutPicture('plan', picture);
    for (let u = 0; u < 20; u++) {
      store.updateLayoutPicture('plan', { anchorWorldM: { u, v: 0 } }, 'lp-drag');
    }
    store.undo();
    store.undo();
    store.redo();
    expect(controller.snapshot).toBe(snapshot);
    expect(snapshots).toHaveBeenCalledTimes(published);
    expect(messages).toHaveBeenCalledTimes(sent);

    const { id } = store.scene.pointSources[0];
    store.updatePointSource(id, { position: { x: 1, y: 3, z: 4 } });
    expect(messages).toHaveBeenCalledTimes(sent + 1);
    const message = messages.mock.lastCall?.[0];
    if (message?.type !== 'EVALUATE_SCENE') throw new Error('No evaluation');
    const { layoutPictures, ...sound } = store.scene;
    expect(layoutPictures?.plan).toBeDefined();
    expect(message.scene).toEqual(sound);
    expect(message.scene).not.toHaveProperty('layoutPictures');
    expect(controller.snapshot).not.toBe(snapshot);
    controller.dispose();
    messages.mockRestore();
  });
});

describe('SimulationController and the precision of broadband maps', () => {
  it('takes 4 tones at most during a drag, and those of the project for the fine map', () => {
    vi.useFakeTimers();
    const messages = vi.spyOn(SimulationWorkerEngine.prototype, 'handleMessage');
    const store = new ProjectStore(getDemoPresetById('club-cardioid-pa').createScene());
    const controller = new SimulationController(store, false);
    const listLimits = () =>
      messages.mock.calls.map(([m]) => (m.type === 'EVALUATE_SCENE' ? m.maxTonesPerBand : null));
    try {
      messages.mockClear();
      controller.scheduleEvaluation(true);
      expect(listLimits()).toEqual([4]);
      vi.advanceTimersByTime(100);
      expect(listLimits()).toEqual([4, undefined]);
    } finally {
      controller.dispose();
      messages.mockRestore();
      vi.useRealTimers();
    }
  });
});
