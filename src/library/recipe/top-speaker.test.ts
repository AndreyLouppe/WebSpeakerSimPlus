// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Checks tops made from recipes: phase, coverage, crossover, loudest level, and the level that the app gives. */

import * as fc from 'fast-check';
import {
  DSP_REFERENCE_SAMPLE_RATE_HZ,
  designBiquad,
  designCrossoverSections,
  evaluateBiquadCascade,
} from 'stagebus/dsp';
import { describe, expect, it } from 'vitest';
import { DEFAULT_COLORMAP_CONFIG } from '../../model/colormap-config.js';
import type { ProjectScene } from '../../model/project-types.js';
import { deserializeProjectBundle, serializeProjectBundle } from '../../model/session-storage.js';
import { sampleDirectivityBalloon } from '../../physics/directivity-balloon.js';
import { evaluatePointLevels } from '../../physics/summation-solver.js';
import { getDemoPresetById } from '../demo-presets.js';
import { deserializeSpeakerFromJson, serializeSpeakerToJson } from '../importers/frd-importer.js';
import { importSpeakerArrayBuffer, readPlans } from '../importers/index.js';
import { RecipeError, isTopRecipe, readRecipe, type TopRecipe } from './recipe.js';
import { coverageDb, readHalfAngles } from './top-coverage.js';
import { readLevelCurve, reduceCurve } from './top-curve.js';
import type { RecipeWay } from './top-recipe.js';
import { TOP_GRID_HZ, calculateTop, joinWays, minimumPhaseRad } from './top-speaker.js';

const LR24 = 'linkwitz-riley-24';

/** Three ways with made-up round figures: a bass box, a mid horn and a high horn. */
const threeWay: TopRecipe = {
  format: 'wss-recipe-v1',
  name: 'Three-way top',
  sizeCm: { width: 44, height: 86, depth: 46 },
  ways: [
    {
      name: 'Low',
      driver: {
        model: '12 inch',
        ohm: 8,
        powerW: 400,
        xmaxMm: 7,
        sdCm2: 530,
        reOhm: 5.8,
        leMh: 1.2,
        blTm: 19,
        cmsMmPerN: 0.24,
        mmdG: 50,
        rmsKgPerS: 3.3,
      },
      box: { type: 'reflex', volumeL: 45, port: { areaCm2: 180, lengthCm: 13 } },
      mouthCm: [26, 26],
      heightCm: 20,
      lowpass: { hz: 500, type: LR24 },
    },
    {
      name: 'Mid',
      model: '8 inch driver on a horn',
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
      anglesDeg: [80, 60],
      mouthCm: [33, 29],
      highpass: { hz: 500, type: LR24 },
      lowpass: { hz: 1600, type: LR24 },
    },
    {
      name: 'High',
      model: '1 inch driver on a horn',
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
      anglesDeg: [90, 60],
      mouthCm: [14.5, 14.5],
      highpass: { hz: 1600, type: LR24 },
    },
  ],
};

/** Two ways that play far beyond their crossover, from one point: the crossover alone shapes the sum. */
const twoWay: TopRecipe = {
  format: 'wss-recipe-v1',
  name: 'Two-way top',
  sizeCm: { width: 40, height: 60, depth: 40 },
  bandHz: [200, 8000],
  ways: [
    {
      name: 'Low',
      ohm: 8,
      powerW: 200,
      level: { db: 100, fromHz: 10, toHz: 20000 },
      measuredIn: 'free',
      anglesDeg: [90, 60],
      lowpass: { hz: 1250, type: LR24 },
    },
    {
      name: 'High',
      ohm: 8,
      powerW: 200,
      level: { db: 100, fromHz: 10, toHz: 20000 },
      measuredIn: 'free',
      anglesDeg: [90, 60],
      highpass: { hz: 1250, type: LR24 },
    },
  ],
};

const patchWay = (recipe: TopRecipe, index: number, part: Partial<RecipeWay>): TopRecipe => ({
  ...recipe,
  ways: recipe.ways.map((way, i) => (i === index ? { ...way, ...part } : way)),
});
const levelAt = (values: readonly number[], hz: number): number => values[TOP_GRID_HZ.indexOf(hz)];

describe('phase and curve of a way', () => {
  it('has the phase of a filter whose level it is given', () => {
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
    expect((Math.max(...off) * 180) / Math.PI).toBeLessThan(5);
  });

  it('is read evenly by octave and goes on at its last slopes', () => {
    const curve = [
      [100, 80],
      [400, 92],
      [1600, 86],
    ] as const;
    expect(readLevelCurve(curve, 200)).toBeCloseTo(86);
    expect(readLevelCurve(curve, 50)).toBeCloseTo(74);
    expect(readLevelCurve(curve, 3200)).toBeCloseTo(83);
    expect(readLevelCurve(curve, 400)).toBeCloseTo(92);
  });

  it('comes out of a fine file with few points and the same level', () => {
    const count = 20_000;
    const frequenciesHz = Float32Array.from({ length: count }, (_, i) => 10 + i);
    const read = reduceCurve({
      frequenciesHz,
      magnitudeDb: frequenciesHz.map((hz) => 95 + 3 * Math.log2(hz / 1000)),
      phaseRad: new Float32Array(count),
    });
    if (!('points' in read)) throw new Error(read.error);
    expect(read.points.length).toBeLessThan(300);
    for (const hz of [50, 440, 3000, 15000]) {
      expect(readLevelCurve(read.points, hz)).toBeCloseTo(95 + 3 * Math.log2(hz / 1000), 0);
    }
  });

  it('is refused when it cannot be a level at 2.83 V', () => {
    const frequenciesHz = Float32Array.from([100, 1000, 10000]);
    const zero = reduceCurve({
      frequenciesHz,
      magnitudeDb: Float32Array.from([-3, 0, -2]),
      phaseRad: new Float32Array(3),
    });
    expect('error' in zero && zero.error).toContain('highest point is 0 dB');
    const flat = patchWay(threeWay, 2, {
      curve: [
        [500, 0],
        [1000, 1],
      ],
    });
    expect(() => readRecipe(flat)).toThrow('“ways[2].curve”: Its highest point is 1 dB');
  });
});

describe('coverage of a way', () => {
  const box = { width: 44, height: 86 };

  it('is 6 dB down at the published angles and never louder beside the axis', () => {
    expect(coverageDb([45, 30], 2000, 0, 45)).toBeCloseTo(-6);
    expect(coverageDb([45, 30], 2000, 90, 30)).toBeCloseTo(-6);
    const fall = Array.from({ length: 37 }, (_, i) => coverageDb([45, 30], 4000, 20, i * 5));
    expect(fall.every((db, i) => i === 0 || db <= fall[i - 1])).toBe(true);
  });

  it('takes angles from the sheet, and the size where the sheet says 360', () => {
    const anglesByHz = [
      [250, 360, 360],
      [1000, 100, 80],
      [4000, 90, 60],
    ] as const;
    expect(readHalfAngles({ anglesByHz }, 4000, box)).toEqual([45, 30]);
    expect(readHalfAngles({ anglesByHz }, 2000, box)[0]).toBeCloseTo(Math.sqrt(50 * 45));
    expect(readHalfAngles({ anglesByHz: [[250, 360, 360]] }, 250, box)[0]).toBeGreaterThan(90);
  });

  it('widens where the mouth is too small to hold the angle', () => {
    const small = { anglesDeg: [90, 60], mouthCm: [14.5, 14.5] } as const;
    expect(readHalfAngles(small, 1500, box)[1]).toBeGreaterThan(50);
    expect(readHalfAngles(small, 8000, box)).toEqual([45, 30]);
  });

  it('puts the hole between two openings where their distance says', () => {
    const way = (z: number) => ({
      onAxis: [{ re: 1, im: 0 }],
      halfAnglesDeg: [[600, 600] as const],
      place: { x: 0, y: 0, z },
    });
    const { balloon, onAxisDb } = joinWays([way(0), way(-0.343)], [1000]);
    expect(onAxisDb[0]).toBeCloseTo(6.02, 2);
    // One wavelength apart: half a wave of difference at 30 degrees up and down, none to the side
    const at = (meridian: number, polar: number): number =>
      sampleDirectivityBalloon(balloon, polar, meridian, 1000).magnitudeDb - onAxisDb[0];
    expect(at(90, 30)).toBeLessThan(-40);
    expect(at(270, 30)).toBeLessThan(-40);
    expect(at(0, 30)).toBeGreaterThan(-0.5);
  });
});

describe('tops from recipes', () => {
  it('sum flat through a Linkwitz-Riley crossover', () => {
    const { onAxisDb, linedUp, ways } = calculateTop(twoWay);
    expect(linedUp).toEqual(['Low', 'High']);
    expect(ways.map(({ isInverted }) => isInverted)).toEqual([false, false]);
    for (const hz of [500, 800, 1000, 1250, 1600, 2000, 4000]) {
      expect(Math.abs(levelAt(onAxisDb, hz) - 100)).toBeLessThan(0.5);
    }
  });

  it('line up ways at different depths: no hole at a crossover', () => {
    const { onAxisDb, ways, notes } = calculateTop(threeWay);
    for (const hz of [400, 500, 630, 1250, 1600, 2000]) {
      const inStep =
        20 * Math.log10(ways.reduce((sum, w) => sum + 10 ** (levelAt(w.onAxisDb, hz) / 20), 0));
      expect(inStep - levelAt(onAxisDb, hz)).toBeLessThan(1);
    }
    expect(notes.join()).toMatch(
      /lined the ways up \(Low [\d.]+ ms.*Mid [\d.]+ ms.*High [\d.]+ ms/,
    );
  });

  it('line up horns that are many cycles deep', () => {
    const [low, high] = twoWay.ways;
    const cases = [
      [35, 8, 4000, LR24],
      [40, 10, 6500, LR24],
      [35, 5, 2500, LR24],
      [70, 0, 1500, 'linkwitz-riley-12'],
      [0, 70, 1500, 'linkwitz-riley-12'],
    ] as const;
    for (const [lowDepth, highDepth, hz, type] of cases) {
      const { ways, onAxisDb } = calculateTop({
        ...twoWay,
        ways: [
          { ...low, depthCm: lowDepth, lowpass: { hz, type } },
          { ...high, depthCm: highDepth, highpass: { hz, type } },
        ],
      });
      const waits = ways[1].delayMs - ways[0].delayMs;
      expect(waits).toBeCloseTo((lowDepth - highDepth) / 34.4, 1);
      expect(ways[0].isInverted !== ways[1].isInverted).toBe(type === 'linkwitz-riley-12');
      for (const f of TOP_GRID_HZ.filter((f) => f >= 200 && f <= 8000)) {
        expect(Math.abs(levelAt(onAxisDb, f) - 100)).toBeLessThan(0.5);
      }
    }
  });

  it('keep typed delays and polarities, and do not touch them', () => {
    // Half a wave late at the crossover: a hole that the app must not repair
    const late = patchWay(patchWay(twoWay, 0, { delayMs: 0 }), 1, { delayMs: 0.4 });
    const { onAxisDb, linedUp, notes, ways } = calculateTop(late);
    expect(linedUp).toEqual([]);
    expect(ways[1].delayMs).toBeCloseTo(0.4);
    expect(levelAt(onAxisDb, 1250)).toBeLessThan(70);
    expect(notes.join()).not.toContain('lined the ways up');
    const turned = calculateTop(patchWay(late, 1, { isInverted: true }));
    expect(levelAt(turned.onAxisDb, 1250)).toBeCloseTo(100, 0);
  });

  it('line up only the ways without a delay, with the polarity that is typed', () => {
    const half = calculateTop(patchWay(twoWay, 1, { delayMs: 0.4 }));
    expect(half.linedUp).toEqual(['Low']);
    expect(half.ways.map(({ delayMs }) => Math.round(delayMs * 100))).toEqual([40, 40]);
    expect(half.notes.join()).toContain('Delays not given for Low: the app lined the ways up');
    expect(half.notes.join()).toContain('Polarity not given for High: taken as normal');
    expect(levelAt(half.onAxisDb, 1250)).toBeCloseTo(100, 0);
    // The other polarity needs half a wave more: the app may not turn it back
    const turned = calculateTop(patchWay(twoWay, 0, { isInverted: true }));
    expect(turned.ways[0].isInverted).toBe(true);
    expect(Math.abs(turned.ways[0].delayMs - turned.ways[1].delayMs)).toBeCloseTo(0.4, 1);
    // The horn of the mid is 11 cm deeper: the high way waits for it, wherever the mid stands
    const [low, mid, high] = threeWay.ways;
    const some = [{ ...low, delayMs: 1 }, { ...mid, delayMs: 1.5 }, high];
    const { ways } = calculateTop({ ...threeWay, ways: some });
    const alone = calculateTop({ ...threeWay, ways: [mid, high] }).ways;
    expect(ways[1].delayMs - ways[0].delayMs).toBeCloseTo(0.5);
    expect(ways[2].delayMs - ways[1].delayMs).toBeCloseTo(alone[1].delayMs - alone[0].delayMs, 1);
    expect(ways[2].isInverted !== ways[1].isInverted).toBe(
      alone[1].isInverted !== alone[0].isInverted,
    );
  });

  it('bring the ways to the level of the quietest, unless their levels are typed', () => {
    const loud = patchWay(twoWay, 1, { level: { db: 110, fromHz: 10, toHz: 20000 } });
    const { ways, onAxisDb } = calculateTop(loud);
    expect(ways[0].gainDb).toBeCloseTo(0);
    expect(ways[1].gainDb).toBeCloseTo(-10);
    expect(Math.abs(levelAt(onAxisDb, 4000) - 100)).toBeLessThan(0.5);
    const typed = calculateTop(patchWay(patchWay(loud, 1, { gainDb: -4 }), 0, { gainDb: 0 }));
    expect(levelAt(typed.onAxisDb, 4000)).toBeCloseTo(106, 0);
    expect(typed.levelled).toEqual([]);
    // One setting is known: the other way comes to its level
    const half = calculateTop(patchWay(loud, 1, { gainDb: -14 }));
    expect(half.ways[0].gainDb).toBeCloseTo(-4);
    expect(half.notes.join()).toContain('Levels not given for Low: the app matched them');
  });

  it('are as loud as the way that gives up first allows', () => {
    // 17 third octaves from 200 to 8000 Hz; each way gets about half of the pink noise
    const { speaker, limitedBy } = calculateTop(patchWay(twoWay, 1, { powerW: 50 }));
    expect(limitedBy).toEqual({ way: 'High', by: 'power' });
    const share = speaker.maxContinuousSpl1mDb - (100 + 20 * Math.log10(20 / 2.83));
    expect(share).toBeGreaterThan(2);
    expect(share).toBeLessThan(4);
    expect(calculateTop(patchWay(twoWay, 0, { powerW: 50 })).limitedBy?.way).toBe('Low');
    const weak = { ...threeWay.ways[0].driver, xmaxMm: 0.3 } as RecipeWay['driver'];
    expect(calculateTop(patchWay(threeWay, 0, { driver: weak })).limitedBy).toEqual({
      way: 'Low',
      by: 'travel',
    });
  });

  it('say when power is missing instead of making one up', () => {
    const none = twoWay.ways.map(({ powerW: _p, ohm: _o, ...way }) => way);
    const guess = calculateTop({ ...twoWay, ways: none });
    expect(guess.limitedBy).toBeNull();
    expect(guess.speaker.dataSources?.maxLevel).toBe('estimated');
    const half = calculateTop({ ...twoWay, ways: [twoWay.ways[0], none[1]] });
    expect(half.speaker.dataSources?.maxLevel).toBe('estimated');
    expect(half.notes.join()).toContain('not given for High');
  });

  it('take 90 by 60 degrees for a high way without angles, and say so', () => {
    const bare = patchWay(patchWay(twoWay, 0, { anglesDeg: undefined }), 1, {
      anglesDeg: undefined,
    });
    const { speaker } = calculateTop(bare);
    const at = (meridian: number, polar: number): number =>
      sampleDirectivityBalloon(speaker.balloon, polar, meridian, 8000).magnitudeDb -
      sampleDirectivityBalloon(speaker.balloon, 0, meridian, 8000).magnitudeDb;
    expect(at(0, 45)).toBeCloseTo(-6, 0);
    expect(at(90, 30)).toBeCloseTo(-6, 0);
    const notes = speaker.importNotes?.join(' ');
    expect(notes).toContain('Angles not given for Low: estimated from the size.');
    expect(notes).toContain('Angles not given for High: 90 by 60 degrees taken');
    expect(calculateTop(twoWay).speaker.importNotes?.join(' ')).not.toContain('Angles not');

    // A dome has no horn: its angles come from its own size
    const dome = patchWay(bare, 1, { mouthCm: [2.5, 2.5], measuredIn: 'wall' });
    expect(calculateTop(dome).notes.join(' ')).toContain(
      'Angles not given for Low, High: estimated from the size.',
    );
  });

  it('take angles of the whole box for the box, and those of a horn for that horn', () => {
    const at = (recipe: TopRecipe, meridian: number, polar: number, hz: number): number => {
      const { balloon } = calculateTop(recipe).speaker;
      const axis = sampleDirectivityBalloon(balloon, 0, meridian, hz).magnitudeDb;
      return sampleDirectivityBalloon(balloon, polar, meridian, hz).magnitudeDb - axis;
    };
    const whole: TopRecipe = { ...threeWay, anglesDeg: [100, 40] };
    for (const hz of [2000, 4000]) {
      expect(at(whole, 0, 50, hz)).toBeCloseTo(-6, 0);
      expect(at(whole, 90, 20, hz)).toBeCloseTo(-6, 0);
    }
    // The curve on the axis is that of the ways, whatever is known of the angles
    const [alone, boxed] = [threeWay, whole].map((recipe) => calculateTop(recipe).onAxisDb);
    boxed.forEach((db, k) => expect(db).toBeCloseTo(alone[k], 3));
    expect(calculateTop(whole).speaker.nominalDispersionDeg).toEqual({
      horizontal: 100,
      vertical: 40,
    });
    // High above its crossover the horn of the high way is alone
    expect(at(threeWay, 0, 45, 5000)).toBeCloseTo(-6, 0);
    expect(at(threeWay, 90, 30, 8000)).toBeCloseTo(-6, 0);
  });

  it('warn about a way that is used beyond its figures', () => {
    const low = patchWay(twoWay, 1, { level: { db: 100, fromHz: 2500, toHz: 20000 } });
    expect(calculateTop(low).warnings.join()).toContain(
      'High: used from 1250 Hz, but its figures begin at 2500 Hz',
    );
    expect(calculateTop(threeWay).warnings).toEqual([]);
    expect(calculateTop(twoWay).warnings).toEqual([]);
  });

  it('sound in the app like the calculation, also out of a file', () => {
    const { speaker, onAxisDb } = calculateTop(threeWay);
    const back = deserializeSpeakerFromJson(serializeSpeakerToJson(speaker));
    expect(back.recipe).toEqual(threeWay);
    const preset = getDemoPresetById('club-cardioid-pa').createScene();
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
          ...preset.pointSources[0],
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
    const { x, z } = back.soundOffsetM ?? { x: 0, y: 0, z: 0 };
    const drive = back.maxContinuousSpl1mDb - back.sensitivity1W1mDbSpl;
    const off = [100, 250, 500, 1000, 1600, 2500, 4000].map((hz) => {
      const [level] = evaluatePointLevels(
        { ...scene, bandSelection: { kind: 'single', frequencyHz: hz } },
        new Map([[back.id, back]]),
        [{ x: x + 10, y: 0, z: 5 + z }],
      );
      return Math.abs(level - (levelAt(onAxisDb, hz) + drive - 20));
    });
    expect(Math.max(...off)).toBeLessThan(0.3);

    const bundle = serializeProjectBundle(scene, DEFAULT_COLORMAP_CONFIG, [speaker]);
    expect(deserializeProjectBundle(bundle).customSpeakers[0].recipe).toEqual(threeWay);
  });
});

describe('recipes of tops', () => {
  it('are read out of a file and out of pasted text', async () => {
    const text = JSON.stringify(threeWay);
    const { recipes: read } = readPlans(text);
    expect(read.every(isTopRecipe)).toBe(true);
    expect(read).toEqual([threeWay]);
    const [speaker] = await importSpeakerArrayBuffer(
      'top.json',
      new TextEncoder().encode(text).buffer as ArrayBuffer,
    );
    expect(speaker.name).toBe('Three-way top');
    expect(speaker.category).toBe('point-source');
  });

  it('say which field is wrong', () => {
    const wrong = (recipe: object): string => {
      try {
        readRecipe(recipe);
      } catch (error) {
        return (error as Error).message;
      }
      return '';
    };
    const [low, mid, high] = threeWay.ways;
    expect(wrong({ ...threeWay, sizeCm: undefined })).toContain('“sizeCm” is missing');
    expect(wrong({ ...threeWay, ways: [low] })).toContain('2 to 4 ways');
    expect(wrong({ ...threeWay, driver: low.driver })).toContain('no field “driver”');
    expect(wrong(patchWay(threeWay, 0, { box: undefined }))).toContain('needs one source');
    expect(wrong(patchWay(threeWay, 1, { level: { db: 100, fromHz: 1, toHz: 2 } }))).toContain(
      'one source',
    );
    expect(wrong(patchWay(threeWay, 0, { lowpass: undefined }))).toContain(
      'a crossover is missing',
    );
    expect(wrong({ ...threeWay, ways: [low, high, mid] })).toContain('does not fit');
    expect(wrong(patchWay(threeWay, 2, { delayMs: -1 }))).toContain('“ways[2].delayMs”');
    expect(wrong(patchWay(threeWay, 0, { box: { type: 'closed' } as never }))).toContain(
      '“ways[0].box.volumeL”',
    );
  });

  it('never crash the app, however damaged', async () => {
    const top = ['name', 'sizeCm', 'bandHz', 'anglesDeg', 'ways'];
    const keys = [
      'name',
      'curve',
      'level',
      'driver',
      'box',
      'anglesDeg',
      'anglesByHz',
      'mouthCm',
      'highpass',
      'lowpass',
      'eq',
      'gainDb',
      'delayMs',
      'isInverted',
      'depthCm',
      'heightCm',
      'powerW',
      'ohm',
    ];
    const row = fc.tuple(fc.double(), fc.double());
    await fc.assert(
      fc.property(
        fc.oneof(
          fc.record({ way: fc.constant(-1), key: fc.constantFrom(...top) }),
          fc.record({ way: fc.nat(2), key: fc.constantFrom(...keys) }),
        ),
        fc.oneof(
          fc.jsonValue(),
          fc.double(),
          fc.array(row, { maxLength: 6 }),
          fc.constant(undefined),
        ),
        ({ way, key }, value) => {
          const copy = structuredClone(threeWay) as unknown as Record<string, unknown>;
          const target = way < 0 ? copy : (copy.ways as Record<string, unknown>[])[way];
          target[key] = value;
          try {
            const read = readRecipe(copy);
            if (!isTopRecipe(read)) return;
            const { speaker } = calculateTop(read);
            expect(Number.isFinite(speaker.maxContinuousSpl1mDb)).toBe(true);
            expect(speaker.balloon.onAxisMagDb.every(Number.isFinite)).toBe(true);
            expect(speaker.balloon.attenuationDb.every(Number.isFinite)).toBe(true);
          } catch (error) {
            if (!(error instanceof RecipeError)) throw error;
            expect(error.message.length).toBeGreaterThan(10);
          }
        },
      ),
      { numRuns: 150 },
    );
  });
});
