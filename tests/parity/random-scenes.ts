// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Random projects for `random-scenes.test.ts`, made with fast-check.
 *
 * Every number is a whole number of tenths, hundredths or hertz: when a test fails, fast-check looks
 * for the simplest project that still fails, and this one has to be readable.
 */

import * as fc from 'fast-check';
import { DEFAULT_ATMOSPHERE } from 'stagebus/acoustics';
import type { SourceDspConfig } from 'stagebus/dsp';
import { BUILTIN_SPEAKER_SPECS } from '../../src/library/builtin-speakers.js';
import type {
  AnalysisBandSelection,
  AudienceSurface,
  DspGroup,
  LineArrayInstance,
  PointSourceInstance,
  ProjectScene,
  SubArrayInstance,
} from '../../src/model/project-types.js';
import type { Vec3 } from '../../src/physics/transform3d.js';
import type { Emitter } from './reference-field.js';

/** Projects tried per test: 60, or as many as `WSS_RANDOM_RUNS` says. */
const RUNS = readWholeNumber('WSS_RANDOM_RUNS') ?? 60;
/** Set to the seed of a failure to run it again. New at each run otherwise. */
const SEED = readWholeNumber('WSS_RANDOM_SEED');

function readWholeNumber(name: string): number | undefined {
  const text = process.env[name];
  if (text === undefined || text === '') return undefined;
  const value = Number(text);
  // A misspelt value would silently run something else than what was asked
  if (!Number.isInteger(value)) throw new Error(`${name} must be a whole number, got "${text}"`);
  return value;
}

/**
 * Runs `check` on random values; it fails with `expect`. The error gives the seed and the simplest case.
 * Await it: otherwise a failure ends up outside its test, which is then listed as passed.
 */
export async function forRandom<T>(
  values: fc.Arbitrary<T>,
  check: (value: T) => void,
): Promise<void> {
  // Without the braces, a returned value would count as an answer: all but `true` is a failure
  const property = fc.property(values, (value) => {
    check(value);
  });
  await fc.assert(property, {
    numRuns: RUNS,
    ...(SEED !== undefined && { seed: SEED }),
  });
}

/** Whole multiples of `1 / parts` from `min` to `max`, both included. */
function steps(min: number, max: number, parts: number): fc.Arbitrary<number> {
  return fc.integer({ min: min * parts, max: max * parts }).map((n) => n / parts);
}

const speakerIds = BUILTIN_SPEAKER_SPECS.map(({ id }) => id);

/** Any audible frequency, as often in one octave as in another. */
export const anyToneHz = fc
  .integer({ min: 0, max: 996 })
  .map((n) => Math.min(20000, Math.round(20 * 2 ** (n / 100))));

/** A place where somebody may listen, up to 60 m away. */
export const anyListener: fc.Arbitrary<Vec3> = fc.record({
  x: steps(-10, 60, 10),
  y: steps(-30, 30, 10),
  z: steps(0, 6, 10),
});

/** A few places to compare, all different. */
export const anyListeners = fc.uniqueArray(anyListener, {
  minLength: 4,
  maxLength: 12,
  selector: ({ x, y, z }) => `${x}/${y}/${z}`,
});

/** Flat loudspeakers that `computeReferenceLevelsDb` can add up. */
export const anyEmitters: fc.Arbitrary<Emitter[]> = fc
  .array(
    fc.record({
      position: fc.record({ x: steps(-3, 3, 10), y: steps(-12, 12, 10), z: steps(0, 6, 10) }),
      gainDb: steps(-20, 6, 2),
      delayMs: steps(0, 40, 100),
      invertPolarity: fc.boolean(),
    }),
    { minLength: 1, maxLength: 6 },
  )
  .map((list) => list.map((emitter, i) => ({ id: `emitter-${i + 1}`, ...emitter })));

/** Pressure reflection factor of the ground, or no ground. */
export const anyGround = fc.option(steps(0.1, 1, 10), { nil: undefined });

/** True one time in eight; the simplest case is false. */
const rarely = fc.integer({ min: 0, max: 7 }).map((n) => n === 7);

const anyCrossover = fc.record({
  topology: fc.constantFrom(
    'off' as const,
    'butterworth-18' as const,
    'linkwitz-riley-24' as const,
    'linkwitz-riley-48' as const,
  ),
  frequencyHz: fc.integer({ min: 20, max: 4000 }),
});

const anyDsp: fc.Arbitrary<SourceDspConfig> = fc.record({
  gainDb: steps(-12, 6, 2),
  delayMs: steps(0, 60, 100),
  invertPolarity: fc.boolean(),
  muted: rarely,
  highPass: anyCrossover,
  lowPass: anyCrossover,
  eqBands: fc.uniqueArray(
    fc.record({
      id: fc.constantFrom('eq-a', 'eq-b', 'eq-c'),
      enabled: fc.boolean(),
      type: fc.constantFrom('peaking' as const, 'lowshelf' as const, 'highshelf' as const),
      frequencyHz: fc.integer({ min: 30, max: 16000 }),
      gainDb: steps(-12, 12, 2),
      q: steps(0.5, 8, 10),
    }),
    { maxLength: 2, selector: ({ id }) => id },
  ),
});

const groupIds = ['group-1', 'group-2', 'group-3'];
const anyPosition = fc.record({ x: steps(-4, 6, 10), y: steps(-12, 12, 10), z: steps(0, 6, 10) });

const anyPointSource = fc.record({
  speakerId: fc.constantFrom(...speakerIds),
  dspGroupId: fc.constantFrom(...groupIds),
  position: anyPosition,
  orientation: fc.record({
    azimuthDeg: fc.integer({ min: -180, max: 180 }),
    tiltDeg: fc.integer({ min: -45, max: 45 }),
    rollDeg: fc.constantFrom(0, 90, -90, 15),
  }),
  mirrorLeftRight: fc.boolean(),
  trimGainDb: steps(-6, 6, 2),
  trimDelayMs: steps(0, 20, 100),
  invertPolarity: fc.boolean(),
  muted: rarely,
});

const anySubArray = fc.record({
  speakerId: fc.constantFrom(...speakerIds.filter((id) => id.includes('-sub-'))),
  dspGroupId: fc.constantFrom(...groupIds),
  mode: fc.constantFrom(
    'broadside' as const,
    'cardioid-csa' as const,
    'end-fire' as const,
    'delay-arc' as const,
  ),
  boxCount: fc.integer({ min: 1, max: 8 }),
  boxesPerColumn: fc.integer({ min: 1, max: 3 }),
  rowPlacement: fc.constantFrom('centered' as const, 'left' as const, 'right' as const),
  origin: anyPosition,
  azimuthDeg: fc.integer({ min: -180, max: 180 }),
  spacingM: steps(0.5, 3, 10),
  cardioidDepthOffsetM: steps(0.5, 1.5, 10),
  tuningFrequencyHz: fc.integer({ min: 30, max: 120 }),
  arcAngleDeg: fc.integer({ min: 0, max: 120 }),
  muted: rarely,
});

const anyZone = fc
  .record({
    role: fc.constantFrom('audience' as const, 'audience' as const, 'stage' as const),
    enabled: rarely.map((isOff) => !isOff),
    xStart: steps(0, 20, 10),
    lengthM: steps(1, 40, 10),
    yCenter: steps(-8, 8, 10),
    widthStart: steps(2, 40, 10),
    widthEnd: steps(2, 40, 10),
    zStart: steps(0, 3, 10),
    zEnd: steps(0, 3, 10),
    earHeightM: steps(1, 2, 10),
  })
  .map(({ lengthM, ...zone }) => ({ ...zone, xEnd: zone.xStart + lengthM }));

/**
 * Up to three sets of one kind: which of the objects each holds, and whether it also holds one that was
 * deleted. The IDs are filled in once the project has its objects.
 */
const anySetChoices = fc.array(
  fc.record({ picks: fc.array(fc.boolean(), { minLength: 6, maxLength: 6 }), gone: rarely }),
  { maxLength: 3 },
);

function makeSets(
  kind: 'source' | 'area',
  choices: readonly { readonly picks: readonly boolean[]; readonly gone: boolean }[],
  ids: readonly string[],
): { id: string; name: string; memberIds: string[] }[] {
  return choices.map(({ picks, gone }, i) => ({
    id: `${kind}-set-${i + 1}`,
    name: `${kind} set ${i + 1}`,
    memberIds: [...ids.filter((_, k) => picks[k]), ...(gone ? [`gone-${i + 1}`] : [])],
  }));
}

/** Every kind of band the solver knows: a tone, a band around a frequency, and broadband. */
export const anyBand: fc.Arbitrary<AnalysisBandSelection> = fc.oneof(
  anyToneHz.map((frequencyHz) => ({ kind: 'single' as const, frequencyHz })),
  fc.record({
    kind: fc.constant('single' as const),
    frequencyHz: anyToneHz,
    bandwidthOctaves: fc.constantFrom(1 / 3, 1, 3),
  }),
  fc.record({
    kind: fc.constant('band-average' as const),
    label: fc.constant('Broadband'),
    minHz: fc.constantFrom(20, 100),
    maxHz: fc.constantFrom(500, 20000),
    weighting: fc.constantFrom('Z' as const, 'A' as const, 'C' as const),
    spectrumShape: fc.constantFrom('pink' as const, 'music' as const),
  }),
);

/**
 * A whole project: groups with filters, single boxes, mirrored pairs, sub arrays, audience areas, with
 * or without ground, and every way to add up the sources.
 */
export const anyScene: fc.Arbitrary<ProjectScene> = fc
  .record({
    dsp: fc.tuple(anyDsp, anyDsp, anyDsp),
    pointSources: fc.array(anyPointSource, { maxLength: 4 }),
    subArrays: fc.array(anySubArray, { maxLength: 2 }),
    zones: fc.array(anyZone, { minLength: 1, maxLength: 3 }),
    bandSelection: anyBand,
    summation: fc.option(
      fc.record({
        mode: fc.constantFrom('coherent' as const, 'hybrid' as const, 'power' as const),
        transitionHz: fc.integer({ min: 50, max: 2000 }),
      }),
      { nil: undefined },
    ),
    ground: anyGround,
    sliceYM: steps(-6, 6, 10),
    sourceSets: anySetChoices,
    areaSets: anySetChoices,
  })
  .map(({ dsp, zones, ground, summation, sliceYM, sourceSets, areaSets, ...parts }) => ({
    id: 'random-scene',
    name: 'Random project',
    driveOffsetDb: -6,
    atmosphere: { ...DEFAULT_ATMOSPHERE },
    reflectors:
      ground === undefined
        ? []
        : [
            {
              id: 'ground-plane',
              normal: { x: 0, y: 0, z: 1 },
              offset: 0,
              reflectionFactor: ground,
              enabled: true,
            },
          ],
    bandSelection: parts.bandSelection,
    ...(summation && { summation }),
    planBounds: { xMin: -10, xMax: 60, yMin: -30, yMax: 30 },
    sectionBounds: { xMin: -10, xMax: 60, zMin: 0, zMax: 12, sliceYM },
    defaultListenerHeightM: 1.65,
    surfaces: zones.map((zone, i): AudienceSurface => {
      const id = `zone-${i + 1}`;
      return { id, name: id, ...zone };
    }),
    dspGroups: groupIds.map((id, i): DspGroup => ({ id, name: id, color: '#38bdf8', dsp: dsp[i] })),
    pointSources: parts.pointSources.map((source, i): PointSourceInstance => {
      const id = `box-${i + 1}`;
      return { id, name: id, ...source };
    }),
    subArrays: parts.subArrays.map((array, i): SubArrayInstance => {
      const id = `array-${i + 1}`;
      return { id, name: id, ...array };
    }),
    virtualMics: [],
    ...(sourceSets.length > 0 && {
      sourceSets: makeSets('source', sourceSets, [
        ...parts.pointSources.map((_, i) => `box-${i + 1}`),
        ...parts.subArrays.map((_, i) => `array-${i + 1}`),
      ]),
    }),
    ...(areaSets.length > 0 && {
      areaSets: makeSets(
        'area',
        areaSets,
        zones.flatMap((zone, i) => (zone.role === 'audience' ? [`zone-${i + 1}`] : [])),
      ),
    }),
  }));

const anyLineArray = fc
  .record({
    speakerId: fc.constantFrom('builtin-line-8-100', 'builtin-line-12-90'),
    // The first group lets all high frequencies through, so that most arrays are heard
    dspGroupId: fc.constantFrom('group-1', 'group-1', 'group-2'),
    setup: fc.constantFrom('flown' as const, 'stacked' as const),
    position: fc.record({ x: steps(-2, 4, 10), y: steps(-10, 10, 10), z: steps(0, 9, 10) }),
    azimuthDeg: fc.integer({ min: -60, max: 60 }),
    tiltDeg: fc.integer({ min: -15, max: 15 }),
    mirrorLeftRight: fc.boolean(),
    trimGainDb: steps(-6, 6, 2),
    trimDelayMs: steps(0, 5, 100),
    invertPolarity: fc.boolean(),
    muted: rarely,
    splays: fc.array(steps(0, 10, 2), { minLength: 1, maxLength: 12 }),
  })
  .map(({ speakerId, splays, setup, position, ...array }) => ({
    ...array,
    setup,
    // A flown array hangs from its top: high enough to stay above the ground
    position: setup === 'flown' ? { ...position, z: position.z + 5 } : position,
    boxes: splays.map((splayDeg) => ({ speakerId, splayDeg })),
  }));

/**
 * A project with one or two line arrays, up to two loudspeakers and one sub array, in a band of 1/3 or
 * 1 octave from 1 to 16 kHz. Made from `anyScene`, which stays as it is so that known seeds keep their
 * projects. Delays are a tenth of those: a dense sum needs more frequencies for long ones.
 */
export const anyLineArrayScene: fc.Arbitrary<ProjectScene> = fc
  .record({
    scene: anyScene,
    arrays: fc.array(anyLineArray, { minLength: 1, maxLength: 2 }),
    frequencyHz: fc.integer({ min: 1000, max: 16000 }),
    bandwidthOctaves: fc.constantFrom(1 / 3, 1),
  })
  .map(({ scene, arrays, frequencyHz, bandwidthOctaves }) => ({
    ...scene,
    bandSelection: { kind: 'single', frequencyHz, bandwidthOctaves },
    dspGroups: scene.dspGroups.map((group, i) => ({
      ...group,
      dsp: {
        ...group.dsp,
        delayMs: group.dsp.delayMs / 10,
        ...(i === 0 && { lowPass: { ...group.dsp.lowPass, topology: 'off' as const } }),
      },
    })),
    pointSources: scene.pointSources.slice(0, 2),
    subArrays: scene.subArrays.slice(0, 1),
    lineArrays: arrays.map((array, i): LineArrayInstance => {
      const id = `line-${i + 1}`;
      return { id, name: id, ...array };
    }),
  }));

/** The project with each symmetric pair as two separate boxes, like `Copy to other side` leaves it. */
export function splitPairs(scene: ProjectScene): ProjectScene {
  return {
    ...scene,
    pointSources: scene.pointSources.flatMap((source) => {
      const alone = { ...source, mirrorLeftRight: false };
      // On the centre line, a box has no twin
      if (!source.mirrorLeftRight || source.position.y === 0) return [alone];
      return [alone, { ...mirrorSource(alone), id: `${source.id}-twin` }];
    }),
  };
}

/**
 * The project with an even number of boxes in its cardioid rows. An odd one leaves a box without a
 * partner at the left end of a centred row, on purpose, so that such a row has no mirror image.
 */
export function withoutLoneBoxes(scene: ProjectScene): ProjectScene {
  return {
    ...scene,
    subArrays: scene.subArrays.map((array) =>
      array.mode === 'cardioid-csa'
        ? { ...array, boxCount: array.boxCount + (array.boxCount % 2) }
        : array,
    ),
  };
}

/** The project seen in a mirror that swaps the left and the right of the stage. */
export function mirrorScene(scene: ProjectScene): ProjectScene {
  const swapped = { left: 'right', centered: 'centered', right: 'left' } as const;
  return {
    ...scene,
    pointSources: scene.pointSources.map(mirrorSource),
    subArrays: scene.subArrays.map((array) => ({
      ...array,
      origin: mirrorPoint(array.origin),
      azimuthDeg: -array.azimuthDeg,
      rowPlacement: swapped[array.rowPlacement ?? 'centered'],
    })),
  };
}

function mirrorSource(source: PointSourceInstance): PointSourceInstance {
  const { azimuthDeg, tiltDeg, rollDeg } = source.orientation;
  return {
    ...source,
    position: mirrorPoint(source.position),
    orientation: { azimuthDeg: -azimuthDeg, tiltDeg, rollDeg: -rollDeg },
  };
}

/** The same place on the other side of the centre line. */
export function mirrorPoint({ x, y, z }: Vec3): Vec3 {
  return { x, y: -y, z };
}
