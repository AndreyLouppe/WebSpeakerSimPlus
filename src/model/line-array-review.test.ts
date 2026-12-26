// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** What the review of F14 found, as laws of the model. */

import { describe, expect, it } from 'vitest';
import { getBuiltinSpeakerMap } from '../library/builtin-speakers.js';
import {
  deserializeSpeakerFromJson,
  serializeSpeakerToJson,
} from '../library/importers/frd-importer.js';
import { buildSpeakerFromSpec } from '../library/spec-builder.js';
import {
  computeLineArrayFigures,
  describeExactDistances,
  listUnknownSplayLimits,
} from '../physics/line-array-figures.js';
import {
  addLineArrayBox,
  choosePreset,
  findSplayPreset,
  keepChosenPreset,
  removeLineArrayBox,
  typePresetAngle,
} from './line-array-edit.js';
import { countCutBoxes, readLineArrays } from './line-arrays.js';
import { ProjectStore } from './project-store.js';
import type { LineArrayBox, ProjectScene } from './project-types.js';

const boxesOf = (count: number): LineArrayBox[] =>
  Array.from({ length: count }, () => ({ speakerId: 'builtin-line-8-100', splayDeg: 0 }));
const splays = (boxes: readonly LineArrayBox[]) => boxes.map(({ splayDeg }) => splayDeg);

describe('the preset that was chosen', () => {
  it('stays while its angle is typed, also where two presets give the same angles', () => {
    const chosen = choosePreset(boxesOf(12), 'J');
    const first = typePresetAngle(chosen, 'J', 1);
    expect(findSplayPreset(first)).toBe('J');
    const typed = typePresetAngle(first, 'J', 18);
    expect(findSplayPreset(typed)).toBe('J');
    expect(splays(typed)).toEqual([0, 0, 0, 0, 0, 0, 0, 1, 2, 3.5, 5, 6.5]);
  });

  it('stays with another loudspeaker or gain, and when a box is added', () => {
    const one = typePresetAngle(choosePreset(boxesOf(12), 'J'), 'J', 1);
    const gained = keepChosenPreset(
      one,
      one.map((box) => ({ ...box, gainDb: -3 })),
    );
    expect(findSplayPreset(gained)).toBe('J');
    expect(findSplayPreset(addLineArrayBox({ setup: 'flown', boxes: gained }))).toBe('J');
  });

  it('is gone once an angle or the number of boxes is changed by hand', () => {
    const one = typePresetAngle(choosePreset(boxesOf(12), 'J'), 'J', 1);
    // 1° at the lowest gap is what curved gives too: the angles say curved
    expect(findSplayPreset(one.map((box) => ({ ...box })))).toBe('curved');
    expect(findSplayPreset(removeLineArrayBox(one, 0))).toBe('curved');
  });

  it('is not carried over by undo', () => {
    const store = new ProjectStore();
    const { id } = store.addLineArray({ boxes: boxesOf(12) });
    const boxes = () => store.scene.lineArrays![0].boxes;
    store.updateLineArray(id, { boxes: choosePreset(boxes(), 'curved') });
    store.updateLineArray(id, { boxes: typePresetAngle(boxes(), 'curved', 1) });
    store.updateLineArray(id, { boxes: choosePreset(boxes(), 'J') });
    expect(findSplayPreset(boxes())).toBe('J');
    store.undo();
    expect(findSplayPreset(boxes())).toBe('curved');
  });
});

describe('the height of a waveguide', () => {
  const spec = {
    name: 'Box',
    category: 'point-source' as const,
    low3dBHz: 60,
    high3dBHz: 19000,
    maxContinuousSpl1mDb: 130,
    verticalDispersionDeg: 40,
  };
  const plain = buildSpeakerFromSpec(spec);

  it('counts from 0.05 to 1 m', () => {
    for (const height of [0.05, 0.25, 1]) {
      expect(buildSpeakerFromSpec({ ...spec, waveguideHeightM: height }).waveguideHeightM).toBe(
        height,
      );
    }
  });

  it('is absent outside, and the balloon keeps its vertical pattern', () => {
    for (const height of [25, 2.5, 1.01, 0.04, 0, -0.3, Number.NaN]) {
      const speaker = buildSpeakerFromSpec({ ...spec, waveguideHeightM: height });
      expect(speaker, String(height)).not.toHaveProperty('waveguideHeightM');
      expect(speaker.balloon).toEqual(plain.balloon);
      expect(speaker.dimensionsMeters).toEqual(plain.dimensionsMeters);
      const json = serializeSpeakerToJson({ ...plain, waveguideHeightM: height });
      expect(deserializeSpeakerFromJson(json)).not.toHaveProperty('waveguideHeightM');
    }
  });
});

describe('the mirrored twin over another floor', () => {
  const zone = (yCenter: number, z: number) => ({
    id: `z${yCenter}`,
    name: `Zone ${yCenter}`,
    role: 'audience' as const,
    enabled: true,
    xStart: -1,
    xEnd: 10,
    yCenter,
    widthStart: 2,
    widthEnd: 2,
    zStart: z,
    zEnd: z,
    earHeightM: 1.65,
  });
  const figures = (y: number, mirrorLeftRight: boolean, riseAt: number) => {
    const store = new ProjectStore();
    const array = store.addLineArray({
      position: { x: 0, y, z: 6 },
      mirrorLeftRight,
      boxes: boxesOf(4),
    });
    return computeLineArrayFigures(array, getBuiltinSpeakerMap(), {
      surfaces: [zone(riseAt, 3)],
    });
  };

  it('counts with the lower of the two, and its side is named', () => {
    const { clearanceM, side, warnings } = figures(4, true, -4);
    expect(side).toBe('−Y');
    expect(clearanceM).toBeCloseTo(2, 6);
    expect(warnings[0]).toBe(
      'The lowest edge hangs 2.00 m above "Zone -4" on the −Y side: leave 2.5 m at least.',
    );
    expect(figures(-4, true, 4)).toMatchObject({ side: '+Y', clearanceM });
  });

  it('is not looked at without a twin, and no side is named where both are alike', () => {
    expect(figures(4, false, -4)).toMatchObject({ side: null, warnings: [] });
    expect(figures(4, true, 20)).toMatchObject({ side: null, clearanceM: 5 });
  });
});

describe('what the inspector says about the model', () => {
  const speakers = getBuiltinSpeakerMap();
  const custom = buildSpeakerFromSpec({
    name: 'Mine',
    category: 'point-source',
    low3dBHz: 60,
    high3dBHz: 19000,
    maxContinuousSpl1mDb: 130,
    waveguideHeightM: 0.2,
  });

  it('names once each loudspeaker without a largest angle', () => {
    const all = new Map(speakers).set(custom.id, custom);
    const boxes = [
      ...boxesOf(2),
      { speakerId: custom.id, splayDeg: 0 },
      { speakerId: custom.id, splayDeg: 14 },
    ];
    expect(listUnknownSplayLimits(boxes, all)).toEqual(['Mine']);
    expect(listUnknownSplayLimits(boxesOf(3), all)).toEqual([]);
  });

  it('gives the distances from which levels are exact, for its highest box', () => {
    expect(describeExactDistances(boxesOf(3), speakers, 343.2)).toBe(
      'Levels are exact from about 15 m at 8 kHz, 4 m at 2 kHz',
    );
    const mixed = [...boxesOf(2), { speakerId: 'builtin-line-12-90', splayDeg: 0 }];
    expect(describeExactDistances(mixed, speakers, 343.2)).toBe(
      'Levels are exact from about 30 m at 8 kHz, 8 m at 2 kHz',
    );
    expect(
      describeExactDistances([{ speakerId: 'gone', splayDeg: 0 }], speakers, 343.2),
    ).toBeNull();
  });

  it('counts the boxes of a file that are not used', () => {
    const scene = { lineArrays: [{ id: 'a', boxes: boxesOf(100) }] } as unknown as ProjectScene;
    expect(countCutBoxes(scene, 'a')).toBe(100);
    expect(readLineArrays(scene)[0].boxes).toHaveLength(24);
    expect(countCutBoxes({ lineArrays: [...readLineArrays(scene)] }, 'a')).toBeNull();
    expect(countCutBoxes({}, 'a')).toBeNull();
  });
});
