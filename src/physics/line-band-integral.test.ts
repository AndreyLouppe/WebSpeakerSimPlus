// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { getBuiltinSpeakerMap } from '../library/builtin-speakers.js';
import { DEMO_VENUE_PRESETS } from '../library/demo-presets.js';
import type { ProjectScene } from '../model/project-types.js';
import { LineBandIntegrator, type RayBundle } from './line-band-integral.js';
import { evaluatePointLevels } from './summation-solver.js';
import type { Vec3 } from './transform3d.js';
import { fillLineFactorParts } from './waveguide.js';

const SPEED_OF_SOUND_MPS = 343;
const LOW_HZ = 7000;
const HIGH_HZ = 9000;
const NODES_HZ = Float32Array.from([LOW_HZ, 7400, 8100, 8500, HIGH_HZ]);

interface TestRay {
  readonly level?: number;
  readonly arrivalS: number;
  /** `u` of the waveguide per wavenumber; none for an ordinary ray. */
  readonly reachM?: number;
  /** Log of the change of level over 8 kHz, even over the frequency as between two nodes. */
  readonly slope?: number;
  /** Rise half-way between two nodes, as a share. */
  readonly bulge?: number;
}

/** Rays of the bundles, each bundle one source through one reflector. */
interface TestBundle {
  readonly source: number;
  readonly rays: readonly TestRay[];
}

/** Boxes that arrive one after the other, `stepS` apart, each seen from another angle. */
function createArray(source: number, count: number, arrivalS: number, stepS: number): TestBundle {
  return {
    source,
    rays: Array.from({ length: count }, (_, i) => ({
      level: 1 + 0.3 * Math.sin(2 * i),
      arrivalS: arrivalS + stepS * i,
      reachM: 0.05 + 0.01 * i,
    })),
  };
}

function integrateDb(bundles: readonly TestBundle[], shares?: readonly number[]): number {
  const rays = bundles.flatMap((bundle) => bundle.rays);
  let firstRay = 0;
  const ranges = bundles.map(({ source, rays: own }): RayBundle => {
    const range = {
      firstRay,
      endRay: firstRay + own.length,
      sourceIndex: source,
      isLineArray: true,
    };
    firstRay = range.endRay;
    return range;
  });
  const integrator = new LineBandIntegrator(NODES_HZ, ranges);
  const count = NODES_HZ.length;
  const wavenumbers = NODES_HZ.map((hz) => (2 * Math.PI * hz) / SPEED_OF_SOUND_MPS);
  rays.forEach(({ arrivalS, reachM, bulge = 0, ...ray }, r) => {
    const view = (values: Float64Array) => values.subarray(r * count, (r + 1) * count);
    if (reachM !== undefined) {
      const { argument, sine, cosine } = integrator.lineFactors;
      const parts = { argument: view(argument), sine: view(sine), cosine: view(cosine) };
      fillLineFactorParts(parts, wavenumbers, reachM);
    }
    view(integrator.bulge).fill(bulge);
    NODES_HZ.forEach((hz, n) => {
      const level = levelAt(ray, hz);
      const phase = 2 * Math.PI * hz * arrivalS;
      const nextHz = NODES_HZ[n + 1] ?? hz;
      view(integrator.pressureRe)[n] = level * Math.cos(phase);
      view(integrator.pressureIm)[n] = -level * Math.sin(phase);
      view(integrator.phaseStepRad)[n] = -2 * Math.PI * (nextHz - hz) * arrivalS;
    });
  });
  return 10 * Math.log10(integrator.computeMeanEnergy(shares));
}

function levelAt(
  { level = 1, slope = 0 }: TestRay | Omit<TestRay, 'arrivalS'>,
  hz: number,
): number {
  return level * Math.exp((slope * (hz - 8000)) / 8000);
}

/** The same from the sum of the rays at a great number of frequencies. */
function sampleDb(bundles: readonly TestBundle[], shares?: readonly number[]): number {
  const count = 20000;
  let energy = 0;
  for (let i = 0; i < count; i++) {
    const hz = LOW_HZ * Math.pow(HIGH_HZ / LOW_HZ, (i + 0.5) / count);
    const n = Math.max(0, NODES_HZ.findIndex((node) => node > hz) - 1);
    const t = (hz - NODES_HZ[n]) / (NODES_HZ[n + 1] - NODES_HZ[n]);
    const sums = new Map<number, { re: number; im: number }>();
    for (const { source, rays } of bundles) {
      const sum = sums.get(source) ?? { re: 0, im: 0 };
      sums.set(source, sum);
      for (const ray of rays) {
        const u = ((2 * Math.PI * hz) / SPEED_OF_SOUND_MPS) * (ray.reachM ?? 0);
        const level =
          levelAt(ray, hz) *
          (u === 0 ? 1 : Math.sin(u) / u) *
          (1 + 4 * (ray.bulge ?? 0) * t * (1 - t));
        sum.re += level * Math.cos(2 * Math.PI * hz * ray.arrivalS);
        sum.im -= level * Math.sin(2 * Math.PI * hz * ray.arrivalS);
      }
    }
    const all = [...sums.values()];
    const together =
      all.reduce((total, { re }) => total + re, 0) ** 2 +
      all.reduce((total, { im }) => total + im, 0) ** 2;
    const apart = all.reduce((total, { re, im }) => total + re * re + im * im, 0);
    const share = shares ? shares[n] + (shares[n + 1] - shares[n]) * t : 1;
    energy += share * together + (1 - share) * apart;
  }
  return 10 * Math.log10(energy / count);
}

describe('line-band-integral', () => {
  const cases: ReadonlyArray<readonly [string, readonly TestBundle[]]> = [
    ['one box across the zeros of its waveguide', [createArray(0, 1, 0.03, 0)]],
    ['a box below its axis', [{ source: 0, rays: [{ arrivalS: 0.03, reachM: -0.09 }] }]],
    ['12 boxes that arrive within 1 ms', [createArray(0, 12, 0.03, 8e-5)]],
    [
      'an array and its reflection, 0.4 ms apart',
      [createArray(0, 8, 0.03, 5e-5), createArray(0, 8, 0.0304, 6e-5)],
    ],
    [
      'an array and its reflection, 20 ms apart',
      [createArray(0, 8, 0.03, 5e-5), createArray(0, 8, 0.05, 6e-5)],
    ],
    [
      'six arrays and three ordinary loudspeakers',
      [
        ...Array.from({ length: 6 }, (_, i) => createArray(i, 6, 0.03 + 0.003 * i, 7e-5)),
        ...Array.from({ length: 3 }, (_, i) => ({
          source: 6 + i,
          rays: [{ arrivalS: 0.031 + 0.005 * i, level: 0.7 }],
        })),
      ],
    ],
    [
      'two ordinary rays of a steep filter',
      [
        { source: 0, rays: [{ arrivalS: 0.03, slope: 8, bulge: -0.02 }] },
        { source: 0, rays: [{ arrivalS: 0.0302, slope: 8, bulge: -0.02 }] },
      ],
    ],
    [
      'a box behind a steep filter',
      [{ source: 0, rays: [{ arrivalS: 0.03, reachM: 0.04, slope: -12, bulge: 0.02 }] }],
    ],
  ];

  it.each(cases)('gives %s the energy of a dense sum', (_, bundles) => {
    expect(Math.abs(integrateDb(bundles) - sampleDb(bundles))).toBeLessThan(0.02);
  });

  it('is right for two rays however far apart they arrive', () => {
    for (let apartS = 0; apartS < 0.006; apartS += 0.0002) {
      const rays = [0.03, 0.03 + apartS].map((arrivalS) => ({ arrivalS, slope: 12, bulge: 0.02 }));
      const bundles = rays.map((ray) => ({ source: 0, rays: [ray] }));
      expect(Math.abs(integrateDb(bundles) - sampleDb(bundles)), `${apartS} s`).toBeLessThan(0.02);
    }
  });

  it('keeps the phase between sources to the share given, which varies between two nodes', () => {
    const near = [createArray(0, 6, 0.03, 5e-5), createArray(1, 6, 0.0302, 5e-5)];
    const ordinary = [
      { source: 0, rays: [{ arrivalS: 0.03 }] },
      { source: 1, rays: [{ arrivalS: 0.0301 }] },
    ];
    const far = [createArray(0, 6, 0.03, 5e-5), { source: 1, rays: [{ arrivalS: 0.05 }] }];
    const falling = [1, 1, 0.6, 0.2, 0];
    for (const bundles of [near, ordinary, far]) {
      for (const shares of [falling, falling.map(() => 0), falling.map(() => 0.4)]) {
        const gapDb = integrateDb(bundles, shares) - sampleDb(bundles, shares);
        expect(Math.abs(gapDb)).toBeLessThan(0.02);
      }
    }
    expect(integrateDb(ordinary, falling)).not.toBeCloseTo(integrateDb(ordinary), 1);
  });

  it('gives no energy without a ray that is heard, and never a number that is none', () => {
    const silent = createArray(0, 3, 0.03, 1e-4).rays.map((ray) => ({ ...ray, level: 0 }));
    expect(integrateDb([{ source: 0, rays: silent }])).toBe(-Infinity);
    expect(integrateDb([createArray(0, 3, 0.03, 1e-4), { source: 1, rays: silent }])).toBeCloseTo(
      integrateDb([createArray(0, 3, 0.03, 1e-4)]),
      9,
    );
  });
});

describe('bands of a line array box through the solver', () => {
  const speakers = getBuiltinSpeakerMap();
  const flat = { topology: 'off', frequencyHz: 20 } as const;

  type Dsp = ProjectScene['dspGroups'][number]['dsp'];

  function createScene(highPass: Dsp['highPass'], eqBands: Dsp['eqBands'] = []): ProjectScene {
    const club = DEMO_VENUE_PRESETS[0].createScene();
    const [group] = club.dspGroups;
    return {
      ...club,
      pointSources: [],
      subArrays: [],
      dspGroups: [{ ...group, dsp: { ...group.dsp, highPass, lowPass: flat, eqBands } }],
      reflectors: club.reflectors.map((plane) => ({
        ...plane,
        enabled: true,
        reflectionFactor: 1,
      })),
      lineArrays: [
        {
          id: 'line',
          name: 'Line',
          dspGroupId: group.id,
          setup: 'flown',
          position: { x: 0, y: 0, z: 5 },
          azimuthDeg: 0,
          tiltDeg: 0,
          mirrorLeftRight: false,
          trimGainDb: 0,
          trimDelayMs: 0,
          invertPolarity: false,
          muted: false,
          boxes: [{ speakerId: 'builtin-line-8-100', splayDeg: 0 }],
        },
      ],
    };
  }

  /** Largest gap at the places between the band and the mean of its pure tones, in dB. */
  function measureGapDb(scene: ProjectScene, centreHz: number, places: readonly Vec3[]): number {
    const levelsAt = (frequencyHz: number, bandwidthOctaves: number) =>
      evaluatePointLevels(
        { ...scene, bandSelection: { kind: 'single', frequencyHz, bandwidthOctaves } },
        speakers,
        places,
      );
    const count = 800;
    const energies = places.map(() => 0);
    for (let i = 0; i < count; i++) {
      const hz = centreHz * Math.pow(2, ((i + 0.5) / count - 0.5) / 3);
      levelsAt(hz, 0).forEach((db, p) => (energies[p] += Math.pow(10, db / 10) / count));
    }
    const gaps = levelsAt(centreHz, 1 / 3).map((db, p) => db - 10 * Math.log10(energies[p]));
    return Math.max(...gaps.map(Math.abs));
  }

  it('follows a steep filter in the band, also where the ground cancels part of it', () => {
    const scene = createScene({ topology: 'linkwitz-riley-48', frequencyHz: 1473 });
    const places = [0, 10, 40, 50, 60, 70].map((deg) => ({
      x: 20 * Math.cos((deg * Math.PI) / 180),
      y: 20 * Math.sin((deg * Math.PI) / 180),
      z: 1,
    }));
    expect(measureGapDb(scene, 1000, places)).toBeLessThan(0.08);
  });

  /** Each case is the place where one defect or one looser constant of the integral shows most. */
  it.each([
    {
      name: 'a pair of 8 and a top under a steep filter',
      hasTop: true,
      highPassHz: 2500,
      centreHz: 1600,
      place: { x: 6, y: -10, z: 1.65 },
    },
    { name: 'a pair of 8, far away', centreHz: 1600, place: { x: 40, y: -6, z: 0.3 } },
    { name: 'a pair of 8, near', centreHz: 2500, place: { x: 8, y: -2, z: 0.3 } },
    {
      name: 'a pair of 8 and a top',
      hasTop: true,
      centreHz: 2500,
      place: { x: 6, y: -8, z: 1.65 },
    },
    { name: 'a pair of 2', boxCount: 2, centreHz: 1600, place: { x: 36, y: -6, z: 0.3 } },
    {
      name: 'two boxes and a top under a steep filter',
      boxCount: 2,
      mirrorLeftRight: false,
      hasTop: true,
      highPassHz: 2500,
      centreHz: 1000,
      place: { x: 26, y: -6, z: 1.65 },
    },
    {
      name: '8 large boxes high above',
      speakerId: 'builtin-line-12-90',
      mirrorLeftRight: false,
      heightM: 12,
      centreHz: 12500,
      place: { x: 3, y: 2, z: 1.65 },
    },
  ])(
    'stays exact where the rays of $name almost cancel',
    ({
      speakerId = 'builtin-line-8-100',
      boxCount = 8,
      mirrorLeftRight = true,
      heightM = 7,
      hasTop = false,
      highPassHz = 0,
      centreHz,
      place,
    }) => {
      const scene = createScene(
        highPassHz > 0 ? { topology: 'linkwitz-riley-48', frequencyHz: highPassHz } : flat,
      );
      const [line] = scene.lineArrays!;
      const [top] = DEMO_VENUE_PRESETS[0].createScene().pointSources;
      const boxes = Array.from({ length: boxCount }, (_, i) => ({
        speakerId,
        splayDeg: i > 0 ? 2 : 0,
      }));
      const position = { x: 1, y: 2, z: heightM };
      const cancelling: ProjectScene = {
        ...scene,
        pointSources: hasTop
          ? [{ ...top, dspGroupId: line.dspGroupId, position: { x: 0, y: 3, z: 4 } }]
          : [],
        lineArrays: [{ ...line, position, tiltDeg: -5, mirrorLeftRight, boxes }],
      };
      expect(measureGapDb(cancelling, centreHz, [place])).toBeLessThan(0.04);
    },
  );

  it('keeps a notch on a round frequency, where a node falls into its zero', () => {
    for (const [centreHz, frequencyHz, q] of [
      [4000, 4000, 10],
      [4000, 4000, 30],
      [2500, 2500, 4],
      [1000, 1000, 1],
      [5000, 5000, 4],
    ]) {
      const notch = { id: 'n', enabled: true, type: 'notch', frequencyHz, gainDb: 0, q } as const;
      const places = [2, 10, 20].map((x) => ({ x, y: 1, z: 1.65 }));
      const gapDb = measureGapDb(createScene(flat, [notch]), centreHz, places);
      expect(gapDb, `${frequencyHz} Hz, Q ${q}`).toBeLessThan(0.05);
    }
  });

  it('is right on both sides of the angle from which the waveguide is taken apart', () => {
    const scene = createScene(flat);
    // 0.25 m at 4 kHz: u is 9.2 times the sine of the angle, here from 0.2 to 2.5
    const places = [0.02, 0.05, 0.08, 0.12, 0.16, 0.2, 0.24, 0.27].map((sine) => ({
      x: 10,
      y: 0,
      z: 5 - 10 * Math.tan(Math.asin(sine)),
    }));
    expect(measureGapDb(scene, 4000, places)).toBeLessThan(0.01);
  });
});
