// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** The mean level of a band as a dense sum of pure tones, for the tests of F30 and the random projects. */

import type { SpeakerDefinition } from '../../src/library/speaker-schema.js';
import type { ProjectScene } from '../../src/model/project-types.js';
import { evaluatePointLevels } from '../../src/physics/summation-solver.js';
import type { Vec3 } from '../../src/physics/transform3d.js';
import { createBandStimulus, singleBand } from './reference-field.js';

/**
 * Mean energy of `count` pure tones over the band of `scene`, equal steps of the logarithm of the
 * frequency. A tone has no band to integrate: its path through the solver is another one, proven in F14.
 */
export function meanOfTonesDb(
  scene: ProjectScene,
  speakers: ReadonlyMap<string, SpeakerDefinition>,
  places: readonly Vec3[],
  count: number,
): number[] {
  const { bandSelection: band } = scene;
  if (band.kind !== 'single' || !band.bandwidthOctaves) throw new Error('Not a band with a width');
  const { frequenciesHz, weights } = createBandStimulus(
    band.frequencyHz,
    band.bandwidthOctaves,
    count,
  );
  const energy = new Float64Array(places.length);
  frequenciesHz.forEach((frequencyHz, k) => {
    const tone = { ...scene, bandSelection: singleBand(frequencyHz) };
    evaluatePointLevels(tone, speakers, places).forEach((level, i) => {
      energy[i] += weights[k] * 10 ** (level / 10);
    });
  });
  return Array.from(energy, (sum) => 10 * Math.log10(sum));
}
