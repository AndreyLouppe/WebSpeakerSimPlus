// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Checks tops made from recipes: phase, coverage, crossover, and the level that the app gives. */

import {
  designBiquad,
  designCrossoverSections,
  DSP_REFERENCE_SAMPLE_RATE_HZ,
  evaluateBiquadCascade,
} from 'stagebus/dsp';
import { describe, expect, it } from 'vitest';
import { getDemoPresetById } from '../../library/demo-presets.js';
import type { ProjectScene } from '../../model/project-types.js';
import { sampleDirectivityBalloon } from '../../physics/directivity-balloon.js';
import { evaluatePointLevels } from '../../physics/summation-solver.js';
import { deserializeSpeakerFromJson, serializeSpeakerToJson } from '../importers/frd-importer.js';
import {
  buildTopFromRecipe,
  coverageDb,
  joinWays,
  minimumPhaseRad,
  readHalfAngles,
  TOP_GRID_HZ,
  type TopRecipe,
} from './top-recipe.js';

const ALL_ROUND = [600, 600] as const;

/** Three ways with made-up round figures: a bass box, a mid horn and a high horn. */
const threeWay: TopRecipe = {
  format: 'wss-recipe-v1',
  name: 'Three-way top',
  sizeCm: { width: 44, height: 86, depth: 46 },
  ways: [
    {
      name: 'Bass',
      parts: '12 inch driver in a vented box',
      ohm: 8,
      powerW: 400,
      heightCm: 20,
      driver: {
        model: '12 inch',
        ohm: 8,
        powerW: 400,
        xmaxMm: 7,
        sdCm2: 530,
        reOhm: 5.8,
        leMh: 1.2,
        mechanical: { blTm: 19, cmsMmPerN: 0.24, mmdG: 50, rmsKgPerS: 3.3 },
      },
      box: { type: 'reflex', volumeL: 45, port: { areaCm2: 180, lengthCm: 13 } },
      coverage: { mouthCm: [26, 26] },
      lowpass: { hz: 500, type: 'linkwitz-riley-24' },
    },
    {
      name: 'Mid',
      parts: '8 inch driver on a horn',
      ohm: 8,
      powerW: 200,
      heightCm: 61,
      depthCm: 20,
      curve: [
        [100, 76],
        [400, 99],
        [500, 106],
        [2500, 107],
        [5000, 80],
      ],
      measuredIn: 'wall',
      coverage: { nominalDeg: [80, 60], mouthCm: [33, 29] },
      highpass: { hz: 500, type: 'linkwitz-riley-24' },
      lowpass: { hz: 1600, type: 'linkwitz-riley-24' },
    },
    {
      name: 'High',
      parts: '1 inch driver on a horn',
      ohm: 8,
      powerW: 70,
      heightCm: 34,
      depthCm: 9,
      curve: [
        [500, 78],
        [1000, 108],
        [2500, 110],
        [16000, 102],
      ],
      coverage: { nominalDeg: [90, 60], mouthCm: [14.5, 14.5] },
      highpass: { hz: 1600, type: 'linkwitz-riley-24' },
    },
  ],
};

describe('tops from recipes', () => {
  it('finds the phase of a filter from its level alone', () => {
    const rate = DSP_REFERENCE_SAMPLE_RATE_HZ;
    const sections = [
      ...designCrossoverSections('highpass', { topology: 'butterworth-24', frequencyHz: 100 }),
      ...designCrossoverSections('lowpass', { topology: 'butterworth-12', frequencyHz: 5000 }),
      designBiquad('peaking', 1000, 1.4, 6, rate),
    ];
    const at = (hz: number) => evaluateBiquadCascade(sections, hz, rate);
    const levelDb = (hz: number): number => 20 * Math.log10(Math.hypot(at(hz).re, at(hz).im));
    const off = [80, 160, 500, 900, 1100, 2000, 4000].map((hz) => {
      const { re, im } = at(hz);
      const turn = minimumPhaseRad(levelDb, hz) - Math.atan2(im, re);
      return Math.abs(turn - 2 * Math.PI * Math.round(turn / (2 * Math.PI)));
    });
    expect(Math.max(...off)).toBeLessThan(0.06);
  });

  it('is 6 dB down at the published angles and never louder beside the axis', () => {
    expect(coverageDb([45, 30], 2000, 0, 45)).toBeCloseTo(-6);
    expect(coverageDb([45, 30], 2000, 90, 30)).toBeCloseTo(-6);
    expect(coverageDb([45, 30], 2000, 30, 0)).toBe(-0);
    const fall = Array.from({ length: 37 }, (_, i) => coverageDb([45, 30], 4000, 20, i * 5));
    expect(fall.every((db, i) => i === 0 || db <= fall[i - 1])).toBe(true);
  });

  it('takes angles from the sheet, and the size where the sheet says 360', () => {
    const box = { width: 44, height: 86 };
    const anglesDeg = [
      [250, 360, 360],
      [1000, 100, 80],
      [4000, 90, 60],
    ] as const;
    expect(readHalfAngles({ anglesDeg }, 4000, box)).toEqual([45, 30]);
    expect(readHalfAngles({ anglesDeg }, 2000, box)[0]).toBeCloseTo(Math.sqrt(50 * 45));
    expect(readHalfAngles({ anglesDeg: [[250, 360, 360]] }, 250, box)[0]).toBeGreaterThan(90);
    // A horn of 14.5 cm cannot hold 60 degrees together at 1500 Hz
    const small = { nominalDeg: [90, 60], mouthCm: [14.5, 14.5] } as const;
    expect(readHalfAngles(small, 1500, box)[1]).toBeGreaterThan(50);
    expect(readHalfAngles(small, 8000, box)).toEqual([45, 30]);
  });

  it('puts the hole between two openings where their distance says', () => {
    const hz = 1000;
    const way = (z: number) => ({
      name: `${z}`,
      onAxis: [{ re: 1, im: 0 }],
      halfAnglesDeg: [ALL_ROUND],
      place: { x: 0, y: 0, z },
    });
    const { balloon, onAxisDb } = joinWays([way(0), way(-0.343)], [hz]);
    expect(onAxisDb[0]).toBeCloseTo(6.02, 2);
    // One wavelength apart: half a wave of difference at 30 degrees up and down, none to the side
    const at = (meridian: number, polar: number): number =>
      sampleDirectivityBalloon(balloon, polar, meridian, hz).magnitudeDb - onAxisDb[0];
    expect(at(90, 30)).toBeLessThan(-40);
    expect(at(270, 30)).toBeLessThan(-40);
    expect(at(0, 30)).toBeGreaterThan(-0.5);
  });

  it('lines up its ways: no hole on the axis at a crossover', () => {
    const { onAxisDb, ways, gridHz } = buildTopFromRecipe(threeWay);
    for (const hz of [400, 500, 630, 1250, 1600, 2000]) {
      const k = gridHz.indexOf(hz);
      const inStep = 20 * Math.log10(ways.reduce((sum, w) => sum + 10 ** (w.onAxisDb[k] / 20), 0));
      expect(inStep - onAxisDb[k]).toBeLessThan(1);
    }
  });

  it('keeps stated delays and lines up the way without one', () => {
    const [bass, mid, high] = threeWay.ways;
    const { ways } = buildTopFromRecipe({
      ...threeWay,
      ways: [{ ...bass, delayMs: 1 }, { ...mid, delayMs: 1.5 }, high],
    });
    expect(ways[1].delayMs - ways[0].delayMs).toBeCloseTo(0.5);
    // The horn of the mid is 11 cm deeper: the high way has to wait for it, wherever the mid stands
    const alone = buildTopFromRecipe({ ...threeWay, ways: [mid, high] }).ways;
    expect(ways[2].delayMs - ways[1].delayMs).toBeCloseTo(alone[1].delayMs - alone[0].delayMs, 1);
    expect(ways[2].invert !== ways[1].invert).toBe(alone[1].invert !== alone[0].invert);
  });

  it('sounds in the app like the calculation', () => {
    const { speaker, onAxisDb, bandLevelDb } = buildTopFromRecipe(threeWay);
    const back = deserializeSpeakerFromJson(serializeSpeakerToJson(speaker));
    const preset = getDemoPresetById('club-cardioid-pa').createScene();
    const [source] = preset.pointSources;
    const scene: ProjectScene = {
      ...preset,
      driveOffsetDb: 0,
      globalFilter: undefined,
      dspGroups: preset.dspGroups.map((group) => ({
        ...group,
        bypassed: true,
        dsp: { ...group.dsp, gainDb: 0, delayMs: 0, muted: false, polarityInverted: false },
      })),
      subArrays: [],
      reflectors: preset.reflectors.map((r) => ({ ...r, enabled: false })),
      pointSources: [
        {
          ...source,
          speakerId: back.id,
          position: { x: 0, y: 0, z: 5 },
          orientation: { azimuthDeg: 0, tiltDeg: 0, rollDeg: 0 },
          mirrorLeftRight: false,
          trimGainDb: 0,
          trimDelayMs: 0,
          invertPolarity: false,
          muted: false,
        },
      ],
    };
    const { x, y, z } = back.soundOffsetM ?? { x: 0, y: 0, z: 0 };
    const off = [100, 250, 500, 1000, 1600, 2500, 4000].map((hz) => {
      const [level] = evaluatePointLevels(
        { ...scene, bandSelection: { kind: 'single', frequencyHz: hz } },
        new Map([[back.id, back]]),
        [{ x: x + 10, y, z: 5 + z }],
      );
      const drive = back.maxContinuousSpl1mDb - bandLevelDb;
      return Math.abs(level - (onAxisDb[TOP_GRID_HZ.indexOf(hz)] + drive - 20));
    });
    expect(Math.max(...off)).toBeLessThan(0.3);
  });

  it('refuses a way without a curve or a box', () => {
    const [bass, ...others] = threeWay.ways;
    const broken = { ...threeWay, ways: [{ ...bass, box: undefined }, ...others] };
    expect(() => buildTopFromRecipe(broken)).toThrow('neither a curve nor a box');
  });
});
