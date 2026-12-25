// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Speed of a map relative to another one, for the speed criteria of F01 and F02.
 *
 * Only ratios measured in the same run are compared. Both sides take turns, a few milliseconds apart,
 * and the shortest time of each is kept: another program can only make a run longer. Maps are asked
 * for as in the application, by the controller, with its own grid steps and its own limit on the
 * coarse map.
 */

import { expect, vi } from 'vitest';
import { getBuiltinSpeakerMap } from '../../src/library/builtin-speakers.js';
import { DEMO_VENUE_PRESETS } from '../../src/library/demo-presets.js';
import { ProjectStore } from '../../src/model/project-store.js';
import type { ProjectScene } from '../../src/model/project-types.js';
import { SimulationController } from '../../src/physics/sim-controller.js';
import {
  SimulationWorkerEngine,
  type SimulationWorkerRequest,
} from '../../src/physics/sim-worker-core.js';
import { ANALYSIS_BAND_OPTIONS } from '../../src/ui/topbar/analysis-band-options.js';

export type EvaluationRequest = Extract<SimulationWorkerRequest, { type: 'EVALUATE_SCENE' }>;

export const SPEED_TEST_OPTIONS = { timeout: 60_000 };
/** Allowance for the noise left in a ratio of two shortest times, checked in `F01-speed.test.ts`. */
export const NOISE = 1.1;

export const DEMO_VENUES = DEMO_VENUE_PRESETS.map((p) => ({ id: p.id, scene: p.createScene() }));
export const BROADBAND = ANALYSIS_BAND_OPTIONS.find((o) => o.key === 'pink-A')!.selection;

const engine = new SimulationWorkerEngine(true);
engine.handleMessage({ type: 'UPSERT_SPEAKERS', speakers: [...getBuiltinSpeakerMap().values()] });

/** The request the application sends for this scene: first fine, or coarse during a drag. */
export function captureRequest(scene: ProjectScene, quality: 'fine' | 'coarse'): EvaluationRequest {
  const requests: EvaluationRequest[] = [];
  const spy = vi
    .spyOn(SimulationWorkerEngine.prototype, 'handleMessage')
    .mockImplementation((msg) => {
      if (msg.type !== 'EVALUATE_SCENE') return null;
      requests.push(msg);
      return {
        type: 'SCENE_RESULT',
        requestId: msg.requestId,
        planGrid: null,
        sectionGrid: null,
        virtualMics: [],
        computeTimeMs: 0,
      };
    });
  try {
    const controller = new SimulationController(new ProjectStore(scene), false);
    controller.scheduleEvaluation(true);
    controller.dispose();
  } finally {
    spy.mockRestore();
  }
  const [fine, coarse] = requests;
  expect(coarse.planStepM).toBeGreaterThan(fine.planStepM);
  // The maps only: microphones cost the same in every band.
  return { ...(quality === 'fine' ? fine : coarse), includeVirtualMics: false };
}

export function computePlan(request: EvaluationRequest): Float32Array {
  return engine.handleMessage(request)!.planGrid!.splDb;
}

export interface Measurement {
  shortestMs: number;
  plan: Float32Array;
}

/**
 * Runs the requests in turn and keeps the shortest time of each. The first one is the reference: as
 * long as another one is above `limit` times its duration, goes on for up to 6 s, so that a busy
 * machine does not fail the test. Slow code stays slow however often it runs. With `bothWays`, it also
 * goes on while the reference itself is the slow one.
 */
export function measureInTurn(
  requests: readonly EvaluationRequest[],
  limit: number,
  bothWays = false,
): Measurement[] {
  const results: Measurement[] = requests.map(() => ({
    shortestMs: Infinity,
    plan: new Float32Array(0),
  }));
  const start = performance.now();
  const isAboveLimit = (): boolean =>
    results.some(
      (r) =>
        r.shortestMs >= limit * results[0].shortestMs ||
        (bothWays && results[0].shortestMs >= limit * r.shortestMs),
    );
  for (let turn = 0; ; turn++) {
    const elapsedMs = performance.now() - start;
    if (turn >= 3 && elapsedMs > (isAboveLimit() ? 6000 : 500)) return results;
    requests.forEach((request, i) => {
      const before = performance.now();
      const plan = computePlan(request);
      results[i].shortestMs = Math.min(results[i].shortestMs, performance.now() - before);
      results[i].plan = plan;
    });
  }
}

export function computeLargestChangeDb(a: Float32Array, b: Float32Array): number {
  return a.reduce((largest, level, i) => Math.max(largest, Math.abs(level - b[i])), 0);
}
