// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';

import { getDemoPresetById } from '../../library/demo-presets.js';
import type { ProjectScene } from '../../model/project-types.js';
import {
  describeMicrophoneGap,
  FINER_BROADBAND_NOTE,
  formatPrecisionError,
} from './precision-options.js';

const club = getDemoPresetById('club-cardioid-pa')!.createScene();

function scene(
  minHz: number,
  maxHz: number,
  weighting: 'A' | 'C' | 'Z' = 'A',
  broadbandPrecision?: 1 | 4 | 16 | 32,
): ProjectScene {
  return {
    ...club,
    ...(broadbandPrecision ? { broadbandPrecision } : {}),
    bandSelection: {
      kind: 'band-average',
      label: 'x',
      minHz,
      maxHz,
      weighting,
      spectrumShape: 'pink',
    },
  };
}

const line = (largest: number, usual: number, unit: string) =>
  `Within ${largest} dB at 999 places of 1000, ${usual} dB as a rule (${unit})`;

describe('the error line of the selection', () => {
  it('has the figures of the table for the full range with A weighting', () => {
    expect(formatPrecisionError(scene(31.5, 16000))).toBe(line(0.6, 0.15, 'dBA'));
  });

  it('has its own figures for other weightings and for low ranges', () => {
    expect(formatPrecisionError(scene(31.5, 16000, 'C'))).toBe(line(0.1, 0.02, 'dBC'));
    expect(formatPrecisionError(scene(31.5, 16000, 'Z', 1))).toBe(line(2.4, 0.7, 'dBZ'));
    expect(formatPrecisionError(scene(31.5, 100, 'C'))).toBe(line(0.1, 0.01, 'dBC'));
    expect(formatPrecisionError(scene(80, 125, 'Z', 1))).toBe(line(6.3, 0.8, 'dBZ'));
  });

  it('has larger figures for ranges that start above 1 kHz, the largest for one band', () => {
    expect(formatPrecisionError(scene(1600, 16000))).toBe(line(1.2, 0.3, 'dBA'));
    expect(formatPrecisionError(scene(2000, 2000))).toBe(line(4.4, 0.8, 'dBA'));
  });

  it('warns of a narrow raising filter of a group that is heard, and of no other', () => {
    const filtered = (gainDb: number, q: number, muted = false): ProjectScene => ({
      ...scene(31.5, 16000),
      pointSources: club.pointSources.map((source) => ({ ...source, muted })),
      subArrays: club.subArrays.map((array) => ({ ...array, muted })),
      dspGroups: club.dspGroups.map((group) => ({
        ...group,
        dsp: {
          ...group.dsp,
          eqBands: [
            { id: 'e', enabled: true, type: 'peaking', frequencyHz: 2300, gainDb, q },
          ] as const,
        },
      })),
    });
    const warning = /three times as large/;
    expect(formatPrecisionError(filtered(15, 20))).toMatch(warning);
    expect(formatPrecisionError(filtered(6, 20))).not.toMatch(warning);
    expect(formatPrecisionError(filtered(15, 10))).not.toMatch(warning);
    expect(formatPrecisionError(filtered(15, 20, true))).not.toMatch(warning);
  });
});

describe('what is said beside the figures', () => {
  it('compares the microphones with the map', () => {
    for (const tones of [undefined, 16, 32] as const) {
      expect(describeMicrophoneGap(scene(31.5, 16000, 'A', tones))).toBe(
        'Microphones read about 0.3 dB lower than the map on average, and up to 1.5 dB off at single places.',
      );
    }
    for (const tones of [1, 4] as const) {
      expect(describeMicrophoneGap(scene(31.5, 16000, 'A', tones))).toMatch(/more than 1\.5 dB/);
    }
  });

  it('tells of an old project what changed, and by how much', () => {
    expect(FINER_BROADBAND_NOTE).toMatch(/up to 4 dB in most cases and by more in subwoofer/);
    expect(FINER_BROADBAND_NOTE).toMatch(/±3 dB .* up to 5 points .* from 82 to 86 %/);
  });
});
