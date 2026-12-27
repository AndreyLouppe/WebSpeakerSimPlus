// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** AC9 of F14: a pair of line arrays of 12 boxes against 24 point sources, during a drag and at rest. */

import { expect, it } from 'vitest';
import {
  BROADBAND,
  captureRequest,
  measureInTurn,
  SPEED_TEST_OPTIONS,
} from '../../tests/parity/speed-ratio.js';
import { DEMO_VENUE_PRESETS } from '../library/demo-presets.js';
import type { AnalysisBandSelection, ProjectScene } from '../model/project-types.js';
import { ProjectStore } from '../model/project-store.js';
import { applySplayPreset } from './line-array.js';

const HIGHEST_RATIO = 1.3;
/** Since F31, a box is two rays in a band, right off the aim too: 1.28 in the middle of 16 runs, 1.24 to 1.30. */
const HIGHEST_BAND_RATIO = 1.4;
const THIRD: AnalysisBandSelection = {
  kind: 'single',
  frequencyHz: 1000,
  bandwidthOctaves: 1 / 3,
};

const club = DEMO_VENUE_PRESETS[0].createScene();
const EMPTY: ProjectScene = { ...club, subArrays: [], pointSources: [], virtualMics: [] };

function pairOf(boxCount: number): ProjectScene {
  const store = new ProjectStore(EMPTY);
  const { id, boxes } = store.addLineArray();
  const all = new Array<(typeof boxes)[number]>(boxCount).fill(boxes[0]);
  store.updateLineArray(id, { boxes: applySplayPreset(all, 'J', 20) });
  return store.scene;
}

const tops: ProjectScene = {
  ...EMPTY,
  pointSources: Array.from({ length: 12 }, (_, i) => ({
    ...club.pointSources[0],
    id: `top-${i}`,
    position: { x: 0, y: 3, z: 6 - i / 4 },
    orientation: { azimuthDeg: 0, tiltDeg: -i, rollDeg: 0 },
    mirrorLeftRight: true,
  })),
};

/** Time of a pair of arrays of `boxCount` boxes each, divided by that of 24 point sources. */
function ratioOf(
  boxCount: number,
  quality: 'coarse' | 'fine',
  bandSelection: AnalysisBandSelection,
): number {
  const requests = [tops, pairOf(boxCount)].map((scene) =>
    captureRequest({ ...scene, bandSelection }, quality),
  );
  const [reference, line] = measureInTurn(requests, HIGHEST_RATIO);
  return line.shortestMs / reference.shortestMs;
}

it.each([
  ['coarse', 'broadband', BROADBAND, HIGHEST_RATIO],
  ['fine', 'broadband', BROADBAND, HIGHEST_RATIO],
  ['coarse', 'a third octave', THIRD, HIGHEST_BAND_RATIO],
] as const)('%s map, %s', SPEED_TEST_OPTIONS, (quality, _name, bandSelection, highest) => {
  expect(ratioOf(12, quality, bandSelection)).toBeLessThanOrEqual(highest);
});

it('notices half as many boxes more', SPEED_TEST_OPTIONS, () => {
  expect(ratioOf(18, 'coarse', BROADBAND)).toBeGreaterThan(HIGHEST_RATIO);
});
