// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** From recipes to loudspeakers: level in the app, limits, damaged recipes, and the way through files. */

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DEFAULT_COLORMAP_CONFIG } from '../../model/colormap-config.js';
import type { ProjectScene } from '../../model/project-types.js';
import { evaluatePointLevels } from '../../physics/summation-solver.js';
import { deserializeProjectBundle, serializeProjectBundle } from '../../model/session-storage.js';
import { getDemoPresetById } from '../demo-presets.js';
import { deserializeSpeakerFromJson, serializeSpeakerToJson } from '../importers/frd-importer.js';
import { importSpeakerArrayBuffer, readPlans } from '../importers/index.js';
import { RECIPE_AIR_DENSITY as RHO, RECIPE_SOUND_SPEED as C, solveBox } from './box-model.js';
import { settleDriver, type RecipeDriver } from './driver.js';
import { calculateRecipe } from './recipe-speaker.js';
import {
  RecipeError,
  readInnerVolumeL,
  readRecipe,
  toBoxNetwork,
  type BoxRecipe,
} from './recipe.js';

const eighteen: RecipeDriver = {
  model: '18 inch',
  ohm: 8,
  powerW: 1200,
  xmaxMm: 9.5,
  sdCm2: 1225,
  reOhm: 5,
  leMh: 1.35,
  fsHz: 35,
  blTm: 25.8,
  mmsG: 210,
  qms: 7.8,
};
const tapped: BoxRecipe = {
  format: 'wss-recipe-v1',
  name: 'Tapped horn, 18 inch',
  sizeCm: { width: 57.1, height: 101.6, depth: 72.4 },
  bandHz: [38, 110],
  driver: eighteen,
  box: {
    type: 'tapped-horn',
    horn: [
      { fromCm2: 267.5, toCm2: 460.1, lengthCm: 22.37 },
      { toCm2: 1277, lengthCm: 216.12 },
      { toCm2: 2188.5, lengthCm: 31.95 },
      { toCm2: 2717.8, lengthCm: 20.54 },
    ],
    coneAt: [1, 3],
    frontChamber: { volumeL: 6 },
  },
};
const closed: BoxRecipe = {
  format: 'wss-recipe-v1',
  name: 'Closed box',
  bandHz: [40, 160],
  driver: { ...eighteen, leMh: 0 },
  box: { type: 'closed', volumeL: 120 },
};
const reflex: BoxRecipe = {
  ...closed,
  name: 'Reflex box',
  sizeCm: { width: 60, height: 70, depth: 70 },
  box: { type: 'reflex', volumeL: 180, port: { areaCm2: 500, lengthCm: 25 } },
};

const levelsOf = (recipe: BoxRecipe): number[] =>
  calculateRecipe(recipe).curve.map((r) => r.pressureDb);
const farthest = (a: readonly number[], b: readonly number[]): number =>
  Math.max(...a.map((db, i) => Math.abs(db - b[i])));

describe('driver of a recipe', () => {
  it('gives the same box from Bl and Mms as from Qes and Vas', () => {
    const { fsHz = 0, blTm = 0, mmsG = 0, reOhm } = eighteen;
    const ws = 2 * Math.PI * fsHz;
    const qes = (ws * (mmsG / 1000) * reOhm) / blTm ** 2;
    const vasL = (RHO * C ** 2 * 0.1225 ** 2 * 1000) / (ws ** 2 * (mmsG / 1000));
    const { blTm: _bl, mmsG: _mms, ...rest } = eighteen;
    const other = { ...reflex, driver: { ...rest, qes, vasL, leMh: 0 } };
    expect(farthest(levelsOf(reflex), levelsOf(other))).toBeLessThan(0.1);
    // Qts in the place of Qes
    const qts = 1 / (1 / qes + 1 / 7.8);
    const third = { ...reflex, driver: { ...rest, qts, vasL, leMh: 0 } };
    expect(farthest(levelsOf(reflex), levelsOf(third))).toBeLessThan(0.1);
  });

  it('names figures that contradict each other, and only those', () => {
    const sheet = { ...eighteen, qes: 0.347, vasL: 211 };
    expect(settleDriver(sheet)?.warnings).toEqual([]);
    expect(settleDriver({ ...sheet, blTm: 15.8 })?.warnings.join()).toMatch(/^Qes is 0.347 .*0.92/);
    expect(settleDriver({ ...sheet, vasL: 21.1 })?.warnings.join()).toContain('Vas is 21.1');
    expect(settleDriver({ ...sheet, cmsMmPerN: 0.5 })?.warnings.join()).toContain('Fs is 35');
  });

  it('says when figures are missing', () => {
    expect(settleDriver({ sdCm2: 1225, reOhm: 5, fsHz: 35 })).toBeNull();
    const poor = { ...closed, driver: { sdCm2: 1225, reOhm: 5, fsHz: 35 } };
    expect(() => calculateRecipe(poor)).toThrow('either Bl with Mms, or Qes with Vas');
  });
});

/** Level at 10 m in front of the box on a hard floor, by frequency. */
function levelsInApp(recipe: BoxRecipe, frequenciesHz: readonly number[]): number[] {
  const { speaker } = calculateRecipe(recipe);
  const { depth, height } = speaker.dimensionsMeters;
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
    reflectors: [{ ...preset.reflectors[0], enabled: true, reflectionFactor: 1 }],
    pointSources: [
      {
        ...preset.pointSources[0],
        speakerId: speaker.id,
        position: { x: -depth / 2, y: 0, z: height / 2 },
        orientation: { azimuthDeg: 0, tiltDeg: 0, rollDeg: 0 },
        mirrorLeftRight: false,
        trimGainDb: 0,
        trimDelayMs: 0,
        invertPolarity: false,
        muted: false,
      },
    ],
  };
  return frequenciesHz.map(
    (frequencyHz) =>
      evaluatePointLevels(
        { ...scene, bandSelection: { kind: 'single', frequencyHz } },
        new Map([[speaker.id, speaker]]),
        [{ x: 10, y: 0, z: 0 }],
      )[0],
  );
}

describe('loudspeaker from a recipe', () => {
  it.each([tapped, closed, reflex])('sounds in the app like the calculation: $name', (recipe) => {
    const { curve, speaker } = calculateRecipe(recipe);
    // Points of the curve that the loudspeaker keeps, six per octave
    const points = curve.filter((r, i) => i % 4 === 0 && r.frequencyHz > 35 && r.frequencyHz < 125);
    const levels = levelsInApp(
      recipe,
      points.map((r) => r.frequencyHz),
    );
    const { powerW = 0, ohm = 0 } = recipe.driver;
    const [low, high] = recipe.bandHz ?? [0, 0];
    const powerVolts = Math.sqrt(powerW * ohm);
    // Peak travel of continuous noise at that voltage, out of the calculated travel at 2.83 V
    const used = curve.filter((r) => r.frequencyHz >= low * 0.99 && r.frequencyHz <= high * 1.01);
    const travel =
      Math.sqrt(used.reduce((sum, r) => sum + r.excursionPeakM ** 2, 0) / used.length) * Math.SQRT2;
    const travelVolts = (2.83 * 0.0095) / travel;
    const gain = 20 * Math.log10(Math.min(powerVolts, travelVolts) / 2.83);
    // 20 dB down at 10 m; a peak of the horn is a little rounder in the loudspeaker
    const off = points.map((r, i) => Math.abs(levels[i] - (r.pressureDb + gain - 20)));
    expect(Math.max(...off)).toBeLessThan(recipe === tapped ? 0.6 : 0.3);
    expect(speaker.dataSources).toMatchObject({ response: 'simulated', maxLevel: 'simulated' });
  });

  it('keeps the cone within its travel, by the formula of a closed box', () => {
    const { driver } = closed;
    const sd = 0.1225;
    const mms = 0.21 - (8 / 3) * RHO * Math.sqrt(sd / Math.PI) ** 3; // one side in a wall, one in the box
    const spring = (2 * Math.PI * 35) ** 2 * 0.21 + (RHO * C ** 2 * sd ** 2) / 0.12;
    const damping = (2 * Math.PI * 35 * 0.21) / 7.8 + 25.8 ** 2 / 5;
    let sum = 0;
    const steps = 400;
    for (let i = 0; i < steps; i++) {
      const w = 2 * Math.PI * 40 * 4 ** ((i + 0.5) / steps);
      sum += (25.8 / 5) ** 2 / ((spring - w * w * mms) ** 2 + (w * damping) ** 2) / steps;
    }
    const volts = 0.0095 / 2 / Math.sqrt(sum);
    const { travelPowerW, limitedBy, speaker } = calculateRecipe(closed);
    expect(travelPowerW).toBeGreaterThan((volts ** 2 / 8) * 0.95);
    expect(travelPowerW).toBeLessThan((volts ** 2 / 8) * 1.05);
    const strong = calculateRecipe({ ...closed, driver: { ...driver, powerW: 8000 } });
    const weak = calculateRecipe({ ...closed, driver: { ...driver, powerW: 100 } });
    expect([strong.limitedBy, weak.limitedBy]).toEqual(['travel', 'power']);
    expect(strong.speaker.maxContinuousSpl1mDb).toBeGreaterThanOrEqual(
      speaker.maxContinuousSpl1mDb,
    );
    expect(strong.speaker.maxContinuousSpl1mDb - weak.speaker.maxContinuousSpl1mDb).toBeCloseTo(
      10 * Math.log10((strong.travelPowerW ?? 0) / 100),
      0,
    );
    expect(limitedBy).toBe((travelPowerW ?? 0) < 1200 ? 'travel' : 'power');
    expect(strong.speaker.importNotes?.join()).toContain('set by the travel of the cone');
  });

  it('gives two drivers 6 dB more than one with a quarter of the box each', () => {
    const box = { type: 'closed', volumeL: 240 } as const;
    const two = calculateRecipe({ ...closed, box, driver: { ...closed.driver, count: 2 } });
    const one = calculateRecipe(closed);
    const at = one.curve.findIndex((r) => r.frequencyHz > 30);
    expect(two.curve[at].pressureDb - one.curve[at].pressureDb).toBeCloseTo(6, 0);
    expect(two.speaker.maxContinuousSpl1mDb - one.speaker.maxContinuousSpl1mDb).toBeCloseTo(6, 0);
  });

  it('warns of a box smaller than its air, and of a small port', () => {
    const small = { ...reflex, sizeCm: { width: 40, height: 50, depth: 50 } };
    expect(calculateRecipe(small).warnings.join()).toContain('100 litres outside, but holds 193');
    expect(readInnerVolumeL(reflex.box)).toBeCloseTo(192.5);
    const whistling = {
      ...reflex,
      box: { type: 'reflex', volumeL: 180, port: { areaCm2: 80, lengthCm: 5 } },
    } as const;
    expect(calculateRecipe(whistling).warnings.join()).toMatch(/air in the port reaches \d+ m\/s/);
    expect(calculateRecipe(reflex).warnings).toEqual([]);
  });

  it('warns of a wrong unit, and of a range beyond the calculation', () => {
    const { blTm: _bl, mmsG: _mms, ...sheet } = closed.driver;
    const cubicMetres = { ...closed, driver: { ...sheet, qes: 0.35, vasL: 0.25 } };
    expect(calculateRecipe(cubicMetres).warnings.join()).toMatch(
      /moving mass .* too much .* Vas in litres/,
    );
    const wrongArea = { ...closed, driver: { ...closed.driver, sdCm2: 122 } };
    expect(calculateRecipe(wrongArea).warnings.join()).toContain('Sd in cm²');
    const inKilograms = { ...closed, driver: { ...closed.driver, mmsG: 0.21 } };
    expect(() => calculateRecipe(inKilograms)).toThrow(/Mms.*in grams/);
    const wide = calculateRecipe({ ...reflex, bandHz: [30, 2000] });
    expect(wide.warnings.join()).toContain('ends at 500 Hz');
    expect(wide.speaker.importNotes?.join()).toContain('ends at 500 Hz');
  });

  it('names what was left open', () => {
    const { bandHz: _band, ...open } = closed;
    const { powerW: _w, ...driver } = closed.driver;
    const { speaker, limitedBy } = calculateRecipe({ ...open, driver });
    expect(limitedBy).toBeNull();
    expect(speaker.dataSources?.maxLevel).toBe('estimated');
    const notes = speaker.importNotes?.join() ?? '';
    for (const word of ['Size not given', 'Range not given', 'Power or impedance']) {
      expect(notes).toContain(word);
    }
  });
});

describe('tapped horn with a chamber', () => {
  it('warns when the cone plays at two places close together', () => {
    const warn = (coneAt: readonly [number, number]): string =>
      calculateRecipe({
        ...tapped,
        box: { ...tapped.box, coneAt } as BoxRecipe['box'],
      }).warnings.join(' ');
    expect(warn([1, 3])).not.toContain('The cone plays');
    expect(warn([2, 3])).toContain('only 32 cm apart, and the horn is 291 cm long');
  });

  it('meets the level that its designer published from Hornresp', () => {
    // An 18 inch tapped horn, design published with "96.344 dB at 36.75 Hz" (2.83 V, half space)
    const driver = {
      sd: 0.1225,
      bl: 25.77,
      cms: 1.07e-4,
      mmd: 0.16861,
      rms: 5.9,
      re: 5,
      le: 1.35e-3,
    };
    const network = toBoxNetwork(tapped.box, driver);
    expect(solveBox(network, 36.75, 2.83).powerDb).toBeCloseTo(96.344, 1);
  });
});

describe('recipes in files', () => {
  it('go with the project, and leave other loudspeakers as they were', () => {
    const { speaker } = calculateRecipe(tapped);
    const { recipe: _recipe, ...other } = calculateRecipe(closed).speaker;
    const scene = getDemoPresetById('club-cardioid-pa').createScene();
    const back = deserializeProjectBundle(
      serializeProjectBundle(scene, DEFAULT_COLORMAP_CONFIG, [speaker, other]),
    ).customSpeakers;
    expect(back[0].recipe).toEqual(tapped);
    expect(back[0].importNotes).toEqual(speaker.importNotes);
    expect(back[1]).not.toHaveProperty('recipe');
  });

  it('stay with the loudspeaker, and a damaged one is left out', () => {
    const { speaker } = calculateRecipe(tapped);
    const text = serializeSpeakerToJson(speaker);
    expect(deserializeSpeakerFromJson(text).recipe).toEqual(tapped);
    const damaged = deserializeSpeakerFromJson(text.replace('"tapped-horn"', '"no-horn"'));
    expect(damaged.recipe).toBeUndefined();
    expect(damaged.maxContinuousSpl1mDb).toBe(speaker.maxContinuousSpl1mDb);
  });

  it('are read as a loudspeaker file, whatever the name', async () => {
    const { buffer } = new TextEncoder().encode(JSON.stringify(tapped));
    const [speaker] = await importSpeakerArrayBuffer('box.json', buffer as ArrayBuffer);
    expect(speaker.recipe).toEqual(tapped);
    expect(speaker.description).toBe('Calculated from its plan: tapped horn with 18 inch.');
    expect(readPlans('{"format":"wss-speaker-v1"}').recipes).toEqual([]);
    expect(() => readPlans('{"format":"wss-recipe-v1", "name":')).toThrow('cut off');
  });

  it('are read at once, however odd the text', () => {
    const head = 'Ang = 2.0 x Pi\nEg = 2.83\n';
    const start = performance.now();
    for (const odd of [' '.repeat(190_000), '\n'.repeat(190_000), 'a '.repeat(90_000)]) {
      expect(() => readPlans(head + odd)).toThrow(RecipeError);
      expect(readPlans(odd).recipes).toEqual([]);
    }
    expect(performance.now() - start).toBeLessThan(2000);
    expect(readPlans(head + ' '.repeat(300_000)).recipes).toEqual([]);
  });

  it('say which field is wrong', () => {
    const wrong = (change: object): string => {
      try {
        readRecipe({ ...tapped, ...change });
      } catch (error) {
        return (error as Error).message;
      }
      return '';
    };
    expect(wrong({ driver: { ...eighteen, xmax: 9 } })).toContain('no field “xmax”');
    expect(wrong({ driver: { ...eighteen, sdCm2: '1225' } })).toContain('“driver.sdCm2” has to be');
    expect(wrong({ box: { type: 'closed' } })).toContain('“box.volumeL”');
    expect(wrong({ box: { ...tapped.box, coneAt: [3, 1] } })).toContain('nearer to the mouth');
    expect(wrong({ bandHz: [110, 38] })).toContain('well above');
    expect(wrong({ name: undefined })).toContain('“name” is missing');
    expect(wrong({ format: 'other' })).toContain('wss-recipe-v1');
  });

  it('never crash the app, however damaged', async () => {
    const paths = ['name', 'sizeCm', 'bandHz', 'driver', 'box', 'assumed', 'links'];
    const deep = ['driver.sdCm2', 'driver.fsHz', 'box.horn', 'box.coneAt', 'box.frontChamber'];
    await fc.assert(
      fc.property(
        fc.constantFrom(...paths, ...deep),
        fc.oneof(fc.jsonValue(), fc.double(), fc.constant(undefined)),
        (path, value) => {
          const copy = structuredClone(tapped) as unknown as Record<string, unknown>;
          const [first, second] = path.split('.');
          if (second) (copy[first] as Record<string, unknown>)[second] = value;
          else copy[first] = value;
          try {
            const { speaker } = calculateRecipe(readRecipe(copy) as BoxRecipe);
            expect(Number.isFinite(speaker.maxContinuousSpl1mDb)).toBe(true);
            expect(speaker.balloon.onAxisMagDb.every(Number.isFinite)).toBe(true);
          } catch (error) {
            if (!(error instanceof RecipeError)) throw error;
            expect(error.message.length).toBeGreaterThan(10);
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it('gives a finite result for every box within the limits', async () => {
    const area = fc.double({ min: 0.5, max: 50000, noNaN: true });
    const length = fc.double({ min: 0.01, max: 300, noNaN: true });
    const volume = fc.double({ min: 0.001, max: 5000, noNaN: true });
    await fc.assert(
      fc.property(area, area, length, volume, (fromCm2, toCm2, lengthCm, rearVolumeL) => {
        const box = {
          type: 'front-horn',
          horn: [{ fromCm2, toCm2, lengthCm }],
          rearVolumeL,
        } as const;
        try {
          const { speaker } = calculateRecipe({ ...closed, box });
          expect(speaker.balloon.onAxisMagDb.every(Number.isFinite)).toBe(true);
          expect(Number.isFinite(speaker.maxContinuousSpl1mDb)).toBe(true);
        } catch (error) {
          if (!(error instanceof RecipeError)) throw error;
        }
      }),
      { numRuns: 60 },
    );
  });
});
