// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * F26 · MCP server (docs/parity/features/F26-mcp-server.md): the figures.
 *
 * `evaluate_coverage` and `evaluate_points` against the engine of the app, run directly: bands and
 * ranges, each zone alone and all together, the file as it is beside a change.
 * AC5: `align_groups` against the function of the app and against a brute force search on a
 * separate complex sum, proved here on known cases. Groups of the same band.
 * AC6: `sweep` against a direct loop over `evaluate_coverage`, or over the engine for a small zone;
 * and what it leaves out, says of the varied fields, and warns about.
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
  // Up to three octaves, a range is one band (F01) with these edges.
  ['40-100', '40 Hz-100 Hz', single(Math.sqrt(40 * 100), Math.log2(100 / 40))],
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

/** Statistics of the levels of some points. */
function statisticsOf(levels: number[]): Figures {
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

/** Statistics of the audience points of a map. */
function figuresOf(grid: PlanGridResult): Figures {
  return statisticsOf([...grid.splDb].filter((_, i) => grid.surfaceMask[i] === 1));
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

/** Compares the row of all zones together with what the app shows for a map. */
function expectAppRow(row: CoverageRow | undefined, grid: PlanGridResult): void {
  expectFigures(row, figuresOf(grid));
  expectNear(row?.stageMeanDb, grid.stats.meanStageSplDb as number);
  expectNear(row?.audienceMinusStageDb, grid.stats.audienceToStageRejectionDb as number);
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
      expectAppRow(
        rows.find(({ band, zone }) => band === label && zone === null),
        grid,
      );
      // The statistics written above are those of the app.
      const expected = figuresOf(grid);
      expect(expected.meanDb).toBeCloseTo(grid.stats.meanAudienceSplDb, 9);
      expect(expected.stdDevDb).toBeCloseTo(grid.stats.stdDevAudienceDb, 9);
      expect(expected.within3DbPercent).toBeCloseTo(grid.stats.homogeneityPlusMinus3DbPercent, 9);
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

    // The file as it is stands beside a change of one project, and only then.
    const tone = { bands: [125], bandwidth: 'tone' };
    const savedRows = async (args: Args): Promise<(CoverageRow[] | undefined)[]> => {
      const answer = await bench.run<CoverageResult>('evaluate_coverage', { ...tone, ...args });
      return answer.results.map((result) => result.savedRows);
    };
    const [saved] = await savedRows({ project: FILE, set });
    expectAppRow(
      saved?.find((row) => row.zone === null),
      planOfApp(openInApp(text).scene, speakers, single(125, undefined)),
    );
    bench.write('other.wss-project.json', text);
    const none = [
      ...(await savedRows({ project: FILE })),
      ...(await savedRows({ project: [FILE, 'other.wss-project.json'], set })),
    ];
    expect(none).toEqual([undefined, undefined, undefined]);
  });

  it('judges each zone as if it were alone, and a place in two zones once in the total', async () => {
    const project = demoProject('club-cardioid-pa');
    const [floor, stage] = project.scene.surfaces;
    const zone = (id: string, place: Partial<typeof floor>): typeof floor => ({
      ...{ ...floor, id, name: `Zone ${id}` },
      ...place,
    });
    const half = { xStart: 3, xEnd: 9, widthStart: 6, widthEnd: 6, zStart: 0.3, zEnd: 0.3 };
    const zones = [
      floor,
      zone('under', { xStart: 14, xEnd: 17, widthStart: 4, widthEnd: 4 }), // hidden by the balcony
      zone('left', { ...half, yCenter: 2 }), // these two overlap by 2 m around the axis
      zone('right', { ...half, yCenter: -2 }),
      zone('balcony', { xStart: 12, zStart: 3.5, zEnd: 3.5 }),
    ];
    // Between the points of the map, which are at x = 10.10 and 10.36, y = 0.92 and 1.19.
    const dot = { xStart: 10.2, xEnd: 10.27, yCenter: 1.06, widthStart: 0.06, widthEnd: 0.06 };
    project.scene.surfaces = [...zones, zone('dot', dot), stage];
    project.scene.name = 'Six zones';
    const file = 'zones.wss-project.json';
    bench.write(file, project);
    const { scene, speakers } = openInApp(bench.text(file));
    const app = (surfaces: ProjectScene['surfaces']): PlanGridResult =>
      planOfApp({ ...scene, surfaces }, speakers, single(125, undefined));

    const tone = { bands: [125], bandwidth: 'tone' };
    const rows = await coverage({ project: file, ...tone, zones: zones.map(({ id }) => id) });
    for (const alone of zones) {
      expectFigures(
        rows.find((row) => row.zone === alone.id),
        figuresOf(app([alone, stage])),
      );
    }
    const both = await bench.run<CoverageResult>('evaluate_coverage', {
      project: [file, FILE],
      ...tone,
    });
    const total = both.results.map((result) => result.rows.find((row) => row.zone === null));
    expectAppRow(total[0], app(scene.surfaces));
    expectAppRow(total[1], app([floor, stage]));
    expect(both.results.map(({ project: path, name }) => [path, name])).toEqual([
      [bench.path(file), 'Six zones'],
      [bench.path(FILE), demoProject('club-cardioid-pa').scene.name],
    ]);

    // A zone without any point has no figures: an error when asked for, a warning otherwise.
    const refused = await bench.failure('evaluate_coverage', { project: file, zones: ['dot'] });
    expect(refused).toContain('dot');
    const { warnings } = await bench.run<ProjectInfo>('describe_project', { project: file });
    expect(warnings.filter((warning) => warning.includes('dot'))).toHaveLength(1);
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
      for (const band of ['dBA', '63 Hz']) {
        const alone = Object.values(points[i].groups ?? {}).map((levels) => levels[band] as number);
        const inPhase = 20 * Math.log10(alone.reduce((sum, level) => sum + 10 ** (level / 20), 0));
        expectNear(points[i].inPhase?.[band], inPhase, 0.011); // of levels that may be rounded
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
      ...{ ...args, perGroup: true },
      set: Object.fromEntries(scene.dspGroups.map(({ id }) => [`${id}.dsp.muted`, true])),
    });
    const nothing = { dBA: null, '250 Hz': null };
    expect(silent.points[0]).toMatchObject({ levels: nothing, inPhase: nothing });
    // The file as it is stands beside a change.
    expect(silent.points[0].savedLevels).toEqual(points[0].levels);
    expect(points[0].savedLevels).toBeUndefined();
    const unknown = await bench.failure('evaluate_points', { project: FILE, mics: ['foh'] });
    expect(unknown).toContain('mic-balcony');
  });

  it('takes the height of one end of a line, and ear height at the other', async () => {
    bench.write(FILE, demoProject('theater-raked-balcony'));
    // Ears on the rake: 1.2 m at x = 2 m, 2.5 m at x = 13 m. The given height is 5 m.
    const [low, high] = [
      { x: 2, y: 1, name: 'front' },
      { x: 13, y: 1, name: 'back' },
    ];
    for (const [from, to, heights] of [
      [{ ...low, z: 5 }, high, [5, 3.75, 2.5]],
      [low, { ...high, z: 5 }, [1.2, 3.1, 5]],
    ] as const) {
      const line = { from, to, count: 3 };
      const { points } = await bench.run<PointsResult>('evaluate_points', { project: FILE, line });
      points.forEach(({ z }, i) => expectNear(z, heights[i], 0.01));
      expect([points[0].name, points[2].name]).toEqual(['front', 'back']);
      expect(['front', 'back']).not.toContain(points[1].name);
    }
  });

  it('gives the arrival times of 20 points at most', async () => {
    const line = (count: number) => ({ from: { x: 3, y: 0 }, to: { x: 15, y: 0 }, count });
    const args = { project: FILE, arrivals: true, bands: [63] };
    const { points } = await bench.run<PointsResult>('evaluate_points', {
      ...args,
      line: line(20),
    });
    expect(points).toHaveLength(20);
    for (const point of points) expect(point.arrivals?.length).toBeGreaterThan(0);
    expect(await bench.failure('evaluate_points', { ...args, line: line(21) })).toContain('20');
    // All places count together: one microphone and 20 points.
    await bench.failure('evaluate_points', { ...args, mics: ['mic-foh'], line: line(20) });
    await bench.run('evaluate_points', { ...args, arrivals: false, line: line(21) });
  });

  it('reads a range as one band, and a range wider than three octaves as an average', async () => {
    const project = demoProject('club-cardioid-pa');
    bench.write(FILE, { ...project, scene: { ...project.scene, broadbandPrecision: 1 } });
    const { scene, speakers } = openInApp(bench.text(FILE));
    const [mic] = scene.virtualMics;
    /** Average energy of pure tones, in dB. */
    const averageOf = (frequenciesHz: number[]): number => {
      const energy = frequenciesHz.map((frequencyHz) => {
        const tone = { ...scene, bandSelection: single(frequencyHz, undefined) };
        return 10 ** (evaluatePointLevels(tone, speakers, [mic.position])[0] / 10);
      });
      return 10 * Math.log10(energy.reduce((a, b) => a + b, 0) / energy.length);
    };
    /** Pink noise between two frequencies: tones regularly spaced on a logarithmic scale. */
    const pinkNoise = (lowHz: number, highHz: number): number =>
      averageOf(
        Array.from({ length: 400 }, (_, i) => lowHz * (highHz / lowHz) ** ((i + 0.5) / 400)),
      );
    const thirds = [50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600];
    const expected = {
      '105 Hz-120 Hz': pinkNoise(105, 120), // no centre of a third inside, nor in the next
      '41 Hz-49 Hz': pinkNoise(41, 49),
      '100 Hz-800 Hz': pinkNoise(100, 800), // exactly three octaves
      '50 Hz-1.6 kHz': averageOf(thirds),
    };
    const { points } = await bench.run<PointsResult>('evaluate_points', {
      project: FILE,
      mics: [mic.id],
      bands: ['105-120', '41-49', '100-800', '50-1600'],
      bandwidth: 'octave', // for single frequencies only
    });
    for (const [label, level] of Object.entries(expected)) {
      // 0.05 dB: precision of the bands of F01. The other reading is off by 0.8 dB or more.
      expectNear(points[0].levels[label], level, 0.05);
    }
  });
});

describe('F26: a `set` with the values of the file', () => {
  it('changes nothing, so there are no saved figures beside it', async () => {
    const args = { project: FILE, set: { 'ps-main-l.z': 3.8 }, bands: [125], bandwidth: 'tone' };
    const { results } = await bench.run<CoverageResult>('evaluate_coverage', args);
    const { points } = await bench.run<PointsResult>('evaluate_points', args);
    const vary = { 'grp-subs.gainDb': [0, 3] };
    const { saved } = await bench.run<SweepResult>('sweep', { ...args, vary });
    expect([results[0].savedRows, points[0].savedLevels, saved]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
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
    const energy = (group: Complex[]): number =>
      group.reduce((sum, { re, im }) => sum + re * re + im * im, 0);
    for (const { low, high, crossoverHz, levelGapDb, lossBeforeDb, lossAfterDb } of result.pairs) {
      const frequencies = octaveAround(crossoverHz);
      const [a, b] = [low, high].map((id) => energy(pressure(before, id, frequencies)));
      const loss = (scene: ProjectScene): number =>
        lossDb(frequencies, pressure(scene, low, frequencies), pressure(scene, high, frequencies));
      const best = bruteForce(before, low, high, crossoverHz).lossDb;
      expect(loss(after)).toBeGreaterThan(best - 0.1);
      // 0.1 dB: the number of frequencies is free.
      expectNear(levelGapDb, 10 * Math.log10(a / b), 0.1);
      expectNear(lossAfterDb, loss(after), 0.1);
      expectNear(lossBeforeDb, loss(before), 0.1);
    }
  }

  it('phase: as good as a brute force search, for two groups', async () => {
    const { before, after, result } = await align(
      pair({ delayMs: 9 }, { invertPolarity: true, gainDb: -5 }),
    );
    expect(result.pairs).toHaveLength(1);
    expectBest(before, after, result);
    expect(result.pairs[0].lossAfterDb).toBeGreaterThan(result.pairs[0].lossBeforeDb + 0.5);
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

  /** Subwoofers, mains, and a front fill that plays the same band as the mains. */
  const withFill = (mains: Partial<SourceDspConfig>, fill: Partial<SourceDspConfig>): ProjectJson =>
    rig({
      fill: { at: { x: 1, y: 1, z: 1 }, dsp: { highPass: lr24(150), ...fill } },
      low: { at: { x: 0.5, y: 0, z: 0.4 }, dsp: { lowPass: lr24(80), delayMs: 9 } },
      mains: { at: { x: 0, y: 3, z: 3.6 }, dsp: { highPass: bw24(125), ...mains } },
    });

  it('arrival: brings groups of the same band together, and keeps their polarity', async () => {
    const project = withFill({ invertPolarity: true }, { delayMs: 1 });
    const ids = ['low', 'mains', 'fill'];
    const { before, after, result } = await align(project, { method: 'arrival', groups: ids });
    for (const id of ids) expectNear(arrivalMs(after, id), arrivalMs(before, 'low'), 0.011);
    expect([result.pairs.map(({ low, high }) => [low, high]), result.leftOut]).toEqual([
      [['low', 'mains']],
      [],
    ]);
    // The mains turn round to suit the subwoofers, as in the app: the fill turns with them.
    const { speakers } = openInApp(bench.text(FILE));
    const app = computeGroupAlignmentPreview(before, speakers, 'low', 'mains', EAR, 100);
    expect(app.recommendation?.recommendedInvertPolarity).toBe(false);
    const inverted = (scene: ProjectScene): boolean[] =>
      ids.map((id) => dspOf(scene, id).invertPolarity);
    expect([inverted(before), inverted(after)]).toEqual([
      [false, true, false],
      [false, false, true],
    ]);

    const two = await align(project, { method: 'arrival', groups: ['mains', 'fill'] });
    expect(two.result.pairs).toEqual([]);
    expectNear(arrivalMs(two.after, 'fill'), arrivalMs(two.after, 'mains'), 0.011);
    expect(inverted(two.after)).toEqual(inverted(before));
  });

  /** A group set aside is in `set`, and gets the delay shift and polarity flip of the louder one. */
  function expectMovedAlong(
    { before, after, result }: Awaited<ReturnType<typeof align>>,
    quiet: string,
    loud: string,
  ): void {
    expect(result.leftOut).toEqual([{ id: quiet, sameBandAs: loud }]);
    expect(Object.keys(result.set)).toEqual(
      expect.arrayContaining([`${quiet}.dsp.delayMs`, `${quiet}.dsp.invertPolarity`]),
    );
    const shift = (id: string): number => dspOf(after, id).delayMs - dspOf(before, id).delayMs;
    const flips = (id: string): boolean =>
      dspOf(after, id).invertPolarity !== dspOf(before, id).invertPolarity;
    expectNear(shift(quiet), shift(loud), 0.011); // each delay may be rounded to 0.01 ms
    expect(flips(quiet)).toBe(flips(loud));
  }

  it('arrival: aligns all the groups that have a source when the call names none', async () => {
    const project = withFill({ invertPolarity: true }, { delayMs: 1 });
    const answer = await align(project, { method: 'arrival' });
    // The fill and the mains play the same band: what the two filters pass, from 150 Hz up.
    const common = Array.from({ length: 49 }, (_, i) => 150 * (20000 / 150) ** (i / 48));
    const energy = (id: string): number =>
      pressure(answer.before, id, common).reduce((sum, { re, im }) => sum + re * re + im * im, 0);
    const [quiet, loud] = energy('fill') < energy('mains') ? ['fill', 'mains'] : ['mains', 'fill'];
    expectMovedAlong(answer, quiet, loud);
    // The mains turn round to suit the subwoofers: so does whatever goes with them.
    expect(dspOf(answer.after, 'mains').invertPolarity).toBe(false);
    const two = await align(project, { method: 'arrival', groups: ['low', loud] });
    for (const id of ['low', loud]) expect(dspOf(answer.after, id)).toEqual(dspOf(two.after, id));
  });

  it('phase: leaves out the quieter of two groups of the same band, unless named', async () => {
    for (const [quiet, loud, project] of [
      ['fill', 'mains', withFill({}, { gainDb: -12 })],
      ['mains', 'fill', withFill({ gainDb: -12 }, {})],
    ] as const) {
      const { before, after, result } = await align(project);
      expect(result.leftOut).toEqual([{ id: quiet, sameBandAs: loud }]);
      expect(result.pairs.map(({ low, high }) => [low, high])).toEqual([['low', loud]]);
      expectBest(before, after, result);
      const { text } = await bench.call('align_groups', { project: FILE, at: 'ear' });
      expect(text).toContain(quiet);
    }
    const groups = ['low', 'mains', 'fill'];
    await bench.failure('align_groups', { project: FILE, at: 'ear', groups });
  });

  it('phase: moves a group that it leaves out as it moves the louder one', async () => {
    const answer = await align(withFill({}, { gainDb: -12, delayMs: 1 }));
    expect(dspOf(answer.after, 'mains').delayMs).toBeGreaterThan(1);
    expectMovedAlong(answer, 'fill', 'mains');
  });

  /** Filters that leave exactly `fromHz` to `toHz` of a loudspeaker of 20 Hz to 20 kHz. */
  const passing = (fromHz: number, toHz: number): { at: Vec3; dsp: Partial<SourceDspConfig> } => ({
    at: { x: 0, y: 0, z: 1 },
    dsp: { highPass: lr24(fromHz), lowPass: lr24(toHz) },
  });

  it.each([
    // Octaves in common, and widths of the two bands.
    ['2.26 in common, more than 2 (5.0 and 5.3 wide)', [30, 960], [200, 8000], true],
    ['1.90 in common, under 2 and under half (5.0 and 5.0)', [30, 960], [257, 8000], false],
    ['1.80 in common, more than half (2.0 and 2.0)', [100, 400], [115, 460], true],
    // F28: 0.80 higher at both ends, as a kick that overlaps the subwoofers
    ['1.20 in common, more than half (2.0 and 2.0), staggered', [100, 400], [174, 696], false],
    ['0.80 in common, under half (2.0 and 2.0)', [100, 400], [230, 920], false],
    ['1.19 in common, under half of the wider only (4 and 2)', [100, 1600], [700, 2800], false],
  ] as const)('takes as one band: %s', async (_case, [fromA, toA], [fromB, toB], isSame) => {
    const project = rig({ a: passing(fromA, toA), b: passing(fromB, toB) });
    const { result } = await align(project, { method: 'arrival', groups: ['a', 'b'] });
    expect(result.pairs).toHaveLength(isSame ? 0 : 1);
    // Geometric mean of the low-pass of one and the high-pass of the other.
    if (!isSame) expectNear(result.pairs[0].crossoverHz, Math.sqrt(toA * fromB));
  });

  it('names in facingAway the groups of one band that are turned away from each other', async () => {
    const sub = (x: number, gainDb: number) => ({
      at: { x, y: 0, z: 0.4 },
      dsp: { lowPass: lr24(80), gainDb },
    });
    /** `front` and `rear` play the same band, `top` another one; yaw in degrees of each. */
    const turned = (rearDeg: number, topDeg = 0): ProjectJson => {
      const project = rig({
        front: sub(1, 0),
        rear: sub(0, -12),
        top: { at: { x: 0, y: 3, z: 3 }, dsp: { highPass: lr24(100) } },
      });
      for (const source of project.scene.pointSources) {
        const azimuthDeg = { front: 0, rear: rearDeg, top: topDeg }[source.dspGroupId];
        source.orientation = { ...source.orientation, azimuthDeg: azimuthDeg as number };
      }
      return project;
    };
    const facing = async (project: ProjectJson, args: Args = {}) =>
      (await align(project, { method: 'arrival', ...args })).result.facingAway;

    const away = await align(turned(180), { method: 'arrival' });
    expect(away.result.leftOut).toEqual([{ id: 'rear', sameBandAs: 'front' }]);
    expect(away.result.facingAway).toEqual([{ id: 'rear', from: 'front' }]);
    const said = async (args: Args): Promise<string> =>
      (await bench.call('align_groups', { project: FILE, at: 'ear', method: 'arrival', ...args }))
        .text;
    expect(await said({})).toContain('turned away');
    const [both] = await facing(turned(180), { groups: ['front', 'rear'] });
    expect([both.id, both.from].sort()).toEqual(['front', 'rear']);
    // Brought together, they need the warning: a cardioid pair has another delay.
    expect(await said({ groups: ['front', 'rear'] })).toMatch(/cardioid/i);
    expect(await facing(turned(0))).toEqual([]);
    expect(await facing(turned(0, 180))).toEqual([]); // turned away, but another band
  });

  it('refuses a group whose loudspeaker is unknown', async () => {
    const project = withFill({}, {});
    for (const source of project.scene.pointSources) {
      if (source.dspGroupId === 'mains') source.speakerId = 'nowhere';
    }
    bench.write(FILE, project);
    for (const args of [{}, { groups: ['low', 'mains'] }, { method: 'arrival' }]) {
      const message = await bench.failure('align_groups', { project: FILE, at: 'ear', ...args });
      expect(message).toContain('nowhere');
    }
  });

  it('asks for a crossover when the filters do not tell, for two groups only', async () => {
    const at = (x: number): { at: Vec3 } => ({ at: { x, y: 0, z: 1 } });
    bench.write(FILE, rig({ a: at(0), b: at(1), c: at(2) }));
    const args = { project: FILE, at: 'ear' };
    const groups = ['a', 'b'];
    expect(await bench.failure('align_groups', { ...args, groups })).toContain('crossoverHz');
    await bench.failure('align_groups', { ...args, crossoverHz: 100 });
    // One of the three may be left out, not two.
    expect(await bench.failure('align_groups', args)).toContain('crossoverHz');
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
    const tone = { bands: [500], bandwidth: 'tone' };
    const result = await sweep({
      vary: {
        'ps-main-l.position.z': [3, 3.8, 5],
        'ps-main-l.tiltDeg': { from: -20, to: -5, step: 5 },
      },
      ...tone,
      top: 12,
    });
    expect(result).toMatchObject({ combinations: 12, evaluated: 12, complete: true });

    const direct: { set: Changes; rows: CoverageRow[]; score: number }[] = [];
    for (const z of [3, 3.8, 5]) {
      for (const tiltDeg of [-20, -15, -10, -5]) {
        const set = { 'ps-main-l.position.z': z, 'ps-main-l.orientation.tiltDeg': tiltDeg };
        const rows = await directRows(set, tone);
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
    expectSameRows(result.current.rows, await directRows({}, tone));
    expect(result.saved).toBeUndefined();
  });

  it('finds the best for a zone much smaller than the venue, level drop included', async () => {
    // Under a metre square, with 12 points of the map. At 1 kHz the sound changes that fast: a
    // search that trusts a map half as dense ends 1.3 dB below the best.
    const project = demoProject('club-cardioid-pa');
    const place = { xStart: 14, xEnd: 14.8, yCenter: -2, widthStart: 0.8, widthEnd: 0.8 };
    const booth = { ...project.scene.surfaces[0], id: 'booth', name: 'Booth', ...place };
    project.scene.surfaces.push(booth);
    const now = { y: 3.5, z: 3 }; // the loudest setting for this zone
    Object.assign(project.scene.pointSources[0].position, now);
    bench.write(FILE, project);

    // Direct loop over the solver of the app, on the points of its map inside the zone.
    const opened = openInApp(bench.text(FILE));
    const { speakers } = opened;
    const scene = { ...opened.scene, bandSelection: single(1000, undefined) };
    const { cols, rows, bounds, surfaceMask } = planOfApp(
      { ...scene, surfaces: [booth] },
      speakers,
      scene.bandSelection,
    );
    const points = [...surfaceMask].flatMap((mask, i) => {
      const x = bounds.xMin + ((i % cols) / (cols - 1)) * (bounds.xMax - bounds.xMin);
      const y = bounds.yMin + (Math.floor(i / cols) / (rows - 1)) * (bounds.yMax - bounds.yMin);
      return mask === 1 ? [{ x, y, z: 1.65 }] : [];
    });
    expect(points).toHaveLength(12);
    const figuresFor = ({ y, z }: typeof now): Figures => {
      const pointSources = scene.pointSources.map((source) =>
        source.id === 'ps-main-l' ? { ...source, position: { ...source.position, y, z } } : source,
      );
      return statisticsOf([...evaluatePointLevels({ ...scene, pointSources }, speakers, points)]);
    };
    const direct = (step: number, zs: number[]): Figures[] =>
      Array.from({ length: 3 / step + 1 }, (_, i) => 3 + i * step).flatMap((y) =>
        zs.map((z) => figuresFor({ y, z })),
      );
    const search = (step: number, zs: number[], args: Args): Promise<SweepResult> =>
      sweep({
        vary: { 'ps-main-l.position.y': { from: 3, to: 6, step }, 'ps-main-l.position.z': zs },
        ...{ bands: [1000], bandwidth: 'tone', zones: ['booth'] },
        ...args,
      });

    const heights = [3, 3.4, 3.8, 4.2, 4.6];
    const loudest = await search(0.125, heights, { rankBy: 'level' });
    const [first] = direct(0.125, heights).sort(
      (a, b) => (b.meanDb as number) - (a.meanDb as number),
    );
    expect(loudest.combinations).toBe(125);
    expectNear(loudest.best[0].score, first.meanDb as number);
    expectFigures(loudest.best[0].rows[0], first);

    // The most even setting loses 6 dB: the best is the most even of the ten that stay loud.
    const limit = { rankBy: 'evenness', maxDropDb: 1.45, top: 12 };
    const even = await search(0.25, [3, 3.8, 4.6], limit);
    const level = figuresFor(now).meanDb as number;
    const ranked = direct(0.25, [3, 3.8, 4.6]).sort(
      (a, b) => (a.stdDevDb as number) - (b.stdDevDb as number),
    );
    const allowed = ranked.filter(({ meanDb }) => (meanDb as number) >= level - limit.maxDropDb);
    expect(ranked[0]).not.toBe(allowed[0]);
    expect(even.best).toHaveLength(allowed.length);
    even.best.forEach((entry, i) => expectNear(entry.score, allowed[i].stdDevDb as number));
    expectFigures(even.best[0].rows[0], allowed[0]);
  });

  it('leaves out what loses level on any row, against the project with `set`', async () => {
    const name = 'grp-subs.dsp.gainDb'; // 3 dB in the file
    const set = { 'scene.driveOffsetDb': -12 }; // 6 dB less than in the file
    const args = { bands: [63, 1000], bandwidth: 'tone' };
    const values = [3, 1, -1, -9];
    const rows = await Promise.all(values.map((v) => directRows({ ...set, [name]: v }, args)));
    const drops = rows[2].map(
      ({ meanDb }, i) => (rows[0][i].meanDb as number) - (meanDb as number),
    );
    // With -1 dB, only 63 Hz loses more than 2.5 dB: the average of the two bands does not.
    expect(Math.max(...drops)).toBeGreaterThan(2.6);
    expect((drops[0] + drops[1]) / 2).toBeLessThan(2.4);

    const limited = { ...args, set, maxDropDb: 2.5, rankBy: 'level' };
    const result = await sweep({ ...limited, vary: { [name]: values } });
    expect(result.best.map((entry) => entry.set[name])).toEqual([3, 1]);
    expectSameRows(result.current.rows, rows[0]);
    expectSameRows(result.saved?.rows ?? [], await directRows({}, args));

    const none = await sweep({ ...limited, vary: { [name]: [-9, -12, -15] } });
    expect(none).toMatchObject({ evaluated: 3, complete: true, best: [], atEnd: [] });
  });

  it('names the fields without effect, and those whose best value is an end', async () => {
    const args = { bands: [63, 2000], bandwidth: 'tone', rankBy: 'level', top: 20 };
    const tuning = 'sa-center-cardioid.tuningFrequencyHz'; // a reminder for the user of the app
    const off = 'grp-mains.dsp.lowPass.frequencyHz'; // the frequency of a filter that is off
    const cutoff = 'grp-subs.dsp.lowPass.frequencyHz';
    const gain = 'grp-subs.dsp.gainDb';
    const idle = await sweep({
      ...args,
      vary: { [tuning]: [50, 63, 80], [gain]: [0, 3] },
      follow: { [off]: { of: tuning, times: 100 } },
    });
    expect(idle).toMatchObject({ combinations: 6, evaluated: 6, complete: true, atEnd: [] });
    expect(idle.withoutEffect.sort()).toEqual([off, tuning]);
    expect(idle.best.map((entry) => entry.set)).toEqual([{ [gain]: 3 }, { [gain]: 0 }]);

    // The same field, followed by one that matters.
    const followed = await sweep({
      ...args,
      vary: { [tuning]: [50, 80, 63] },
      follow: { [cutoff]: { of: tuning } },
    });
    expect(followed.withoutEffect).toEqual([]);
    expect(followed.best.map((entry) => entry.set)).toEqual(
      [80, 63, 50].map((hz) => ({ [tuning]: hz, [cutoff]: hz })),
    );
    expect(followed.atEnd).toContain(tuning);

    // The best tilt is between the others, the best gain is the highest, not the last one written.
    const [mains, tilt] = ['grp-mains.dsp.gainDb', 'ps-main-l.orientation.tiltDeg'];
    const ends = await sweep({
      ...args,
      vary: { [mains]: [0, 3, -3], [tilt]: [-60, -11, 40] },
    });
    expect(ends.best[0].set).toEqual({ [mains]: 3, [tilt]: -11 });
    expect([ends.atEnd, ends.withoutEffect]).toEqual([[mains], []]);
  });

  it('warns about the mistakes that a result brings, and not about those of the project', async () => {
    const project = demoProject('club-cardioid-pa');
    const [array] = project.scene.subArrays;
    Object.assign(array, { mode: 'end-fire', spacingM: 0.45 }); // boxes from 0.5 to 1.85 m
    const [floor] = project.scene.surfaces; // from 1.5 m
    const dot = { xStart: 10.2, xEnd: 10.27, yCenter: 1.06, widthStart: 0.06, widthEnd: 0.06 };
    project.scene.surfaces.push({ ...floor, id: 'dot', name: 'Dot', ...dot }); // without a point
    bench.write(FILE, project);
    const warningsOf = async (set: Changes): Promise<string[]> =>
      (await bench.run<ProjectInfo>('describe_project', { project: FILE, set })).warnings;
    const known = await warningsOf({});
    expect(known.join()).toContain('dot');

    const { current, best } = await sweep({
      vary: { 'sa-center-cardioid.spacingM': [0.45, 0.55, 1] },
      ...{ bands: [63], bandwidth: 'tone', set: { 'grp-subs.gainDb': 0 } },
    });
    expect(current.warnings).toEqual([]);
    expect(best).toHaveLength(3);
    for (const { set, warnings } of best) {
      const own = (await warningsOf(set)).filter((warning) => !known.includes(warning));
      expect(warnings).toEqual(own);
      // Boxes up to 2.15 m, then 3.5 m: more than 0.5 m behind the front edge of the zone.
      expect(warnings.length > 0).toBe(set['sa-center-cardioid.spacingM'] !== 0.45);
    }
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

  it('keeps in `best` the values of the alignment, whatever the field that varies', async () => {
    const align = { at: 'mic-foh', groups: ['grp-subs', 'grp-mains'] };
    const set = { 'ps-fill-l.muted': true }; // two groups: the alignment alone ties them
    for (const [name, values] of [
      ['grp-mains.dsp.delayMs', [0, 4]],
      ['grp-mains.dsp.invertPolarity', [false, true]],
    ] as const) {
      const result = await sweep({ vary: { [name]: values }, align, set, bands: [63, 125] });
      // Overridden by the alignment, or a shift of the whole system.
      expect(result.withoutEffect).toEqual([name]);
      expect(result.best).toHaveLength(1);
      for (const group of align.groups) {
        expect(result.best[0].set[`${group}.dsp.delayMs`]).toBeTypeOf('number');
        expect(result.best[0].set[`${group}.dsp.invertPolarity`]).toBeTypeOf('boolean');
      }
    }
  });

  it('counts a change of level as an effect, though `within3` ignores it', async () => {
    const name = 'scene.driveOffsetDb'; // the same gain for all: no share and no evenness changes
    const { best, withoutEffect } = await sweep({ vary: { [name]: [-12, -6] } });
    expectNear(best[0].score, best[1].score as number, 0.051);
    expectNear(
      Math.abs((best[0].rows[0].meanDb as number) - (best[1].rows[0].meanDb ?? 0)),
      6,
      0.02,
    );
    expect(withoutEffect).toEqual([]);
    expect(best.map((entry) => entry.set[name]).sort()).toEqual([-12, -6].sort());
  });

  it('is not complete when the time limit cuts the exact figures of the best ones', async () => {
    // A clock that stands still, then passes the limit once the first exact figures are done. The
    // tool looks at `aborted` after each step: three quick ones, then one for each exact one.
    let now = 0;
    let steps = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const signal = {
      get aborted(): boolean {
        if (++steps > 3) now = 1e9;
        return false;
      },
    };
    const vary = { 'ps-main-l.position.z': [3, 3.8, 5] };
    const { data } = await bench.call('sweep', { project: FILE, vary }, { signal });
    clock.mockRestore();
    expect(data).toMatchObject({ combinations: 3, evaluated: 3, complete: false });
    expect((data as SweepResult).best).toHaveLength(1);
  });

  it('stops at the time limit, says so, and gives what it has', async () => {
    const started = performance.now();
    const args = {
      project: FILE,
      vary: {
        'ps-main-l.position.z': { from: 3, to: 4.8, step: 0.2 }, // 3 + 9 × 0.2 is above 4.8
        'ps-main-l.tiltDeg': { from: -20, to: -4, step: 2 },
        'grp-subs.delayMs': { from: 0, to: 8, step: 2 },
        'sa-center-cardioid.tuningFrequencyHz': [50, 63], // without effect
      },
      timeLimitS: 1,
    };
    const { text, data } = await bench.call('sweep', args);
    // One second, the last figures, and a slow machine: all combinations take about a minute.
    expect(performance.now() - started).toBeLessThan(5000);
    const { combinations, evaluated, complete, best, withoutEffect } = data as SweepResult;
    expect([combinations, complete]).toEqual([900, false]);
    expect(withoutEffect).toEqual([]); // known only when all were tried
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
    bench.write(FILE, project);
    const draw = async (args: Args = {}): Promise<Picture & { data: unknown }> => {
      const { data, image } = await bench.call('render_view', {
        // Without microphones: their labels come and go with the map.
        ...{ project: FILE, band: 'A', width: 900, mics: false },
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

  it('leaves the microphones out when asked', async () => {
    const project = demoProject('club-cardioid-pa');
    project.scene.virtualMics = [];
    bench.write('bare.wss-project.json', project);
    const picture = async (args: Args): Promise<Uint8Array | undefined> =>
      (await bench.call('render_view', { heatmap: false, width: 400, ...args })).image?.bytes;
    const bare = await picture({ project: 'bare.wss-project.json' });
    expect(await picture({ project: FILE, mics: false })).toEqual(bare);
    expect(await picture({ project: FILE })).not.toEqual(bare);
  });

  it('refuses a width out of 200 to 4000, and an unknown band', async () => {
    for (const args of [{ width: 199 }, { width: 4001 }, { band: 'loud' }]) {
      await bench.failure('render_view', { project: FILE, ...args });
    }
  });
});
