// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Reference tests of `docs/parity/features/F05-sub-array-parity.md`, written from the spec alone.
 * Covers AC1 to AC7 and the unit part of AC9. AC8 and the rest of AC9 are in
 * `tests/e2e/parity-F05.spec.ts`, AC10 is in `F05-sub-array-speed.test.ts`.
 *
 * Expected values never come from the code under test. They are:
 *   - the table of the spec, copied as numbers;
 *   - `referenceBoxes`, the closed forms of the spec, checked against that table before use;
 *   - for arrays without the new fields, values frozen from upstream (see AC1).
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { computeSpeedOfSoundMpS } from 'stagebus/acoustics';
import { validateWssProjectV1 } from 'stagebus/contracts';
import { describe, expect, it } from 'vitest';
import { getBuiltinSpeakerMap } from '../../src/library/builtin-speakers.js';
import { DEMO_VENUE_PRESETS } from '../../src/library/demo-presets.js';
import type { CabinetDimensionsMeters } from '../../src/library/speaker-schema.js';
import { DEFAULT_COLORMAP_CONFIG, ProjectStore } from '../../src/model/project-store.js';
import type {
  PointSourceInstance,
  ProjectScene,
  SubArrayInstance,
  SubArrayMode,
} from '../../src/model/project-types.js';
import {
  deserializeProjectBundle,
  serializeProjectBundle,
} from '../../src/model/session-storage.js';
// As a whole: a function that does not exist yet fails its own tests, not the loading of the file.
import * as designer from '../../src/physics/sub-array-designer.js';
import type { GeneratedSubCabinet } from '../../src/physics/sub-array-designer.js';
import { evaluatePlanGrid, evaluateSectionGrid } from '../../src/physics/summation-solver.js';
import { drawSubArrays } from '../../src/viewport/cad-entity-painter.js';

const MODES: readonly SubArrayMode[] = ['broadside', 'delay-arc', 'end-fire', 'cardioid-csa'];
/** Sizes of the built-in 18-inch and double 18-inch subs. */
const SUB_18: CabinetDimensionsMeters = { width: 0.56, height: 0.69, depth: 0.7 };
const SUB_218: CabinetDimensionsMeters = { width: 1.18, height: 0.58, depth: 0.78 };
/** Speed of sound of the table of the spec, in m/s. */
const C = 343.2;
const RAD = Math.PI / 180;

/** Accepted errors of AC2: 0.1 mm and 0.1 µs. The table is rounded to half of that. */
const PLACE_TOLERANCE_M = 1e-4;
const DELAY_TOLERANCE_MS = 1e-4;

/** One 18-inch sub on the ground, `boxesPerColumn` present: the setting of the table. */
function subs(patch: Partial<SubArrayInstance>): SubArrayInstance {
  return {
    id: 'sa',
    name: 'Subs',
    speakerId: 'builtin-sub-18-reflex',
    dspGroupId: 'grp-subs',
    mode: 'broadside',
    boxCount: 1,
    boxesPerColumn: 1,
    origin: { x: 0, y: 0, z: 0.345 },
    azimuthDeg: 0,
    spacingM: 1.5,
    cardioidDepthOffsetM: 0.85,
    tuningFrequencyHz: 63,
    arcAngleDeg: 60,
    muted: false,
    ...patch,
  };
}

// --- The table of the spec -----------------------------------------------------------------------

/** What one box has to be. */
interface Box {
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly azimuthDeg: number;
  readonly delayMs: number;
  readonly gainDb: number;
  readonly inverted: boolean;
}

/** A box that faces the audience, without delay or gain, unless stated. */
function at(label: string, x: number, y: number, z: number, rest: Partial<Box> = {}): Box {
  return { label, x, y, z, azimuthDeg: 0, delayMs: 0, gainDb: 0, inverted: false, ...rest };
}

const REAR = { azimuthDeg: 180, delayMs: 2.4767, inverted: true } as const;
const REAR_OF_PAIR = { ...REAR, gainDb: -1 } as const;

const TABLE: readonly (readonly [name: string, array: SubArrayInstance, boxes: readonly Box[]])[] =
  [
    [
      'broadside 3 × 2',
      subs({ boxCount: 3, boxesPerColumn: 2 }),
      [
        at('#1 · L1', 0, -1.5, 0.345),
        at('#1 · L2', 0, -1.5, 1.035),
        at('#2 · L1', 0, 0, 0.345),
        at('#2 · L2', 0, 0, 1.035),
        at('#3 · L1', 0, 1.5, 0.345),
        at('#3 · L2', 0, 1.5, 1.035),
      ],
    ],
    [
      'broadside 3 × 1 to the left, towards 30°',
      subs({
        boxCount: 3,
        spacingM: 1.2,
        rowPlacement: 'left',
        azimuthDeg: 30,
        origin: { x: 1, y: 2, z: 0.345 },
      }),
      [
        at('#1', 1, 2, 0.345, { azimuthDeg: 30 }),
        at('#2', 0.4, 3.0392, 0.345, { azimuthDeg: 30 }),
        at('#3', -0.2, 4.0785, 0.345, { azimuthDeg: 30 }),
      ],
    ],
    [
      'delay arc of 60°, 4 × 1 to the left',
      subs({ mode: 'delay-arc', boxCount: 4, rowPlacement: 'left' }),
      [
        at('#1', 0, 0, 0.345),
        at('#2', 0, 1.5, 0.345, { delayMs: 0.3617 }),
        at('#3', 0, 3, 0.345, { delayMs: 1.4185 }),
        at('#4', 0, 4.5, 0.345, { delayMs: 3.0953 }),
      ],
    ],
    [
      'cardioid 4 × 2',
      subs({ mode: 'cardioid-csa', boxCount: 4, boxesPerColumn: 2, spacingM: 1.4 }),
      [
        at('P1-Front · L1', 0.425, -0.7, 0.345),
        at('P1-Front · L2', 0.425, -0.7, 1.035),
        at('P1-Rear · L1', -0.425, -0.7, 0.345, REAR_OF_PAIR),
        at('P1-Rear · L2', -0.425, -0.7, 1.035, REAR_OF_PAIR),
        at('P2-Front · L1', 0.425, 0.7, 0.345),
        at('P2-Front · L2', 0.425, 0.7, 1.035),
        at('P2-Rear · L1', -0.425, 0.7, 0.345, REAR_OF_PAIR),
        at('P2-Rear · L2', -0.425, 0.7, 1.035, REAR_OF_PAIR),
      ],
    ],
    [
      // Three per layer is a stack of three with one layer only: here, a pair and a single column.
      'cardioid 3 × 2',
      subs({ mode: 'cardioid-csa', boxCount: 3, boxesPerColumn: 2, spacingM: 1.4 }),
      [
        at('P1-Front · L1', 0.425, -0.7, 0.345),
        at('P1-Front · L2', 0.425, -0.7, 1.035),
        at('P1-Rear · L1', -0.425, -0.7, 0.345, REAR_OF_PAIR),
        at('P1-Rear · L2', -0.425, -0.7, 1.035, REAR_OF_PAIR),
        at('#3 · L1', 0, 0.7, 0.345),
        at('#3 · L2', 0, 0.7, 1.035),
      ],
    ],
    [
      'cardioid 3 × 1, a stack of three',
      subs({ mode: 'cardioid-csa', boxCount: 3 }),
      [
        at('S1-Rear', -0.425, 0, 0.345, REAR),
        at('S1-Front1', 0.425, 0, 1.035, { gainDb: -4.5 }),
        at('S1-Front2', 0.425, 0, 1.725, { gainDb: -4.5 }),
      ],
    ],
    [
      'the same in an old project: steps of 0.60 m',
      subs({ mode: 'cardioid-csa', boxCount: 3, boxesPerColumn: undefined }),
      [
        at('S1-Rear', -0.425, 0, 0.345, REAR),
        at('S1-Front1', 0.425, 0, 0.945, { gainDb: -4.5 }),
        at('S1-Front2', 0.425, 0, 1.545, { gainDb: -4.5 }),
      ],
    ],
    [
      'end-fire 4 × 1',
      subs({ mode: 'end-fire', boxCount: 4, spacingM: 1.36 }),
      [
        at('EF#1', 0, 0, 0.345),
        at('EF#2', 1.36, 0, 0.345, { delayMs: 3.9627 }),
        at('EF#3', 2.72, 0, 0.345, { delayMs: 7.9254 }),
        at('EF#4', 4.08, 0, 0.345, { delayMs: 11.8881 }),
      ],
    ],
    [
      'broadside 6 × 1, 8 m wide',
      subs({ boxCount: 6, arrayWidthM: 8 }),
      [-4, -2.4, -0.8, 0.8, 2.4, 4].map((y, i) => at(`#${i + 1}`, 0, y, 0.345)),
    ],
    [
      'broadside 5 × 1, 8 m wide',
      subs({ boxCount: 5, arrayWidthM: 8 }),
      [-4, -2, 0, 2, 4].map((y, i) => at(`#${i + 1}`, 0, y, 0.345)),
    ],
    [
      'broadside 8 × 1, 1 m wide: spacing held at 0.3 m',
      subs({ boxCount: 8, arrayWidthM: 1 }),
      [-1.05, -0.75, -0.45, -0.15, 0.15, 0.45, 0.75, 1.05].map((y, i) =>
        at(`#${i + 1}`, 0, y, 0.345),
      ),
    ],
  ];

// --- Reference method ----------------------------------------------------------------------------

/** A box before the array is turned towards its direction. */
interface LocalBox {
  readonly label: string;
  readonly forward: number;
  readonly left: number;
  readonly z: number;
  readonly rear: boolean;
  readonly delayMs: number;
  readonly gainDb: number;
}

/** "Behaviour" and "Reference method" of the spec, column by column, for any number of places. */
function referenceBoxes(sa: SubArrayInstance, c: number, box: CabinetDimensionsMeters): LocalBox[] {
  const { mode, boxCount: n, boxesPerColumn: layers = 1, arrayWidthM = 0 } = sa;
  const stacksOfThree = mode === 'cardioid-csa' && layers === 1 && n % 3 === 0;
  const places = mode !== 'cardioid-csa' ? n : stacksOfThree ? n / 3 : Math.ceil(n / 2);
  const wanted = places > 1 && arrayWidthM > 0 ? arrayWidthM / (places - 1) : sa.spacingM;
  const spacing = Math.max(0.3, wanted);
  const width = (places - 1) * spacing;
  const side = sa.rowPlacement === 'left' ? 1 : sa.rowPlacement === 'right' ? -1 : 0;
  const radius = (side === 0 ? width / 2 : width) / Math.sin((sa.arcAngleDeg / 2) * RAD);
  const half = sa.cardioidDepthOffsetM / 2;
  const behind = { forward: -half, rear: true, delayMs: (2000 * half) / c };
  const step = sa.boxesPerColumn === undefined ? 0.6 : box.height;

  type Column = Partial<LocalBox> & { readonly label: string; readonly raised?: number };
  const columnsAt = (place: number): Column[] => {
    const left = side === 0 ? place * spacing - width / 2 : side * place * spacing;
    const i = place + 1;
    if (mode === 'broadside') return [{ label: `#${i}`, left }];
    if (mode === 'delay-arc') {
      const longer = Math.hypot(radius, left) - radius;
      return [{ label: `#${i}`, left, delayMs: (1000 * longer) / c }];
    }
    if (mode === 'end-fire') {
      const forward = place * spacing;
      return [{ label: `EF#${i}`, forward, delayMs: (1000 * forward) / c }];
    }
    if (stacksOfThree) {
      return [
        { label: `S${i}-Rear`, left, ...behind },
        { label: `S${i}-Front1`, left, forward: half, gainDb: -4.5, raised: step },
        { label: `S${i}-Front2`, left, forward: half, gainDb: -4.5, raised: 2 * step },
      ];
    }
    if (2 * i > n) return [{ label: `#${n}`, left }];
    return [
      { label: `P${i}-Front`, left, forward: half },
      { label: `P${i}-Rear`, left, ...behind, gainDb: -1 },
    ];
  };

  return Array.from({ length: places }, (_, place) => columnsAt(place))
    .flat()
    .flatMap(({ raised = 0, ...column }) =>
      Array.from({ length: layers }, (_, layer) => ({
        forward: 0,
        left: 0,
        rear: false,
        delayMs: 0,
        gainDb: 0,
        ...column,
        label: layers > 1 ? `${column.label} · L${layer + 1}` : column.label,
        z: sa.origin.z + raised + layer * box.height,
      })),
    );
}

/** The same boxes in the venue. */
function turned(sa: SubArrayInstance, boxes: readonly LocalBox[]): Box[] {
  const cos = Math.cos(sa.azimuthDeg * RAD);
  const sin = Math.sin(sa.azimuthDeg * RAD);
  return boxes.map(({ label, forward, left, z, rear, delayMs, gainDb }) => ({
    label,
    x: sa.origin.x + forward * cos - left * sin,
    y: sa.origin.y + forward * sin + left * cos,
    z,
    azimuthDeg: sa.azimuthDeg + (rear ? 180 : 0),
    delayMs,
    gainDb,
    inverted: rear,
  }));
}

/** The boxes of the application in the same terms. What all boxes share is checked on the way. */
function boxesOf(sa: SubArrayInstance, c: number, box: CabinetDimensionsMeters): Box[] {
  return designer.expandSubwooferArray(sa, c, box).map((cab: GeneratedSubCabinet, i: number) => {
    const { id, label, speakerId, dspGroupId, muted, position, orientation } = cab;
    expect([id, speakerId, dspGroupId, muted, orientation.tiltDeg, orientation.rollDeg]).toEqual([
      `${sa.id}:sub-${i + 1}`,
      sa.speakerId,
      sa.dspGroupId,
      sa.muted,
      0,
      0,
    ]);
    return {
      label: label.startsWith(`${sa.name} `) ? label.slice(sa.name.length + 1) : `? ${label}`,
      ...position,
      azimuthDeg: orientation.azimuthDeg,
      delayMs: cab.trimDelayMs,
      gainDb: cab.trimGainDb,
      inverted: cab.invertPolarity,
    };
  });
}

/** What differs, in words. Empty when the boxes are the same, in the same order. */
function differences(actual: readonly Box[], expected: readonly Box[]): string[] {
  const out: string[] = [];
  if (actual.length !== expected.length) {
    out.push(`${actual.length} boxes, not ${expected.length}`);
  }
  expected.slice(0, actual.length).forEach((want, i) => {
    const got = actual[i];
    const check = (what: string, same: boolean, value: unknown, wanted: unknown): void => {
      if (!same) out.push(`box ${i + 1}, ${what}: ${String(value)}, not ${String(wanted)}`);
    };
    check('label', got.label === want.label, got.label, want.label);
    for (const axis of ['x', 'y', 'z'] as const) {
      const same = Math.abs(got[axis] - want[axis]) <= PLACE_TOLERANCE_M;
      check(axis, same, got[axis], want[axis]);
    }
    const turn = Math.cos((got.azimuthDeg - want.azimuthDeg) * RAD);
    check('direction', turn > 1 - 1e-12, got.azimuthDeg, want.azimuthDeg);
    const sameDelay = Math.abs(got.delayMs - want.delayMs) <= DELAY_TOLERANCE_MS;
    check('delay', sameDelay, got.delayMs, want.delayMs);
    check('gain', Math.abs(got.gainDb - want.gainDb) <= 1e-9, got.gainDb, want.gainDb);
    check('polarity', got.inverted === want.inverted, got.inverted, want.inverted);
  });
  return out;
}

/** Small seeded generator (mulberry32), so that a failure can be reproduced. */
function randomSource(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Level in dB of equal sources in a row, seen at an angle from the front; 0 dB: all in phase. */
function patternDb(
  row: readonly Pick<LocalBox, 'left' | 'delayMs'>[],
  frequencyHz: number,
  angleDeg: number,
): number {
  let re = 0;
  let im = 0;
  for (const { left, delayMs } of row) {
    const seconds = (left * Math.sin(angleDeg * RAD)) / C - delayMs / 1000;
    re += Math.cos(2 * Math.PI * frequencyHz * seconds);
    im += Math.sin(2 * Math.PI * frequencyHz * seconds);
  }
  return 20 * Math.log10(Math.hypot(re, im) / row.length);
}

function largestGap(a: ArrayLike<number>, b: ArrayLike<number>): number {
  expect(a.length).toBe(b.length);
  let worst = 0;
  for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
  return worst;
}

const near = (value: number): unknown => expect.closeTo(value, 6);

// --- Tests ---------------------------------------------------------------------------------------

describe('F05 references, checked before use', () => {
  it.each(TABLE)('the closed forms give the table: %s', (_name, array, boxes) => {
    expect(differences(turned(array, referenceBoxes(array, C, SUB_18)), boxes)).toEqual([]);
  });

  it('the pattern formula gives the known cases of two sources', () => {
    const pair = [
      { left: 0, delayMs: 0 },
      { left: 1, delayMs: 0 },
    ];
    expect(patternDb(pair, 100, 0)).toBeCloseTo(0, 9);
    // A quarter of a wavelength apart, seen from the side: 3 dB down. Half of one: silence.
    expect(patternDb(pair, C / 4, 90)).toBeCloseTo(-3.0103, 4);
    expect(patternDb(pair, C / 2, 90)).toBeLessThan(-200);
    // Delayed by their distance, they add up to the side and cancel nothing there.
    expect(patternDb([pair[0], { left: 1, delayMs: 1000 / C }], C / 2, 90)).toBeCloseTo(0, 9);
  });
});

/**
 * `F05-legacy-sub-arrays.json` was written once, before the feature, from the source of the upstream
 * commit it names: four modes, 1 to 24 boxes, three directions, each with its own origin, spacing,
 * depth, arc and speed of sound (the third one below all lower limits). It keeps a digest per case,
 * made by `digestOf`, and six cases in clear. Never write it again to make a test pass.
 */
describe('F05 AC1: an array without the new fields is the one of today', () => {
  interface Frozen {
    readonly directions: readonly {
      readonly speedOfSoundMpS: number | null;
      readonly array: Omit<SubArrayInstance, 'mode' | 'boxCount'>;
    }[];
    readonly digests: Readonly<Record<SubArrayMode, readonly (readonly string[])[]>>;
    readonly inClear: readonly {
      readonly mode: SubArrayMode;
      readonly direction: number;
      readonly boxCount: number;
      readonly cabinets: readonly unknown[];
    }[];
  }
  const frozen = JSON.parse(
    fs.readFileSync(
      path.join(import.meta.dirname, 'fixtures', 'F05-legacy-sub-arrays.json'),
      'utf8',
    ),
  ) as Frozen;

  /** To the nanometre and the picosecond: only the last bits of a sum may differ. */
  const round = (value: number): number => Number(value.toFixed(9)) + 0;
  const rowsOf = (cabinets: readonly GeneratedSubCabinet[]): unknown[] =>
    cabinets.map((cab) => [
      cab.id,
      cab.label,
      cab.speakerId,
      cab.dspGroupId,
      ...[cab.position.x, cab.position.y, cab.position.z, cab.orientation.azimuthDeg].map(round),
      cab.orientation.tiltDeg,
      cab.orientation.rollDeg,
      cab.trimGainDb,
      round(cab.trimDelayMs),
      cab.invertPolarity,
      cab.muted,
    ]);
  const digestOf = (rows: unknown[]): string =>
    createHash('sha256').update(JSON.stringify(rows)).digest('hex').slice(0, 12);

  it.each([
    ['without the size of the box', undefined, {}],
    ['with the size of the box', SUB_218, {}],
    [
      'with the new fields undefined',
      SUB_18,
      { boxesPerColumn: undefined, rowPlacement: undefined, arrayWidthM: undefined },
    ],
  ])('%s', (_name, box, fields) => {
    const rows = (mode: SubArrayMode, direction: number, boxCount: number): unknown[] => {
      const { array, speedOfSoundMpS } = frozen.directions[direction];
      const sa: SubArrayInstance = { ...array, mode, boxCount, ...fields };
      return rowsOf(designer.expandSubwooferArray(sa, speedOfSoundMpS ?? undefined, box));
    };
    for (const { mode, direction, boxCount, cabinets } of frozen.inClear) {
      expect(rows(mode, direction, boxCount)).toEqual(cabinets);
    }
    const changed = MODES.flatMap((mode) =>
      frozen.digests[mode].flatMap((digests, direction) =>
        digests
          .map((digest, i) => [digest, i + 1] as const)
          .filter(([digest, boxCount]) => digestOf(rows(mode, direction, boxCount)) !== digest)
          .map(([, boxCount]) => `${mode}, ${boxCount} boxes, direction ${direction}`),
      ),
    );
    expect(changed).toEqual([]);
  });
});

describe('F05 AC2: boxes of an array', () => {
  it.each(TABLE)('table of the spec: %s', (_name, array, boxes) => {
    expect(differences(boxesOf(array, C, SUB_18), boxes)).toEqual([]);
  });

  it('300 arrays drawn at random follow the closed forms', () => {
    const random = randomSource(5);
    const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)];
    const problems: string[] = [];
    for (let round = 0; round < 300; round++) {
      const sa = subs({
        mode: pick(MODES),
        boxCount: 1 + Math.floor(24 * random()),
        boxesPerColumn: pick([undefined, 1, 1, 2, 3, 4, 5, 6]),
        rowPlacement: pick([undefined, 'centered', 'left', 'right'] as const),
        arrayWidthM: pick([undefined, undefined, 1 + 20 * random()]),
        origin: { x: 20 * random() - 10, y: 20 * random() - 10, z: 2 * random() },
        azimuthDeg: 360 * random() - 180,
        spacingM: 0.3 + 2 * random(),
        cardioidDepthOffsetM: 0.3 + random(),
        arcAngleDeg: 10 + 130 * random(),
        muted: random() < 0.2,
      });
      const c = 320 + 40 * random();
      const box = pick([SUB_18, SUB_218]);
      const found = differences(boxesOf(sa, c, box), turned(sa, referenceBoxes(sa, c, box)));
      if (found.length > 0) problems.push(`${found[0]} in ${JSON.stringify(sa)}`);
    }
    expect(problems.slice(0, 3)).toEqual([]);
  });

  it('reads layers and row as the data model says, and knows its layout', () => {
    const layoutOf = (patch: Partial<SubArrayInstance>, box?: CabinetDimensionsMeters) =>
      designer.resolveSubArrayLayout(subs(patch), box);

    expect(designer.MAX_BOXES_PER_COLUMN).toBe(6);
    const readings: readonly (readonly [number | undefined, number])[] = [
      [undefined, 1],
      [2.4, 2],
      [2.6, 3],
      [0, 1],
      [-3, 1],
      [6, 6],
      [7, 6],
      [Number.NaN, 1],
      [Number.POSITIVE_INFINITY, 1],
    ];
    for (const [boxesPerColumn, layers] of readings) {
      expect(layoutOf({ boxCount: 4, boxesPerColumn }), `${boxesPerColumn}`).toMatchObject({
        boxesPerColumn: layers,
        totalBoxes: 4 * layers,
      });
    }
    expect(layoutOf({ boxCount: 4 }).rowPlacement).toBe('centered');
    expect(layoutOf({ boxCount: 4, rowPlacement: 'right' }).rowPlacement).toBe('right');
    expect(layoutOf({ boxCount: 4, rowPlacement: 'behind' as 'left' }).rowPlacement).toBe(
      'centered',
    );

    const cardioid = { mode: 'cardioid-csa', spacingM: 1.4 } as const;
    expect(layoutOf({ ...cardioid, boxCount: 4, boxesPerColumn: 2 }, SUB_18)).toMatchObject({
      places: 2,
      spacingM: near(1.4),
      widthM: near(1.4),
      layerHeightM: near(0.69),
      totalBoxes: 8,
    });
    // Six boxes in one layer are two stacks of three; the height step is what "absent" keeps.
    for (const [boxesPerColumn, layerHeightM] of [
      [undefined, 0.6],
      [1, 0.58],
      [Number.NaN, 0.58],
    ] as const) {
      expect(layoutOf({ ...cardioid, boxCount: 6, boxesPerColumn }, SUB_218)).toMatchObject({
        places: 2,
        layerHeightM: near(layerHeightM),
        totalBoxes: 6,
      });
    }

    // An unknown loudspeaker.
    expect(designer.SUB_ARRAY_FALLBACK_BOX).toEqual({ width: 0.6, height: 0.65, depth: 0.7 });
    expect(layoutOf({ boxesPerColumn: 2 }).layerHeightM).toBeCloseTo(0.65, 9);
    const [low, high] = designer.expandSubwooferArray(subs({ boxesPerColumn: 2 }));
    expect(high.position.z - low.position.z).toBeCloseTo(0.65, 9);
  });

  it('the placement table lists the same boxes, seen from the reference point', () => {
    for (const [name, array] of TABLE) {
      for (const azimuthDeg of [0, 37.5, -160]) {
        const sa = { ...array, azimuthDeg, origin: { x: 3, y: -2, z: 0.4 } };
        const rows = designer.buildSubArrayPlacementTable(sa, C, SUB_18);
        expect(rows, `${name}, direction ${azimuthDeg}`).toEqual(
          // Forward, left and base do not depend on the direction.
          referenceBoxes(sa, C, SUB_18).map((box, i) => ({
            number: i + 1,
            forwardM: near(box.forward),
            leftM: near(box.left),
            baseM: near(box.z - 0.345),
            faces: box.rear ? 'rear' : 'front',
            delayMs: near(box.delayMs),
            invertPolarity: box.rear,
            gainDb: box.gainDb,
          })),
        );
      }
    }
  });
});

describe('F05 AC3: a one-sided row is one half of the centred row of 2n − 1 places', () => {
  it.each([
    ['broadside', 1, 1],
    ['delay-arc', 1, 1],
    ['cardioid-csa', 2, 2],
  ] as const)('%s', (mode, boxesPerPlace, boxesPerColumn) => {
    const random = randomSource(33);
    for (let places = 1; places <= 12; places++) {
      const common = {
        mode,
        boxesPerColumn,
        azimuthDeg: 360 * random() - 180,
        spacingM: 0.6 + random(),
        arcAngleDeg: 20 + 100 * random(),
      };
      // From the reference, which has no limit of 24 boxes: 23 pairs are 46 of them.
      const centred = subs({ ...common, boxCount: (2 * places - 1) * boxesPerPlace });
      const row = turned(centred, referenceBoxes(centred, C, SUB_18));
      const size = boxesPerPlace * boxesPerColumn;
      const groups = Array.from({ length: 2 * places - 1 }, (_, i) =>
        row.slice(i * size, (i + 1) * size),
      );
      const halves = {
        left: groups.slice(places - 1),
        right: groups.slice(0, places).reverse(),
      };
      for (const rowPlacement of ['left', 'right'] as const) {
        const sa = subs({ ...common, boxCount: places * boxesPerPlace, rowPlacement });
        const actual = boxesOf(sa, C, SUB_18);
        // The numbers in the labels start again at 1 on the reference point.
        const expected = halves[rowPlacement].flat().map((box, i) => ({
          ...box,
          label: actual[i]?.label ?? '',
        }));
        expect(differences(actual, expected), `${places} places, ${rowPlacement}`).toEqual([]);
      }
    }
  });
});

describe('F05 AC4: an array entered by its width', () => {
  it.each(MODES)('%s: the width holds when the number of boxes changes', (mode) => {
    for (const boxCount of [4, 7, 12, 24]) {
      const sa = subs({ mode, boxCount, arrayWidthM: 9, boxesPerColumn: 2 });
      const { places, spacingM, widthM } = designer.resolveSubArrayLayout(sa, SUB_18);
      expect(places).toBeGreaterThan(1);
      expect(spacingM * (places - 1)).toBeCloseTo(9, 9);
      expect(widthM).toBeCloseTo(9, 9);
      const cabinets = designer.expandSubwooferArray(sa, C, SUB_18);
      const along = cabinets.map((c) => (mode === 'end-fire' ? c.position.x : c.position.y));
      expect(Math.max(...along) - Math.min(...along)).toBeCloseTo(9, 9);
    }
  });

  it('is ignored when it means nothing, and with a single place', () => {
    for (const arrayWidthM of [0, -8, Number.NaN, Number.POSITIVE_INFINITY, undefined]) {
      const layout = designer.resolveSubArrayLayout(subs({ boxCount: 5, arrayWidthM }), SUB_18);
      expect(layout, `${arrayWidthM}`).toMatchObject({ spacingM: near(1.5), widthM: near(6) });
    }
    for (const single of [
      subs({ boxCount: 1, arrayWidthM: 8 }),
      subs({ mode: 'cardioid-csa', boxCount: 2, arrayWidthM: 8 }),
    ]) {
      const layout = designer.resolveSubArrayLayout(single, SUB_18);
      expect(layout).toMatchObject({ places: 1, spacingM: near(1.5), widthM: near(0) });
    }
  });
});

describe('F05 AC5: the map of an array is the map of boxes placed by hand', () => {
  const speakers = getBuiltinSpeakerMap();
  const club = DEMO_VENUE_PRESETS[0].createScene();
  /** 2.47 ms or so: 0.85 m at the speed of sound of the scene. */
  const rearDelayMs = 850 / computeSpeedOfSoundMpS(club.atmosphere);

  function byHand(boxes: readonly Partial<PointSourceInstance>[], speakerId: string) {
    return boxes.map((box, i): PointSourceInstance => ({
      id: `hand-${i}`,
      name: `Hand ${i}`,
      speakerId,
      dspGroupId: 'grp-subs',
      position: { x: 0, y: 0, z: 0 },
      orientation: { azimuthDeg: 0, tiltDeg: 0, rollDeg: 0 },
      mirrorLeftRight: false,
      trimGainDb: 0,
      trimDelayMs: 0,
      invertPolarity: false,
      muted: false,
      ...box,
    }));
  }

  const broadside = (low: number, high: number) =>
    [-1.5, 0, 1.5].flatMap((y) => [low, high].map((z) => ({ position: { x: 0, y, z } })));
  const cardioid = (low: number, high: number) =>
    [-0.7, 0.7].flatMap((y) =>
      [low, high].flatMap((z) => [
        { position: { x: 0.425, y, z } },
        {
          position: { x: -0.425, y, z },
          orientation: { azimuthDeg: 180, tiltDeg: 0, rollDeg: 0 },
          trimGainDb: -1,
          trimDelayMs: rearDelayMs,
          invertPolarity: true,
        },
      ]),
    );
  const arrays = {
    'broadside 3 × 2': [{ boxCount: 3, boxesPerColumn: 2 }, broadside],
    'cardioid 4 × 2': [
      { mode: 'cardioid-csa', boxCount: 4, boxesPerColumn: 2, spacingM: 1.4 },
      cardioid,
    ],
  } as const;
  /** Centres of the two layers: half the height of the box, then one height more. */
  const models = {
    'builtin-sub-18-reflex': [0.345, 1.035],
    'builtin-sub-218-reflex': [0.29, 0.87],
  } as const;

  it.each(
    Object.keys(arrays).flatMap((array) =>
      Object.keys(models).map(
        (model) => [array, model] as [keyof typeof arrays, keyof typeof models],
      ),
    ),
  )('%s of %s', (arrayName, speakerId) => {
    const [patch, place] = arrays[arrayName];
    const [low, high] = models[speakerId];
    const array = subs({ ...patch, speakerId, origin: { x: 0, y: 0, z: low } });
    // 63 Hz, then the broadband selection of the venue.
    for (const bandSelection of [
      { kind: 'single', frequencyHz: 63 } as const,
      club.bandSelection,
    ]) {
      const empty: ProjectScene = { ...club, bandSelection, pointSources: [], subArrays: [] };
      const asArray = { ...empty, subArrays: [array] };
      const asBoxes = { ...empty, pointSources: byHand(place(low, high), speakerId) };
      for (const evaluate of [evaluatePlanGrid, evaluateSectionGrid]) {
        const gap = largestGap(
          evaluate(asArray, speakers, 1).splDb,
          evaluate(asBoxes, speakers, 1).splDb,
        );
        // Levels are stored as 32-bit numbers: 0.00001 dB. The spec allows 0.001 dB.
        expect(gap).toBeLessThanOrEqual(0.001);
      }
    }
  });
});

describe('F05 AC6: frequency limit', () => {
  const cardioid = { mode: 'cardioid-csa' } as const;

  it.each([
    ['row, 1.4 m', { boxCount: 4, spacingM: 1.4 }, 163.4, 'spacing', 2 / 3],
    ['row, 1.5 m', { boxCount: 4 }, 152.5, 'spacing', 2 / 3],
    ['row of 6, 8 m wide', { boxCount: 6, arrayWidthM: 8 }, 143.0, 'spacing', 2 / 3],
    ['arc, 1.5 m', { mode: 'delay-arc', boxCount: 4 }, 114.4, 'spacing', 1 / 2],
    ['end-fire, 1.36 m', { mode: 'end-fire', boxCount: 4, spacingM: 1.36 }, 84.1, 'spacing', 1 / 3],
    [
      'cardioid, 1.4 and 0.85 m',
      { ...cardioid, boxCount: 4, spacingM: 1.4 },
      134.6,
      'depth',
      1 / 3,
    ],
    ['cardioid, 2 and 0.85 m', { ...cardioid, boxCount: 4, spacingM: 2 }, 114.4, 'spacing', 2 / 3],
    [
      'one pair, whatever the spacing',
      { ...cardioid, boxCount: 2, spacingM: 9 },
      134.6,
      'depth',
      1 / 3,
    ],
    ['one stack of three', { ...cardioid, boxCount: 3, spacingM: 9 }, 134.6, 'depth', 1 / 3],
  ] as const)('%s', (_name, patch, limitHz, setBy, wavelengthShare) => {
    const limit = designer.computeSubArrayFrequencyLimit(subs(patch));
    // The spec gives one decimal.
    expect(Math.abs((limit.limitHz ?? Number.NaN) - limitHz)).toBeLessThanOrEqual(0.05);
    expect(limit.setBy).toBe(setBy);
    expect(limit.wavelengthShare).toBeCloseTo(wavelengthShare, 9);
    const colder = designer.computeSubArrayFrequencyLimit(subs(patch), 330);
    expect((colder.limitHz ?? Number.NaN) / limit.limitHz!).toBeCloseTo(330 / 343.2, 9);
  });

  it('does not exist for a single place without a rear box, however high', () => {
    for (const mode of MODES) {
      for (const boxesPerColumn of [undefined, 1, 3]) {
        const limit = designer.computeSubArrayFrequencyLimit(subs({ mode, boxesPerColumn }));
        expect(limit, mode).toEqual({ limitHz: null, setBy: null, wavelengthShare: null });
      }
    }
  });

  it('keeps a row of 2 to 24 boxes 6 dB down along the row, and no more than needed', () => {
    for (let boxCount = 2; boxCount <= 24; boxCount++) {
      const sa = subs({ boxCount, spacingM: 1.4 });
      const limitHz = designer.computeSubArrayFrequencyLimit(sa, C).limitHz ?? Number.NaN;
      const row = referenceBoxes(sa, C, SUB_18);
      expect(patternDb(row, limitHz, 90), `${boxCount} boxes`).toBeLessThanOrEqual(-6);
    }
    // Two boxes decide: at three quarters of a wavelength they are only 3 dB down.
    const two = referenceBoxes(subs({ boxCount: 2, spacingM: 1.4 }), C, SUB_18);
    expect(patternDb(two, (0.75 * C) / 1.4, 90)).toBeCloseTo(-3.01, 2);
  });
});

describe('F05 AC7: boxes that overlap, touch or go below the ground', () => {
  const pairs = { mode: 'cardioid-csa', boxCount: 4, spacingM: 1.4 } as const;
  const none = { spacingGapM: null, depthGapM: null, layerGapM: null };

  it.each([
    ['pairs', pairs, { ...none, spacingGapM: near(0.84), depthGapM: near(0.15) }, false],
    [
      'pairs, two layers that touch',
      { ...pairs, boxesPerColumn: 2 },
      { spacingGapM: near(0.84), depthGapM: near(0.15), layerGapM: near(0) },
      false,
    ],
    [
      'pairs too close to one another',
      { ...pairs, cardioidDepthOffsetM: 0.65 },
      { ...none, spacingGapM: near(0.84), depthGapM: near(-0.05) },
      true,
    ],
    [
      'a stack of three of an old project',
      { mode: 'cardioid-csa', boxCount: 3, boxesPerColumn: undefined },
      { ...none, layerGapM: near(-0.09) },
      true,
    ],
    [
      'the same with the height of the box',
      { mode: 'cardioid-csa', boxCount: 3 },
      { ...none, layerGapM: near(0) },
      false,
    ],
    [
      'end-fire counts the depth',
      { mode: 'end-fire', boxCount: 4, spacingM: 0.65 },
      { ...none, spacingGapM: near(-0.05) },
      true,
    ],
    [
      'a row that touches',
      { boxCount: 3, spacingM: 0.56 },
      { ...none, spacingGapM: near(0) },
      false,
    ],
    [
      'half a millimetre is not an overlap',
      { boxCount: 3, spacingM: 0.5595 },
      { ...none, spacingGapM: near(-0.0005) },
      false,
    ],
    [
      'two millimetres are',
      { boxCount: 3, spacingM: 0.558 },
      { ...none, spacingGapM: near(-0.002) },
      true,
    ],
    [
      '8 boxes over 1 m',
      { boxCount: 8, arrayWidthM: 1 },
      { ...none, spacingGapM: near(-0.26) },
      true,
    ],
    ['a single box', {}, none, false],
  ] as const)('%s', (_name, patch, gaps, overlapping) => {
    const sa = subs(patch);
    const fit = designer.checkSubArrayFit(sa, SUB_18);
    expect(fit).toEqual({ ...gaps, undersideM: near(0), overlapping });
    // The underside follows the reference point, below the ground too.
    const lower = { ...sa, origin: { ...sa.origin, z: 0.3 } };
    expect(designer.checkSubArrayFit(lower, SUB_18).undersideM).toBeCloseTo(-0.045, 9);
  });
});

describe('F05 AC9: project, file and drawings', () => {
  const speakers = getBuiltinSpeakerMap();
  const club = DEMO_VENUE_PRESETS[0].createScene();

  it('a new array has one layer, written down; the other fields pass through', () => {
    const store = new ProjectStore();
    expect(store.addSubArray().boxesPerColumn).toBe(1);
    const fields = { boxesPerColumn: 3, rowPlacement: 'right', arrayWidthM: 6 } as const;
    const { id } = store.addSubArray(fields);
    expect(store.scene.subArrays.find((sa) => sa.id === id)).toMatchObject(fields);
  });

  it('a saved file passes the validator and opens with the same map', () => {
    const [array] = club.subArrays;
    const fields = { boxesPerColumn: 3, rowPlacement: 'left', arrayWidthM: 2.5 } as const;
    const scene: ProjectScene = { ...club, subArrays: [{ ...array, ...fields }] };
    const text = serializeProjectBundle(scene, DEFAULT_COLORMAP_CONFIG, []);
    expect(validateWssProjectV1(JSON.parse(text))).toMatchObject({ valid: true });

    const reopened = deserializeProjectBundle(text).scene;
    expect(reopened.subArrays).toEqual(scene.subArrays);
    const map = evaluatePlanGrid(scene, speakers, 1).splDb;
    expect(evaluatePlanGrid(reopened, speakers, 1).splDb).toEqual(map);
    // The new fields do reach the map: without them it is another one.
    expect(largestGap(evaluatePlanGrid(club, speakers, 1).splDb, map)).toBeGreaterThan(3);
  });

  it('plan and section draw every box at its real height, under a label that counts the layers', () => {
    /** Undersides in metres and texts, as drawn in a view of 1000 × 1000 pixels, 100 per metre. */
    function draw(mode: 'plan' | 'section', array: SubArrayInstance) {
      const bases: number[] = [];
      const texts: string[] = [];
      const saved: number[] = [];
      let top = 0;
      const canvas = {
        save: () => saved.push(top),
        restore: () => (top = saved.pop() ?? 0),
        translate: (_x: number, y: number) => (top += y),
        fillRect: (_x: number, y: number, _w: number, h: number) =>
          bases.push((500 - (top + y + h)) / 100),
        fillText: (text: string) => texts.push(text),
        measureText: (text: string) => ({ width: 6 * text.length }),
      };
      const ctx = new Proxy(canvas, {
        get: (target, key) => Reflect.get(target, key) ?? (() => undefined),
        set: () => true,
      }) as unknown as CanvasRenderingContext2D;
      drawSubArrays(ctx, {
        mode,
        scene: { ...club, subArrays: [array] },
        speakerMap: speakers,
        selected: null,
        groupColors: new Map(),
        speedOfSoundMpS: C,
        camera: { centerX: 0, centerV: 0, pixelsPerMeter: 100 },
        cssWidth: 1000,
        cssHeight: 1000,
      });
      return { bases, texts };
    }

    const speakerId = 'builtin-sub-218-reflex';
    const origin = { x: 0, y: 0, z: 0.29 };
    const array = subs({ mode: 'cardioid-csa', boxCount: 4, boxesPerColumn: 3, speakerId, origin });
    const section = draw('section', array);
    const layers = [0, 0.58, 1.16].map(near);
    expect(section.bases).toEqual([...layers, ...layers, ...layers, ...layers]);
    const plan = draw('plan', array);
    expect(plan.bases).toHaveLength(12);
    for (const { texts } of [section, plan]) expect(texts).toEqual(['Subs [4×3 CSA]']);
    for (const boxesPerColumn of [undefined, 1]) {
      expect(draw('plan', { ...array, boxesPerColumn }).texts).toEqual(['Subs [4× CSA]']);
    }
  });
});
