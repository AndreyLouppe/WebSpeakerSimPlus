// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Names of the ways to add up separate sources, for the Analysis popover and the charts. */

import type { SummationMode } from '../../model/project-types.js';

/** Selectable summation between sources. */
export interface SummationOptionEntry {
  readonly mode: SummationMode;
  readonly label: string;
}

/** Ordered list of the ways to add up separate sources, the default first. */
export const SUMMATION_OPTIONS: readonly SummationOptionEntry[] = [
  { mode: 'coherent', label: 'With phase' },
  { mode: 'hybrid', label: 'Hybrid' },
  { mode: 'power', label: 'Power' },
];

/** Name of a mode as the interface writes it, or `null` for the default, which stays unsaid. */
export function nameUnusualSummation(mode: SummationMode): string | null {
  if (mode === 'coherent') return null;
  return SUMMATION_OPTIONS.find((option) => option.mode === mode)?.label ?? null;
}
