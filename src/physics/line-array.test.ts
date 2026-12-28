// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Where the boxes of a line array sound from: checked by hand, for loudspeakers with and without a place in their file. */

import { describe, expect, it } from 'vitest';
import { getBuiltinSpeakerMap } from '../library/builtin-speakers.js';
import { DEMO_VENUE_PRESETS } from '../library/demo-presets.js';
import type { SpeakerDefinition } from '../library/speaker-schema.js';
import { findSoundFromFront, placeLineArrayBoxes } from './line-array.js';
import { expandSceneRadiators } from './radiator-expander.js';
import { DEG_TO_RAD, type Vec3 } from './transform3d.js';

const CLUB = DEMO_VENUE_PRESETS[0].createScene();
const PLAIN = getBuiltinSpeakerMap().get('builtin-line-8-100') as SpeakerDefinition;
const { depth, height } = PLAIN.dimensionsMeters;
/** Its sound starts `BACK_M` behind its front, in the middle of its height. */
const BACK_M = 1.2;
const DEEP: SpeakerDefinition = {
  ...PLAIN,
  id: 'deep',
  soundOffsetM: { x: depth / 2 - BACK_M, y: 0, z: 0 },
};
const SPEAKERS = new Map([PLAIN, DEEP].map((speaker) => [speaker.id, speaker]));

const arrayOf = (speakerId: string, splayDeg: number) => ({
  id: 'main',
  name: 'main',
  dspGroupId: CLUB.dspGroups[0].id,
  setup: 'flown' as const,
  position: { x: 1, y: 2, z: 8 },
  azimuthDeg: 30,
  tiltDeg: -10,
  mirrorLeftRight: false,
  trimGainDb: 0,
  trimDelayMs: 0,
  invertPolarity: false,
  muted: false,
  boxes: [0, splayDeg].map((angle) => ({ speakerId, splayDeg: angle })),
});

/** Places of the boxes' sounds, without the images in the floor. */
function soundsOf(speakerId: string, splayDeg: number): Vec3[] {
  const lineArrays = [arrayOf(speakerId, splayDeg)];
  const scene = { ...CLUB, reflectors: [], pointSources: [], subArrays: [], lineArrays };
  return expandSceneRadiators(scene, SPEAKERS).map(({ position }) => position);
}

const distance = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

describe('where the boxes of a line array sound from', () => {
  it('the middle of the front, when no file says otherwise', () => {
    expect(findSoundFromFront(PLAIN)).toEqual({ x: 0, y: 0, z: 0 });
    const fronts = placeLineArrayBoxes(arrayOf(PLAIN.id, 5), SPEAKERS);
    expect(soundsOf(PLAIN.id, 5)).toEqual(fronts.map(({ position }) => position));
  });

  it('the place in the file, along the aim of each box', () => {
    const fronts = placeLineArrayBoxes(arrayOf(DEEP.id, 18), SPEAKERS);
    soundsOf(DEEP.id, 18).forEach((sound, i) => {
      const tilt = [-10, -28][i] * DEG_TO_RAD;
      const front = fronts[i].position;
      expect(sound.x).toBeCloseTo(front.x - BACK_M * Math.cos(tilt) * Math.cos(Math.PI / 6), 9);
      expect(sound.y).toBeCloseTo(front.y - BACK_M * Math.cos(tilt) * Math.sin(Math.PI / 6), 9);
      expect(sound.z).toBeCloseTo(front.z - BACK_M * Math.sin(tilt), 9);
    });
  });

  it('one common point for two boxes that are angled around it', () => {
    const splayDeg = (2 * Math.atan(height / 2 / BACK_M)) / DEG_TO_RAD;
    const [upper, lower] = soundsOf(DEEP.id, splayDeg);
    expect(distance(upper, lower)).toBeLessThan(1e-9);
    const [plainUpper, plainLower] = soundsOf(PLAIN.id, splayDeg);
    expect(distance(plainUpper, plainLower)).toBeGreaterThan(0.9 * height);
  });
});
