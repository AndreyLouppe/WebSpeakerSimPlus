// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Main-thread Simulation Controller (`src/physics/sim-controller.ts`) coordinating
 * coarse-to-fine progressive worker evaluation with zero-backlog request coalescing.
 */

import type { ProjectStore } from '../model/project-store.js';
import type { ProjectScene } from '../model/project-types.js';
import { resolveGridSteps, type GridQuality } from './grid-steps.js';
import { COARSE_PROFILE_STEPS, FINE_PROFILE_STEPS, type LevelProfile } from './level-profile.js';
import type { SimulationWorkerResponse } from './sim-worker-core.js';
import { SolverPool, type SolverFailure } from './solver-pool.js';
import type { PlanGridResult, SectionGridResult } from './summation-solver.js';
import type { VirtualMicResponse } from './virtual-mic-solver.js';

/**
 * Limit on the frequencies computed in an analysis band while the user drags. One octave needs no
 * more; three octaves are up to 0.7 dB off until the fine map follows.
 */
const COARSE_MAX_BAND_SAMPLES = 8;
/** The same for the tones per 1/3 octave of a broadband map: up to 1.5 dB off until the fine map follows. */
const COARSE_MAX_TONES_PER_BAND = 4;

/** Latest evaluated plan grid, side section grid, virtual mic responses, and timing metadata. */
export interface SimulationSnapshot {
  readonly planGrid: PlanGridResult | null;
  readonly sectionGrid: SectionGridResult | null;
  readonly virtualMics: readonly VirtualMicResponse[];
  readonly computeTimeMs: number;
  readonly isRefining: boolean;
  /** Levels against distance in the section plane; null before the first result. */
  readonly levelProfile?: LevelProfile | null;
  /** Set when no result came for the project as it is now: there are no maps, nor levels, then. */
  readonly failure?: SolverFailure;
  /** With `failure`: `retry` was called, and nothing has come yet. */
  readonly isRetrying?: boolean;
}

const EMPTY_SNAPSHOT: SimulationSnapshot = {
  planGrid: null,
  sectionGrid: null,
  virtualMics: [],
  computeTimeMs: 0,
  isRefining: false,
  levelProfile: null,
};

/** Callback invoked whenever `SimulationController` publishes a new `SimulationSnapshot`. */
export type SimulationSnapshotListener = (snapshot: SimulationSnapshot) => void;

/** Whether only the layout pictures differ, which the solver does not know. */
function differsOnlyInPictures(a: ProjectScene, b: ProjectScene): boolean {
  if (a.layoutPictures === b.layoutPictures) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)] as (keyof ProjectScene)[]);
  keys.delete('layoutPictures');
  return [...keys].every((key) => a[key] === b[key]);
}

/** Coordinates coarse-to-fine simulation worker evaluation with request coalescing for `ProjectStore`. */
export class SimulationController {
  private readonly store: ProjectStore;
  private readonly pool: SolverPool;
  private unsubscribeStore: (() => void) | null = null;
  private readonly listeners = new Set<SimulationSnapshotListener>();

  private nextRequestId = 1;
  private inFlight = false;
  private pendingQuality: GridQuality | null = null;
  private refineTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly idleWaiters = new Set<() => void>();
  private lastScene: ProjectScene;

  private latestSnapshot: SimulationSnapshot = EMPTY_SNAPSHOT;

  constructor(store: ProjectStore, preferWebWorker: boolean = true) {
    this.store = store;
    this.lastScene = store.scene;

    this.pool = new SolverPool({
      onResult: (result) => this.onWorkerResult(result),
      onFailure: (failure) => this.onFailure(failure),
      workerCount: preferWebWorker ? undefined : 0,
    });

    this.syncCustomSpeakers();

    this.unsubscribeStore = this.store.subscribe((changeKind, isInteractive) => {
      if (changeKind === 'speakers') {
        this.syncCustomSpeakers();
        this.scheduleEvaluation(false);
      } else if (changeKind === 'scene') {
        const { scene } = this.store;
        const isSilent = differsOnlyInPictures(this.lastScene, scene);
        this.lastScene = scene;
        if (!isSilent) this.scheduleEvaluation(isInteractive);
      }
    });

    // Initial evaluation
    this.scheduleEvaluation(false);
  }

  public get snapshot(): SimulationSnapshot {
    return this.latestSnapshot;
  }

  public get isIdle(): boolean {
    return (
      !this.inFlight &&
      this.pendingQuality === null &&
      this.refineTimer === null &&
      this.latestSnapshot.planGrid !== null
    );
  }

  /** Starts all workers anew and computes the project as it is now. */
  public retry(): void {
    this.pool.restart();
    this.inFlight = false;
    this.pendingQuality = null;
    // The line stays until something comes, which can be 10 s
    if (this.latestSnapshot.failure) {
      this.latestSnapshot = { ...this.latestSnapshot, isRetrying: true };
      this.publish();
    }
    this.scheduleEvaluation(false);
  }

  /** Ends with the fine map, or without one when nothing answers: see `failure` of the snapshot. */
  public whenIdle(): Promise<void> {
    const { failure } = this.latestSnapshot;
    // `failed` and at work again: that answer counts
    if (this.isIdle || failure === 'no-answer' || (failure === 'failed' && !this.inFlight)) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.idleWaiters.add(resolve);
    });
  }

  private flushIdleWaitersIfIdle(): void {
    if (this.isIdle) this.wakeIdleWaiters();
  }

  private wakeIdleWaiters(): void {
    const waiters = Array.from(this.idleWaiters);
    this.idleWaiters.clear();
    for (const resolve of waiters) {
      resolve();
    }
  }

  public subscribe(listener: SimulationSnapshotListener): () => void {
    this.listeners.add(listener);
    if (this.latestSnapshot.planGrid || this.latestSnapshot.failure) {
      listener(this.latestSnapshot);
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  public dispose(): void {
    if (this.refineTimer !== null) {
      clearTimeout(this.refineTimer);
      this.refineTimer = null;
    }
    if (this.unsubscribeStore) {
      this.unsubscribeStore();
      this.unsubscribeStore = null;
    }
    this.pool.dispose();
    this.wakeIdleWaiters();
  }

  private syncCustomSpeakers(): void {
    const allCustom = this.store.getCustomSpeakers();
    if (allCustom.length > 0) {
      this.pool.post({
        type: 'UPSERT_SPEAKERS',
        speakers: allCustom,
      });
    }
  }

  public scheduleEvaluation(isInteractive: boolean): void {
    if (this.refineTimer !== null) {
      clearTimeout(this.refineTimer);
      this.refineTimer = null;
    }

    const quality: GridQuality = isInteractive ? 'coarse' : 'fine';
    this.requestQuality(quality);

    if (isInteractive) {
      this.refineTimer = setTimeout(() => {
        this.refineTimer = null;
        this.requestQuality('fine');
      }, 95);
    }
  }

  private requestQuality(quality: GridQuality): void {
    if (this.inFlight) {
      // Upgrade pending quality to 'fine' if requested, otherwise keep 'coarse'
      if (this.pendingQuality !== 'fine') {
        this.pendingQuality = quality;
      }
      return;
    }
    this.dispatchNow(quality);
  }

  private dispatchNow(quality: GridQuality): void {
    const { layoutPictures: _notForTheSolver, ...scene } = this.store.scene;
    const { planStepM, sectionStepM } = resolveGridSteps(scene, quality);

    this.inFlight = true;
    const requestId = this.nextRequestId++;

    this.pool.post({
      type: 'EVALUATE_SCENE',
      requestId,
      scene,
      planStepM,
      sectionStepM,
      maxBandSamples: quality === 'coarse' ? COARSE_MAX_BAND_SAMPLES : undefined,
      maxTonesPerBand: quality === 'coarse' ? COARSE_MAX_TONES_PER_BAND : undefined,
      profileSteps: quality === 'coarse' ? COARSE_PROFILE_STEPS : FINE_PROFILE_STEPS,
    });
  }

  private onWorkerResult(res: SimulationWorkerResponse): void {
    this.inFlight = false;
    const willRefine = this.pendingQuality !== null || this.refineTimer !== null;

    this.latestSnapshot = {
      planGrid: res.planGrid ?? this.latestSnapshot.planGrid,
      sectionGrid: res.sectionGrid ?? this.latestSnapshot.sectionGrid,
      virtualMics: res.virtualMics,
      computeTimeMs: res.computeTimeMs,
      isRefining: willRefine,
      levelProfile: res.levelProfile ?? null,
    };

    this.publish();

    if (this.pendingQuality !== null) {
      const nextQ = this.pendingQuality;
      this.pendingQuality = null;
      this.dispatchNow(nextQ);
    } else {
      this.flushIdleWaitersIfIdle();
    }
  }

  private publish(): void {
    for (const fn of this.listeners) {
      fn(this.latestSnapshot);
    }
  }

  /** The maps of before go: on a project that has changed since, they would pass for its own. */
  private onFailure(failure: SolverFailure): void {
    this.latestSnapshot = { ...EMPTY_SNAPSHOT, failure };
    this.publish();
    if (failure === 'failed') {
      this.inFlight = false;
      const next = this.pendingQuality;
      this.pendingQuality = null;
      // Changed since: worth another try
      if (next !== null) this.dispatchNow(next);
    }
    if (this.latestSnapshot.failure) this.wakeIdleWaiters();
  }
}
