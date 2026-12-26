// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** The pure tones that stand for a broadband selection, and how many the project asks for. */

import { ISO_THIRD_OCTAVE_BANDS_HZ, computeFrequencyWeightingDb } from 'stagebus/acoustics';
import type { AnalysisBandSelection, ProjectScene } from '../model/project-types.js';

/** Tones per 1/3 octave a project can ask for. `1` is the calculation from before December 2026. */
export const BROADBAND_PRECISIONS = [1, 4, 8, 16, 32] as const;

/** Tones per 1/3 octave. */
export type BroadbandPrecision = (typeof BROADBAND_PRECISIONS)[number];

/** Tones per 1/3 octave of a project that names none. */
export const DEFAULT_BROADBAND_PRECISION = 8;

type BroadbandSelection = Extract<AnalysisBandSelection, { kind: 'band-average' }>;

/** Tones of a broadband selection from low to high, with the energy each adds. */
export interface BroadbandTones {
  readonly frequenciesHz: Float64Array;
  /** Their sum is 1 without a weighting and a shape. */
  readonly energyWeights: Float64Array;
}

/** Tones per 1/3 octave in force in `scene`: 8 unless it holds another usable value. */
export function resolveBroadbandPrecision(
  scene: Pick<ProjectScene, 'broadbandPrecision'>,
): BroadbandPrecision {
  const { broadbandPrecision } = scene;
  return (
    BROADBAND_PRECISIONS.find((known) => known === broadbandPrecision) ??
    DEFAULT_BROADBAND_PRECISION
  );
}

/** `scene` with this precision; the default is not stored. */
export function withBroadbandPrecision(
  scene: ProjectScene,
  precision: BroadbandPrecision,
): ProjectScene {
  const { broadbandPrecision: _replaced, ...rest } = scene;
  return precision === DEFAULT_BROADBAND_PRECISION
    ? rest
    : { ...rest, broadbandPrecision: precision };
}

/** Nominal centres of the 1/3 octaves of a selection, without a gap; 1 kHz when it holds none. */
export function listBroadbandBandsHz({ minHz, maxHz }: BroadbandSelection): number[] {
  const bands = ISO_THIRD_OCTAVE_BANDS_HZ.filter((f) => f >= minHz * 0.98 && f <= maxHz * 1.02);
  return bands.length > 0 ? bands : [1000];
}

/** Energy of the weighting and of the shape of the signal at one frequency, against 1 without both. */
export function computeBroadbandWeight(
  hz: number,
  { weighting, spectrumShape }: BroadbandSelection,
): number {
  let progDb = 0;
  if (spectrumShape === 'music') {
    if (hz <= 100) progDb = 3.0;
    else if (hz > 2000) progDb = -3.0 * Math.log2(hz / 2000);
  }
  return Math.pow(10, (progDb + computeFrequencyWeightingDb(hz, weighting)) / 10);
}

/**
 * Tones at equal steps in Hz, in the middle of `tonesPerBand` cells of each 1/3 octave, with the
 * energy of pink noise. A tone is exactly twice as high as its counterpart three bands below. With 1
 * tone it is the nominal centre. A single band is one tone here.
 */
export function listBroadbandTones(
  selection: AnalysisBandSelection,
  tonesPerBand: number,
): BroadbandTones {
  if (selection.kind === 'single') {
    return {
      frequenciesHz: Float64Array.of(selection.frequencyHz),
      energyWeights: Float64Array.of(1),
    };
  }
  const bands = listBroadbandBandsHz(selection);
  const bandNorm = 1 / bands.length;
  if (tonesPerBand === 1) {
    return {
      frequenciesHz: Float64Array.from(bands),
      energyWeights: Float64Array.from(
        bands,
        (hz) => bandNorm * computeBroadbandWeight(hz, selection),
      ),
    };
  }

  const frequenciesHz = new Float64Array(bands.length * tonesPerBand);
  const energyWeights = new Float64Array(frequenciesHz.length);
  bands.forEach((nominalHz, b) => {
    const third = Math.round(3 * Math.log2(nominalHz / 1000));
    // The octave as a factor of its own keeps the tones an octave apart exact
    const octave = Math.floor(third / 3);
    const centreHz = 1000 * Math.pow(2, (third - 3 * octave) / 3) * Math.pow(2, octave);
    const lowHz = centreHz * Math.pow(2, -1 / 6);
    const stepHz = (centreHz * Math.pow(2, 1 / 6) - lowHz) / tonesPerBand;
    const start = b * tonesPerBand;
    let sum = 0;
    for (let k = start; k < start + tonesPerBand; k++) {
      frequenciesHz[k] = lowHz + (k - start + 0.5) * stepHz;
      sum += 1 / frequenciesHz[k];
    }
    for (let k = start; k < start + tonesPerBand; k++) {
      const hz = frequenciesHz[k];
      energyWeights[k] = (bandNorm / (hz * sum)) * computeBroadbandWeight(hz, selection);
    }
  });
  return { frequenciesHz, energyWeights };
}
