// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { getBuiltinSpeakerMap } from '../library/builtin-speakers.js';
import { getDemoPresetById } from '../library/demo-presets.js';
import type { SpeakerDefinition } from '../library/speaker-schema.js';
import type { ProjectScene } from '../model/project-types.js';
import {
  SimulationWorkerEngine,
  collectResponseTransferables,
  type SimulationWorkerRequest,
  type SimulationWorkerResponse,
} from './sim-worker-core.js';
import { SolverPool, resolveWorkerCount, type SolverWorker } from './solver-pool.js';

/** A worker on this thread: the real engine, with copied messages and answers that come later. */
class FakeWorker implements SolverWorker {
  onmessage: SolverWorker['onmessage'] = null;
  onerror: SolverWorker['onerror'] = null;
  onmessageerror: SolverWorker['onmessageerror'] = null;
  readonly received: SimulationWorkerRequest[] = [];
  isTerminated = false;
  /** Dies at the evaluation with this number, the first being 1. */
  diesAt = Infinity;
  private evaluations = 0;
  private readonly engine = new SimulationWorkerEngine(true);

  postMessage(message: SimulationWorkerRequest): void {
    const copy = structuredClone(message);
    this.received.push(copy);
    setTimeout(() => {
      if (this.isTerminated) return;
      if (copy.type === 'EVALUATE_SCENE' && ++this.evaluations >= this.diesAt) {
        this.onerror?.call(this as never, {} as ErrorEvent);
        return;
      }
      const answer = this.engine.handleMessage(copy);
      if (!answer) return;
      const data = structuredClone(answer, { transfer: collectResponseTransferables(answer) });
      this.onmessage?.call(this as never, { data } as MessageEvent);
    });
  }

  terminate(): void {
    this.isTerminated = true;
  }
}

function createPool(workerCount: number, prepare?: (worker: FakeWorker, index: number) => void) {
  const workers: FakeWorker[] = [];
  const results: SimulationWorkerResponse[] = [];
  let wake = (): void => undefined;
  const pool = new SolverPool({
    workerCount,
    startWorker: () => {
      const worker = new FakeWorker();
      prepare?.(worker, workers.length);
      workers.push(worker);
      return worker;
    },
    onResult: (result) => {
      results.push(result);
      wake();
    },
  });
  const ask = async (message: SimulationWorkerRequest): Promise<SimulationWorkerResponse> => {
    const answer = new Promise<void>((resolve) => (wake = resolve));
    pool.post(message);
    await answer;
    return results.at(-1)!;
  };
  return { pool, workers, results, ask };
}

const club = (): ProjectScene => {
  const scene = getDemoPresetById('club-cardioid-pa').createScene();
  const [first, ...others] = scene.virtualMics;
  // One that is switched off leaves a gap in the numbers
  return { ...scene, virtualMics: [first, { ...first, id: 'off', enabled: false }, ...others] };
};

const request = (scene: ProjectScene, requestId = 1): SimulationWorkerRequest => ({
  type: 'EVALUATE_SCENE',
  requestId,
  scene,
  planStepM: 1.5,
  sectionStepM: 1.1,
  profileSteps: 31,
});

/** The answer of a single engine, without its time. */
function expected(message: SimulationWorkerRequest, speakers: SpeakerDefinition[] = []) {
  const engine = new SimulationWorkerEngine(true);
  engine.handleMessage({ type: 'UPSERT_SPEAKERS', speakers });
  return { ...engine.handleMessage(message), computeTimeMs: expect.any(Number) };
}

const custom = (gainDb: number): SpeakerDefinition => {
  const speaker = getBuiltinSpeakerMap().get('builtin-top-12-90x60')!;
  return {
    ...speaker,
    id: 'own-top',
    maxContinuousSpl1mDb: speaker.maxContinuousSpl1mDb + gainDb,
    balloon: {
      ...speaker.balloon,
      attenuationDb: speaker.balloon.attenuationDb.map((db) => db * (1 + gainDb / 10)),
    },
  };
};
const customScene = (): ProjectScene => {
  const scene = club();
  return {
    ...scene,
    pointSources: scene.pointSources.map((ps) => ({ ...ps, speakerId: 'own-top' })),
  };
};

describe('SolverPool', () => {
  it.each([1, 2, 5, 40])('gives the bits of a single engine with %i workers', async (count) => {
    const { ask, pool, workers } = createPool(count);
    const line = { ...club(), summation: { mode: 'hybrid', transitionHz: 250 } } as const;
    for (const [i, scene] of [club(), line].entries()) {
      const message = request(scene, i + 1);
      expect(await ask(message)).toEqual(expected(message));
    }
    expect(workers).toHaveLength(count);
    pool.dispose();
  });

  it('starts no worker before the first evaluation, and each one once', async () => {
    const { ask, pool, workers } = createPool(3);
    pool.post({ type: 'UPSERT_SPEAKERS', speakers: [custom(0)] });
    expect(workers).toHaveLength(0);
    await ask(request(club(), 1));
    await ask(request(club(), 2));
    expect(workers).toHaveLength(3);
    pool.dispose();
  });

  it('gives custom loudspeakers to all workers, before and after they start', async () => {
    const { ask, pool, workers } = createPool(3);
    pool.post({ type: 'UPSERT_SPEAKERS', speakers: [custom(0)] });
    const message = request(customScene());
    const first = await ask(message);
    expect(first).toEqual(expected(message, [custom(0)]));
    // Changed: no worker may find the tables of the old one
    pool.post({ type: 'UPSERT_SPEAKERS', speakers: [custom(-6)] });
    const second = await ask({ ...message, requestId: 2 } as SimulationWorkerRequest);
    expect(second.planGrid).toEqual(expected(message, [custom(-6)]).planGrid);
    expect(second.planGrid!.splDb).not.toEqual(first.planGrid!.splDb);
    for (const { received } of workers) {
      expect(received.filter(({ type }) => type === 'UPSERT_SPEAKERS')).toHaveLength(2);
    }
    pool.post({ type: 'REMOVE_SPEAKER', speakerId: 'own-top' });
    const third = await ask({ ...message, requestId: 3 } as SimulationWorkerRequest);
    expect(third.planGrid).toEqual(expected(message).planGrid);
    pool.dispose();
  });

  it.each([
    ['one of three', [1]],
    ['two of three', [0, 2]],
    ['all', [0, 1, 2]],
  ])('answers when workers die, %s', async (_name, dying) => {
    const { ask, pool, workers, results } = createPool(3, (worker, index) => {
      if (dying.includes(index)) worker.diesAt = 2;
    });
    pool.post({ type: 'UPSERT_SPEAKERS', speakers: [custom(-3)] });
    for (const requestId of [1, 2, 3]) {
      const message = request(customScene(), requestId);
      expect(await ask(message)).toEqual(expected(message, [custom(-3)]));
    }
    expect(results).toHaveLength(3);
    expect(workers).toHaveLength(3);
    expect(workers.map(({ isTerminated }) => isTerminated)).toEqual(
      [0, 1, 2].map((index) => dying.includes(index)),
    );
    pool.dispose();
  });

  it('does with fewer when one does not start, and without any when none does', async () => {
    for (const startable of [2, 0]) {
      let started = 0;
      const results: SimulationWorkerResponse[] = [];
      const message = request(club());
      await new Promise<void>((resolve) => {
        const pool = new SolverPool({
          workerCount: 4,
          startWorker: () => {
            if (started >= startable) throw new Error('No more');
            started++;
            return new FakeWorker();
          },
          onResult: (result) => {
            results.push(result);
            resolve();
          },
        });
        pool.post(message);
      });
      expect(started).toBe(startable);
      expect(results).toEqual([expected(message)]);
    }
  });

  it('stops all workers at the end and says nothing more', async () => {
    const { ask, pool, workers, results } = createPool(3);
    await ask(request(club(), 1));
    pool.post(request(club(), 2));
    pool.dispose();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(workers.every(({ isTerminated }) => isTerminated)).toBe(true);
    pool.post(request(club(), 3));
    expect(results).toHaveLength(1);
    expect(workers).toHaveLength(3);
  });
});

describe('resolveWorkerCount', () => {
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15';
  it.each([
    ['one core', { hardwareConcurrency: 1 }, 1],
    ['four cores', { hardwareConcurrency: 4 }, 3],
    ['16 cores', { hardwareConcurrency: 16, userAgent: mac, maxTouchPoints: 0 }, 6],
    ['a phone', { hardwareConcurrency: 8, userAgent: 'Mozilla/5.0 (Linux; Android 15)' }, 4],
    ['an iPad', { hardwareConcurrency: 8, userAgent: mac, maxTouchPoints: 5 }, 4],
    ['a browser that does not say', {}, 1],
  ])('%s', (_name, device, count) => {
    expect(resolveWorkerCount(device)).toBe(count);
  });
});
