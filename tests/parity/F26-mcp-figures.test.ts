// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * F26 · MCP server (docs/parity/features/F26-mcp-server.md): the figures.
 *
 * `evaluate_coverage` and `evaluate_points` against the engine of the app, run directly.
 * AC5: `align_groups` against the function of the app and against a brute force search on a
 * separate complex sum, proved here on known cases.
 * AC6: `sweep` against a direct loop over `evaluate_coverage`.
 * AC7, the part without a browser: the map inside the picture of `render_view`.
 */

import zlib from 'node:zlib';
import { computeSpeedOfSoundMpS } from 'stagebus/acoustics';
import {
  DEFAULT_SOURCE_DSP_CONFIG,
  compileDspChain,
  evaluateCompiledDspAtFrequency,
  type SourceDspConfig,
} from 'stagebus/dsp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getBuiltinSpeakerMap } from '../../src/library/builtin-speakers.js';
import { serializeSpeakerToJson } from '../../src/library/importers/frd-importer.js';
import { buildSpeakerFromSpec } from '../../src/library/spec-builder.js';
import type { SpeakerDefinition } from '../../src/library/speaker-schema.js';
import { resolveEffectiveSplRange } from '../../src/model/colormap-config.js';
import type { AnalysisBandSelection, ProjectScene } from '../../src/model/project-types.js';
import { sampleDirectivityBalloon } from '../../src/physics/directivity-balloon.js';
import { resolveGridSteps } from '../../src/physics/grid-steps.js';
import { computeGroupAlignmentPreview } from '../../src/physics/group-alignment.js';
import {
  SimulationWorkerEngine,
  type SimulationWorkerResponse,
} from '../../src/physics/sim-worker-core.js';
import {
  evaluatePointLevels,
  type PlanGridResult,
  type SectionGridResult,
} from '../../src/physics/summation-solver.js';
import type { Vec3 } from '../../src/physics/transform3d.js';
import { evaluateVirtualMic } from '../../src/physics/virtual-mic-solver.js';
import { renderHeatmapPixels } from '../../src/viewport/software-heatmap.js';
import {
  Workbench,
  demoProject,
  expectNear,
  openInApp,
  type AlignResult,
  type Args,
  type Changes,
  type CoverageResult,
  type CoverageRow,
  type PointsResult,
  type ProjectInfo,
  type ProjectJson,
  type SweepResult,
} from './F26-mcp-workbench.js';

const FILE = 'club.wss-project.json';

vi.setConfig({ testTimeout: 30_000 }); // dozens of maps in some tests, on slow machines too

let bench: Workbench;
beforeEach(() => {
  bench = new Workbench();
  bench.write(FILE, demoProject('club-cardioid-pa'));
});
afterEach(() => bench.dispose());

// ---------------------------------------------------------------------------------------------
// The engine of the app, run directly
// ---------------------------------------------------------------------------------------------

type Speakers = ReadonlyMap<string, SpeakerDefinition>;

function average(
  weighting: 'A' | 'C' | 'Z',
  minHz = 31.5,
  maxHz = 16000,
  spectrumShape: 'pink' | 'music' = 'pink',
): AnalysisBandSelection {
  return { kind: 'band-average', label: weighting, minHz, maxHz, weighting, spectrumShape };
}

function single(frequencyHz: number, bandwidthOctaves: number | undefined): AnalysisBandSelection {
  return { kind: 'single', frequencyHz, bandwidthOctaves };
}

/** Bands as an assistant writes them, their label in the answer, and what the app computes. */
const BANDS: [string | number, string, AnalysisBandSelection][] = [
  ['A', 'dBA', average('A')],
  ['Z', 'dBZ', average('Z')],
  ['music-C', 'music dBC', average('C', 31.5, 16000, 'music')],
  ['sub', 'sub', average('C', 31.5, 100)],
  ['40-100', '40 Hz-100 Hz', average('Z', 40, 100)],
  [63, '63 Hz', single(63, 1 / 3)],
  ['1.25 kHz', '1.25 kHz', single(1250, 1 / 3)],
];

/** Plan and section maps of the app, at the quality of the figures it shows. */
function mapsOfApp(
  scene: ProjectScene,
  speakers: Speakers,
  bandSelection: AnalysisBandSelection,
): SimulationWorkerResponse {
  const engine = new SimulationWorkerEngine(true);
  engine.handleMessage({ type: 'UPSERT_SPEAKERS', speakers: [...speakers.values()] });
  return engine.handleMessage({
    type: 'EVALUATE_SCENE',
    requestId: 1,
    scene: { ...scene, bandSelection },
    ...resolveGridSteps(scene, 'fine'),
    includeVirtualMics: false,
  }) as SimulationWorkerResponse;
}

function planOfApp(...args: Parameters<typeof mapsOfApp>): PlanGridResult {
  return mapsOfApp(...args).planGrid as PlanGridResult;
}

type Figures = Pick<
  CoverageRow,
  'points' | 'meanDb' | 'minDb' | 'maxDb' | 'stdDevDb' | 'within3DbPercent' | 'within6DbPercent'
>;

/** Statistics of the audience points of a map, those in `zone` only when given. */
function figuresOf(grid: PlanGridResult, zone?: { xStart: number; xEnd: number }): Figures {
  const { cols, bounds } = grid;
  const levels = [...grid.splDb].filter((_, i) => {
    const x = bounds.xMin + ((i % cols) / (cols - 1)) * (bounds.xMax - bounds.xMin);
    return grid.surfaceMask[i] === 1 && (!zone || (x >= zone.xStart && x <= zone.xEnd));
  });
  const mean = (values: number[]): number => values.reduce((a, b) => a + b, 0) / values.length;
  const meanDb = mean(levels);
  const share = (limitDb: number): number =>
    100 * mean(levels.map((level) => (Math.abs(level - meanDb) <= limitDb ? 1 : 0)));
  return {
    points: levels.length,
    meanDb,
    minDb: Math.min(...levels),
    maxDb: Math.max(...levels),
    stdDevDb: Math.sqrt(mean(levels.map((level) => (level - meanDb) ** 2))),
    within3DbPercent: share(3),
    within6DbPercent: share(6),
  };
}

function expectFigures(row: CoverageRow | undefined, expected: Figures): void {
  expect(row?.points).toBe(expected.points);
  for (const key of ['meanDb', 'minDb', 'maxDb', 'stdDevDb'] as const) {
    expectNear(row?.[key], expected[key] as number);
  }
  // Shares may be rounded to tenths.
  expectNear(row?.within3DbPercent, expected.within3DbPercent as number, 0.051);
  expectNear(row?.within6DbPercent, expected.within6DbPercent as number, 0.051);
}

async function coverage(args: Args): Promise<CoverageRow[]> {
  const { results } = await bench.run<CoverageResult>('evaluate_coverage', {
    project: FILE,
    ...args,
  });
  return results[0].rows;
}

describe('F26: evaluate_coverage', () => {
  it('gives the figures of the app for every kind of band', async () => {
    const { scene, speakers } = openInApp(bench.text(FILE));
    const rows = await coverage({ bands: BANDS.map(([name]) => name) });
    for (const [, label, selection] of BANDS) {
      const grid = planOfApp(scene, speakers, selection);
      const row = rows.find(({ band, zone }) => band === label && zone === null);
      const expected = figuresOf(grid);
      expectFigures(row, expected);
      // The statistics written above are those of the app.
      expect(expected.meanDb).toBeCloseTo(grid.stats.meanAudienceSplDb, 9);
      expect(expected.stdDevDb).toBeCloseTo(grid.stats.stdDevAudienceDb, 9);
      expect(expected.within3DbPercent).toBeCloseTo(grid.stats.homogeneityPlusMinus3DbPercent, 9);
      expectNear(row?.stageMeanDb, grid.stats.meanStageSplDb as number);
      expectNear(row?.audienceMinusStageDb, grid.stats.audienceToStageRejectionDb as number);
    }
  });

  it('reads the width of a band, and tries changes without writing them', async () => {
    const text = bench.text(FILE);
    const set = { 'ps-main-l.z': 5, 'surf-floor.xEnd': 24 };
    // The zone leaves the venue: the figures are those of the scene the tools describe.
    const trial = await bench.run<ProjectInfo>('describe_project', { project: FILE, set });
    expect(trial.scene.planBounds.xMax).toBeGreaterThanOrEqual(24);
    const { speakers } = openInApp(text);
    for (const [bandwidth, octaves] of [
      ['tone', undefined],
      ['octave', 1],
      ['three', 3],
    ] as const) {
      const [row] = await coverage({ bands: [125], bandwidth, set });
      expectFigures(row, figuresOf(planOfApp(trial.scene, speakers, single(125, octaves))));
    }
    expect(bench.text(FILE)).toBe(text);
  });

  it('gives one row per zone, for several projects', async () => {
    const other = demoProject('club-cardioid-pa');
    const [floor] = other.scene.surfaces;
    const rear = { ...floor, id: 'rear', name: 'Rear', xStart: 10.1, zStart: 0.5, zEnd: 0.5 };
    floor.xEnd = 9.9;
    other.scene.surfaces.push(rear);
    other.scene.name = 'Two zones';
    bench.write('zones.wss-project.json', other);
    const { results } = await bench.run<CoverageResult>('evaluate_coverage', {
      project: ['zones.wss-project.json', FILE],
      bands: [125],
      zones: ['surf-floor'],
    });
    expect(results.map(({ project }) => project)).toEqual([
      bench.path('zones.wss-project.json'),
      bench.path(FILE),
    ]);
    expect(results[0].name).toBe('Two zones');

    const { scene, speakers } = openInApp(bench.text('zones.wss-project.json'));
    const grid = planOfApp(scene, speakers, single(125, 1 / 3));
    const rows = await coverage({
      project: 'zones.wss-project.json',
      bands: [125],
      zones: ['surf-floor', 'rear'],
    });
    for (const zone of [floor, rear]) {
      const expected = figuresOf(grid, zone);
      expectFigures(
        rows.find((row) => row.zone === zone.id),
        expected,
      );
    }
    expectFigures(
      results[0].rows.find((row) => row.zone === 'surf-floor'),
      figuresOf(grid, floor),
    );
  });

  it('has its default bands, no level where nothing plays, and refuses unknown names', async () => {
    const mute = { 'grp-mains.muted': true, 'grp-fills.muted': true, 'grp-subs.muted': true };
    const rows = (await coverage({ set: mute })).filter((row) => row.zone === null);
    expect(rows.map((row) => row.band)).toEqual([
      'dBA',
      ...['63 Hz', '125 Hz', '250 Hz', '500 Hz', '1 kHz', '2 kHz', '4 kHz', '8 kHz'],
    ]);
    for (const row of rows) {
      expect([row.meanDb, row.within3DbPercent, row.stageMeanDb]).toEqual([null, null, null]);
    }

    const refuse = (args: Args): Promise<string> =>
      bench.failure('evaluate_coverage', { project: FILE, ...args });
    expect(await refuse({ zones: ['floor'] })).toContain('surf-floor');
    expect(await refuse({ bands: ['loud'] })).toContain('music-A');
    expect(await refuse({ set: { 'grp-subs.frequencyHz': 80 } })).toContain('lowPass.frequencyHz');
  });
});

describe('F26: evaluate_points', () => {
  /** The scene with one group left playing, or all of them. */
  function playing(scene: ProjectScene, groupId?: string): ProjectScene {
    const dspGroups = scene.dspGroups.map((group) => ({
      ...group,
      dsp: { ...group.dsp, muted: groupId !== undefined && group.id !== groupId },
    }));
    return { ...scene, dspGroups };
  }

  it('gives the readings of the app at its microphones, per group, with the arrivals', async () => {
    const project = demoProject('club-cardioid-pa');
    project.scene.virtualMics[1].enabled = false;
    bench.write(FILE, project);
    const { scene, speakers } = openInApp(bench.text(FILE));
    const { points } = await bench.run<PointsResult>('evaluate_points', {
      project: FILE,
      bands: ['A', 'C', 'Z', 63],
      perGroup: true,
      arrivals: true,
    });
    const mics = scene.virtualMics.filter((mic) => mic.enabled);
    expect(points.map(({ x, y, z }) => ({ x, y, z }))).toEqual(mics.map((mic) => mic.position));

    mics.forEach((mic, i) => {
      for (const groupId of [undefined, 'grp-mains', 'grp-fills', 'grp-subs']) {
        const played = playing(scene, groupId);
        const levels = groupId ? points[i].groups?.[groupId] : points[i].levels;
        const app = evaluateVirtualMic(mic, played, speakers);
        expectNear(levels?.dBA, app.broadbandSplADb);
        expectNear(levels?.dBC, app.broadbandSplCDb);
        expectNear(levels?.dBZ, app.broadbandSplZDb);
        const at63 = { ...played, bandSelection: single(63, 1 / 3) };
        expectNear(levels?.['63 Hz'], evaluatePointLevels(at63, speakers, [mic.position])[0]);
      }
      const { arrivals } = evaluateVirtualMic(mic, scene, speakers);
      expect(points[i].arrivals).toHaveLength(arrivals.length);
      arrivals.forEach((arrival, k) => {
        const row = points[i].arrivals?.[k];
        expectNear(row?.timeMs, arrival.arrivalTimeMs);
        expectNear(row?.levelDb, arrival.levelDbSpl);
        expectNear(row?.distanceM, arrival.distanceM);
        expect([row?.group, row?.reflected]).toEqual([arrival.dspGroupId, arrival.isReflection]);
      });
    });
  });

  it('puts points and lines at ear height, and has no level where nothing plays', async () => {
    bench.write(FILE, demoProject('theater-raked-balcony'));
    const { scene, speakers } = openInApp(bench.text(FILE));
    const args = {
      project: FILE,
      points: [{ x: 13, y: 1, z: 4, name: 'high' }],
      line: { from: { x: 2, y: 1 }, to: { x: 13, y: 1 } },
      bands: ['A', 250],
    };
    const { points } = await bench.run<PointsResult>('evaluate_points', args);
    // On the rake the floor rises by 2.6 m over 22 m, ears are 1.2 m above it; 11 points on a line.
    const line = Array.from({ length: 11 }, (_, i) => ({
      x: 2 + 1.1 * i,
      y: 1,
      z: 1.2 + 0.13 * i,
    }));
    const places: Vec3[] = [{ x: 13, y: 1, z: 4 }, ...line];
    expect(points).toHaveLength(12);
    expect(points.map(({ name }) => name)).toContain('high');
    for (const { x, y, z } of places) {
      const point = points.find((p) => Math.hypot(p.x - x, p.y - y, p.z - z) < 0.01);
      const mic = { id: 'm', name: 'm', color: '', enabled: true, position: { x, y, z } };
      expectNear(point?.levels.dBA, evaluateVirtualMic(mic, scene, speakers).broadbandSplADb, 0.02);
      const at250 = { ...scene, bandSelection: single(250, 1 / 3) };
      expectNear(point?.levels['250 Hz'], evaluatePointLevels(at250, speakers, [mic.position])[0]);
    }

    const silent = await bench.run<PointsResult>('evaluate_points', {
      ...args,
      set: Object.fromEntries(scene.dspGroups.map(({ id }) => [`${id}.dsp.muted`, true])),
    });
    expect(silent.points[0].levels).toEqual({ dBA: null, '250 Hz': null });
    const unknown = await bench.failure('evaluate_points', { project: FILE, mics: ['foh'] });
    expect(unknown).toContain('mic-balcony');
  });
});

describe('F26: list_speakers', () => {
  it('gives the angle at which a loudspeaker is 6 dB down', async () => {
    const id = 'builtin-top-12-90x60';
    const { speakers } = await bench.run<{
      speakers: {
        beamwidth: { frequencyHz: number; horizontalDeg: number; verticalDeg: number }[];
      }[];
    }>('list_speakers', { id });
    expect(speakers).toHaveLength(1);
    const balloon = getBuiltinSpeakerMap().get(id)?.balloon;
    if (!balloon) throw new Error(`No ${id}`);
    const beams = speakers[0].beamwidth.filter(({ frequencyHz }) => frequencyHz >= 2000);
    expect(beams.length).toBeGreaterThan(0);
    for (const { frequencyHz, horizontalDeg, verticalDeg } of beams) {
      const level = (polarDeg: number, meridianDeg: number): number =>
        sampleDirectivityBalloon(balloon, polarDeg, meridianDeg, frequencyHz).magnitudeDb;
      // 0.5 dB: angles given to the degree, on a slope of a few tenths of dB per degree.
      expectNear(level(horizontalDeg / 2, 0) - level(0, 0), -6, 0.5);
      expectNear(level(verticalDeg / 2, 90) - level(0, 0), -6, 0.5);
    }
    expect(await bench.failure('list_speakers', { id: 'top-12' })).toContain(id);
  });
});

// ---------------------------------------------------------------------------------------------
// AC5: alignment, against a separate complex sum
// ---------------------------------------------------------------------------------------------

/** A loudspeaker with the same level in every direction and at every frequency: 120 dB at 1 m. */
const OMNI: SpeakerDefinition = {
  ...buildSpeakerFromSpec({
    id: 'omni',
    name: 'Omni',
    category: 'subwoofer',
    low3dBHz: 20,
    high3dBHz: 20000,
    maxContinuousSpl1mDb: 120,
  }),
  balloon: {
    symmetry: 'axial',
    frequenciesHz: Float32Array.of(20, 20000),
    polarAnglesDeg: Float32Array.of(0, 180),
    meridianAnglesDeg: Float32Array.of(0),
    onAxisMagDb: new Float32Array(2),
    onAxisPhaseRad: new Float32Array(2),
    attenuationDb: new Float32Array(4),
  },
};

const EAR: Vec3 = { x: 12, y: 1, z: 1.65 };

/** A project with one `OMNI` per group, in the order given, and one microphone, `ear`. */
function rig(groups: Record<string, { at?: Vec3; dsp?: Partial<SourceDspConfig> }>): ProjectJson {
  const project = demoProject('club-cardioid-pa');
  const { scene } = project;
  const [source] = scene.pointSources;
  project.customSpeakers = [JSON.parse(serializeSpeakerToJson(OMNI))];
  scene.subArrays = [];
  scene.dspGroups = Object.entries(groups).map(([id, { dsp }]) => ({
    ...scene.dspGroups[0],
    id,
    name: id,
    dsp: { ...structuredClone(DEFAULT_SOURCE_DSP_CONFIG), ...dsp, eqBands: [] },
  }));
  scene.pointSources = Object.entries(groups).flatMap(([id, { at }]) =>
    at
      ? [
          {
            ...source,
            id: `${id}-box`,
            name: id,
            speakerId: 'omni',
            dspGroupId: id,
            position: at,
            mirrorLeftRight: false,
          },
        ]
      : [],
  );
  scene.virtualMics = [{ ...scene.virtualMics[0], id: 'ear', name: 'Ear', position: { ...EAR } }];
  return project;
}

interface Complex {
  re: number;
  im: number;
}

/** Pressure of one group at `EAR`: each source and its image under the ground, with the filters. */
function pressure(scene: ProjectScene, groupId: string, frequenciesHz: number[]): Complex[] {
  const group = scene.dspGroups.find(({ id }) => id === groupId);
  if (!group) throw new Error(`No group ${groupId}`);
  const chain = compileDspChain(group.dsp);
  const speed = computeSpeedOfSoundMpS(scene.atmosphere);
  const [ground] = scene.reflectors;
  const paths = scene.pointSources
    .filter((source) => source.dspGroupId === groupId)
    .flatMap(({ position: { x, y, z } }) =>
      [1, -1].map((side) => {
        const distance = Math.hypot(x - EAR.x, y - EAR.y, side * z - EAR.z);
        const factor = side === 1 ? 1 : ground.enabled ? ground.reflectionFactor : 0;
        return { distance, gain: (factor / distance) * 10 ** ((120 + scene.driveOffsetDb) / 20) };
      }),
    );
  return frequenciesHz.map((frequencyHz) => {
    const filter = evaluateCompiledDspAtFrequency(chain, frequencyHz);
    const total = { re: 0, im: 0 };
    for (const { distance, gain } of paths) {
      const angle = (-2 * Math.PI * frequencyHz * distance) / speed;
      total.re += gain * (filter.re * Math.cos(angle) - filter.im * Math.sin(angle));
      total.im += gain * (filter.re * Math.sin(angle) + filter.im * Math.cos(angle));
    }
    return total;
  });
}

function levelDb({ re, im }: Complex): number {
  return 10 * Math.log10(re * re + im * im);
}

/** Frequencies regularly spaced on a logarithmic scale, over one octave around `centreHz`. */
function octaveAround(centreHz: number): number[] {
  return Array.from({ length: 97 }, (_, i) => centreHz * 2 ** (i / 96 - 0.5));
}

/** Level of `a + b` below the same two levels in phase, with `b` delayed and maybe inverted. */
function lossDb(
  frequenciesHz: number[],
  a: Complex[],
  b: Complex[],
  delayMs = 0,
  sign = 1,
): number {
  let sum = 0;
  let perfect = 0;
  frequenciesHz.forEach((frequencyHz, i) => {
    const angle = (-2 * Math.PI * frequencyHz * delayMs) / 1000;
    const re = a[i].re + sign * (b[i].re * Math.cos(angle) - b[i].im * Math.sin(angle));
    const im = a[i].im + sign * (b[i].re * Math.sin(angle) + b[i].im * Math.cos(angle));
    sum += re * re + im * im;
    perfect += (Math.hypot(a[i].re, a[i].im) + Math.hypot(b[i].re, b[i].im)) ** 2;
  });
  return 10 * Math.log10(sum / perfect);
}

/** Scene of the project with the delays and polarities of an answer. */
function aligned(scene: ProjectScene, set: Changes): ProjectScene {
  const dspGroups = scene.dspGroups.map(({ id, dsp, ...group }) => ({
    ...group,
    id,
    dsp: {
      ...dsp,
      delayMs: (set[`${id}.dsp.delayMs`] as number | undefined) ?? dsp.delayMs,
      invertPolarity:
        (set[`${id}.dsp.invertPolarity`] as boolean | undefined) ?? dsp.invertPolarity,
    },
  }));
  return { ...scene, dspGroups };
}

/** First sound of a group at `EAR`, in ms, with its delay. */
function arrivalMs(scene: ProjectScene, groupId: string): number {
  const speed = computeSpeedOfSoundMpS(scene.atmosphere);
  const flights = scene.pointSources
    .filter((source) => source.dspGroupId === groupId)
    .map(({ position: { x, y, z } }) => Math.hypot(x - EAR.x, y - EAR.y, z - EAR.z) / speed);
  const delay = scene.dspGroups.find(({ id }) => id === groupId)?.dsp.delayMs ?? 0;
  return Math.min(...flights) * 1000 + delay;
}

/** Best result for a pair, and the delay of `high` that gives it: every 0.01 ms, both polarities. */
function bruteForce(
  scene: ProjectScene,
  low: string,
  high: string,
  crossoverHz: number,
): { lossDb: number; delayMs: number } {
  const frequencies = octaveAround(crossoverHz);
  const a = pressure(scene, low, frequencies);
  const b = pressure(scene, high, frequencies);
  const sameArrival = arrivalMs(scene, low) - arrivalMs(scene, high);
  const halfPeriodMs = 500 / crossoverHz;
  let best = { lossDb: Number.NEGATIVE_INFINITY, delayMs: 0 };
  for (let offset = -halfPeriodMs; offset <= halfPeriodMs; offset += 0.01) {
    for (const sign of [1, -1]) {
      const delayMs = sameArrival + offset;
      const loss = lossDb(frequencies, a, b, delayMs, sign);
      if (loss > best.lossDb) best = { lossDb: loss, delayMs };
    }
  }
  return best;
}

const lr24 = (frequencyHz: number) => ({ topology: 'linkwitz-riley-24' as const, frequencyHz });
const bw24 = (frequencyHz: number) => ({ topology: 'butterworth-24' as const, frequencyHz });

describe('F26 AC5: the separate complex sum used as reference', () => {
  const frequencies = octaveAround(100);
  const at = (x: number): Vec3 => ({ x: EAR.x - x, y: EAR.y, z: EAR.z });
  const free = (groups: Parameters<typeof rig>[0]): ProjectScene => {
    const { scene } = rig(groups);
    scene.reflectors[0].enabled = false;
    return scene;
  };

  it('is right on known cases', () => {
    const scene = free({ a: { at: at(2) }, b: { at: at(4) }, c: { at: at(8) } });
    const [a, b, c] = ['a', 'b', 'c'].map((id) => pressure(scene, id, frequencies));
    // Free field: 6.02 dB less for each doubling of the distance; 114 dB at 1 m.
    expect(levelDb(a[0])).toBeCloseTo(114 - 6.0206, 3);
    expect(levelDb(b[0]) - levelDb(c[0])).toBeCloseTo(6.0206, 3);

    // Two equal sources: 6.02 dB more in phase, 3.01 dB more in power when far apart in time.
    const sum = (delayMs: number, hz: number[]): number => {
      const level = lossDb(hz, pressure(scene, 'a', hz), pressure(scene, 'a', hz), delayMs);
      return level + 6.0206;
    };
    expect(sum(0, frequencies)).toBeCloseTo(6.0206, 4);
    const regular = Array.from({ length: 1000 }, (_, i) => 100 + i);
    expect(sum(1000 / 3, regular)).toBeCloseTo(3.0103, 1);

    // Loss: none in phase, 3.01 dB at 90 degrees, no sound in opposition.
    expect(lossDb([100], [a[0]], [a[0]], 2.5)).toBeCloseTo(-3.0103, 3);
    expect(lossDb([100], [a[0]], [a[0]], 0, -1)).toBeLessThan(-100);
  });

  it('agrees with the engine of the app, ground and filters included', () => {
    const project = rig({
      low: { at: { x: 0.5, y: 0, z: 0.4 }, dsp: { highPass: bw24(32), lowPass: lr24(80) } },
      high: { at: { x: 0, y: 3, z: 3.6 }, dsp: { highPass: bw24(125), delayMs: 3 } },
    });
    const { scene, speakers } = openInApp(JSON.stringify(project));
    for (const frequencyHz of [63, 100, 160]) {
      const [low] = pressure(scene, 'low', [frequencyHz]);
      const [high] = pressure(scene, 'high', [frequencyHz]);
      const tone = { ...scene, bandSelection: single(frequencyHz, undefined) };
      const [app] = evaluatePointLevels(tone, speakers, [EAR]);
      // 0.02 dB: the engine also counts the absorption of the air, left out here.
      expectNear(levelDb({ re: low.re + high.re, im: low.im + high.im }), app, 0.02);
    }
  });
});

describe('F26 AC5: align_groups', () => {
  /** Runs the tool on a rig, and checks what holds for every answer. */
  async function align(
    project: ProjectJson,
    args: Args = {},
  ): Promise<{ before: ProjectScene; after: ProjectScene; result: AlignResult }> {
    bench.write(FILE, project);
    const text = bench.text(FILE);
    const result = await bench.run<AlignResult>('align_groups', {
      project: FILE,
      at: 'ear',
      ...args,
    });
    expect(bench.text(FILE)).toBe(text);
    const before = openInApp(text).scene;
    const after = aligned(before, result.set);
    for (const { dsp } of after.dspGroups) expect(dsp.delayMs).toBeGreaterThanOrEqual(0);
    return { before, after, result };
  }

  const dspOf = (scene: ProjectScene, groupId: string): SourceDspConfig =>
    (scene.dspGroups.find(({ id }) => id === groupId) as { dsp: SourceDspConfig }).dsp;

  /** Two groups whose crossover filters differ, the file listing the high one first. */
  const pair = (low: Partial<SourceDspConfig>, high: Partial<SourceDspConfig>): ProjectJson =>
    rig({
      high: { at: { x: 0, y: 3, z: 3.6 }, dsp: { highPass: bw24(125), ...high } },
      low: { at: { x: 0.5, y: 0, z: 0.4 }, dsp: { highPass: bw24(32), lowPass: lr24(80), ...low } },
    });

  it.each([
    ['the high group is late', {}, { delayMs: 6 }],
    ['the low group is late and the high one inverted', { delayMs: 9 }, { invertPolarity: true }],
  ])('arrival: same as Auto-Align of the app when %s', async (_case, low, high) => {
    const { before, after, result } = await align(pair(low, high), { method: 'arrival' });
    expect(result.pairs).toHaveLength(1);
    expect(result.pairs[0]).toMatchObject({ low: 'low', high: 'high' });
    expectNear(result.pairs[0].crossoverHz, 100); // geometric mean of 80 and 125 Hz

    const { speakers } = openInApp(bench.text(FILE));
    const app = computeGroupAlignmentPreview(before, speakers, 'low', 'high', EAR, 100);
    if (!app.recommendation) throw new Error('The app gives no alignment.');
    // The app counts the delay of the high group from zero, that of the low one as it is.
    const expected = app.recommendation.recommendedDeltaDelayMs - dspOf(before, 'low').delayMs;
    const relative = dspOf(after, 'high').delayMs - dspOf(after, 'low').delayMs;
    expectNear(relative, expected, 0.011); // each delay may be rounded to 0.01 ms
    expect(dspOf(after, 'high').invertPolarity !== dspOf(after, 'low').invertPolarity).toBe(
      app.recommendation.recommendedInvertPolarity,
    );
    // The group whose sound arrives last keeps its delay.
    const last = arrivalMs(before, 'low') > arrivalMs(before, 'high') ? 'low' : 'high';
    expect(dspOf(after, last).delayMs).toBe(dspOf(before, last).delayMs);
  });

  /** Compares each pair of an answer with the brute force search. */
  function expectBest(before: ProjectScene, after: ProjectScene, result: AlignResult): void {
    for (const { low, high, crossoverHz, lossBeforeDb, lossAfterDb } of result.pairs) {
      const frequencies = octaveAround(crossoverHz);
      const loss = (scene: ProjectScene): number =>
        lossDb(frequencies, pressure(scene, low, frequencies), pressure(scene, high, frequencies));
      const best = bruteForce(before, low, high, crossoverHz).lossDb;
      expect(loss(after)).toBeGreaterThan(best - 0.1);
      // 0.1 dB: the number of frequencies is free.
      expectNear(lossAfterDb, loss(after), 0.1);
      expectNear(lossBeforeDb, loss(before), 0.1);
    }
  }

  it('phase: as good as a brute force search, for two groups', async () => {
    const { before, after, result } = await align(pair({ delayMs: 9 }, { invertPolarity: true }));
    expect(result.pairs).toHaveLength(1);
    expectBest(before, after, result);
    expect(result.pairs[0].lossAfterDb).toBeGreaterThan(result.pairs[0].lossBeforeDb + 1);
  });

  it('phase: as good as a brute force search, for three groups out of four', async () => {
    const project = rig({
      high: { at: { x: 0.3, y: 3, z: 4.2 }, dsp: { highPass: lr24(1000) } },
      low: { at: { x: 1.5, y: 0, z: 0.4 }, dsp: { lowPass: lr24(80), delayMs: 1 } },
      spare: { dsp: { highPass: lr24(300) } }, // no source: left out
      mid: { at: { x: 0, y: 3, z: 3.4 }, dsp: { highPass: bw24(100), lowPass: bw24(900) } },
    });
    const { before, after, result } = await align(project);
    expect(result.pairs.map(({ low, high }) => [low, high])).toEqual([
      ['low', 'mid'],
      ['mid', 'high'],
    ]);
    expectNear(result.pairs[1].crossoverHz, Math.sqrt(900 * 1000));
    expectBest(before, after, result);
  });

  it('phase: delays all groups rather than giving a negative delay', async () => {
    // The middle group arrives last, so it should keep its delay of 0. But the filters want the
    // high group 0.25 ms ahead of it, and that one is a centimetre closer only: 0.04 ms.
    const project = rig({
      low: { at: { x: 1.5, y: 0, z: 0.4 }, dsp: { lowPass: lr24(80) } },
      mid: {
        at: { x: 0, y: 3, z: 3.4 },
        dsp: { highPass: bw24(100), lowPass: { topology: 'linkwitz-riley-12', frequencyHz: 900 } },
      },
      high: { at: { x: 0, y: 3, z: 3.3 }, dsp: { highPass: bw24(1000) } },
    });
    const { before, after, result } = await align(project);
    expect(arrivalMs(before, 'mid')).toBeGreaterThan(arrivalMs(before, 'high'));
    expect(arrivalMs(before, 'high')).toBeGreaterThan(arrivalMs(before, 'low'));
    expect(bruteForce(before, 'mid', 'high', Math.sqrt(900 * 1000)).delayMs).toBeLessThan(-0.1);
    expect(dspOf(after, 'high').delayMs).toBe(0);
    expect(dspOf(after, 'mid').delayMs).toBeGreaterThan(0.1);
    expect(result.pairs).toHaveLength(2);
    expectBest(before, after, result);

    // The low group moves with the others: the delays between groups are those of the same system
    // when the middle group has 1 ms to begin with, and nothing has to move.
    project.scene.dspGroups[1].dsp.delayMs = 1;
    const { after: still } = await align(project);
    expect(dspOf(still, 'mid').delayMs).toBe(1);
    const fromMid = (scene: ProjectScene, id: string): number =>
      dspOf(scene, id).delayMs - dspOf(scene, 'mid').delayMs;
    for (const id of ['low', 'high']) {
      expectNear(fromMid(after, id), fromMid(still, id), 0.021); // two delays rounded to 0.01 ms
    }
  });

  it('asks for a crossover when the filters do not tell, for two groups only', async () => {
    const at = (x: number): { at: Vec3 } => ({ at: { x, y: 0, z: 1 } });
    bench.write(FILE, rig({ a: at(0), b: at(1), c: at(2) }));
    const args = { project: FILE, at: 'ear' };
    const groups = ['a', 'b'];
    expect(await bench.failure('align_groups', { ...args, groups })).toContain('crossoverHz');
    await bench.failure('align_groups', { ...args, crossoverHz: 100 });
    const { pairs } = await bench.run<AlignResult>('align_groups', {
      ...args,
      groups,
      crossoverHz: 100,
    });
    expect(pairs).toHaveLength(1);
    expectNear(pairs[0].crossoverHz, 100);
    expect(await bench.failure('align_groups', { ...args, at: 'foh' })).toContain('ear');
  });
});

// ---------------------------------------------------------------------------------------------
// AC6: sweep
// ---------------------------------------------------------------------------------------------

describe('F26 AC6: sweep', () => {
  const sweep = (args: Args): Promise<SweepResult> =>
    bench.run<SweepResult>('sweep', { project: FILE, ...args });

  /** The rows a sweep must give for `set`: one per band, or per zone and band. */
  async function directRows(set: Changes, args: Args): Promise<CoverageRow[]> {
    const rows = await coverage({ ...args, set });
    return rows.filter((row) => (row.zone === null) === (args.zones === undefined));
  }

  function expectSameRows(rows: CoverageRow[], expected: CoverageRow[]): void {
    expect(rows).toHaveLength(expected.length);
    for (const row of expected) {
      expectFigures(
        rows.find(({ band, zone }) => band === row.band && zone === row.zone),
        row,
      );
    }
  }

  it('ranks all combinations as a direct loop does', async () => {
    const result = await sweep({
      vary: {
        'ps-main-l.position.z': [3, 3.8, 5],
        'ps-main-l.tiltDeg': { from: -20, to: -5, step: 5 },
      },
      top: 12,
    });
    expect(result).toMatchObject({ combinations: 12, evaluated: 12, complete: true });

    const direct: { set: Changes; rows: CoverageRow[]; score: number }[] = [];
    for (const z of [3, 3.8, 5]) {
      for (const tiltDeg of [-20, -15, -10, -5]) {
        const set = { 'ps-main-l.position.z': z, 'ps-main-l.orientation.tiltDeg': tiltDeg };
        const rows = await directRows(set, { bands: ['A'] });
        direct.push({ set, rows, score: rows[0].within3DbPercent as number });
      }
    }
    direct.sort((a, b) => b.score - a.score);
    expect(result.best).toHaveLength(12);
    expect(result.best[0].set).toEqual(direct[0].set);
    result.best.forEach((entry, i) => {
      expectNear(entry.score, direct[i].score, 0.051);
      const same = direct.find(({ set }) =>
        Object.entries(set).every(([name, value]) => entry.set[name] === value),
      );
      expectSameRows(entry.rows, same?.rows ?? []);
    });
    expect(result.current.set).toEqual({});
    expectSameRows(result.current.rows, await directRows({}, { bands: ['A'] }));
  });

  it('scores what it is asked to, averaged over bands and zones', async () => {
    const project = demoProject('club-cardioid-pa');
    const [floor] = project.scene.surfaces;
    project.scene.surfaces.push({ ...floor, id: 'rear', name: 'Rear', xStart: 10.1 });
    floor.xEnd = 9.9;
    bench.write(FILE, project);
    const values = [0, 2.5, 5];
    const name = 'grp-subs.dsp.delayMs';
    const bands = [63, 125];
    const quietAt = ['mic-stage-vox', { x: -3, y: 2, z: 1.7 }];
    const mean = (numbers: (number | null)[]): number =>
      numbers.reduce((sum: number, value) => sum + (value as number), 0) / numbers.length;

    const whole = await Promise.all(values.map((v) => directRows({ [name]: v }, { bands })));
    const zones = ['surf-floor', 'rear'];
    const split = await Promise.all(values.map((v) => directRows({ [name]: v }, { bands, zones })));
    for (const [rankBy, rows, key, sign] of [
      ['within6', split, 'within6DbPercent', 1],
      ['evenness', whole, 'stdDevDb', -1],
      ['level', whole, 'meanDb', 1],
      ['stage', whole, 'audienceMinusStageDb', 1],
    ] as const) {
      const scores = rows.map((list) => mean(list.map((row) => row[key])));
      const result = await sweep({
        vary: { [name]: values },
        bands,
        rankBy,
        ...(rows === split ? { zones } : {}),
      });
      const order = [...scores].sort((a, b) => sign * (b - a));
      result.best.forEach((entry, i) => expectNear(entry.score, order[i], 0.051));
      expect(result.best[0].set).toEqual({ [name]: values[scores.indexOf(order[0])] });
      expectSameRows(result.best[0].rows, rows[scores.indexOf(order[0])]);
    }

    const { best } = await sweep({ vary: { [name]: values }, bands, rankBy: 'quiet', quietAt });
    for (const { set, score, rows, quietDb } of best) {
      const { points } = await bench.run<PointsResult>('evaluate_points', {
        project: FILE,
        points: [{ ...project.scene.virtualMics[2].position }, quietAt[1]],
        bands,
        set,
      });
      for (const band of ['63 Hz', '125 Hz']) {
        const levels = points.map((point) => point.levels[band] as number);
        expect(quietDb?.[band]).toBeGreaterThan(Math.min(...levels));
        expect(quietDb?.[band]).toBeLessThan(Math.max(...levels));
      }
      const quiet = mean(Object.values(quietDb ?? {}));
      expectNear(score, mean(rows.map((row) => row.meanDb)) - quiet, 0.011);
    }
    const scores = best.map((entry) => entry.score as number);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
  });

  it('moves what follows, and aligns the groups again for each combination', async () => {
    const align = { at: 'mic-foh', groups: ['grp-subs', 'grp-mains'] };
    const { best } = await sweep({
      vary: { 'ps-main-l.position.z': [3, 5] },
      follow: { 'ps-fill-l.position.z': { of: 'ps-main-l.position.z', times: 0.2, plus: 0.4 } },
      align,
      set: { 'grp-subs.gainDb': 0 },
    });
    expect(best).toHaveLength(2);
    for (const entry of best) {
      const z = entry.set['ps-main-l.position.z'] as number;
      const set = {
        'grp-subs.dsp.gainDb': 0,
        'ps-main-l.position.z': z,
        'ps-fill-l.position.z': z === 3 ? 1 : 1.4,
      };
      const { set: delays } = await bench.run<AlignResult>('align_groups', {
        project: FILE,
        ...align,
        set,
      });
      expect(Object.keys(entry.set).sort()).toEqual(
        expect.arrayContaining(Object.keys({ ...set, ...delays }).sort()),
      );
      for (const [name, value] of Object.entries({ ...set, ...delays })) {
        if (typeof value === 'number') expectNear(entry.set[name] as number, value, 0.011);
        else expect(entry.set[name]).toBe(value);
      }
      expectSameRows(entry.rows, await directRows(entry.set, { bands: ['A'] }));
      // The set of an entry is ready for edit_project.
      await bench.run('edit_project', {
        project: FILE,
        set: entry.set,
        saveAs: `${z}.wss-project.json`,
      });
    }
  });

  it('stops at the time limit, says so, and gives what it has', async () => {
    const started = performance.now();
    const args = {
      project: FILE,
      vary: {
        'ps-main-l.position.z': { from: 3, to: 4.8, step: 0.2 }, // 3 + 9 × 0.2 is above 4.8
        'ps-main-l.tiltDeg': { from: -20, to: -4, step: 2 },
        'grp-subs.delayMs': { from: 0, to: 9, step: 1 },
      },
      timeLimitS: 1,
    };
    const { text, data } = await bench.call('sweep', args);
    // One second, the last figures, and a slow machine: all combinations take about a minute.
    expect(performance.now() - started).toBeLessThan(5000);
    const { combinations, evaluated, complete, best } = data as SweepResult;
    expect([combinations, complete]).toEqual([900, false]);
    expect(evaluated).toBeGreaterThan(0);
    expect(evaluated).toBeLessThan(900);
    expect(text).toContain('900');
    expect(text).toContain(String(evaluated));
    expect(best.length).toBeGreaterThan(0);
    expectSameRows(best[0].rows, await directRows(best[0].set, { bands: ['A'] }));
  });

  it('refuses what cannot be tried', async () => {
    const vary = { 'ps-main-l.z': [3, 4] };
    const refuse = (args: Args): Promise<string> =>
      bench.failure('sweep', { project: FILE, ...args });
    expect(await refuse({ vary: { 'ps-main.z': [3, 4] } })).toContain('ps-main-l');
    await refuse({ vary: { 'ps-main-l.z': [] } });
    await refuse({ vary: { 'ps-main-l.z': { from: 3, to: 4, step: 0 } } });
    await refuse({ vary: { 'ps-main-l.z': [3, 'high'] } });
    await refuse({ vary: { 'ps-main-l.z': { from: 3, to: 5, step: 0.00001 } } }); // over 100,000
    await refuse({ vary, timeLimitS: 601 });
    expect(await refuse({ vary, rankBy: 'quiet' })).toContain('quietAt');
  });
});

// ---------------------------------------------------------------------------------------------
// AC7: the picture
// ---------------------------------------------------------------------------------------------

interface Picture {
  width: number;
  height: number;
  /** RGB of a pixel as one number. */
  at(x: number, y: number): number;
}

/** Reads an 8-bit RGB or RGBA picture without interlacing. */
function decodePng(bytes: Uint8Array): Picture {
  const file = Buffer.from(bytes);
  expect(file.subarray(0, 8).toString('latin1')).toBe('\x89PNG\r\n\x1a\n');
  const [width, height] = [file.readUInt32BE(16), file.readUInt32BE(20)];
  const channels = { 2: 3, 6: 4 }[file[25]];
  if (file[24] !== 8 || !channels || file[28] !== 0) throw new Error('Unexpected kind of PNG.');
  const parts: Buffer[] = [];
  for (let at = 8; at < file.length; at += 12 + file.readUInt32BE(at)) {
    const type = file.toString('latin1', at + 4, at + 8);
    if (type === 'IDAT') parts.push(file.subarray(at + 8, at + 8 + file.readUInt32BE(at)));
  }
  const raw = zlib.inflateSync(Buffer.concat(parts));
  const stride = width * channels;
  const pixels = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const left = i >= channels ? pixels[y * stride + i - channels] : 0;
      const up = y > 0 ? pixels[(y - 1) * stride + i] : 0;
      const corner = y > 0 && i >= channels ? pixels[(y - 1) * stride + i - channels] : 0;
      const [a, b, c] = [up - corner, left - corner, left + up - 2 * corner].map(Math.abs);
      const paeth = a <= b && a <= c ? left : b <= c ? up : corner;
      const guess = [0, left, up, (left + up) >> 1, paeth][filter];
      pixels[y * stride + i] = raw[y * (stride + 1) + 1 + i] + guess;
    }
  }
  return {
    width,
    height,
    at: (x, y) => {
      const i = y * stride + x * channels;
      return (pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2];
    },
  };
}

describe('F26 AC7: the map inside the picture of render_view', () => {
  it.each<{ view: 'plan' | 'section'; sliceY?: number; range?: { min: number; max: number } }>([
    { view: 'plan' },
    { view: 'section' },
    { view: 'section', sliceY: 4, range: { min: 75, max: 105 } },
  ])('is that of the app, at its place: %o', async (options) => {
    const { view } = options;
    const project = demoProject('club-cardioid-pa');
    project.colormap.isolineStepDb = 0;
    project.scene.virtualMics = []; // their labels come and go with the map
    bench.write(FILE, project);
    const draw = async (args: Args = {}): Promise<Picture & { data: unknown }> => {
      const { data, image } = await bench.call('render_view', {
        ...{ project: FILE, band: 'A', width: 900 },
        ...options,
        ...args,
      });
      if (image?.mimeType !== 'image/png') throw new Error('No picture.');
      return { data, ...decodePng(image.bytes) };
    };
    const picture = await draw();
    const frame = await draw({ heatmap: false });
    const noZone = await draw({ heatmap: false, set: { 'surf-floor.enabled': false } });

    // Range of colours: the one asked for, else that of the app, from the figures of the plan.
    const { scene: stored, speakers } = openInApp(bench.text(FILE));
    const sliceYM = options.sliceY ?? stored.sectionBounds.sliceYM;
    const scene = { ...stored, sectionBounds: { ...stored.sectionBounds, sliceYM } };
    const maps = mapsOfApp(scene, speakers, average('A'));
    const plan = maps.planGrid as PlanGridResult;
    const range = options.range
      ? { minSplDb: options.range.min, maxSplDb: options.range.max }
      : resolveEffectiveSplRange(project.colormap, plan.stats);
    expect(picture.data).toMatchObject({
      ...{ view, band: 'dBA', widthPx: 900, heightPx: picture.height, file: null },
      ...{ minDb: range.minSplDb, maxDb: range.maxSplDb },
    });
    expect([picture.width, frame.width, frame.height]).toEqual([900, 900, picture.height]);

    // The legend of the colours comes and goes with the map too. In the app it covers 210 by 52 px
    // of the bottom right corner: that corner is left out, for a picture up to twice as dense.
    const legend = { left: 900 - 2 * 212, top: picture.height - 2 * 54 };

    // The map is where the two pictures differ, on most of a row or column. Its corners give the
    // camera, to half a pixel.
    const columns = new Array<number>(900).fill(0);
    const rows = new Array<number>(picture.height).fill(0);
    const colours = new Map<number, number>();
    for (let y = 0; y < picture.height; y++) {
      for (let x = 0; x < 900; x++) {
        const colour = frame.at(x, y);
        colours.set(colour, (colours.get(colour) ?? 0) + 1);
        if (picture.at(x, y) === colour) continue;
        if (y < legend.top) columns[x]++;
        if (x < legend.left) rows[y]++;
      }
    }
    const extent = (counts: number[]): [number, number] => {
      const half = Math.max(...counts) / 2;
      const inside = counts.map((count) => count > half);
      return [inside.indexOf(true), inside.lastIndexOf(true) + 1];
    };
    const [left, right] = extent(columns);
    const [top, bottom] = extent(rows);
    const grid =
      view === 'plan'
        ? { ...plan, vMin: scene.planBounds.yMin, vMax: scene.planBounds.yMax }
        : {
            ...(maps.sectionGrid as SectionGridResult),
            vMin: scene.sectionBounds.zMin,
            vMax: scene.sectionBounds.zMax,
          };
    const { xMin, xMax } = scene.planBounds;
    const pixelsPerMeter = (right - left) / (xMax - xMin);
    expectNear((bottom - top) / (grid.vMax - grid.vMin), pixelsPerMeter, pixelsPerMeter * 0.02);

    // The venue is drawn with the same camera: the end of a zone, found by drawing the picture
    // without it, is where the map has it. 3 px: half a line, and the rounding of the two edges.
    const [floor] = scene.surfaces;
    const lowest = view === 'plan' ? floor.yCenter - floor.widthEnd / 2 : floor.zEnd;
    const zone = { right: 0, bottom: 0 };
    for (let y = 0; y < picture.height; y++) {
      for (let x = 0; x < 900; x++) {
        if (frame.at(x, y) === noZone.at(x, y)) continue;
        zone.right = Math.max(zone.right, x + 1);
        zone.bottom = Math.max(zone.bottom, y + 1);
      }
    }
    expectNear(zone.right, left + (floor.xEnd - xMin) * pixelsPerMeter, 3);
    expectNear(zone.bottom, top + (grid.vMax - lowest) * pixelsPerMeter, 3);

    const camera = {
      centerX: xMin + (450 - left) / pixelsPerMeter,
      centerV: grid.vMax - (picture.height / 2 - top) / pixelsPerMeter,
      pixelsPerMeter,
    };
    const expected = renderHeatmapPixels(
      { ...grid, uMin: xMin, uMax: xMax },
      camera,
      project.colormap,
      range,
      900,
      picture.height,
    ).data;

    // Pixels of the map that nothing is drawn on: where the empty picture is plain background.
    const [background] = [...colours].sort((a, b) => b[1] - a[1])[0];
    let bare = 0;
    let equal = 0;
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        if (frame.at(x, y) !== background || (x >= legend.left && y >= legend.top)) continue;
        const colour = picture.at(x, y);
        const i = (y * 900 + x) * 4;
        const difference = Math.max(
          Math.abs((colour >> 16) - expected[i]),
          Math.abs(((colour >> 8) & 255) - expected[i + 1]),
          Math.abs((colour & 255) - expected[i + 2]),
        );
        bare++;
        if (difference < 6) equal++;
      }
    }
    expect(bare).toBeGreaterThan(((right - left) * (bottom - top)) / 3);
    // Half a pixel of doubt on the camera moves steep colours by a few levels: 6 levels and 95 %
    // here. The exact comparison, 3 levels and 99 %, is in tests/e2e/mcp-parity.spec.ts.
    expect(equal / bare).toBeGreaterThan(0.95);
  });

  it('refuses a width out of 200 to 4000, and an unknown band', async () => {
    for (const args of [{ width: 199 }, { width: 4001 }, { band: 'loud' }]) {
      await bench.failure('render_view', { project: FILE, ...args });
    }
  });
});
