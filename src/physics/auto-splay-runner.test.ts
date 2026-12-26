// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Auto splay beside the user interface: in a worker, stopped, and without one. */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEMO_VENUE_PRESETS } from '../library/demo-presets.js';
import { ProjectStore } from '../model/project-store.js';
import type { LineArrayInstance, ProjectScene } from '../model/project-types.js';
import { AutoSplayRunner, answerSplayRequest, type SplayRequest } from './auto-splay-runner.js';
import { proposeSplay } from './auto-splay.js';

const store = new ProjectStore(DEMO_VENUE_PRESETS[0].createScene());
const array: LineArrayInstance = store.addLineArray();
const { scene } = store;
const speakers = store.getSpeakerMap();
const options = {
  zoneIds: scene.surfaces.map(({ id }) => id),
  strategy: 'free',
  keepTilt: false,
} as const;
const expected = proposeSplay(scene, array, speakers, options);

/** A worker that copies its messages and answers in a later turn, as a real one does. */
class FakeWorker {
  static readonly made: FakeWorker[] = [];
  static behaviour: 'answers' | 'silent' | 'broken' = 'answers';
  isEnded = false;
  request: SplayRequest | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(readonly url: URL) {
    FakeWorker.made.push(this);
  }
  postMessage(message: SplayRequest): void {
    this.request = structuredClone(message);
    const { request } = this;
    setTimeout(() => {
      if (FakeWorker.behaviour === 'broken') this.onerror?.();
      if (FakeWorker.behaviour !== 'answers') return;
      answerSplayRequest(request, (answer) => {
        if (!this.isEnded) this.onmessage?.({ data: structuredClone(answer) });
      });
    });
  }
  terminate(): void {
    this.isEnded = true;
  }
}

function useWorkers(behaviour: typeof FakeWorker.behaviour): void {
  FakeWorker.made.length = 0;
  FakeWorker.behaviour = behaviour;
  vi.stubGlobal('Worker', FakeWorker);
}
afterEach(() => vi.unstubAllGlobals());

const run = (runner: AutoSplayRunner, onProgress?: (share: number) => void, of = array) =>
  runner.run(scene, of, speakers, options, onProgress);

describe('in a worker', () => {
  it('gives the proposal of the same call, with progress, and ends the worker', async () => {
    useWorkers('answers');
    const shares: number[] = [];
    const runner = new AutoSplayRunner();
    const running = run(runner, (share) => shares.push(share));
    expect(runner.isRunning).toBe(true);
    expect(await running).toEqual({ kind: 'done', proposal: expected });
    expect(shares.length).toBeGreaterThan(2);
    expect(runner.isRunning).toBe(false);
    const [{ url, isEnded, request }] = FakeWorker.made;
    expect(url.pathname).toMatch(/auto-splay\.worker\.ts$/);
    expect(isEnded).toBe(true);
    // Not the whole library: balloons are large
    expect(request?.speakers.map(({ id }) => id)).toEqual([array.boxes[0].speakerId]);
  });

  it('gives back the same object when nothing is better, though a message is a copy', async () => {
    useWorkers('answers');
    const best = expected?.array as LineArrayInstance;
    const outcome = await run(new AutoSplayRunner(), undefined, best);
    expect(outcome.kind === 'done' && outcome.proposal?.array).toBe(best);
  });

  it('stops by ending the worker', async () => {
    useWorkers('silent');
    const runner = new AutoSplayRunner();
    const running = run(runner);
    runner.stop();
    expect(runner.isRunning).toBe(false);
    expect(await running).toEqual({ kind: 'stopped' });
    expect(FakeWorker.made[0].isEnded).toBe(true);
  });

  it('stops the run before when another one starts, which goes on', async () => {
    useWorkers('answers');
    const runner = new AutoSplayRunner();
    const first = run(runner);
    const second = run(runner);
    expect(await first).toEqual({ kind: 'stopped' });
    expect(runner.isRunning).toBe(true);
    expect(await second).toEqual({ kind: 'done', proposal: expected });
    expect(FakeWorker.made.map(({ isEnded }) => isEnded)).toEqual([true, true]);
  });
});

describe('without a worker', () => {
  it.each([
    ['none in this browser', () => vi.stubGlobal('Worker', undefined)],
    ['its file does not load', () => useWorkers('broken')],
    [
      'it may not be made',
      () =>
        vi.stubGlobal('Worker', function Forbidden() {
          throw new Error('not here');
        }),
    ],
  ])('calculates in the same thread: %s', async (_name, prepare) => {
    prepare();
    const shares: number[] = [];
    const outcome = await run(new AutoSplayRunner(), (share) => shares.push(share));
    expect(outcome).toEqual({ kind: 'done', proposal: expected });
  });

  it('leaves the thread free now and then, and stops there', async () => {
    const runner = new AutoSplayRunner(false);
    // Large enough for more than one pause
    const large = {
      ...array,
      boxes: Array.from({ length: 20 }, () => array.boxes[0]),
    };
    let pauses = 0;
    const running = run(
      runner,
      () => {
        if (++pauses === 3) setTimeout(() => runner.stop());
      },
      large,
    );
    expect(await running).toEqual({ kind: 'stopped' });
    expect(pauses).toBeLessThan(6);
  });

  it('says when the calculation fails', async () => {
    const damaged = { ...scene, surfaces: null } as unknown as ProjectScene;
    const outcome = await new AutoSplayRunner(false).run(damaged, array, speakers, options);
    expect(outcome.kind).toBe('failed');
  });

  it('has nothing to propose without an audience on the axis', async () => {
    const none = { ...options, zoneIds: [] };
    const outcome = await new AutoSplayRunner(false).run(scene, array, speakers, none);
    expect(outcome).toEqual({ kind: 'done', proposal: null });
  });
});
