// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { getDemoPresetById } from '../library/demo-presets.js';
import { mapLineArrays, readLineArrays, withLineArrays } from './line-arrays.js';
import type { LineArrayInstance, ProjectScene } from './project-types.js';

const LINE: LineArrayInstance = {
  id: 'la-1',
  name: 'Main L',
  dspGroupId: 'g',
  setup: 'stacked',
  position: { x: 1, y: 2, z: 3 },
  azimuthDeg: 4,
  tiltDeg: -5,
  mirrorLeftRight: true,
  trimGainDb: -1,
  trimDelayMs: 2,
  invertPolarity: true,
  muted: false,
  boxes: [
    { speakerId: 'a', splayDeg: 0 },
    { speakerId: 'b', splayDeg: 3.5, gainDb: -2 },
  ],
};
const read = (lineArrays: unknown): readonly LineArrayInstance[] =>
  readLineArrays({ lineArrays } as Pick<ProjectScene, 'lineArrays'>);

describe('readLineArrays', () => {
  it('gives sound arrays as they are', () => {
    const list = [LINE];
    expect(read(list)).toBe(list);
    expect(read([...list, null])[0]).toBe(LINE);
  });

  it('gives nothing without a list, and leaves out what is no array', () => {
    for (const damaged of [undefined, null, 5, 'x', {}, []]) expect(read(damaged)).toEqual([]);
    const { boxes: _boxes, ...boxless } = LINE;
    expect(
      read([
        7,
        null,
        {},
        boxless,
        { ...LINE, id: 3 },
        { ...LINE, boxes: [] },
        { ...LINE, boxes: [1] },
      ]),
    ).toEqual([]);
  });

  it('keeps the first of two with one ID', () => {
    expect(read([LINE, { ...LINE, name: 'Copy' }])).toEqual([LINE]);
  });

  it('replaces damaged values one by one', () => {
    const damaged = {
      id: 'x',
      setup: 'hung',
      position: { x: 1, y: 'a' },
      azimuthDeg: null,
      tiltDeg: Infinity,
      trimGainDb: '3',
      muted: 1,
      boxes: [
        { speakerId: 'a', splayDeg: -4, gainDb: 'loud' },
        { speakerId: 'b', splayDeg: 99, gainDb: 1 },
        { splayDeg: 2 },
      ],
    };
    expect(read([damaged])).toEqual([
      {
        id: 'x',
        name: 'Line Array',
        dspGroupId: '',
        setup: 'flown',
        position: { x: 1, y: 0, z: 0 },
        azimuthDeg: 0,
        tiltDeg: 0,
        mirrorLeftRight: false,
        trimGainDb: 0,
        trimDelayMs: 0,
        invertPolarity: false,
        muted: false,
        boxes: [
          { speakerId: 'a', splayDeg: 0 },
          { speakerId: 'b', splayDeg: 15, gainDb: 1 },
        ],
      },
    ]);
  });

  it('counts 24 boxes at most', () => {
    const boxes = Array.from({ length: 30 }, () => LINE.boxes[0]);
    expect(read([{ ...LINE, boxes }])[0].boxes).toHaveLength(24);
  });
});

describe('editing the list', () => {
  const scene = getDemoPresetById('club-cardioid-pa').createScene();

  it('leaves no field behind without an array', () => {
    expect(withLineArrays(scene, [])).toBe(scene);
    const one = withLineArrays(scene, [LINE]);
    expect(one.lineArrays).toEqual([LINE]);
    expect(withLineArrays(one, [])).toEqual(scene);
    expect('lineArrays' in withLineArrays(one, [])).toBe(false);
  });

  it('gives the same scene when no array changes', () => {
    const one = withLineArrays(scene, [LINE]);
    expect(mapLineArrays(one, (array) => array)).toBe(one);
    expect(mapLineArrays(scene, (array) => ({ ...array, muted: true }))).toBe(scene);
    expect(mapLineArrays(one, (array) => ({ ...array, muted: true })).lineArrays?.[0].muted).toBe(
      true,
    );
  });
});
