// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Runs auto splay beside the user interface: in a worker, or in short steps where there is none. */

import type { SpeakerDefinition } from '../library/speaker-schema.js';
import type { LineArrayInstance, ProjectScene } from '../model/project-types.js';
import { proposeSplay, searchSplay, type SplayOptions, type SplayProposal } from './auto-splay.js';

/** What the worker needs; of the library, the loudspeakers of the array only. */
export interface SplayRequest {
  readonly scene: ProjectScene;
  readonly array: LineArrayInstance;
  readonly speakers: readonly SpeakerDefinition[];
  readonly options: SplayOptions;
}

/** What the worker sends: the share done, now and then, and at last the proposal. */
export type SplayAnswer =
  | { readonly type: 'progress'; readonly share: number }
  | { readonly type: 'result'; readonly proposal: SplayProposal | null };

/** How a run ended. `proposal` is null when no chosen zone lies on the axis. */
export type SplayOutcome =
  | { readonly kind: 'done'; readonly proposal: SplayProposal | null }
  | { readonly kind: 'stopped' }
  | { readonly kind: 'failed'; readonly message: string };

/** In the same thread, the longest time without a pause. */
const SLICE_MS = 30;

/** One run at a time: a new one stops the one before. */
export class AutoSplayRunner {
  private stopRun: (() => void) | null = null;

  constructor(private readonly preferWebWorker: boolean = true) {}

  /** Whether a run goes on. */
  public get isRunning(): boolean {
    return this.stopRun !== null;
  }

  /** Proposes angles for `array`, which stays the same object in the proposal when nothing is better. */
  public async run(
    scene: ProjectScene,
    array: LineArrayInstance,
    speakers: ReadonlyMap<string, SpeakerDefinition>,
    options: SplayOptions,
    onProgress?: (share: number) => void,
  ): Promise<SplayOutcome> {
    this.stop();
    const used = new Set(array.boxes.map(({ speakerId }) => speakerId));
    const request: SplayRequest = {
      scene,
      array,
      speakers: [...used].flatMap((id) => speakers.get(id) ?? []),
      options,
    };
    const stopper = new AbortController();
    const stop = (): void => stopper.abort();
    this.stopRun = stop;
    try {
      const proposal =
        (await runInWorker(request, stopper.signal, onProgress, this.preferWebWorker)) ??
        (await runInSteps(request, stopper.signal, onProgress));
      return proposal === 'stopped' ? { kind: 'stopped' } : { kind: 'done', ...proposal };
    } catch (error) {
      return { kind: 'failed', message: error instanceof Error ? error.message : String(error) };
    } finally {
      if (this.stopRun === stop) this.stopRun = null;
    }
  }

  /** Ends the run at once: its outcome is `stopped`. */
  public stop(): void {
    this.stopRun?.();
    this.stopRun = null;
  }
}

type RunEnd = { readonly proposal: SplayProposal | null } | 'stopped';

/** The side of the worker. */
export function answerSplayRequest(
  { scene, array, speakers, options }: SplayRequest,
  send: (answer: SplayAnswer) => void,
): void {
  const library = new Map(speakers.map((speaker) => [speaker.id, speaker]));
  const proposal = proposeSplay(scene, array, library, options, (share) =>
    send({ type: 'progress', share }),
  );
  send({ type: 'result', proposal });
}

/** Null when no worker can be had: none in this browser, or its file does not load. */
function runInWorker(
  request: SplayRequest,
  signal: AbortSignal,
  onProgress: ((share: number) => void) | undefined,
  preferWebWorker: boolean,
): Promise<RunEnd | null> {
  if (!preferWebWorker || typeof Worker === 'undefined') return Promise.resolve(null);
  let worker: Worker;
  try {
    worker = new Worker(new URL('./auto-splay.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return Promise.resolve(null);
  }
  return new Promise<RunEnd | null>((resolve) => {
    signal.addEventListener('abort', () => resolve('stopped'));
    worker.onerror = () => resolve(null);
    worker.onmessage = ({ data }: MessageEvent<SplayAnswer>) => {
      if (data.type === 'progress') onProgress?.(data.share);
      else resolve({ proposal: restorePresent(data.proposal, request.array) });
    };
    worker.postMessage(request);
  }).finally(() => worker.terminate());
}

/** A message holds copies: an array that did not change is the caller's own again. */
function restorePresent(
  proposal: SplayProposal | null,
  present: LineArrayInstance,
): SplayProposal | null {
  if (!proposal) return null;
  const { array } = proposal;
  const isPresent =
    array.tiltDeg === present.tiltDeg &&
    array.boxes.every(({ splayDeg }, i) => i === 0 || splayDeg === present.boxes[i].splayDeg);
  return isPresent ? { ...proposal, array: present } : proposal;
}

async function runInSteps(
  { scene, array, speakers, options }: SplayRequest,
  signal: AbortSignal,
  onProgress: ((share: number) => void) | undefined,
): Promise<RunEnd> {
  const library = new Map(speakers.map((speaker) => [speaker.id, speaker]));
  const search = searchSplay(scene, array, library, options);
  let sliceEnd = performance.now() + SLICE_MS;
  for (;;) {
    if (signal.aborted) return 'stopped';
    const step = search.next();
    if (step.done) return { proposal: step.value };
    if (performance.now() < sliceEnd) continue;
    onProgress?.(step.value);
    await new Promise((resolve) => setTimeout(resolve));
    sliceEnd = performance.now() + SLICE_MS;
  }
}
