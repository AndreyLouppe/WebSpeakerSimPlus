// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Reference tests of `docs/parity/features/F29-broadband-precision.md`, written from the spec before
 * the feature exists. Never adjust them to an implementation.
 *
 * AC1 tones and weights · AC2 levels against an own sum over the same tones · AC3 against 700 tones ·
 * AC4 `As before`, single bands, tones and microphones give today's figures to the last bit.
 *
 * The own sum takes from the application only where the loudspeakers stand (`expandSceneRadiators`),
 * their filters and their balloon at the exact frequency. Distance, phase, air, reflection,
 * waveguide, weighting, shape, hybrid share and the adding up are written here.
 *
 * Reading chosen where the spec names no place: `resolveBroadbandPrecision` is exported by
 * `src/physics/broadband-tones.ts`.
 */

import { createHash } from 'node:crypto';
import * as fc from 'fast-check';
import { computeAirAbsorptionDbPerMeter, type AtmosphericConditions } from 'stagebus/acoustics';
import { evaluateCompiledDspAtFrequency } from 'stagebus/dsp';
import { describe, expect, it, vi } from 'vitest';
import { getBuiltinSpeakerMap } from '../../src/library/builtin-speakers.js';
import { getDemoPresetById } from '../../src/library/demo-presets.js';
import type { SpeakerDefinition } from '../../src/library/speaker-schema.js';
import type {
  AnalysisBandSelection,
  ProjectScene,
  SummationSettings,
} from '../../src/model/project-types.js';
import {
  sampleDirectivityBalloon,
  type DirectivityBalloon,
} from '../../src/physics/directivity-balloon.js';
import {
  evaluatePlanGrid,
  evaluatePointLevels,
  evaluateSectionGrid,
  expandSceneRadiators,
  type LevelEvaluationOptions,
} from '../../src/physics/summation-solver.js';
import type { Vec3 } from '../../src/physics/transform3d.js';
import { evaluateVirtualMic } from '../../src/physics/virtual-mic-solver.js';
import { anyListeners, anyScene, forRandom } from './random-scenes.js';
import {
  FLAT_SPEAKER_ID,
  createPointSource,
  createReferenceScene,
  createSpeakerMap,
  createTestSpeaker,
  singleBand,
} from './reference-field.js';

vi.setConfig({ testTimeout: 60_000 });

// --- The contract of the spec -------------------------------------------------------------------

type Broadband = Extract<AnalysisBandSelection, { kind: 'band-average' }>;

interface Tones {
  readonly frequenciesHz: Float64Array;
  readonly energyWeights: Float64Array;
}
interface TonesModule {
  listBroadbandTones(selection: AnalysisBandSelection, tonesPerBand: number): Tones;
  resolveBroadbandPrecision(scene: object): number;
}

const TONES_MODULE = '../../src/physics/broadband-tones.js';
const tonesModule = async (): Promise<TonesModule> =>
  (await import(/* @vite-ignore */ TONES_MODULE)) as TonesModule;

/** The scene with `broadbandPrecision`, which may hold anything: a project file may be damaged. */
const withPrecision = (scene: ProjectScene, precision: unknown): ProjectScene =>
  ({ ...scene, broadbandPrecision: precision }) as ProjectScene;

const PRECISIONS = [4, 8, 16, 32] as const;

// --- The own tones and weights ------------------------------------------------------------------

const NOMINAL_HZ = [
  25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600,
  2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000,
];

function broadband(patch: Partial<Broadband> = {}): Broadband {
  return {
    kind: 'band-average',
    label: 'Broadband',
    minHz: 31.5,
    maxHz: 16000,
    weighting: 'A',
    spectrumShape: 'pink',
    ...patch,
  };
}

/** IEC 61672-1, 0 dB at 1 kHz. */
function weightingDb(hz: number, weighting: Broadband['weighting']): number {
  if (weighting === 'Z') return 0;
  const f2 = hz * hz;
  const a = 20.598997 ** 2;
  const d = 12194.217 ** 2;
  const c = (d * f2) / ((f2 + a) * (f2 + d));
  if (weighting === 'C') return 20 * Math.log10(c) + 0.0619;
  const ra = (c * f2) / Math.sqrt((f2 + 107.65265 ** 2) * (f2 + 737.86223 ** 2));
  return 20 * Math.log10(ra) + 1.9997;
}

/** `music`: 3 dB more up to 100 Hz, 3 dB per octave less above 2 kHz. */
function shapeDb(hz: number, shape: Broadband['spectrumShape']): number {
  if (shape !== 'music') return 0;
  if (hz <= 100) return 3;
  return hz > 2000 ? -3 * Math.log2(hz / 2000) : 0;
}

function listNominalBands({ minHz, maxHz }: Broadband): number[] {
  const bands = NOMINAL_HZ.filter((f) => f >= minHz * 0.98 && f <= maxHz * 1.02);
  return bands.length > 0 ? bands : [1000];
}

/** M tones per band at equal steps in Hz, in the middle of M cells; M = 1 is today: the nominal one. */
function ownTones(selection: Broadband, perBand: number): Tones {
  const bands = listNominalBands(selection);
  const frequencies: number[] = [];
  const weights: number[] = [];
  for (const nominal of bands) {
    const centre = 1000 * 2 ** (Math.round(3 * Math.log2(nominal / 1000)) / 3);
    const low = centre * 2 ** (-1 / 6);
    const step = (centre * 2 ** (1 / 6) - low) / perBand;
    const cells =
      perBand === 1 ? [nominal] : Array.from({ length: perBand }, (_, m) => low + (m + 0.5) * step);
    const sum = cells.reduce((total, hz) => total + 1 / hz, 0);
    for (const hz of cells) {
      const db = weightingDb(hz, selection.weighting) + shapeDb(hz, selection.spectrumShape);
      frequencies.push(hz);
      weights.push((1 / hz / sum / bands.length) * 10 ** (db / 10));
    }
  }
  return {
    frequenciesHz: Float64Array.from(frequencies),
    energyWeights: Float64Array.from(weights),
  };
}

// --- The own sum --------------------------------------------------------------------------------

/** Speed of sound and ISO 9613-1, water vapour after its Annex B. */
function ownAir(atmosphere: AtmosphericConditions) {
  const t = atmosphere.temperatureCelsius + 273.15;
  const pr = atmosphere.pressureKpa / 101.325;
  const tr = t / 293.15;
  const h =
    (atmosphere.relativeHumidityPercent * 10 ** (-6.8346 * (273.16 / t) ** 1.261 + 4.6151)) / pr;
  const speedMps = 343.2 * Math.sqrt(tr) * (1 + 0.0016 * h);
  const oxygen = pr * (24 + (4.04e4 * h * (0.02 + h)) / (0.391 + h));
  const nitrogen = (pr / Math.sqrt(tr)) * (9 + 280 * h * Math.exp(-4.17 * (tr ** (-1 / 3) - 1)));
  const dbPerM = (hz: number): number => {
    const f2 = hz * hz;
    const relaxation =
      (0.01275 * Math.exp(-2239.1 / t)) / (oxygen + f2 / oxygen) +
      (0.1068 * Math.exp(-3352 / t)) / (nitrogen + f2 / nitrogen);
    return 8.686 * f2 * ((1.84e-11 * Math.sqrt(tr)) / pr + tr ** -2.5 * relaxation);
  };
  return { speedMps, dbPerM };
}

function ownShare(hz: number, settings: SummationSettings | undefined): number {
  if (settings?.mode !== 'hybrid') return settings?.mode === 'power' ? 0 : 1;
  const u = Math.log2(hz / settings.transitionHz);
  return u <= -0.5 ? 1 : u >= 0.5 ? 0 : 0.5 * (1 - Math.sin(Math.PI * u));
}

/** The two nodes of `grid` around `value`, with their parts. */
function between(grid: Float32Array, value: number): [number, number][] {
  const last = grid.length - 1;
  if (value <= grid[0]) return [[0, 1]];
  if (value >= grid[last]) return [[last, 1]];
  let i = 0;
  while (grid[i + 1] < value) i++;
  const t = (value - grid[i]) / (grid[i + 1] - grid[i]);
  return [
    [i, 1 - t],
    [i + 1, t],
  ];
}

/** Off-axis amplitude at one node of the angles, per tone: in dB over the logarithm of f. */
function tabulateNode(
  balloon: DirectivityBalloon,
  node: number,
  frequenciesHz: Float64Array,
): Float64Array {
  const table = balloon.frequenciesHz;
  const size = balloon.meridianAnglesDeg.length * balloon.polarAnglesDeg.length;
  const last = table.length - 1;
  return frequenciesHz.map((hz) => {
    let i = 0;
    while (i < last && table[i + 1] <= hz) i++;
    const t =
      i < last && hz > table[i] ? Math.log(hz / table[i]) / Math.log(table[i + 1] / table[i]) : 0;
    const low = balloon.attenuationDb[i * size + node];
    const high = t > 0 ? balloon.attenuationDb[(i + 1) * size + node] : low;
    return 10 ** ((low + (high - low) * t) / 20);
  });
}

/** The nodes of the balloon around a direction: linear in amplitude between them. */
function nodesAround(
  balloon: DirectivityBalloon,
  polarDeg: number,
  meridianDeg: number,
): [number, number][] {
  let g = (meridianDeg + 360) % 360;
  if (balloon.symmetry === 'axial') g = 0;
  else if (balloon.symmetry === 'quadrant') {
    g = g > 270 ? 360 - g : g > 180 ? g - 180 : g > 90 ? 180 - g : g;
  }
  const meridians = balloon.meridianAnglesDeg;
  const count = meridians.length;
  const last = meridians[count - 1];
  let around: [number, number][];
  if (balloon.symmetry === 'none' && g > last) {
    const t = (g - last) / (360 - last + meridians[0]);
    around = [
      [count - 1, 1 - t],
      [0, t],
    ];
  } else {
    around = between(meridians, g);
  }
  const polars = between(balloon.polarAnglesDeg, polarDeg);
  return around.flatMap(([m, wm]) =>
    polars.map(([p, wp]): [number, number] => [m * balloon.polarAnglesDeg.length + p, wm * wp]),
  );
}

/** Level of broadband `tones` at each point, one tone after the other in double precision. */
function ownLevels(
  scene: ProjectScene,
  speakers: ReadonlyMap<string, SpeakerDefinition>,
  points: readonly Vec3[],
  tones: Tones,
  air = ownAir(scene.atmosphere),
): number[] {
  const { frequenciesHz, energyWeights } = tones;
  const count = frequenciesHz.length;
  const alpha = frequenciesHz.map(air.dbPerM);
  const shares = frequenciesHz.map((hz) => ownShare(hz, scene.summation));
  const planes = scene.reflectors.filter((r) => r.enabled && r.reflectionFactor > 1e-4);
  const nodeTables = new Map<DirectivityBalloon, Map<number, Float64Array>>();
  const tableOf = (balloon: DirectivityBalloon, node: number): Float64Array => {
    let tables = nodeTables.get(balloon);
    if (!tables) nodeTables.set(balloon, (tables = new Map()));
    let table = tables.get(node);
    if (!table) tables.set(node, (table = tabulateNode(balloon, node, frequenciesHz)));
    return table;
  };

  const sources = new Map<string, ReturnType<typeof prepare>[]>();
  function prepare(radiator: ReturnType<typeof expandSceneRadiators>[number]) {
    const { balloon, dspChain } = radiator;
    const drive = 10 ** (radiator.drive1mDbSpl / 20);
    const filter = Array.from(frequenciesHz, (hz) => evaluateCompiledDspAtFrequency(dspChain, hz));
    // Filters and balloon on its axis; with off-axis phase the balloon depends on the direction
    const re = new Float64Array(count);
    const im = new Float64Array(count);
    frequenciesHz.forEach((hz, k) => {
      const axis = balloon.offAxisPhaseRad
        ? { re: 1, im: 0 }
        : sampleDirectivityBalloon(balloon, 0, 0, hz).linearComplex;
      re[k] = drive * (filter[k].re * axis.re - filter[k].im * axis.im);
      im[k] = drive * (filter[k].re * axis.im + filter[k].im * axis.re);
    });
    return { radiator, re, im };
  }
  for (const radiator of expandSceneRadiators(scene, speakers)) {
    const list = sources.get(radiator.sourceId) ?? [];
    sources.set(radiator.sourceId, [...list, prepare(radiator)]);
  }

  const totalRe = new Float64Array(count);
  const totalIm = new Float64Array(count);
  const sourceRe = new Float64Array(count);
  const sourceIm = new Float64Array(count);
  const power = new Float64Array(count);

  return points.map((point) => {
    totalRe.fill(0);
    totalIm.fill(0);
    power.fill(0);
    // The ear and its mirror images: as far from the loudspeaker as the ear from the image source
    const ears = [{ at: point, factor: 1 }];
    for (const { normal, offset, reflectionFactor } of planes) {
      const size = Math.hypot(normal.x, normal.y, normal.z);
      const n = { x: normal.x / size, y: normal.y / size, z: normal.z / size };
      const off = 2 * (n.x * point.x + n.y * point.y + n.z * point.z - offset);
      ears.push({
        at: { x: point.x - off * n.x, y: point.y - off * n.y, z: point.z - off * n.z },
        factor: reflectionFactor,
      });
    }
    for (const boxes of sources.values()) {
      sourceRe.fill(0);
      sourceIm.fill(0);
      for (const { radiator, re, im } of boxes) {
        const { position, basis: b, balloon, waveguideHeightM } = radiator;
        for (const { at, factor } of ears) {
          const dx = at.x - position.x;
          const dy = at.y - position.y;
          const dz = at.z - position.z;
          const raw = Math.hypot(dx, dy, dz);
          const distance = Math.max(0.25, raw);
          const front = b[0] * dx + b[3] * dy + b[6] * dz;
          const side = b[1] * dx + b[4] * dy + b[7] * dz;
          const up = b[2] * dx + b[5] * dy + b[8] * dz;
          const polar = (Math.acos(Math.max(-1, Math.min(1, front / raw))) * 180) / Math.PI;
          const meridian = (Math.atan2(up, side) * 180) / Math.PI;
          const nodes = balloon.offAxisPhaseRad
            ? []
            : nodesAround(balloon, polar, meridian).map(
                ([node, part]) => [tableOf(balloon, node), part] as const,
              );
          const lineReach = (Math.PI * waveguideHeightM * (up / raw)) / air.speedMps;
          for (let k = 0; k < count; k++) {
            const hz = frequenciesHz[k];
            let gain = (factor / distance) * Math.exp((-alpha[k] * distance * Math.LN10) / 20);
            if (lineReach !== 0) gain *= Math.sin(lineReach * hz) / (lineReach * hz);
            let boxRe = re[k];
            let boxIm = im[k];
            if (balloon.offAxisPhaseRad) {
              const d = sampleDirectivityBalloon(balloon, polar, meridian, hz).linearComplex;
              boxRe = re[k] * d.re - im[k] * d.im;
              boxIm = re[k] * d.im + im[k] * d.re;
            } else {
              let directivity = 0;
              for (const [table, part] of nodes) directivity += part * table[k];
              gain *= directivity;
            }
            const phase = (-2 * Math.PI * hz * distance) / air.speedMps;
            const cos = Math.cos(phase) * gain;
            const sin = Math.sin(phase) * gain;
            sourceRe[k] += boxRe * cos - boxIm * sin;
            sourceIm[k] += boxRe * sin + boxIm * cos;
          }
        }
      }
      for (let k = 0; k < count; k++) {
        totalRe[k] += sourceRe[k];
        totalIm[k] += sourceIm[k];
        power[k] += sourceRe[k] ** 2 + sourceIm[k] ** 2;
      }
    }
    let energy = 0;
    for (let k = 0; k < count; k++) {
      const together = totalRe[k] ** 2 + totalIm[k] ** 2;
      energy += energyWeights[k] * (shares[k] * together + (1 - shares[k]) * power[k]);
    }
    return energy <= 1e-18 ? -120 : 10 * Math.log10(energy);
  });
}

// --- Loudspeakers, projects, places -------------------------------------------------------------

/** Off-axis phase of a source behind the baffle: later towards the back, more so at high f. */
const PHASE_SPEAKER = createTestSpeaker({
  id: 'own-phase',
  frequenciesHz: NOMINAL_HZ,
  polarAnglesDeg: Array.from({ length: 19 }, (_, i) => i * 10),
  offAxisDb: (f, p) => -(p / 30) * Math.min(1, f / 4000),
  offAxisPhaseRad: (f, p) => -0.3 * (f / 1000) * (1 - Math.cos((p * Math.PI) / 180)),
});

/** A table every 1/12 octave, with a ripple from one entry to the next on and off the axis. */
const FINE_GRID_HZ = Array.from({ length: 120 }, (_, i) => 20 * 2 ** (i / 12));
const ripple = (f: number): number => (Math.round(12 * Math.log2(f / 20)) % 2 === 0 ? 1 : -1);
const FINE_SPEAKER = createTestSpeaker({
  id: 'own-fine',
  frequenciesHz: FINE_GRID_HZ,
  polarAnglesDeg: Array.from({ length: 19 }, (_, i) => i * 10),
  onAxisDb: (f) => 2 * ripple(f),
  offAxisDb: (f, p) => -(p / 15) * (1 + 0.3 * ripple(f)),
});

const SPEAKERS = new Map<string, SpeakerDefinition>([
  ...getBuiltinSpeakerMap(),
  ...createSpeakerMap(PHASE_SPEAKER, FINE_SPEAKER),
]);

function demo(id: string): ProjectScene {
  const preset = getDemoPresetById(id);
  if (!preset) throw new Error(`No demo ${id}`);
  return preset.createScene();
}
const club = (): ProjectScene => demo('club-cardioid-pa');
const festival = (): ProjectScene => demo('festival-endfire-delays');
const theater = (): ProjectScene => demo('theater-raked-balcony');

interface Box {
  readonly speakerId?: string;
  readonly position: Vec3;
  readonly delayMs?: number;
  readonly gainDb?: number;
  readonly invertPolarity?: boolean;
  readonly azimuthDeg?: number;
  readonly tiltDeg?: number;
}

function sceneOfBoxes(boxes: readonly Box[], band: Broadband, groundFactor?: number): ProjectScene {
  const scene = createReferenceScene({ emitters: [], band, groundFactor });
  return {
    ...scene,
    pointSources: boxes.map(({ azimuthDeg = 0, tiltDeg = 0, ...box }, i) => ({
      ...createPointSource({ id: `box-${i + 1}`, ...box }),
      orientation: { azimuthDeg, tiltDeg, rollDeg: 0 },
    })),
  };
}

const lineScene = (): ProjectScene => ({
  ...sceneOfBoxes([], broadband({ weighting: 'C' }), 0.8),
  lineArrays: [
    {
      id: 'line',
      name: 'Line L',
      dspGroupId: 'ref-group',
      setup: 'flown',
      position: { x: 0, y: 4, z: 6 },
      azimuthDeg: -10,
      tiltDeg: -2,
      mirrorLeftRight: true,
      trimGainDb: 0,
      trimDelayMs: 0,
      invertPolarity: false,
      muted: false,
      boxes: [0, 2, 3, 5, 8, 10].map((splayDeg) => ({ speakerId: 'builtin-line-8-100', splayDeg })),
    },
  ],
});

const delayScene = (): ProjectScene =>
  sceneOfBoxes(
    [
      { speakerId: 'builtin-top-12-90x60', position: { x: 0, y: 3, z: 3 }, tiltDeg: -8 },
      {
        speakerId: 'builtin-top-12-90x60',
        position: { x: 0, y: -3, z: 3 },
        delayMs: 12,
        gainDb: -3,
      },
      {
        speakerId: 'builtin-sub-18-reflex',
        position: { x: 1, y: 0, z: 0.4 },
        invertPolarity: true,
      },
    ],
    broadband({ minHz: 20, maxHz: 20000, weighting: 'C', spectrumShape: 'music' }),
    0.9,
  );

const pairScene = (speakerId: string, band: Broadband): ProjectScene =>
  sceneOfBoxes(
    [
      { speakerId, position: { x: 0, y: 1.5, z: 3 }, azimuthDeg: -15, tiltDeg: -10 },
      { speakerId, position: { x: 0, y: -1.5, z: 3 }, azimuthDeg: 40, delayMs: 2 },
    ],
    band,
    0.7,
  );

/** Near, far, beside and behind: the last ones more than 20 dB under the first. */
const SPREAD: readonly Vec3[] = [
  { x: 1.5, y: 0.4, z: 1.6 },
  { x: 3, y: -2.5, z: 1.2 },
  { x: 6.5, y: 1.3, z: 1.65 },
  { x: 11, y: -5.2, z: 1.65 },
  { x: 17.3, y: 3.1, z: 2.5 },
  { x: 24, y: 9, z: 1.65 },
  { x: 37, y: -6.5, z: 3 },
  { x: -4, y: 0.7, z: 1.65 },
  { x: -9, y: -11, z: 1.65 },
  { x: 62, y: 4, z: 1.65 },
  { x: 95, y: -17, z: 1.65 },
  { x: 140, y: 8, z: 1.65 },
];

/** `count` places at ear height spread over the plan, the same at every run (Halton, bases 2 and 3). */
function fixedPlaces({ planBounds: { xMin, xMax, yMin, yMax } }: ProjectScene, count: number) {
  const halton = (index: number, base: number): number => {
    let [i, part, value] = [index, 1, 0];
    for (; i > 0; i = Math.floor(i / base)) value += (i % base) * (part /= base);
    return value;
  };
  return Array.from({ length: count }, (_, i): Vec3 => ({
    x: xMin + 1 + halton(i + 1, 2) * (xMax - xMin - 1),
    y: yMin + halton(i + 1, 3) * (yMax - yMin),
    z: 1.65,
  }));
}

const levels = (
  scene: ProjectScene,
  points: readonly Vec3[],
  options?: LevelEvaluationOptions,
): number[] => Array.from(evaluatePointLevels(scene, SPEAKERS, points, options));

const largest = (values: readonly number[]): number => Math.max(0, ...values.map(Math.abs));
const rms = (values: readonly number[]): number =>
  Math.sqrt(values.reduce((sum, v) => sum + v * v, 0) / values.length);

/** Largest difference over the places down to 30 dB under the loudest one. */
function largestGapDb(actual: readonly number[], expected: readonly number[]): number {
  const floor = Math.max(...expected) - 30;
  return largest(expected.flatMap((db, i) => (db >= floor ? [actual[i] - db] : [])));
}

/**
 * The spec lets the air absorption be interpolated in dB within 8 tones: at most 0.006 dB in these
 * cases. It does not let the balloon be interpolated: that would cost 0.07 dB with the demo boxes and
 * 1.5 dB with a table every 1/12 octave.
 */
const SAME_SUM_DB = 0.02;

const CASES: readonly [string, () => ProjectScene][] = [
  ['club demo, coherent', club],
  [
    'festival demo, hybrid with the limit at 500 Hz',
    () => ({ ...festival(), summation: { mode: 'hybrid', transitionHz: 500 } }),
  ],
  [
    'theater demo, power',
    () => ({ ...theater(), summation: { mode: 'power', transitionHz: 250 } }),
  ],
  ['line arrays with a waveguide, C', lineScene],
  ['a delayed box and an inverted one, C, music', delayScene],
  [
    'off-axis phase',
    () => pairScene('own-phase', broadband({ minHz: 100, maxHz: 10000, weighting: 'Z' })),
  ],
  ['a table every 1/12 octave', () => pairScene('own-fine', broadband({ weighting: 'Z' }))],
  [
    'two boxes, hybrid, only the octave of the change',
    () => ({
      ...pairScene(FLAT_SPEAKER_ID, broadband({ minHz: 200, maxHz: 315, weighting: 'Z' })),
      summation: { mode: 'hybrid', transitionHz: 250 },
    }),
  ],
];

// --- The proof of the references ----------------------------------------------------------------

describe('F29 the own sum is right', () => {
  const noAir = { speedMps: 343.2, dbPerM: () => 0 };
  const tones = ownTones(broadband({ weighting: 'Z' }), 4);
  const box = { position: { x: 0, y: 0, z: 0 } };
  const one = sceneOfBoxes([box], broadband({ weighting: 'Z' }));
  const two = sceneOfBoxes([box, box], broadband({ weighting: 'Z' }));
  const at = [
    { x: 4, y: 0, z: 0 },
    { x: 8, y: 0, z: 0 },
  ];

  it('gives 100 dB at 1 m, -6.02 dB per doubling, +6.02 in phase and +3.01 in power', () => {
    const [near, far] = ownLevels(one, SPEAKERS, at, tones, noAir);
    expect(near).toBeCloseTo(100 - 20 * Math.log10(4), 3);
    expect(near - far).toBeCloseTo(6.0206, 4);
    expect(ownLevels(two, SPEAKERS, at, tones, noAir)[0] - near).toBeCloseTo(6.0206, 4);
    const power = { ...two, summation: { mode: 'power' as const, transitionHz: 250 } };
    expect(ownLevels(power, SPEAKERS, at, tones, noAir)[0] - near).toBeCloseTo(3.0103, 4);
  });

  it('has the air absorption of ISO 9613-1 as the application tabulates it', () => {
    const atmosphere = {
      temperatureCelsius: 26,
      relativeHumidityPercent: 45,
      pressureKpa: 101.325,
    };
    for (const hz of [31.5, 1000, 8000, 19000]) {
      const expected = computeAirAbsorptionDbPerMeter(hz, atmosphere);
      expect(ownAir(atmosphere).dbPerM(hz) / expected).toBeCloseTo(1, 6);
    }
  });

  // The path of today is checked by its own tests: an own sum that agrees with it at one tone per
  // band has its geometry, phase, reflection, waveguide, balloon and summation right
  it.each(CASES)('agrees with `As before`: %s', (_name, create) => {
    const scene = create();
    const own = ownLevels(scene, SPEAKERS, SPREAD, ownTones(scene.bandSelection as Broadband, 1));
    // 0.002: the application keeps wavenumbers and weights as 32-bit floats
    expect(largestGapDb(levels(withPrecision(scene, 1), SPREAD), own)).toBeLessThan(0.002);
  });

  it('compares places that are 20 to 30 dB under the loudest', () => {
    const own = ownLevels(club(), SPEAKERS, SPREAD, ownTones(club().bandSelection as Broadband, 8));
    const under = own.map((db) => Math.max(...own) - db);
    expect(under.some((db) => db > 20 && db <= 30)).toBe(true);
  });
});

// --- AC1 ----------------------------------------------------------------------------------------

describe('F29 AC1 tones and weights', () => {
  const listed = async (selection: Broadband, perBand: number) => {
    const { frequenciesHz, energyWeights } = (await tonesModule()).listBroadbandTones(
      selection,
      perBand,
    );
    expect(energyWeights.length).toBe(frequenciesHz.length);
    // The spec fixes no order
    return Array.from(frequenciesHz, (hz, i) => [hz, energyWeights[i]]).sort((a, b) => a[0] - b[0]);
  };

  /** 1e-6: tones and weights are free to be tabulated in 32 bits. */
  const expectTones = (actual: number[][], expected: number[][]) => {
    expect(actual.length).toBe(expected.length);
    actual.forEach(([hz, weight], i) => {
      expect(hz / expected[i][0]).toBeCloseTo(1, 6);
      expect(weight / expected[i][1]).toBeCloseTo(1, 6);
    });
  };

  it('gives the four tones of the band at 1 kHz by hand', async () => {
    // Edges 890.8987 and 1122.4620 Hz, cells of 57.8908 Hz, weights 1/f over their sum
    expectTones(await listed(broadband({ minHz: 1000, maxHz: 1000, weighting: 'Z' }), 4), [
      [919.844134, 0.2724668],
      [977.734967, 0.25633428],
      [1035.625799, 0.24200535],
      [1093.516632, 0.22919357],
    ]);
  });

  it.each([1, 4, 8, 16, 32])('gives the tones of the spec, %i per band', async (perBand) => {
    for (const weighting of ['A', 'C', 'Z'] as const) {
      for (const spectrumShape of ['pink', 'music'] as const) {
        const selection = broadband({ minHz: 63, maxHz: 8000, weighting, spectrumShape });
        const own = ownTones(selection, perBand);
        expectTones(
          await listed(selection, perBand),
          Array.from(own.frequenciesHz, (hz, i) => [hz, own.energyWeights[i]]),
        );
      }
    }
  });

  it.each([1, 4, 8, 16, 32])('keeps a flat signal flat, %i per band', async (perBand) => {
    const flat = broadband({ minHz: 63, maxHz: 500, weighting: 'Z' });
    const sum = (await listed(flat, perBand)).reduce((total, [, weight]) => total + weight, 0);
    expect(sum).toBeCloseTo(1, 6);
    if (perBand > 1) {
      // 100 dB at 1 m; the air takes under 0.003 dB up to 500 Hz
      const scene = sceneOfBoxes([{ position: { x: 0, y: 0, z: 0 } }], flat);
      const [level] = levels(withPrecision(scene, perBand), [{ x: 1, y: 0, z: 0 }]);
      expect(Math.abs(level - 100)).toBeLessThan(0.005);
    }
  });

  it('takes the 1/3 octaves of the selection, 1 kHz when it holds none', async () => {
    const range = async (minHz: number, maxHz: number) => {
      const tones = await listed(broadband({ minHz, maxHz }), 4);
      return [tones.length / 4, tones[0][0], tones[tones.length - 1][0]];
    };
    // The first and last tone stand half a cell inside the edges of the outer bands
    const first = (n: number) =>
      1000 * 2 ** (n / 3) * (2 ** (-1 / 6) + (2 ** (1 / 6) - 2 ** (-1 / 6)) / 8);
    const last = (n: number) =>
      1000 * 2 ** (n / 3) * (2 ** (1 / 6) - (2 ** (1 / 6) - 2 ** (-1 / 6)) / 8);
    for (const [minHz, maxHz, count, low, high] of [
      [20, 20000, 30, -16, 13],
      [31.5, 16000, 28, -15, 12],
      [32, 15700, 28, -15, 12],
      [1100, 1150, 1, 0, 0],
    ]) {
      const [bands, lowest, highest] = await range(minHz, maxHz);
      expect(bands).toBe(count);
      expect(lowest / first(low)).toBeCloseTo(1, 6);
      expect(highest / last(high)).toBeCloseTo(1, 6);
    }
  });
});

// --- AC2 ----------------------------------------------------------------------------------------

describe('F29 AC2 levels against an own sum over the tones', () => {
  it.each(CASES)('%s', (_name, create) => {
    const scene = create();
    for (const perBand of PRECISIONS) {
      const tones = ownTones(scene.bandSelection as Broadband, perBand);
      const own = ownLevels(scene, SPEAKERS, SPREAD, tones);
      const gap = largestGapDb(levels(withPrecision(scene, perBand), SPREAD), own);
      expect(gap, `${perBand} per band`).toBeLessThan(SAME_SUM_DB);
    }
  });

  it('takes 8 tones when the project names no precision, or a damaged one', () => {
    const scene = club();
    const own = ownLevels(scene, SPEAKERS, SPREAD, ownTones(scene.bandSelection as Broadband, 8));
    for (const precision of [undefined, 8, 0, 2, 64, '16', null, Number.NaN]) {
      const actual = levels(withPrecision(scene, precision), SPREAD);
      expect(largestGapDb(actual, own), String(precision)).toBeLessThan(SAME_SUM_DB);
    }
  });

  it('takes no more tones than `maxTonesPerBand`, and no more than the project asks', () => {
    const scene = festival();
    const capped = (precision: number, maxTonesPerBand: number) =>
      levels(withPrecision(scene, precision), SPREAD, {
        maxTonesPerBand,
      } as LevelEvaluationOptions);
    const own = (perBand: number) =>
      ownLevels(scene, SPEAKERS, SPREAD, ownTones(scene.bandSelection as Broadband, perBand));
    expect(largestGapDb(capped(32, 4), own(4))).toBeLessThan(SAME_SUM_DB);
    expect(largestGapDb(capped(4, 8), own(4))).toBeLessThan(SAME_SUM_DB);
    expect(capped(1, 4)).toEqual(levels(withPrecision(scene, 1), SPREAD));
  });
});

// --- AC3 ----------------------------------------------------------------------------------------

/**
 * In dBA, over 40 places a scene. Root mean square: the largest values of the table of the spec,
 * 0.38, 0.17, 0.08, 0.02, and a third more. Largest: 1.2, 0.4, 0.2, 0.1 and a third more, but for 8
 * tones, where the table is too low: the club demo has 0.60 dB at one of these places, and 9216
 * places of the three demos have 0.62 dB as their 99.9 % value. So 0.6 and a third more.
 */
const LIMITS = [
  { perBand: 4, rmsDb: 0.51, maxDb: 1.6, randomDb: 1.2, randomCapDb: 10 },
  { perBand: 8, rmsDb: 0.23, maxDb: 0.8, randomDb: 0.4, randomCapDb: 5 },
  { perBand: 16, rmsDb: 0.11, maxDb: 0.27, randomDb: 0.2, randomCapDb: 1.5 },
  { perBand: 32, rmsDb: 0.027, maxDb: 0.134, randomDb: 0.1, randomCapDb: 0.9 },
];

describe('F29 AC3 against 700 tones per 1/3 octave', () => {
  const demos: readonly [string, () => ProjectScene][] = [
    ['club', club],
    ['festival', festival],
    ['theater', theater],
  ];

  it('has converged at 700 tones', () => {
    const scene = festival();
    const places = fixedPlaces(scene, 6);
    const band = scene.bandSelection as Broadband;
    const half = ownLevels(scene, SPEAKERS, places, ownTones(band, 350));
    const full = ownLevels(scene, SPEAKERS, places, ownTones(band, 700));
    expect(largest(full.map((db, i) => db - half[i]))).toBeLessThan(0.002);
  });

  it.each(demos)('%s demo: within the table, better with every step', (_name, create) => {
    const scene = create();
    const places = fixedPlaces(scene, 40);
    const fine = ownLevels(
      scene,
      SPEAKERS,
      places,
      ownTones(scene.bandSelection as Broadband, 700),
    );
    const errorsAt = (precision: number) =>
      levels(withPrecision(scene, precision), places).map((db, i) => db - fine[i]);
    let before = errorsAt(1);
    for (const { perBand, rmsDb, maxDb } of LIMITS) {
      const errors = errorsAt(perBand);
      expect(rms(errors), `rms, ${perBand}`).toBeLessThan(rmsDb);
      expect(largest(errors), `largest, ${perBand}`).toBeLessThan(maxDb);
      expect(rms(errors), `rms falls, ${perBand}`).toBeLessThan(rms(before));
      expect(largest(errors), `largest falls, ${perBand}`).toBeLessThan(largest(before));
      before = errors;
    }
  });

  /**
   * Random projects are not venues: narrow ranges, cardioid rows that nearly cancel, places beside a
   * box. Their largest error has no useful bound (900 of them: 6.5 dB with 4 tones, 2.8 with 8), so
   * the table is asked of the places as a whole: 92 % within its largest value (those 900 had 97.7 %
   * with 4 and 8 tones, more with 16 and 32), and every place within a cap of about twice the worst.
   */
  it('holds the table at 92 % of the places of random projects', async () => {
    const anyBroadband = fc.record({
      minHz: fc.constantFrom(20, 100),
      maxHz: fc.constantFrom(500, 20000),
      weighting: fc.constantFrom('Z' as const, 'A' as const, 'C' as const),
      spectrumShape: fc.constantFrom('pink' as const, 'music' as const),
    });
    const errors = LIMITS.map((): number[] => []);
    await forRandom(fc.tuple(anyScene, anyBroadband, anyListeners), ([random, band, listeners]) => {
      const scene = { ...random, bandSelection: broadband(band) };
      const places = listeners.slice(0, 4);
      const fine = ownLevels(scene, SPEAKERS, places, ownTones(scene.bandSelection, 200));
      // Silence, and places 30 dB under the loudest, where a cancellation decides
      const floor = Math.max(-100, Math.max(...fine) - 30);
      LIMITS.forEach(({ perBand }, n) => {
        const actual = levels(withPrecision(scene, perBand), places);
        errors[n].push(...fine.flatMap((db, i) => (db > floor ? [Math.abs(actual[i] - db)] : [])));
      });
    });
    // Asked after all runs: a failing run inside would make fast-check search for a minute
    LIMITS.forEach(({ perBand, randomDb, randomCapDb }, n) => {
      expect(largest(errors[n]), `largest, ${perBand} per band`).toBeLessThan(randomCapDb);
      const within = errors[n].filter((gap) => gap <= randomDb).length / errors[n].length;
      expect(within, `${perBand} per band`).toBeGreaterThan(0.92);
    });
  });
});

// --- AC4 ----------------------------------------------------------------------------------------

/** Hash of the bytes of 32-bit figures: one bit anywhere changes it. */
function fingerprint(...values: ArrayLike<number>[]): string {
  const hash = createHash('sha256');
  for (const list of values) hash.update(new Uint8Array(Float32Array.from(list).buffer));
  return hash.digest('hex').slice(0, 16);
}

/** Plan grid at 1 m and section grid at 0.5 m, the same calls as the worker makes. */
function fingerprintGrids(scene: ProjectScene): string {
  return fingerprint(
    evaluatePlanGrid(scene, SPEAKERS, 1).splDb,
    evaluateSectionGrid(scene, SPEAKERS, 0.5).splDb,
  );
}

/** Figures of the code before F29. */
const TODAY: Record<string, string> = {
  'club coherent': '6f9f6fefa74d4109',
  'club hybrid': '31410c3688888850',
  'club power': '4c53e46dae1a11d4',
  'theater coherent': '7a00c25aa8fe3ade',
  'theater hybrid': 'acad0935a512fd0e',
  'theater power': 'bd2354e83ffb14ee',
  'club tone': 'f4f02957a6378778',
  'club third': 'b878b2d1f2cb9927',
  'club octave': 'aff0ea8a9e6c7772',
  'club mics': 'f2f6e02e92318057',
};

const SETTINGS = [undefined, 1, 4, 8, 16, 32, 'damaged'];

describe('F29 AC4 nothing else changes', () => {
  for (const [name, create] of [
    ['club', club],
    ['theater', theater],
  ] as const) {
    it.each(['coherent', 'hybrid', 'power'] as const)(
      `\`As before\`: ${name} demo, %s, to the last bit`,
      (mode) => {
        const scene = withPrecision({ ...create(), summation: { mode, transitionHz: 250 } }, 1);
        expect(fingerprintGrids(scene)).toBe(TODAY[`${name} ${mode}`]);
      },
    );
  }

  it.each([
    ['tone', singleBand(1000)],
    ['third', singleBand(1000, 1 / 3)],
    ['octave', singleBand(125, 1)],
  ])('single band, %s: the same at every setting', (name, bandSelection) => {
    for (const precision of SETTINGS) {
      const scene = withPrecision({ ...club(), bandSelection }, precision);
      expect(fingerprintGrids(scene), String(precision)).toBe(TODAY[`club ${name}`]);
    }
  });

  it('microphones: the same at every setting', () => {
    for (const precision of SETTINGS) {
      const scene = withPrecision(club(), precision);
      const figures = scene.virtualMics.flatMap((mic) => {
        const response = evaluateVirtualMic(mic, scene, SPEAKERS);
        return [
          response.magnitudeDbSpl,
          response.phaseDeg,
          [response.broadbandSplZDb, response.broadbandSplADb, response.broadbandSplCDb],
        ];
      });
      expect(fingerprint(...figures), String(precision)).toBe(TODAY['club mics']);
    }
  });

  it('counts a damaged precision as 8', async () => {
    const { resolveBroadbandPrecision } = await tonesModule();
    for (const precision of [1, 4, 8, 16, 32]) {
      expect(resolveBroadbandPrecision(withPrecision(club(), precision))).toBe(precision);
    }
    expect(resolveBroadbandPrecision(club())).toBe(8);
    for (const damaged of [
      0,
      2,
      3,
      64,
      -4,
      4.5,
      '16',
      '1',
      null,
      true,
      [4],
      Number.NaN,
      Infinity,
    ]) {
      expect(resolveBroadbandPrecision(withPrecision(club(), damaged)), String(damaged)).toBe(8);
    }
  });
});
