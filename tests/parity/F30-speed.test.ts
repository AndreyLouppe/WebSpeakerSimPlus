// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * AC7 of `docs/parity/features/F30-line-array-bands.md`, written before the feature exists: a band map
 * with line arrays takes at most 1.5 times as long as with commit b4e6d3c.
 *
 * That code is not here any more, so the test compares with a map that the feature leaves as it is: the
 * same project with an ordinary loudspeaker at the place of each box. `before` is the ratio of the two
 * with b4e6d3c, the median of 5 runs with nothing else on the machine (0.99 to 1.23 in all); the limit is 1.5 times that.
 */

import { expect, it } from 'vitest';
import { getBuiltinSpeakerMap } from '../../src/library/builtin-speakers.js';
import { DEMO_VENUE_PRESETS } from '../../src/library/demo-presets.js';
import type {
  LineArrayInstance,
  PointSourceInstance,
  ProjectScene,
} from '../../src/model/project-types.js';
import { placeLineArrayBoxes } from '../../src/physics/line-array.js';
import { singleBand } from './reference-field.js';
import { SPEED_TEST_OPTIONS, captureRequest, measureInTurn } from './speed-ratio.js';

const SLOWDOWN = 1.5;

const speakers = getBuiltinSpeakerMap();
/** With its ground, its two pairs of loudspeakers and its four subwoofers. */
const club = DEMO_VENUE_PRESETS[0].createScene();
const EMPTY: ProjectScene = { ...club, subArrays: [], pointSources: [], virtualMics: [] };
const [TOP] = club.pointSources;

function lineOf(boxCount: number, mirrorLeftRight: boolean): LineArrayInstance {
  return {
    id: 'line',
    name: 'Line',
    dspGroupId: TOP.dspGroupId,
    setup: 'flown',
    position: { x: 0, y: mirrorLeftRight ? 5 : 0, z: 8 },
    azimuthDeg: 0,
    tiltDeg: 0,
    mirrorLeftRight,
    trimGainDb: 0,
    trimDelayMs: 0,
    invertPolarity: false,
    muted: false,
    boxes: Array.from({ length: boxCount }, () => ({
      speakerId: 'builtin-line-8-100',
      splayDeg: 2,
    })),
  };
}

/** An ordinary loudspeaker at the place and with the angle of each box. */
function ordinary(line: LineArrayInstance): PointSourceInstance[] {
  return placeLineArrayBoxes(line, speakers).map(({ position, azimuthDeg, tiltDeg }, i) => ({
    ...TOP,
    id: `box-${i}`,
    position,
    orientation: { azimuthDeg, tiltDeg, rollDeg: 0 },
    mirrorLeftRight: line.mirrorLeftRight,
  }));
}

interface SpeedCase {
  readonly name: string;
  readonly boxes: number;
  readonly pair: boolean;
  readonly centerHz: number;
  readonly octaves: number;
  readonly quality: 'fine' | 'coarse';
  /** Other loudspeakers and subwoofers beside the arrays. */
  readonly beside?: ProjectScene;
  /** Ratio with commit b4e6d3c. */
  readonly before: number;
}

function ratioOf(
  { boxes, pair, centerHz, octaves, quality, beside = EMPTY }: SpeedCase,
  limit: number,
  referenceBoxes = boxes,
): number {
  const bandSelection = singleBand(centerHz, octaves);
  const [reference, line] = measureInTurn(
    [
      {
        ...beside,
        pointSources: [...beside.pointSources, ...ordinary(lineOf(referenceBoxes, pair))],
        bandSelection,
      },
      { ...beside, lineArrays: [lineOf(boxes, pair)], bandSelection },
    ].map((scene) => captureRequest(scene, quality)),
    limit,
  );
  return line.shortestMs / reference.shortestMs;
}

const THIRD = 1 / 3;
const CASES: readonly SpeedCase[] = [
  {
    name: 'one array of 8',
    boxes: 8,
    pair: false,
    centerHz: 16000,
    octaves: 1,
    quality: 'fine',
    before: 1.17,
  },
  {
    name: 'a pair of 12',
    boxes: 12,
    pair: true,
    centerHz: 8000,
    octaves: THIRD,
    quality: 'fine',
    before: 1.11,
  },
  {
    name: 'a pair of 12',
    boxes: 12,
    pair: true,
    centerHz: 1000,
    octaves: 1,
    quality: 'fine',
    before: 1.17,
  },
  {
    name: 'a pair of 24',
    boxes: 24,
    pair: true,
    centerHz: 16000,
    octaves: THIRD,
    quality: 'fine',
    before: 1.08,
  },
  {
    name: 'a pair of 12',
    boxes: 12,
    pair: true,
    centerHz: 8000,
    octaves: 1,
    quality: 'coarse',
    before: 1.11,
  },
  {
    name: 'a pair of 8 with loudspeakers and subwoofers',
    boxes: 8,
    pair: true,
    centerHz: 4000,
    octaves: 1,
    quality: 'fine',
    beside: { ...club, virtualMics: [] },
    before: 1.1,
  },
];

it.each(CASES)('$name, $centerHz Hz, $octaves octave, $quality', SPEED_TEST_OPTIONS, (entry) => {
  const limit = SLOWDOWN * entry.before;
  expect(ratioOf(entry, limit)).toBeLessThanOrEqual(limit);
});

it('notices twice as many boxes', SPEED_TEST_OPTIONS, () => {
  const [entry] = CASES;
  const limit = SLOWDOWN * entry.before;
  expect(ratioOf({ ...entry, boxes: 2 * entry.boxes }, limit, entry.boxes)).toBeGreaterThan(limit);
});
