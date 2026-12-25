// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Broadband weighted contours, subband average, and ISO 1/3-octave single-band
 * options for the `<wss-topbar>` frequency selector, and widths of a single band.
 */

import type { AnalysisBandSelection } from '../../model/project-types.js';
import {
  BANDWIDTH_OCTAVES,
  matchBandwidthKey,
  type BandwidthKey,
} from '../../physics/analysis-bands.js';

/** ISO 1/3-octave center frequencies available for single-band SPL analysis. */
export const SINGLE_BAND_FREQUENCIES_HZ = [
  25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600,
  2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000,
] as const;

/** Union of ISO 1/3-octave single-band frequencies in hertz. */
export type SingleBandHz = (typeof SINGLE_BAND_FREQUENCIES_HZ)[number];

/** Option key identifying a broadband contour or the center frequency of a single band. */
export type BandOptionKey =
  'pink-A' | 'pink-C' | 'pink-Z' | 'music-A' | 'music-C' | 'sub-band' | `hz-${number}`;

/** Selectable frequency-band entry in the topbar analysis selector. */
export interface BandOptionEntry {
  readonly key: BandOptionKey;
  readonly label: string;
  readonly selection: AnalysisBandSelection;
}

/** Ordered list of broadband weighted and 1/3-octave single-band analysis options. */
export const ANALYSIS_BAND_OPTIONS: readonly BandOptionEntry[] = [
  {
    key: 'pink-A',
    label: 'Broadband Pink (dBA)',
    selection: {
      kind: 'band-average',
      label: 'Broadband Pink (A-Weighted)',
      minHz: 31.5,
      maxHz: 16000,
      weighting: 'A',
      spectrumShape: 'pink',
    },
  },
  {
    key: 'pink-C',
    label: 'Broadband Pink (dBC)',
    selection: {
      kind: 'band-average',
      label: 'Broadband Pink (C-Weighted)',
      minHz: 31.5,
      maxHz: 16000,
      weighting: 'C',
      spectrumShape: 'pink',
    },
  },
  {
    key: 'pink-Z',
    label: 'Broadband Pink (dBZ)',
    selection: {
      kind: 'band-average',
      label: 'Broadband Pink (Z-Weighted)',
      minHz: 31.5,
      maxHz: 16000,
      weighting: 'Z',
      spectrumShape: 'pink',
    },
  },
  {
    key: 'music-A',
    label: 'Live Music Contour (dBA)',
    selection: {
      kind: 'band-average',
      label: 'Live Music Contour (A-Weighted)',
      minHz: 31.5,
      maxHz: 16000,
      weighting: 'A',
      spectrumShape: 'music',
    },
  },
  {
    key: 'music-C',
    label: 'Live Music Contour (dBC)',
    selection: {
      kind: 'band-average',
      label: 'Live Music Contour (C-Weighted)',
      minHz: 31.5,
      maxHz: 16000,
      weighting: 'C',
      spectrumShape: 'music',
    },
  },
  {
    key: 'sub-band',
    label: 'Subband Average (31.5–100 Hz dBC)',
    selection: {
      kind: 'band-average',
      label: 'Subband (31.5–100 Hz dBC)',
      minHz: 31.5,
      maxHz: 100,
      weighting: 'C',
      spectrumShape: 'pink',
    },
  },
  ...SINGLE_BAND_FREQUENCIES_HZ.map(createSingleBandOption),
];

/** `63 Hz`, `1.25 kHz`, with up to 5 digits for a frequency read from a file or from the page address. */
export function formatBandFrequency(hz: number): string {
  const round = (value: number): number => Number(value.toPrecision(5));
  return hz >= 1000 ? `${round(hz / 1000)} kHz` : `${round(hz)} Hz`;
}

function createSingleBandOption(hz: number): BandOptionEntry {
  return {
    key: `hz-${hz}`,
    label: formatBandFrequency(hz),
    selection: { kind: 'single', frequencyHz: hz },
  };
}

/** Single-band options in order of frequency, with the current one when it is not an ISO center. */
export function listSingleBandOptions(current: AnalysisBandSelection): readonly BandOptionEntry[] {
  const frequenciesHz = new Set<number>(SINGLE_BAND_FREQUENCIES_HZ);
  if (current.kind === 'single') frequenciesHz.add(current.frequencyHz);
  return [...frequenciesHz].sort((a, b) => a - b).map(createSingleBandOption);
}

/** Maps an `AnalysisBandSelection` back to its corresponding `<select>` option key. */
export function matchBandOptionKey(sel: AnalysisBandSelection): string {
  if (sel.kind === 'single') {
    return `hz-${sel.frequencyHz}`;
  }
  if (sel.maxHz <= 125) {
    return 'sub-band';
  }
  return `${sel.spectrumShape}-${sel.weighting}`;
}

/** Selectable width of a single band in the Analysis popover. */
export interface BandwidthOptionEntry {
  /** `other` is a width that only a project file can hold. */
  readonly key: BandwidthKey | 'other';
  readonly label: string;
  /** Text of the Analysis button in the topbar. */
  readonly shortLabel: string;
  readonly octaves: number;
}

/** Ordered list of the widths of a single band. */
export const BANDWIDTH_OPTIONS: readonly BandwidthOptionEntry[] = [
  { key: 'tone', label: 'Pure tone', shortLabel: 'Tone', octaves: BANDWIDTH_OCTAVES.tone },
  { key: 'third', label: '1/3 octave', shortLabel: '1/3 oct', octaves: BANDWIDTH_OCTAVES.third },
  { key: 'octave', label: '1 octave', shortLabel: '1 oct', octaves: BANDWIDTH_OCTAVES.octave },
  { key: 'three', label: '3 octaves', shortLabel: '3 oct', octaves: BANDWIDTH_OCTAVES.three },
];

/** Returns the entry of a width in octaves, made to measure when it is not in the list. */
export function resolveBandwidthOption(octaves: number): BandwidthOptionEntry {
  const key = matchBandwidthKey(octaves);
  const rounded = Number(octaves.toPrecision(2));
  return (
    BANDWIDTH_OPTIONS.find((o) => o.key === key) ?? {
      key: 'other',
      label: `${rounded} octaves`,
      shortLabel: `${rounded} oct`,
      octaves,
    }
  );
}
