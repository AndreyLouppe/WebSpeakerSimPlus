// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * The objects of a scene as the tools accept them: limits of every value, and what is filled in when a
 * new object leaves a field out. Field names are those of the project file.
 */

import { DEFAULT_SOURCE_DSP_CONFIG } from 'stagebus/dsp';
import * as z from 'zod/v4';
import {
  MAX_SET_NAME_LENGTH,
  cleanSetName,
  explainRefusedName,
  type ObjectSet,
} from '../../src/model/object-sets.js';
import { MAX_EQ_BANDS } from '../../src/model/filter-chain.js';
import { MAX_LINE_ARRAY_BOXES, MAX_SPLAY_DEG } from '../../src/model/line-arrays.js';
import { GROUP_PALETTE } from '../../src/model/project-store.js';
import type { LineArrayInstance, ProjectScene } from '../../src/model/project-types.js';
import { BROADBAND_PRECISIONS } from '../../src/physics/broadband-tones.js';
import {
  MAX_TRANSITION_HZ,
  MIN_TRANSITION_HZ,
  SUMMATION_MODES,
} from '../../src/physics/summation-mode.js';
import type { CollectionName } from './naming.js';

const EQ_TYPES = [
  'peaking',
  'lowshelf',
  'highshelf',
  'notch',
  'allpass',
  'bandpass',
  'lowpass',
  'highpass',
] as const;
const FILTERS = [
  'off',
  'butterworth-12',
  'butterworth-18',
  'butterworth-24',
  'butterworth-48',
  'linkwitz-riley-12',
  'linkwitz-riley-24',
  'linkwitz-riley-48',
] as const;
const SUB_ARRAY_MODES = ['broadside', 'cardioid-csa', 'end-fire', 'delay-arc'] as const;
const MAX_COORDINATE_M = 2000;

const number = z.number();
/** A coordinate, limited so that one given in millimeters is refused. */
export const meters = number.min(-MAX_COORDINATE_M).max(MAX_COORDINATE_M);
const text = z.string().min(1).max(200);
const color = z.string().regex(/^#[0-9a-f]{6}$/i, 'expected a colour such as "#38bdf8"');
const gainDb = number.min(-100).max(40);
const delayMs = number.min(0).max(2000);
const filterHz = number.min(10).max(24000);
const audibleHz = number.min(20).max(20000);
const xyz = { x: meters, y: meters, z: meters };

const filter = { topology: z.enum(FILTERS), frequencyHz: filterHz };
const eqBand = {
  id: text,
  enabled: z.boolean(),
  type: z.enum(EQ_TYPES),
  frequencyHz: filterHz,
  gainDb: number.min(-40).max(40),
  q: number.min(0.05).max(50),
};

const surface = {
  name: text,
  role: z.enum(['audience', 'stage']),
  enabled: z.boolean(),
  xStart: meters,
  xEnd: meters,
  yCenter: meters,
  widthStart: meters.min(0),
  widthEnd: meters.min(0),
  zStart: meters,
  zEnd: meters,
  earHeightM: number.min(0).max(5),
};
/** Fields that a zone can lack. */
const zoneShape = {
  shape: z.enum(['trapezoid', 'right-trapezoid', 'sector', 'ring']),
  orientationDeg: number.min(-360).max(360),
  straightSide: z.enum(['left', 'right']),
  sweepDeg: number.gt(0).max(360),
  innerRadiusM: number.gt(0).max(MAX_COORDINATE_M),
  breaks: z.array(z.strictObject({ d: number.min(0).max(MAX_COORDINATE_M), z: meters })),
};
const isArc = (shape: unknown): boolean => shape === 'sector' || shape === 'ring';
const dsp = {
  gainDb,
  delayMs,
  invertPolarity: z.boolean(),
  muted: z.boolean(),
  highPass: z.looseObject(filter),
  lowPass: z.looseObject(filter),
  // A new list replaces the old one as it is, so that a misspelt field would go unnoticed.
  eqBands: z.array(z.strictObject(eqBand)),
};
const group = { name: text, color, dsp: z.looseObject(dsp) };
const globalFilter = {
  gainDb,
  highPass: z.strictObject(filter),
  lowPass: z.strictObject(filter),
  eqBands: dsp.eqBands.max(MAX_EQ_BANDS),
  bypassed: z.boolean(),
};
const orientation = { azimuthDeg: number, tiltDeg: number, rollDeg: number };
const pointSource = {
  name: text,
  speakerId: text,
  dspGroupId: text,
  position: z.looseObject(xyz),
  orientation: z.looseObject(orientation),
  mirrorLeftRight: z.boolean(),
  trimGainDb: gainDb,
  trimDelayMs: delayMs,
  invertPolarity: z.boolean(),
  muted: z.boolean(),
};
// The engine brings values outside these limits back to them without a word, so they are refused here.
const subArray = {
  name: text,
  speakerId: text,
  dspGroupId: text,
  mode: z.enum(SUB_ARRAY_MODES),
  boxCount: z.int().min(1).max(24),
  boxesPerColumn: z.int().min(1).max(6),
  rowPlacement: z.enum(['centered', 'left', 'right']),
  arrayWidthM: number.max(100).refine((width) => width === 0 || width >= 0.3, {
    message: 'must be at least 0.3, or 0 to use spacingM',
  }),
  origin: z.looseObject(xyz),
  azimuthDeg: number,
  spacingM: number.min(0.3).max(30),
  cardioidDepthOffsetM: number.min(0.25).max(5),
  tuningFrequencyHz: number.min(20).max(250),
  arcAngleDeg: number.min(5).max(150),
  muted: z.boolean(),
};
/** Boxes of a line array, from top to bottom. */
const lineArrayBox = {
  speakerId: text,
  splayDeg: number.min(0).max(MAX_SPLAY_DEG),
  gainDb: gainDb.optional(),
};
const lineArray = {
  name: text,
  dspGroupId: text,
  setup: z.enum(['flown', 'stacked']),
  position: z.looseObject(xyz),
  azimuthDeg: number,
  tiltDeg: number.min(-90).max(90),
  mirrorLeftRight: z.boolean(),
  trimGainDb: gainDb,
  trimDelayMs: delayMs,
  invertPolarity: z.boolean(),
  muted: z.boolean(),
  boxes: z.array(z.strictObject(lineArrayBox)).min(1).max(MAX_LINE_ARRAY_BOXES),
};
const mic = { name: text, color, position: z.looseObject(xyz), enabled: z.boolean() };
const reflector = { enabled: z.boolean(), reflectionFactor: number.min(0).max(1), offset: number };

const objectSet = {
  name: z.string().superRefine((name, context) => {
    const message =
      name === '' || name !== cleanSetName(name)
        ? `must have 1 to ${MAX_SET_NAME_LENGTH} characters, without a space at either end`
        : explainRefusedName(name);
    if (message !== null) context.addIssue({ code: 'custom', message });
  }),
  memberIds: z.array(text).min(1),
};

/** Limits of the values of each kind of object. */
export const OBJECT_RULES: Readonly<Record<CollectionName, z.ZodType>> = {
  surfaces: z
    .looseObject({ ...surface, ...z.object(zoneShape).partial().shape })
    .refine((s) => s.xEnd > s.xStart, {
      path: ['xEnd'],
      message: 'must be larger than xStart',
    }),
  dspGroups: z.looseObject({ ...group, bypassed: z.boolean().optional() }),
  pointSources: z.looseObject(pointSource),
  subArrays: z
    .looseObject(subArray)
    .partial({ boxesPerColumn: true, rowPlacement: true, arrayWidthM: true }),
  lineArrays: z.looseObject(lineArray),
  virtualMics: z.looseObject(mic),
  reflectors: z.looseObject(reflector),
  sourceSets: z.looseObject(objectSet),
  areaSets: z.looseObject(objectSet),
};

const bandSelection = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('single'),
    frequencyHz: audibleHz,
    bandwidthOctaves: number.min(0).max(3).optional(),
  }),
  z.strictObject({
    kind: z.literal('band-average'),
    label: text,
    minHz: audibleHz,
    maxHz: audibleHz,
    weighting: z.enum(['A', 'C', 'Z']),
    spectrumShape: z.enum(['pink', 'music']),
  }),
]);

/** Limits of the values of the scene itself. */
export const SCENE_RULES = z.looseObject({
  name: text,
  driveOffsetDb: number.min(-100).max(20),
  atmosphere: z.looseObject({
    temperatureCelsius: number.min(-30).max(60),
    relativeHumidityPercent: number.min(0).max(100),
    pressureKpa: number.min(50).max(120),
  }),
  defaultListenerHeightM: number.min(0).max(5),
  bandSelection,
  summation: z
    .looseObject({
      mode: z.enum(SUMMATION_MODES),
      transitionHz: number.min(MIN_TRANSITION_HZ).max(MAX_TRANSITION_HZ),
    })
    .optional(),
  broadbandPrecision: z.literal(BROADBAND_PRECISIONS).optional(),
  globalFilter: z.strictObject(globalFilter).partial().optional(),
  planBounds: z.looseObject({ xMin: meters, xMax: meters, yMin: meters, yMax: meters }),
  sectionBounds: z.looseObject({
    xMin: meters,
    xMax: meters,
    zMin: meters,
    zMax: meters,
    sliceYM: meters,
    throughXM: meters.optional(),
  }),
});

const id = z.string().regex(/^[A-Za-z0-9_-]{1,60}$/, 'letters, digits, "-" and "_" only');
const worldPoint = z.strictObject(xyz);
const newFilter = z
  .strictObject({ topology: filter.topology, frequencyHz: filterHz.optional() })
  .refine((f) => f.topology === 'off' || f.frequencyHz !== undefined, {
    path: ['frequencyHz'],
    message: 'needed, unless topology is "off"',
  });

const speakerSpec = z
  .strictObject({
    id,
    name: text,
    manufacturer: text.optional(),
    category: z.enum(['point-source', 'subwoofer']),
    description: z.string().max(1000).optional(),
    horizontalDispersionDeg: number.min(15).max(180).optional(),
    verticalDispersionDeg: number.min(10).max(180).optional(),
    asymmetricVerticalDeg: z.strictObject({ upDeg: number, downDeg: number }).optional(),
    low3dBHz: number.min(18).max(500),
    high3dBHz: number.min(48).max(24000),
    maxContinuousSpl1mDb: number.min(60).max(170),
    sensitivity1W1mDbSpl: number.min(60).max(125).optional(),
    lfPattern: z.enum(['omni', 'cardioid']).optional(),
    dimensionsMeters: z
      .strictObject({
        width: number.min(0.02).max(5),
        height: number.min(0.02).max(5),
        depth: number.min(0.02).max(5),
      })
      .optional(),
    hornControlHz: number.min(100).max(10000).optional(),
    waveguideHeightM: number
      .min(0.05)
      .max(1)
      .optional()
      .describe(
        'Only for a box of a line array: height in metres of its flat, vertical source of treble, 0.05 to 1: 25 cm is 0.25',
      ),
    maxSplayDeg: number.min(0).max(MAX_SPLAY_DEG).optional().describe('Between two such boxes'),
  })
  .describe('Loudspeaker built from its data sheet');

const newSet = z.strictObject({ id: id.optional(), ...objectSet });

const sizeCm = z.number().min(5).max(300);

/** What a response curve cannot say about its box. Nothing is required: gaps are filled and reported. */
const curveFacts = z
  .strictObject({
    category: z.enum(['point-source', 'subwoofer']),
    origin: z.enum(['measured', 'simulated', 'datasheet']),
    place: z
      .enum(['floor', 'free'])
      .describe(
        'Where the box stood: "floor" (half space, "Ang 2.0 x Pi" of Hornresp) or free in the air. The application adds the floor of the venue itself',
      ),
    lowHz: z.number().min(10).max(20000),
    highHz: z.number().min(10).max(20000),
    sizeCm: z.strictObject({ width: sizeCm, height: sizeCm, depth: sizeCm }),
    horizontalDeg: z.number().min(10).max(180),
    verticalDeg: z.number().min(10).max(180),
    maxLevel: z.union([
      z.strictObject({
        db: z.number().min(80).max(160).describe('Continuous level at 1 m of the data sheet'),
        isPeak: z.boolean().optional().describe('The figure is a peak level'),
      }),
      z.strictObject({
        watts: z.number().min(1).max(20000).describe('Continuous power of all drivers together'),
        ohms: z.number().min(0.5).max(64),
      }),
    ]),
  })
  .partial();

/** Answers about the box of a response curve. */
export type CurveFactsInput = z.infer<typeof curveFacts>;

/** Objects that `edit_project` can add. */
export const additionsSchema = z
  .strictObject({
    speakers: z
      .array(
        z.union([
          z.strictObject({
            file: text.describe(
              '.wss-speaker.json, .gll, .clf, .tab, .frd, .csv or .txt; also a recipe (wss-recipe-v1, .json: a bass box, or a top with several ways) or a design record of Hornresp (.txt), from which the box is calculated',
            ),
            id: id.optional(),
            name: text.optional(),
            curve: curveFacts
              .optional()
              .describe('For .frd, .csv and .txt: what is known of the box. Leave out what is not'),
          }),
          z.strictObject({ spec: speakerSpec }),
        ]),
      )
      .optional()
      .describe('Loudspeakers to store in the project file; an ID already stored is replaced'),
    groups: z
      .array(
        z.strictObject({
          id,
          name: text.optional(),
          color: color.optional(),
          dsp: z
            .strictObject({
              ...dsp,
              highPass: newFilter,
              lowPass: newFilter,
              eqBands: z.array(
                z.strictObject({
                  ...eqBand,
                  id: eqBand.id.optional(),
                  enabled: eqBand.enabled.optional(),
                  gainDb: eqBand.gainDb.optional(),
                  q: eqBand.q.optional(),
                }),
              ),
            })
            .partial()
            .optional(),
        }),
      )
      .optional()
      .describe('Processor outputs: gain, delay, polarity and filters shared by sources'),
    sources: z
      .array(
        z.strictObject({
          id,
          speakerId: text.describe('From list_speakers'),
          position: worldPoint,
          dspGroupId: text.optional().describe('May be left out when there is one group'),
          name: text.optional(),
          orientation: z
            .strictObject(orientation)
            .partial()
            .optional()
            .describe('tiltDeg < 0 aims down; azimuthDeg < 0 turns towards -y'),
          mirrorLeftRight: z
            .boolean()
            .optional()
            .describe('true: also a twin at -y with the opposite azimuth (false when absent)'),
          trimGainDb: gainDb.optional(),
          trimDelayMs: delayMs.optional(),
          invertPolarity: z.boolean().optional(),
          muted: z.boolean().optional(),
        }),
      )
      .optional()
      .describe('Loudspeakers placed in the venue'),
    subArrays: z
      .array(
        z.strictObject({
          id,
          speakerId: text,
          mode: subArray.mode.describe(
            'broadside: a line across; cardioid-csa: threes when boxCount is a multiple of 3, ' +
              'otherwise pairs, each with one box turned backwards; end-fire: a line along +x; ' +
              'delay-arc: a line across with delays. describe_project lists every box',
          ),
          boxCount: subArray.boxCount.describe('In one layer'),
          boxesPerColumn: subArray.boxesPerColumn
            .optional()
            .describe('Layers on top of each other (1)'),
          rowPlacement: subArray.rowPlacement
            .optional()
            .describe(
              'left or right: the row goes to that side of origin, seen from behind (centered)',
            ),
          origin: worldPoint.describe(
            'Centre of the lowest box: middle of the row, or its first place when one-sided or end-fire',
          ),
          dspGroupId: text.optional(),
          name: text.optional(),
          azimuthDeg: number.optional(),
          spacingM: subArray.spacingM.optional().describe('Between centres (1.4)'),
          arrayWidthM: subArray.arrayWidthM
            .optional()
            .describe('Between the centres of both ends; replaces spacingM'),
          cardioidDepthOffsetM: subArray.cardioidDepthOffsetM
            .optional()
            .describe('Between the front and the back boxes of cardioid-csa (0.85)'),
          tuningFrequencyHz: subArray.tuningFrequencyHz
            .optional()
            .describe('The app proposes a spacing from it; no effect on the levels (63)'),
          arcAngleDeg: subArray.arcAngleDeg.optional().describe('Coverage of delay-arc (75)'),
          muted: z.boolean().optional(),
        }),
      )
      .optional()
      .describe('Groups of identical subwoofers'),
    lineArrays: z
      .array(
        z.strictObject({
          id,
          boxes: z
            .array(
              z.strictObject({
                ...lineArrayBox,
                splayDeg: lineArrayBox.splayDeg
                  .optional()
                  .describe('Angle to the box above, which it opens downwards (0)'),
              }),
            )
            .min(1)
            .max(MAX_LINE_ARRAY_BOXES)
            .describe('From top to bottom; the angle of the first one has no effect'),
          position: worldPoint.describe(
            'Middle of the front top edge of the top box (flown), or of the front bottom edge of the lowest (stacked)',
          ),
          setup: lineArray.setup.optional().describe('flown when absent'),
          tiltDeg: lineArray.tiltDeg
            .optional()
            .describe('Of the top box (flown) or the lowest (stacked); < 0 aims down (0)'),
          azimuthDeg: number.optional(),
          dspGroupId: text.optional(),
          name: text.optional(),
          mirrorLeftRight: z.boolean().optional().describe('true: also a twin at -y (false)'),
          trimGainDb: gainDb.optional(),
          trimDelayMs: delayMs.optional(),
          invertPolarity: z.boolean().optional(),
          muted: z.boolean().optional(),
        }),
      )
      .optional()
      .describe('Line arrays, of loudspeakers with a waveguide height'),
    zones: z
      .array(
        z
          .strictObject({
            id,
            xStart: meters.describe('With yCenter, the middle of the front edge'),
            xEnd: meters.describe('xStart plus the depth, also when the zone is turned'),
            widthStart: surface.widthStart
              .optional()
              .describe('Full width at the front; needed unless the shape is sector or ring'),
            widthEnd: surface.widthEnd.optional(),
            yCenter: meters.optional(),
            zStart: meters.optional().describe('Height of the floor at the front (0)'),
            zEnd: meters.optional(),
            earHeightM: surface.earHeightM.optional(),
            role: surface.role.optional().describe('audience (when absent) or stage'),
            name: text.optional(),
            enabled: z.boolean().optional(),
            orientationDeg: zoneShape.orientationDeg
              .optional()
              .describe(
                'Direction of the depth from above, like an azimuth; turns around the front (0)',
              ),
            shape: zoneShape.shape
              .optional()
              .describe(
                'sector: xStart, yCenter is its corner; ring: the middle of its inner arc (trapezoid)',
              ),
            straightSide: zoneShape.straightSide
              .optional()
              .describe('Side of a right-trapezoid at right angles to the front (left)'),
            sweepDeg: zoneShape.sweepDeg.optional().describe('Of a sector or a ring (90)'),
            innerRadiusM: zoneShape.innerRadiusM.optional().describe('Of a ring (5)'),
            breaks: zoneShape.breaks
              .optional()
              .describe(
                'Floor between front and back: d from the front, height z; two at one d are a step',
              ),
          })
          .refine((zone) => zone.widthStart !== undefined || isArc(zone.shape), {
            path: ['widthStart'],
            message: 'is needed for this shape',
          }),
      )
      .optional()
      .describe('Areas where the level is judged'),
    mics: z
      .array(
        z.strictObject({
          id,
          position: z.strictObject({ ...xyz, z: meters.optional() }),
          name: text.optional(),
          color: color.optional(),
          enabled: z.boolean().optional(),
        }),
      )
      .optional()
      .describe('Measuring points; without z, at ear height'),
    sourceSets: z
      .array(newSet)
      .optional()
      .describe(
        'Named parts of the system, to listen to alone: IDs of loudspeakers, sub arrays and line arrays',
      ),
    areaSets: z.array(newSet).optional().describe('Named choices of audience zones, by ID'),
  })
  .describe('New objects. "id" is a short name you choose, used everywhere else, e.g. "tops"');

/** Objects to add, already checked. */
export type Additions = z.output<typeof additionsSchema>;

/** A new set, whose ID can be left out. */
export type NewSet = Omit<ObjectSet, 'id'> & { readonly id?: string };

type New<K extends 'groups' | 'sources' | 'subArrays' | 'lineArrays' | 'zones' | 'mics'> =
  NonNullable<Additions[K]>[number];

/** Completes a new processor output. */
export function completeGroup(input: New<'groups'>, index: number): ProjectScene['dspGroups'][0] {
  const { highPass, lowPass, eqBands, ...rest } = input.dsp ?? {};
  return {
    id: input.id,
    name: input.name ?? input.id,
    color: input.color ?? GROUP_PALETTE[index % GROUP_PALETTE.length],
    dsp: {
      ...DEFAULT_SOURCE_DSP_CONFIG,
      ...rest,
      highPass: { ...DEFAULT_SOURCE_DSP_CONFIG.highPass, ...highPass },
      lowPass: { ...DEFAULT_SOURCE_DSP_CONFIG.lowPass, ...lowPass },
      eqBands: completeEqBands(eqBands ?? []) as ProjectScene['dspGroups'][0]['dsp']['eqBands'],
    },
  };
}

/** Fills in what a list of equaliser bands leaves out. Items that are not objects stay as they are. */
export function completeEqBands(bands: readonly unknown[]): unknown[] {
  return bands.map((band, i) =>
    typeof band === 'object' && band !== null && !Array.isArray(band)
      ? { id: `eq-${i + 1}`, enabled: true, gainDb: 0, q: 1, ...band }
      : band,
  );
}

/** Completes a new loudspeaker position: straight ahead, no twin. */
export function completeSource(
  input: New<'sources'>,
  dspGroupId: string,
): ProjectScene['pointSources'][0] {
  return {
    name: input.id,
    mirrorLeftRight: false,
    trimGainDb: 0,
    trimDelayMs: 0,
    invertPolarity: false,
    muted: false,
    ...input,
    dspGroupId,
    orientation: { azimuthDeg: 0, tiltDeg: 0, rollDeg: 0, ...input.orientation },
  };
}

/** Completes a new sub array with the values the app starts with. */
export function completeSubArray(
  input: New<'subArrays'>,
  dspGroupId: string,
): ProjectScene['subArrays'][0] {
  return {
    name: input.id,
    azimuthDeg: 0,
    spacingM: 1.4,
    cardioidDepthOffsetM: 0.85,
    tuningFrequencyHz: 63,
    arcAngleDeg: 75,
    boxesPerColumn: 1,
    muted: false,
    ...input,
    dspGroupId,
  };
}

/** Fills in the angles that a list of boxes leaves out. Items that are not objects stay as they are. */
export function completeBoxes(boxes: readonly unknown[]): unknown[] {
  return boxes.map((box) =>
    typeof box === 'object' && box !== null && !Array.isArray(box) ? { splayDeg: 0, ...box } : box,
  );
}

/** Completes a new line array: flown, straight ahead, no twin. */
export function completeLineArray(input: New<'lineArrays'>, dspGroupId: string): LineArrayInstance {
  return {
    name: input.id,
    setup: 'flown',
    azimuthDeg: 0,
    tiltDeg: 0,
    mirrorLeftRight: false,
    trimGainDb: 0,
    trimDelayMs: 0,
    invertPolarity: false,
    muted: false,
    ...input,
    dspGroupId,
    boxes: completeBoxes(input.boxes) as LineArrayInstance['boxes'],
  };
}

/** Completes a new zone: flat, centred, as wide at the end as at the start. */
export function completeZone(
  input: New<'zones'>,
  defaultEarHeightM: number,
): ProjectScene['surfaces'][0] {
  const { shape, orientationDeg, breaks, ...rest } = input;
  // An arc has no width; a trapezoid made of it later has the size of its depth
  const widthStart = input.widthStart ?? input.xEnd - input.xStart;
  return {
    name: input.id,
    role: 'audience',
    enabled: true,
    yCenter: 0,
    widthEnd: widthStart,
    zStart: 0,
    zEnd: input.zStart ?? 0,
    earHeightM: defaultEarHeightM,
    ...rest,
    widthStart,
    // As in the app, a default leaves no field
    ...(shape !== undefined && shape !== 'trapezoid' && { shape }),
    ...(orientationDeg && { orientationDeg }),
    ...(breaks?.length && { breaks }),
  };
}

/** Completes a new microphone, at ear height when its height is left out. */
export function completeMic(
  input: New<'mics'>,
  index: number,
  earHeightAt: (x: number, y: number) => number,
): ProjectScene['virtualMics'][0] {
  const { x, y, z } = input.position;
  return {
    name: input.id,
    color: GROUP_PALETTE[index % GROUP_PALETTE.length],
    enabled: true,
    ...input,
    position: { x, y, z: z ?? earHeightAt(x, y) },
  };
}
