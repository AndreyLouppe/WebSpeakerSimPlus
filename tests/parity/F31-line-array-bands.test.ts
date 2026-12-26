// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * F31: a band with a width is the mean of its tones, also where the boxes of a line array do not aim. The
 * tones come from the solver itself, whose single tones F14 checks against a sum of small sources.
 */

import { describe, expect, it } from 'vitest';
import { DEMO_VENUE_PRESETS } from '../../src/library/demo-presets.js';
import { ProjectStore } from '../../src/model/project-store.js';
import type { ProjectScene } from '../../src/model/project-types.js';
import { evaluatePointLevels } from '../../src/physics/summation-solver.js';
import type { PlanarReflector, Vec3 } from '../../src/physics/transform3d.js';

const club = DEMO_VENUE_PRESETS[0].createScene();
const EMPTY: ProjectScene = { ...club, subArrays: [], pointSources: [], virtualMics: [] };

const FLOOR: PlanarReflector = {
  id: 'floor',
  normal: { x: 0, y: 0, z: 1 },
  offset: 0,
  reflectionFactor: 0.7,
  enabled: true,
};

/** Eight boxes at 7 m with the same angle between them, over a floor when asked. */
function sceneOf(splayDeg: number, patch: Partial<ProjectScene> = {}, floor = false) {
  const store = new ProjectStore(EMPTY);
  const { id, boxes } = store.addLineArray();
  store.updateLineArray(id, {
    boxes: Array.from({ length: 8 }, () => ({ ...boxes[0], splayDeg })),
    position: { x: 0, y: 3, z: 7 },
    tiltDeg: 0,
    mirrorLeftRight: true,
  });
  const speakers = store.getSpeakerMap();
  const reflectors = floor ? [FLOOR] : [];
  return { scene: { ...store.scene, reflectors, ...patch }, speakers };
}

const PLACES: Vec3[] = [2, 5, 9, 14, 20, 27, 36].flatMap((x) =>
  [-4, 0, 3].map((y) => ({ x, y, z: 1.65 })),
);

/** Mean energy of `count` tones, evenly spread over the logarithm of the frequency. */
function meanOfTones(
  { scene, speakers }: ReturnType<typeof sceneOf>,
  centerHz: number,
  octaves: number,
  count: number,
  places = PLACES,
): number[] {
  const energy = places.map(() => 0);
  for (let i = 0; i < count; i++) {
    const frequencyHz = centerHz * 2 ** (((i + 0.5) / count - 0.5) * octaves);
    const tone: ProjectScene = { ...scene, bandSelection: { kind: 'single', frequencyHz } };
    evaluatePointLevels(tone, speakers, places).forEach((level, k) => {
      energy[k] += 10 ** (level / 10) / count;
    });
  }
  return energy.map((sum) => 10 * Math.log10(sum));
}

function largestGap(
  rig: ReturnType<typeof sceneOf>,
  frequencyHz: number,
  bandwidthOctaves: number,
  count: number,
  places = PLACES,
): number {
  const band: ProjectScene = {
    ...rig.scene,
    bandSelection: { kind: 'single', frequencyHz, bandwidthOctaves },
  };
  const expected = meanOfTones(rig, frequencyHz, bandwidthOctaves, count, places);
  const gaps = [...evaluatePointLevels(band, rig.speakers, places)].map((level, i) =>
    Math.abs(level - expected[i]),
  );
  return Math.max(...gaps);
}

describe('F31 · a band is the mean of its tones, everywhere around a line array', () => {
  // Before: 1.4, 2.8 and 6.1 dB with 2° between the boxes
  it.each([
    [2, 2000],
    [2, 4000],
    [2, 8000],
    [2, 16000],
    [0, 8000],
    [6, 8000],
    [6, 16000],
  ])('%i° between the boxes, 1/3 octave at %i Hz', (splayDeg, hz) => {
    expect(largestGap(sceneOf(splayDeg), hz, 1 / 3, 1500)).toBeLessThan(0.15);
  });

  it.each([
    ['one octave at 8 kHz', 8000, 1],
    ['three octaves at 6 kHz', 6000, 3],
  ])('%s', (_, hz, octaves) => {
    expect(largestGap(sceneOf(2), hz, octaves, 4000)).toBeLessThan(0.15);
  });

  it.each([
    ['power', { summation: { mode: 'power', transitionHz: 250 } }],
    ['hybrid', { summation: { mode: 'hybrid', transitionHz: 8000 } }],
  ] as const)('%s summation between the arrays', (_, patch) => {
    expect(largestGap(sceneOf(2, patch), 8000, 1 / 3, 1500)).toBeLessThan(0.15);
  });

  it('over a floor that reflects', () => {
    const rig = sceneOf(2, {}, true);
    const dry = evaluatePointLevels(sceneOf(2).scene, rig.speakers, PLACES);
    const wet = evaluatePointLevels(rig.scene, rig.speakers, PLACES);
    expect(Math.max(...wet.map((level, i) => Math.abs(level - dry[i])))).toBeGreaterThan(0.5);
    expect(largestGap(rig, 8000, 1 / 3, 3000)).toBeLessThan(0.15);
  });

  it('beside, above and behind a box, and right in front of it', () => {
    const places = [
      { x: 0.1, y: 3, z: 7.3 },
      { x: 0, y: 3, z: 9 },
      { x: -4, y: 3, z: 6 },
      { x: 0.4, y: 3, z: 5 },
      { x: 1, y: 3, z: 7 },
    ];
    expect(largestGap(sceneOf(2), 12500, 1 / 3, 1500, places)).toBeLessThan(0.15);
  });

  it('has no step where the calculation changes from one ray per box to two', () => {
    const { scene, speakers } = sceneOf(0, {
      bandSelection: { kind: 'single', frequencyHz: 8000, bandwidthOctaves: 1 / 3 },
    });
    // 6 cm apart, over all angles from the aim to 30° below it
    const line = Array.from({ length: 200 }, (_, i) => ({ x: 20, y: 3, z: 7 - i * 0.06 }));
    const levels = [...evaluatePointLevels(scene, speakers, line)];
    const exact = meanOfTones({ scene, speakers }, 8000, 1 / 3, 600, line);
    levels.forEach((level, i) => expect(Math.abs(level - exact[i])).toBeLessThan(0.15));
  });
});
