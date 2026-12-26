// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Worker of its own for auto splay, so that the maps go on meanwhile. It is stopped by ending it. */

import { answerSplayRequest, type SplayAnswer, type SplayRequest } from './auto-splay-runner.js';

interface DedicatedWorkerScopeLike {
  onmessage: ((event: MessageEvent<SplayRequest>) => void) | null;
  postMessage(message: SplayAnswer): void;
}

const workerSelf = self as unknown as DedicatedWorkerScopeLike;

workerSelf.onmessage = ({ data }) => {
  answerSplayRequest(data, (answer) => workerSelf.postMessage(answer));
};
