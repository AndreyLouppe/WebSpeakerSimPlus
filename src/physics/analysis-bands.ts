// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Width and edges of a single analysis band: a pure tone, or a band of pink noise centred on one
 * frequency.
 */

import type { AnalysisBandSelection } from '../model/project-types.js';

type SingleBandSelection = Extract<AnalysisBandSelection, { kind: 'single' }>;

/** Widths offered by the interface and by the page address, in octaves. */
export const BANDWIDTH_OCTAVES = { tone: 0, third: 1 / 3, octave: 1, three: 3 } as const;

/** Key of a width offered by the interface. */
export type BandwidthKey = keyof typeof BANDWIDTH_OCTAVES;

/** Widest analysis band, in octaves. */
const MAX_BANDWIDTH_OCTAVES = 3;

/** Lower limit of a band in Hz, where the loudspeaker data end. */
const MIN_BAND_EDGE_HZ = 20;
/** Upper limit of a band in Hz, where the loudspeaker data end. */
const MAX_BAND_EDGE_HZ = 20000;

/** 0 for a pure tone, otherwise the width in octaves, at most 3. */
export function resolveBandwidthOctaves(selection: AnalysisBandSelection): number {
  if (selection.kind !== 'single') {
    return 0;
  }
  const octaves = selection.bandwidthOctaves;
  if (octaves === undefined || !Number.isFinite(octaves) || octaves <= 0) {
    return 0;
  }
  return Math.min(MAX_BANDWIDTH_OCTAVES, octaves);
}

/** Key of the width in octaves, or `null` for a width that only a project file can hold. */
export function matchBandwidthKey(octaves: number): BandwidthKey | null {
  const keys = Object.keys(BANDWIDTH_OCTAVES) as BandwidthKey[];
  return keys.find((key) => Math.abs(BANDWIDTH_OCTAVES[key] - octaves) < 0.005) ?? null;
}

/** The same selection with another width; a pure tone has no `bandwidthOctaves`. */
export function applyBandwidth(
  selection: SingleBandSelection,
  octaves: number,
): SingleBandSelection {
  const { frequencyHz } = selection;
  const bandwidthOctaves = resolveBandwidthOctaves({
    kind: 'single',
    frequencyHz,
    bandwidthOctaves: octaves,
  });
  return bandwidthOctaves > 0
    ? { kind: 'single', frequencyHz, bandwidthOctaves }
    : { kind: 'single', frequencyHz };
}

/** Edges of the band, `centre / 2^(width/2)` and `centre * 2^(width/2)`, kept within 20 Hz to 20 kHz. */
export function resolveBandEdgesHz(
  centerHz: number,
  bandwidthOctaves: number,
): { readonly lowHz: number; readonly highHz: number } {
  const halfWidth = Math.pow(2, bandwidthOctaves / 2);
  const clamp = (hz: number): number => Math.max(MIN_BAND_EDGE_HZ, Math.min(MAX_BAND_EDGE_HZ, hz));
  return { lowHz: clamp(centerHz / halfWidth), highHz: clamp(centerHz * halfWidth) };
}
