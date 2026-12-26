// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Dedicated Simulation Web Worker entrypoint (`src/physics/sim.worker.ts`).
 */

import {
  SimulationWorkerEngine,
  collectResponseTransferables,
  type SimulationWorkerRequest,
  type SimulationWorkerSign,
} from './sim-worker-core.js';

/** Often enough for `SilenceWatch`, seldom enough to cost nothing. */
const SIGN_INTERVAL_MS = 1000;
let lastSignMs = 0;

/** Tells the page that this worker is slow, not dead. */
function giveSign(): void {
  const now = performance.now();
  if (now - lastSignMs < SIGN_INTERVAL_MS) return;
  lastSignMs = now;
  workerSelf.postMessage({ type: 'WORKING' } satisfies SimulationWorkerSign);
}

const engine = new SimulationWorkerEngine(true, giveSign);

interface DedicatedWorkerScopeLike {
  onmessage: ((event: MessageEvent<SimulationWorkerRequest>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}

const workerSelf = self as unknown as DedicatedWorkerScopeLike;

workerSelf.onmessage = (event: MessageEvent<SimulationWorkerRequest>) => {
  const response = engine.handleMessage(event.data);
  if (response) {
    const transfer = collectResponseTransferables(response);
    workerSelf.postMessage(response, transfer);
  }
};
