// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Names of frequency bands as the tools accept them: `63`, `1k`, `A`, `music-A`, `sub`, `40-100`. */

import { ISO_THIRD_OCTAVE_BANDS_HZ } from 'stagebus/acoustics';
import type { AnalysisBandSelection } from '../../src/model/project-types.js';
import {
  BANDWIDTH_OCTAVES,
  applyBandwidth,
  matchBandwidthKey,
  resolveBandEdgesHz,
  resolveBandwidthOctaves,
  type BandwidthKey,
} from '../../src/physics/analysis-bands.js';
import {
  ANALYSIS_BAND_OPTIONS,
  type BandOptionKey,
} from '../../src/ui/topbar/analysis-band-options.js';
import { ToolError } from './errors.js';
import { short } from './format.js';

const NAMED_BANDS: ReadonlyMap<string, { readonly label: string; readonly key: BandOptionKey }> =
  new Map([
    ['a', { label: 'dBA', key: 'pink-A' }],
    ['c', { label: 'dBC', key: 'pink-C' }],
    ['z', { label: 'dBZ', key: 'pink-Z' }],
    ['music-a', { label: 'music dBA', key: 'music-A' }],
    ['music-c', { label: 'music dBC', key: 'music-C' }],
    ['sub', { label: 'sub', key: 'sub-band' }],
  ]);

const OCTAVES_HZ = [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const FREQUENCY = String.raw`(\d+(?:[.,]\d+)?)\s*(k|khz|hz)?`;
const SINGLE_PATTERN = new RegExp(`^${FREQUENCY}$`);
const RANGE_PATTERN = new RegExp(`^${FREQUENCY}\\s*(?:-|–|to)\\s*${FREQUENCY}$`);
const HELP =
  'Use a frequency in Hz (63, "1k", "1.25k"), a range ("40-100"), "octaves", "thirds", ' +
  '"A", "C", "Z", "music-A", "music-C" or "sub".';

/** One band to compute. */
export interface Band {
  readonly label: string;
  readonly selection: AnalysisBandSelection;
}

/** Reads a list of band names. `octaves` and `thirds` stand for all the centres from 31.5 Hz to 16 kHz. */
export function parseBands(names: readonly (string | number)[], bandwidth: BandwidthKey): Band[] {
  const octaves = BANDWIDTH_OCTAVES[bandwidth];
  const bands = names.flatMap((name) => {
    const text = String(name).trim().toLowerCase();
    if (text === 'octaves') return OCTAVES_HZ.map((hz) => singleBand(hz, octaves));
    if (text === 'thirds') {
      return ISO_THIRD_OCTAVE_BANDS_HZ.filter((hz) => hz >= 31.5 && hz <= 16000).map((hz) =>
        singleBand(hz, octaves),
      );
    }
    return [parseBand(name, bandwidth)];
  });
  return bands.filter((band, i) => bands.findIndex((other) => other.label === band.label) === i);
}

/** Reads one band name. */
export function parseBand(name: string | number, bandwidth: BandwidthKey): Band {
  const text = String(name).trim().toLowerCase();

  const named = NAMED_BANDS.get(text) ?? NAMED_BANDS.get(text.replace(/^db\(?([acz])\)?$/, '$1'));
  if (named) {
    const option = ANALYSIS_BAND_OPTIONS.find((entry) => entry.key === named.key);
    if (option) return { label: named.label, selection: option.selection };
  }

  const single = SINGLE_PATTERN.exec(text);
  if (single) {
    return singleBand(toHertz(name, single[1], single[2]), BANDWIDTH_OCTAVES[bandwidth]);
  }

  const range = RANGE_PATTERN.exec(text);
  if (range) {
    const maxHz = toHertz(name, range[3], range[4]);
    const minHz = toHertz(name, range[1], range[2] ?? (range[4]?.startsWith('k') ? 'hz' : ''));
    if (minHz >= maxHz) throw new ToolError(`Band "${name}": the first frequency must be lower.`);
    const label = formatRange(minHz, maxHz);
    const octaves = Math.log2(maxHz / minHz);
    if (octaves <= BANDWIDTH_OCTAVES.three)
      return singleBand(Math.sqrt(minHz * maxHz), octaves, label);
    // The solver has no wider band: the average of the 1/3-octave centres in the range stands for it.
    return {
      label,
      selection: {
        kind: 'band-average',
        label,
        minHz,
        maxHz,
        weighting: 'Z',
        spectrumShape: 'pink',
      },
    };
  }
  throw new ToolError(`Unknown band "${name}". ${HELP}`);
}

/** Name of a selection found in a project. */
export function describeSelection(selection: AnalysisBandSelection): string {
  if (selection.kind === 'band-average') {
    const isSame = (option: AnalysisBandSelection): boolean =>
      option.kind === 'band-average' &&
      option.minHz === selection.minHz &&
      option.maxHz === selection.maxHz &&
      option.weighting === selection.weighting &&
      option.spectrumShape === selection.spectrumShape;
    const known = ANALYSIS_BAND_OPTIONS.find((option) => isSame(option.selection));
    const named = [...NAMED_BANDS.values()].find(({ key }) => key === known?.key);
    return named?.label ?? selection.label;
  }
  const octaves = resolveBandwidthOctaves(selection);
  const width = matchBandwidthKey(octaves);
  if (width) return `${formatHertz(selection.frequencyHz)}, width ${describeBandwidth(width)}`;
  const { lowHz, highHz } = resolveBandEdgesHz(selection.frequencyHz, octaves);
  return formatRange(lowHz, highHz);
}

/** Words for a width. */
export function describeBandwidth(bandwidth: BandwidthKey): string {
  return {
    tone: '0 (pure tone)',
    third: '1/3 octave',
    octave: '1 octave',
    three: '3 octaves',
  }[bandwidth];
}

/** `63 Hz`, `1.25 kHz`. */
export function formatHertz(hz: number): string {
  return hz >= 1000 ? `${short(hz / 1000)} kHz` : `${short(hz, 1)} Hz`;
}

function formatRange(lowHz: number, highHz: number): string {
  return `${formatHertz(lowHz)}-${formatHertz(highHz)}`;
}

function singleBand(frequencyHz: number, octaves: number, label = formatHertz(frequencyHz)): Band {
  return { label, selection: applyBandwidth({ kind: 'single', frequencyHz }, octaves) };
}

function toHertz(name: string | number, digits: string, unit: string | undefined): number {
  const hz = Number(digits.replace(',', '.')) * (unit?.startsWith('k') ? 1000 : 1);
  if (!(hz >= 20 && hz <= 20000)) {
    throw new ToolError(`Band "${name}": frequencies go from 20 Hz to 20 kHz.`);
  }
  return hz;
}
