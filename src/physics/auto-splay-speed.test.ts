// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** AC9 of F15: 12 boxes over 40 m of audience under 3 s, 24 boxes under 10 s, on one core. */

import { expect, it } from 'vitest';
import { getBuiltinSpeakerMap } from '../library/builtin-speakers.js';
import { DEMO_VENUE_PRESETS } from '../library/demo-presets.js';
import type { LineArrayInstance, ProjectScene } from '../model/project-types.js';
import { listSplayPlaces, proposeSplay } from './auto-splay.js';

const club = DEMO_VENUE_PRESETS[0].createScene();

it.each([
  [12, 8, 3000],
  [24, 12, 10_000],
])('%i boxes at %i m', { timeout: 60_000 }, (boxCount, heightM, limitMs) => {
  const array: LineArrayInstance = {
    id: 'main',
    name: 'Main',
    dspGroupId: club.dspGroups[0].id,
    setup: 'flown',
    position: { x: 0, y: 0, z: heightM },
    azimuthDeg: 0,
    tiltDeg: 0,
    mirrorLeftRight: false,
    trimGainDb: 0,
    trimDelayMs: 0,
    invertPolarity: false,
    muted: false,
    boxes: Array.from({ length: boxCount }, () => ({
      speakerId: 'builtin-line-8-100',
      splayDeg: 0,
    })),
  };
  const floor = {
    ...club.surfaces[0],
    id: 'floor',
    role: 'audience',
    enabled: true,
    xStart: 0,
    xEnd: 40,
    yCenter: 0,
  } as const;
  const scene: ProjectScene = { ...club, surfaces: [floor], lineArrays: [array] };
  expect(listSplayPlaces(scene, array, ['floor'])).toHaveLength(80);
  const options = { zoneIds: ['floor'], strategy: 'free', keepTilt: false } as const;
  const start = performance.now();
  expect(proposeSplay(scene, array, getBuiltinSpeakerMap(), options)).not.toBeNull();
  expect(performance.now() - start).toBeLessThan(limitMs);
});
