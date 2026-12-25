// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Summation between sources: with their phase, as power, or with their phase in the low end only.
 * Hybrid moves from one to the other over the octave centred on the transition frequency.
 */

import type { ProjectScene, SummationMode, SummationSettings } from '../model/project-types.js';

/** Transition of the hybrid mode when the scene has none, in hertz. */
export const DEFAULT_TRANSITION_HZ = 250;
/** Lowest transition of the hybrid mode, in hertz. */
export const MIN_TRANSITION_HZ = 20;
/** Highest transition of the hybrid mode, in hertz. */
export const MAX_TRANSITION_HZ = 20000;

/** Every summation mode, the default first. */
export const SUMMATION_MODES: readonly SummationMode[] = ['coherent', 'hybrid', 'power'];

/** Summation in force in `scene`: with phase, and 250 Hz, unless it holds usable values. */
export function resolveSummationSettings(
  scene: Pick<ProjectScene, 'summation'>,
): SummationSettings {
  const { mode, transitionHz } = scene.summation ?? {};
  return {
    mode: SUMMATION_MODES.find((known) => known === mode) ?? 'coherent',
    transitionHz:
      typeof transitionHz === 'number' && Number.isFinite(transitionHz)
        ? Math.max(MIN_TRANSITION_HZ, Math.min(MAX_TRANSITION_HZ, transitionHz))
        : DEFAULT_TRANSITION_HZ,
  };
}

/** Share of the energy computed with phase between sources: 1, 0, or in between. */
export function computeCoherentShare(frequencyHz: number, settings: SummationSettings): number {
  if (settings.mode !== 'hybrid') {
    return settings.mode === 'power' ? 0 : 1;
  }
  const u = Math.log2(frequencyHz / settings.transitionHz);
  if (u <= -0.5) return 1;
  if (u >= 0.5) return 0;
  return 0.5 * (1 - Math.sin(Math.PI * u));
}

/** Mean of `computeCoherentShare` from `lowHz` to `highHz`, each octave counting the same. */
export function computeMeanCoherentShare(
  lowHz: number,
  highHz: number,
  settings: SummationSettings,
): number {
  if (settings.mode !== 'hybrid' || highHz <= lowHz) {
    return computeCoherentShare(lowHz, settings);
  }
  const u0 = Math.log2(lowHz / settings.transitionHz);
  const u1 = Math.log2(highHz / settings.transitionHz);
  return (integrateShare(u1) - integrateShare(u0)) / (u1 - u0);
}

/** Integral of the share over `u`, the distance to the transition in octaves. */
function integrateShare(u: number): number {
  if (u <= -0.5) return u;
  if (u >= 0.5) return 0;
  return 0.5 * u - 0.25 + Math.cos(Math.PI * u) / (2 * Math.PI);
}
