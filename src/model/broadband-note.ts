// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * The note of a project from before December 2026, when a broadband map had one tone per 1/3 octave.
 * Files, saved projects and the session say with `finerBroadband` that there is nothing left to tell. The
 * field stands beside the scene: it changes no figure, and an undo must not bring the note back.
 */

import type { ProjectScene } from './project-types.js';

/** What everything that stores a scene can hold with it. Absent in what older versions have written. */
export interface BroadbandMark {
  /** The project is newer than the finer broadband maps, or its user knows about them. */
  readonly finerBroadband?: true;
}

/** The fields to store with a scene. */
export function markBroadband(isNoteDue: boolean): BroadbandMark {
  return isNoteDue ? {} : { finerBroadband: true };
}

/** True for what an older version has written: its broadband figures were others. */
export function isBroadbandNoteDue(
  stored: { readonly finerBroadband?: unknown },
  scene: Pick<ProjectScene, 'broadbandPrecision'>,
): boolean {
  return stored.finerBroadband !== true && scene.broadbandPrecision === undefined;
}
