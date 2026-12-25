// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import {
  ANALYSIS_BAND_OPTIONS,
  BANDWIDTH_OPTIONS,
  listSingleBandOptions,
  resolveBandwidthOption,
} from './analysis-band-options.js';

describe('analysis-band-options', () => {
  it('adds a frequency outside the list at its place, with its real value', () => {
    const options = listSingleBandOptions({ kind: 'single', frequencyHz: 70 });
    expect(options).toHaveLength(31);
    expect(options.slice(4, 7).map((o) => o.label)).toEqual(['63 Hz', '70 Hz', '80 Hz']);
    expect(options[5]).toEqual({
      key: 'hz-70',
      label: '70 Hz',
      selection: { kind: 'single', frequencyHz: 70 },
    });

    const labels = listSingleBandOptions({ kind: 'single', frequencyHz: 1234.5678 }).map(
      (o) => o.label,
    );
    expect(labels).toContain('1.2346 kHz');
  });

  it('adds nothing for a listed frequency or a broadband selection', () => {
    const singleBands = ANALYSIS_BAND_OPTIONS.filter((o) => o.selection.kind === 'single');
    expect(listSingleBandOptions({ kind: 'single', frequencyHz: 63, bandwidthOctaves: 1 })).toEqual(
      singleBands,
    );
    expect(listSingleBandOptions(ANALYSIS_BAND_OPTIONS[0].selection)).toEqual(singleBands);
  });

  it('shows the real width of a band that only a project file can hold', () => {
    expect(resolveBandwidthOption(0.5)).toEqual({
      key: 'other',
      label: '0.5 octaves',
      shortLabel: '0.5 oct',
      octaves: 0.5,
    });
    expect(resolveBandwidthOption(0.3333)).toBe(BANDWIDTH_OPTIONS[1]);
    expect(resolveBandwidthOption(0)).toBe(BANDWIDTH_OPTIONS[0]);
  });
});
