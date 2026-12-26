// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Pure simulation worker message protocol & stateful handler (`src/physics/sim-worker-core.ts`).
 * Decoupled from `WorkerGlobalScope` so unit and integration tests can exercise the exact
 * worker state machine synchronously in Node.
 */

import { getBuiltinSpeakers } from '../library/builtin-speakers.js';
import type { SpeakerDefinition } from '../library/speaker-schema.js';
import type { ProjectScene } from '../model/project-types.js';
import { evaluateLevelProfile, type LevelProfile } from './level-profile.js';
import {
  evaluatePlanGrid,
  evaluateSectionGrid,
  expandSceneRadiators,
  type PlanGridResult,
  type SectionGridResult,
} from './summation-solver.js';
import { evaluateVirtualMicFromRadiators, type VirtualMicResponse } from './virtual-mic-solver.js';
import { isInPart, type WorkPart } from './work-part.js';

/** Discriminated union of request messages accepted by `SimulationWorkerEngine`. */
export type SimulationWorkerRequest =
  | {
      readonly type: 'UPSERT_SPEAKERS';
      readonly speakers: readonly SpeakerDefinition[];
    }
  | {
      readonly type: 'REMOVE_SPEAKER';
      readonly speakerId: string;
    }
  | {
      readonly type: 'EVALUATE_SCENE';
      readonly requestId: number;
      readonly scene: ProjectScene;
      readonly planStepM: number;
      readonly sectionStepM: number;
      /** Upper limit of the number of frequencies computed in an analysis band, for a quick preview. */
      readonly maxBandSamples?: number;
      /** Upper limit of the tones per 1/3 octave of a broadband map, for a quick preview. */
      readonly maxTonesPerBand?: number;
      /** Steps of the levels against distance, shared by all areas. Without it, no profile. */
      readonly profileSteps?: number;
      readonly includePlanGrid?: boolean;
      readonly includeSectionGrid?: boolean;
      readonly includeVirtualMics?: boolean;
      /** The share of one of several workers: rows of the maps, points of the profile, microphones. */
      readonly part?: WorkPart;
    };

/** Scene evaluation response payload emitted by `SimulationWorkerEngine`. */
export interface SimulationWorkerResponse {
  readonly type: 'SCENE_RESULT';
  readonly requestId: number;
  readonly computeTimeMs: number;
  readonly planGrid: PlanGridResult | null;
  readonly sectionGrid: SectionGridResult | null;
  readonly virtualMics: readonly VirtualMicResponse[];
  /** Null when the request has no `profileSteps`. */
  readonly levelProfile?: LevelProfile | null;
  /** The part that was asked for. The maps have their full size, with 0 at the other rows. */
  readonly part?: WorkPart;
  /** With `part`: place of each of `virtualMics` among the microphones of the project. */
  readonly micPlaces?: readonly number[];
}

/** Sent now and then during an evaluation, before its response: the worker is slow, not dead. */
export interface SimulationWorkerSign {
  readonly type: 'WORKING';
}

/** Stateful simulation worker engine storing speaker definitions and evaluating scene grids and virtual mics. */
export class SimulationWorkerEngine {
  private readonly speakers = new Map<string, SpeakerDefinition>();

  /** `onProgress` is called many times during an evaluation. */
  constructor(
    seedBuiltinSpeakers: boolean = true,
    private readonly onProgress?: () => void,
  ) {
    if (seedBuiltinSpeakers) {
      for (const spk of getBuiltinSpeakers()) {
        this.speakers.set(spk.id, spk);
      }
    }
  }

  public getSpeakerCount(): number {
    return this.speakers.size;
  }

  public handleMessage(msg: SimulationWorkerRequest): SimulationWorkerResponse | null {
    switch (msg.type) {
      case 'UPSERT_SPEAKERS': {
        for (const spk of msg.speakers) {
          this.speakers.set(spk.id, spk);
        }
        return null;
      }
      case 'REMOVE_SPEAKER': {
        this.speakers.delete(msg.speakerId);
        return null;
      }
      case 'EVALUATE_SCENE': {
        const t0 = performance.now();
        const includePlan = msg.includePlanGrid ?? true;
        const includeSection = msg.includeSectionGrid ?? true;
        const includeMics = msg.includeVirtualMics ?? true;
        const { part } = msg;
        const options = {
          maxBandSamples: msg.maxBandSamples,
          maxTonesPerBand: msg.maxTonesPerBand,
          part,
          onProgress: this.onProgress,
        };

        const planGrid = includePlan
          ? evaluatePlanGrid(msg.scene, this.speakers, msg.planStepM, options)
          : null;
        const sectionGrid = includeSection
          ? evaluateSectionGrid(msg.scene, this.speakers, msg.sectionStepM, options)
          : null;

        const virtualMics: VirtualMicResponse[] = [];
        const micPlaces: number[] = [];
        if (includeMics) {
          const radiators = expandSceneRadiators(msg.scene, this.speakers);
          for (const [place, mic] of msg.scene.virtualMics.entries()) {
            if (!mic.enabled || !isInPart(place, part)) continue;
            this.onProgress?.();
            virtualMics.push(evaluateVirtualMicFromRadiators(mic, msg.scene, radiators));
            micPlaces.push(place);
          }
        }

        const levelProfile =
          msg.profileSteps !== undefined
            ? evaluateLevelProfile(msg.scene, this.speakers, msg.profileSteps, options)
            : null;

        return {
          type: 'SCENE_RESULT',
          requestId: msg.requestId,
          computeTimeMs: performance.now() - t0,
          planGrid,
          sectionGrid,
          virtualMics,
          levelProfile,
          ...(part && { part, micPlaces }),
        };
      }
    }
  }
}

/** Collects underlying `ArrayBuffer`s from a `SimulationWorkerResponse` for zero-copy `postMessage` transfer. */
export function collectResponseTransferables(res: SimulationWorkerResponse): ArrayBuffer[] {
  const buffers = new Set<ArrayBuffer>();
  if (res.planGrid) {
    buffers.add(res.planGrid.splDb.buffer as ArrayBuffer);
    buffers.add(res.planGrid.surfaceMask.buffer as ArrayBuffer);
  }
  if (res.sectionGrid) {
    buffers.add(res.sectionGrid.splDb.buffer as ArrayBuffer);
  }
  for (const mic of res.virtualMics) {
    buffers.add(mic.frequenciesHz.buffer as ArrayBuffer);
    buffers.add(mic.magnitudeDbSpl.buffer as ArrayBuffer);
    buffers.add(mic.complexMagnitudeDbSpl.buffer as ArrayBuffer);
    buffers.add(mic.phaseDeg.buffer as ArrayBuffer);
    buffers.add(mic.groupDelayMs.buffer as ArrayBuffer);
  }
  for (const area of res.levelProfile?.areas ?? []) {
    buffers.add(area.xM.buffer as ArrayBuffer);
    buffers.add(area.allDb.buffer as ArrayBuffer);
    for (const { levelsDb } of area.groups) buffers.add(levelsDb.buffer as ArrayBuffer);
  }
  return Array.from(buffers);
}
