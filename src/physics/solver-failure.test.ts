// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** F30, point 2: workers that die, hang, are only slow, or come back, seen from the controller. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDemoPresetById } from '../library/demo-presets.js';
import { ProjectStore } from '../model/project-store.js';
import { SimulationController, type SimulationSnapshot } from './sim-controller.js';
import {
  SimulationWorkerEngine,
  type SimulationWorkerRequest,
  type SimulationWorkerResponse,
} from './sim-worker-core.js';

type Behaviour = 'works' | 'dies' | 'hangs' | 'gives signs';

let behaviour: Behaviour;
/** Time that a worker takes for its answer. */
let delayMs: number;
let workers: FakeWorker[];

class FakeWorker {
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  readonly speakerIds: string[] = [];
  isTerminated = false;
  private readonly engine = new SimulationWorkerEngine(true);

  constructor() {
    workers.push(this);
  }

  postMessage(message: SimulationWorkerRequest): void {
    if (message.type === 'UPSERT_SPEAKERS') {
      this.speakerIds.push(...message.speakers.map(({ id }) => id));
    }
    if (message.type !== 'EVALUATE_SCENE') return;
    if (behaviour === 'dies') setTimeout(() => this.onerror?.());
    if (behaviour === 'gives signs') {
      setInterval(() => this.onmessage?.({ data: { type: 'WORKING' } }), 1000);
    }
    if (behaviour === 'works') {
      setTimeout(() => this.onmessage?.({ data: this.engine.handleMessage(message) }), delayMs);
    }
  }

  terminate(): void {
    this.isTerminated = true;
  }
}

const seconds = (n: number): Promise<unknown> => vi.advanceTimersByTimeAsync(n * 1000);
const club = () => getDemoPresetById('club-cardioid-pa').createScene();

function start() {
  const store = new ProjectStore(club());
  const controller = new SimulationController(store);
  const snapshots: SimulationSnapshot[] = [];
  controller.subscribe((snapshot) => snapshots.push(snapshot));
  const move = (dx: number): void =>
    store.updateScene((s) => ({
      ...s,
      pointSources: s.pointSources.map((ps) => ({
        ...ps,
        position: { ...ps.position, x: ps.position.x + dx },
      })),
    }));
  return { store, controller, snapshots, move };
}

/** The map that a single engine gives for the project as it is. */
function expectRightMap({ store, controller }: ReturnType<typeof start>): void {
  const reference = new SimulationController(new ProjectStore(store.scene), false);
  expect(controller.snapshot.failure).toBeUndefined();
  expect(controller.snapshot.planGrid?.splDb).toEqual(reference.snapshot.planGrid?.splDb);
  reference.dispose();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('navigator', { hardwareConcurrency: 4 });
  behaviour = 'works';
  delayMs = 5;
  workers = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('a calculation that hangs', () => {
  it('is said after ten seconds without the old map, and Retry computes the project as it is', async () => {
    const app = start();
    const { controller, snapshots, move, store } = app;
    await seconds(1);
    expectRightMap(app);

    behaviour = 'hangs';
    move(1);
    await seconds(9.9);
    expect(controller.snapshot.failure).toBeUndefined();
    await seconds(0.2);
    expect(controller.snapshot).toMatchObject({
      failure: 'no-answer',
      planGrid: null,
      sectionGrid: null,
      virtualMics: [],
      levelProfile: null,
    });
    const told = snapshots.length;
    move(1);
    await seconds(60);
    expect(snapshots).toHaveLength(told);

    behaviour = 'works';
    const hung = [...workers];
    controller.retry();
    expect(hung.every(({ isTerminated }) => isTerminated)).toBe(true);
    await controller.whenIdle();
    await seconds(1);
    expect(workers).toHaveLength(6);
    expectRightMap(app);

    store.undo();
    await seconds(1);
    expectRightMap(app);
    controller.dispose();
  });

  it('says that Retry was pressed until an answer, or the next ten seconds', async () => {
    behaviour = 'hangs';
    const { controller } = start();
    await seconds(11);
    controller.retry();
    expect(controller.snapshot).toMatchObject({ failure: 'no-answer', isRetrying: true });
    await seconds(9);
    expect(controller.snapshot.isRetrying).toBe(true);
    await seconds(2);
    expect(controller.snapshot.failure).toBe('no-answer');
    expect(controller.snapshot.isRetrying).toBeUndefined();

    behaviour = 'works';
    controller.retry();
    await seconds(1);
    expect(controller.snapshot.failure).toBeUndefined();
    expect(controller.snapshot.isRetrying).toBeUndefined();
    controller.dispose();
  });

  it('is over when the answer comes after all, also for a change made meanwhile', async () => {
    delayMs = 14_000;
    const app = start();
    await seconds(13);
    expect(app.controller.snapshot.failure).toBe('no-answer');
    delayMs = 5;
    app.move(2);
    await seconds(2);
    expectRightMap(app);
    app.controller.dispose();
  });

  it('gives custom loudspeakers to the new workers', async () => {
    behaviour = 'hangs';
    const { store, controller } = start();
    store.upsertCustomSpeaker({ ...store.getSpeakerById('builtin-top-12-90x60')!, id: 'own' });
    await seconds(11);
    behaviour = 'works';
    controller.retry();
    await seconds(1);
    expect(workers.slice(-3).map(({ speakerIds }) => speakerIds)).toEqual([
      ['own'],
      ['own'],
      ['own'],
    ]);
    controller.dispose();
  });

  it('lets a picture or a report end instead of waiting for ever', async () => {
    behaviour = 'hangs';
    const { controller } = start();
    const whenIdle = vi.fn();
    void controller.whenIdle().then(whenIdle);
    await seconds(9);
    expect(whenIdle).not.toHaveBeenCalled();
    await seconds(2);
    expect(whenIdle).toHaveBeenCalled();
    await controller.whenIdle();
    controller.dispose();
  });
});

describe('a calculation that is only slow', () => {
  it('is no failure when it answers within ten seconds, again and again', async () => {
    delayMs = 8000;
    const app = start();
    for (let i = 0; i < 4; i++) {
      app.move(0.5);
      await seconds(8);
    }
    await seconds(8);
    expect(app.snapshots.every(({ failure }) => failure === undefined)).toBe(true);
    expectRightMap(app);
    app.controller.dispose();
  });

  it('is no failure as long as a worker gives signs', async () => {
    behaviour = 'gives signs';
    const { controller } = start();
    await seconds(60);
    expect(controller.snapshot.failure).toBeUndefined();
    controller.dispose();
  });

  it('is no failure in a tab in the background, nor right after it came back', async () => {
    behaviour = 'hangs';
    const page = { hidden: true };
    vi.stubGlobal('document', page);
    const { controller } = start();
    await seconds(300);
    page.hidden = false;
    await seconds(9);
    expect(controller.snapshot.failure).toBeUndefined();
    await seconds(2);
    expect(controller.snapshot.failure).toBe('no-answer');
    controller.dispose();
  });
});

describe('a calculation that fails', () => {
  it('goes on without workers when they all die', async () => {
    behaviour = 'dies';
    const app = start();
    await seconds(1);
    expectRightMap(app);
    app.controller.dispose();
  });

  it('is said when it fails here too, and the next change gets workers again', async () => {
    const app = start();
    await seconds(1);
    behaviour = 'dies';
    const compute = vi
      .spyOn(SimulationWorkerEngine.prototype, 'handleMessage')
      .mockImplementation((): SimulationWorkerResponse | null => {
        throw new Error('Too large');
      });
    app.move(1);
    await seconds(1);
    expect(app.controller.snapshot).toMatchObject({ failure: 'failed', planGrid: null });
    await app.controller.whenIdle();

    compute.mockRestore();
    behaviour = 'works';
    const before = workers.length;
    app.store.undo();
    await seconds(1);
    expect(workers).toHaveLength(before + 3);
    expectRightMap(app);
    app.controller.dispose();
  });

  it('tries once more for a change made meanwhile', async () => {
    const app = start();
    const compute = vi
      .spyOn(SimulationWorkerEngine.prototype, 'handleMessage')
      .mockImplementationOnce((): SimulationWorkerResponse | null => {
        throw new Error('Too large');
      });
    behaviour = 'dies';
    app.controller.retry();
    app.move(1);
    await seconds(1);
    expect(compute.mock.calls.length).toBeGreaterThan(1);
    expectRightMap(app);
    app.controller.dispose();
  });
});

describe('signs of a worker', () => {
  it('come many times during an evaluation, and change nothing', () => {
    const onProgress = vi.fn();
    const request: SimulationWorkerRequest = {
      type: 'EVALUATE_SCENE',
      requestId: 1,
      scene: club(),
      planStepM: 2,
      sectionStepM: 2,
      profileSteps: 30,
    };
    const answer = new SimulationWorkerEngine(true, onProgress).handleMessage(request)!;
    expect(onProgress.mock.calls.length).toBeGreaterThan(
      answer.planGrid!.rows + answer.sectionGrid!.rows,
    );
    expect(answer).toEqual({
      ...new SimulationWorkerEngine(true).handleMessage(request),
      computeTimeMs: expect.any(Number) as number,
    });
  });
});
