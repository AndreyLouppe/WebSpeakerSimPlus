// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Splits one evaluation among several simulation workers and joins their parts. Every point is
 * computed on its own, so the result has the same bits for any number of workers.
 */

import type { SpeakerDefinition } from '../library/speaker-schema.js';
import { computeCoverageStatistics } from './coverage-stats.js';
import type { LevelProfile } from './level-profile.js';
import { SilenceWatch } from './silence-watch.js';
import {
  SimulationWorkerEngine,
  type SimulationWorkerRequest,
  type SimulationWorkerResponse,
  type SimulationWorkerSign,
} from './sim-worker-core.js';
import { isInPart, type WorkPart } from './work-part.js';

const MAX_WORKERS = 6;
/** Phones have slow cores among theirs, and little memory. */
const MAX_WORKERS_ON_PHONE = 4;

type EvaluationRequest = Extract<SimulationWorkerRequest, { type: 'EVALUATE_SCENE' }>;

/** What the pool needs of a `Worker`; tests bring their own. */
export type SolverWorker = Pick<
  Worker,
  'postMessage' | 'terminate' | 'onmessage' | 'onerror' | 'onmessageerror'
>;

type NavigatorLike = Pick<Navigator, 'hardwareConcurrency' | 'userAgent' | 'maxTouchPoints'>;

/** Number of cores less one for the page itself: 1 to 6, at most 4 on a phone or tablet. */
export function resolveWorkerCount(device: Partial<NavigatorLike> = globalThis.navigator): number {
  const { hardwareConcurrency = 2, userAgent = '', maxTouchPoints = 0 } = device ?? {};
  // An iPad says that it is a Mac, but no Mac has a touch screen
  const isMobile =
    /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent) ||
    (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
  const most = isMobile ? MAX_WORKERS_ON_PHONE : MAX_WORKERS;
  return Math.max(1, Math.min(most, Math.floor(hardwareConcurrency) - 1));
}

function startSimulationWorker(): SolverWorker {
  return new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module' });
}

/** Why there is no result. */
export type SolverFailure = 'failed' | 'no-answer';

/** Settings of a `SolverPool`. */
export interface SolverPoolOptions {
  readonly onResult: (result: SimulationWorkerResponse) => void;
  /** `failed`: nothing could compute it, and no answer comes. `no-answer`: one can still come, or never. */
  readonly onFailure?: (failure: SolverFailure) => void;
  /** 0 computes on the calling thread, before `post` returns. */
  readonly workerCount?: number;
  readonly startWorker?: () => SolverWorker;
}

/** The evaluation in work. */
interface Job {
  readonly request: EvaluationRequest;
  readonly results: SimulationWorkerResponse[];
  /** The part that each worker has not answered yet, or parts, once another one has failed. */
  readonly open: Map<WorkPart, SolverWorker>;
}

/** Simulation workers behind the interface of one. Takes one evaluation at a time. */
export class SolverPool {
  private readonly onResult: (result: SimulationWorkerResponse) => void;
  private readonly onFailure: (failure: SolverFailure) => void;
  private readonly startWorker: () => SolverWorker;
  private readonly fullCount: number;
  private readonly watch = new SilenceWatch(() => this.onFailure('no-answer'));
  private readonly workers: SolverWorker[] = [];
  /** How many workers there may be: fewer after each one that failed. */
  private allowed: number;
  /** Last state of every loudspeaker sent, for workers that start later. */
  private readonly speakers = new Map<string, SpeakerDefinition>();
  /** Computes here when no worker is left. */
  private engine: SimulationWorkerEngine | null = null;
  private job: Job | null = null;
  private isDisposed = false;

  constructor({ onResult, onFailure, workerCount, startWorker }: SolverPoolOptions) {
    this.onResult = onResult;
    this.onFailure = onFailure ?? (() => undefined);
    this.startWorker = startWorker ?? startSimulationWorker;
    this.fullCount = workerCount ?? (typeof Worker === 'undefined' ? 0 : resolveWorkerCount());
    this.allowed = this.fullCount;
  }

  /** Same messages as for one worker. The answer to an evaluation comes through `onResult`. */
  public post(message: SimulationWorkerRequest): void {
    if (this.isDisposed) return;
    if (message.type === 'EVALUATE_SCENE') {
      this.evaluate(message);
      return;
    }
    if (message.type === 'UPSERT_SPEAKERS') {
      for (const speaker of message.speakers) this.speakers.set(speaker.id, speaker);
    } else {
      this.speakers.delete(message.speakerId);
    }
    this.engine?.handleMessage(message);
    for (const worker of [...this.workers]) this.send(worker, message);
  }

  public dispose(): void {
    this.isDisposed = true;
    this.restart();
  }

  /** Drops the evaluation in work, and starts all workers anew with the next one. */
  public restart(): void {
    this.watch.stop();
    this.job = null;
    this.engine = null;
    this.allowed = this.fullCount;
    for (const worker of this.workers.splice(0)) stop(worker);
  }

  private evaluate(request: EvaluationRequest): void {
    while (this.workers.length < this.allowed) this.addWorker();
    const workers = [...this.workers];
    if (workers.length === 0) {
      this.job = null;
      this.evaluateHere(request);
      return;
    }
    const job: Job = { request, results: [], open: new Map() };
    this.job = job;
    this.watch.start();
    const parts = workers.map((_, index): WorkPart => ({ index, count: workers.length }));
    // All before the first is sent: one that fails at once hands its part to another
    parts.forEach((part, i) => job.open.set(part, workers[i]));
    parts.forEach((part, i) => {
      if (this.job === job && job.open.get(part) === workers[i])
        this.send(workers[i], { ...request, part });
    });
  }

  private addWorker(): void {
    let worker: SolverWorker;
    try {
      worker = this.startWorker();
    } catch {
      this.allowed = this.workers.length;
      return;
    }
    worker.onmessage = ({
      data,
    }: MessageEvent<SimulationWorkerResponse | SimulationWorkerSign>) => {
      this.watch.hear();
      if (data.type === 'SCENE_RESULT') this.collect(data);
    };
    worker.onerror = () => this.drop(worker);
    worker.onmessageerror = () => this.drop(worker);
    this.workers.push(worker);
    if (this.speakers.size > 0) {
      this.send(worker, { type: 'UPSERT_SPEAKERS', speakers: [...this.speakers.values()] });
    }
  }

  private send(worker: SolverWorker, message: SimulationWorkerRequest): void {
    try {
      worker.postMessage(message);
    } catch {
      this.drop(worker);
    }
  }

  /** Goes on without a worker that did not start, or died: the others take over its parts. */
  private drop(worker: SolverWorker): void {
    const at = this.workers.indexOf(worker);
    if (at < 0) return;
    this.watch.hear();
    this.workers.splice(at, 1);
    this.allowed = this.workers.length;
    stop(worker);

    const { job } = this;
    if (!job) return;
    const lost = [...job.open].filter(([, owner]) => owner === worker).map(([part]) => part);
    for (const [i, part] of lost.entries()) {
      if (this.job !== job) return;
      if (this.workers.length === 0) {
        this.job = null;
        this.evaluateHere(job.request);
        return;
      }
      const heir = this.workers[i % this.workers.length];
      job.open.set(part, heir);
      this.send(heir, { ...job.request, part });
    }
  }

  private evaluateHere(request: EvaluationRequest): void {
    this.watch.stop();
    let result: SimulationWorkerResponse | null;
    try {
      result = this.computeHere(request);
    } catch {
      // The project was to blame, not the workers: the next one gets them again
      this.engine = null;
      this.allowed = this.fullCount;
      this.onFailure('failed');
      return;
    }
    if (result) this.onResult(result);
  }

  private computeHere(request: EvaluationRequest): SimulationWorkerResponse | null {
    if (!this.engine) {
      this.engine = new SimulationWorkerEngine(true);
      if (this.speakers.size > 0) {
        this.engine.handleMessage({
          type: 'UPSERT_SPEAKERS',
          speakers: [...this.speakers.values()],
        });
      }
    }
    return this.engine.handleMessage(request);
  }

  private collect(result: SimulationWorkerResponse): void {
    const { job } = this;
    if (!job || result.requestId !== job.request.requestId || !result.part) return;
    const { index } = result.part;
    const part = [...job.open.keys()].find((open) => open.index === index);
    if (!part) return;
    job.open.delete(part);
    job.results.push(result);
    if (job.open.size > 0) return;
    this.job = null;
    this.watch.stop();
    this.onResult(joinParts(job.results));
  }
}

function stop(worker: SolverWorker): void {
  worker.onmessage = null;
  worker.onerror = null;
  worker.onmessageerror = null;
  worker.terminate();
}

/** The answer of one worker to the whole request, from those of several to its parts, in any order. */
export function joinParts(parts: readonly SimulationWorkerResponse[]): SimulationWorkerResponse {
  const [{ part: _part, micPlaces: _places, ...first }, ...others] = parts;
  const { planGrid, sectionGrid, levelProfile } = first;
  for (const { part, ...other } of others) {
    if (!part) continue;
    if (planGrid && other.planGrid) {
      copyRows(planGrid.splDb, other.planGrid.splDb, planGrid.cols, part);
      copyRows(planGrid.surfaceMask, other.planGrid.surfaceMask, planGrid.cols, part);
    }
    if (sectionGrid && other.sectionGrid) {
      copyRows(sectionGrid.splDb, other.sectionGrid.splDb, sectionGrid.cols, part);
    }
    if (levelProfile && other.levelProfile) copyProfile(levelProfile, other.levelProfile, part);
  }
  return {
    ...first,
    planGrid: planGrid && {
      ...planGrid,
      stats: computeCoverageStatistics(planGrid.splDb, planGrid.surfaceMask),
    },
    // In the order of the project
    virtualMics: parts
      .flatMap(({ virtualMics, micPlaces = [] }) =>
        virtualMics.map((mic, i) => ({ mic, place: micPlaces[i] })),
      )
      .sort((a, b) => a.place - b.place)
      .map(({ mic }) => mic),
    computeTimeMs: Math.max(...parts.map(({ computeTimeMs }) => computeTimeMs)),
  };
}

function copyRows<T extends Float32Array | Uint8Array>(
  into: T,
  from: T,
  cols: number,
  part: WorkPart,
): void {
  for (let row = part.index; row * cols < into.length; row += part.count) {
    into.set(from.subarray(row * cols, (row + 1) * cols), row * cols);
  }
}

function copyProfile(into: LevelProfile, from: LevelProfile, part: WorkPart): void {
  let start = 0;
  into.areas.forEach((area, a) => {
    const other = from.areas[a];
    const pairs = [
      [area.allDb, other.allDb],
      ...area.groups.map(({ levelsDb }, g) => [levelsDb, other.groups[g].levelsDb]),
    ];
    for (let i = 0; i < area.allDb.length; i++) {
      if (!isInPart(start + i, part)) continue;
      for (const [levels, own] of pairs) levels[i] = own[i];
    }
    start += area.allDb.length;
  });
}
