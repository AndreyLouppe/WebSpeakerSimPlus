// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { validateWssProjectV1 } from 'stagebus/contracts';
import { describe, expect, it } from 'vitest';

import { DEMO_VENUE_PRESETS } from '../library/demo-presets.js';
import { expandSubwooferArray, type GeneratedSubCabinet } from '../physics/sub-array-designer.js';
import { DEFAULT_COLORMAP_CONFIG } from './colormap-config.js';
import {
  copyObjects,
  copyToOtherSide,
  duplicateObjects,
  flipObjects,
  moveObjects,
  pasteObjects,
  removeObjects,
  rotateObjects,
  selectionCentre,
  spreadObjects,
  type SceneObjectRef,
} from './group-edit.js';
import type {
  PointSourceInstance,
  ProjectScene,
  SubArrayInstance,
  SubArrayMode,
  SubArrayRowPlacement,
} from './project-types.js';
import { serializeProjectBundle } from './session-storage.js';

const CLUB = DEMO_VENUE_PRESETS[0].createScene();
const ARRAY = CLUB.subArrays[0];

function source(id: string, y: number): PointSourceInstance {
  return {
    ...CLUB.pointSources[0],
    id,
    name: id,
    position: { x: 1, y, z: 0.5 },
    orientation: { azimuthDeg: -15, tiltDeg: 0, rollDeg: 0 },
  };
}

/** The scene of the table in the spec: sources A and B, microphone M, zone Z. */
const TABLE: ProjectScene = {
  ...CLUB,
  pointSources: [source('a', 3), source('b', 5)],
  subArrays: [],
  surfaces: [{ ...CLUB.surfaces[0], id: 'z', xStart: 4, xEnd: 18, yCenter: 1, zStart: 0, zEnd: 0 }],
  virtualMics: [{ ...CLUB.virtualMics[0], id: 'm', position: { x: 4, y: 4, z: 1.6 } }],
};

function allRefs(scene: ProjectScene): SceneObjectRef[] {
  return [
    ...scene.pointSources.map(({ id }) => ({ kind: 'point-source' as const, id })),
    ...scene.subArrays.map(({ id }) => ({ kind: 'sub-array' as const, id })),
    ...scene.surfaces.map(({ id }) => ({ kind: 'surface' as const, id })),
    ...scene.virtualMics.map(({ id }) => ({ kind: 'virtual-mic' as const, id })),
  ];
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

function hasNegativeZero(value: unknown): boolean {
  if (typeof value === 'object' && value !== null)
    return Object.values(value).some(hasNegativeZero);
  return Object.is(value, -0);
}

function row(scene: ProjectScene): number[][] {
  const [a, b] = scene.pointSources;
  const [m] = scene.virtualMics;
  const [z] = scene.surfaces;
  return [
    [a.position.x, a.position.y, a.position.z, a.orientation.azimuthDeg],
    [b.position.x, b.position.y, b.position.z, b.orientation.azimuthDeg],
    [m.position.x, m.position.y, m.position.z],
    [z.xStart, z.xEnd, z.yCenter, z.zStart, z.zEnd],
  ];
}

function expectRows(actual: number[][], expected: number[][]): void {
  expected.forEach((values, i) =>
    values.forEach((value, j) => expect(actual[i][j]).toBeCloseTo(value, 4)),
  );
}

describe('F06 AC2: the reference table', () => {
  const refs = allRefs(TABLE);

  it('moves all by the same distance and stops the drop at 0.05 m', () => {
    expectRows(row(moveObjects(TABLE, refs, { x: 0.5, y: -1, z: -1 })), [
      [1.5, 2, 0.05, -15],
      [1.5, 4, 0.05, -15],
      [4.5, 3, 1.15],
      [4.5, 18.5, 0, -0.45, -0.45],
    ]);
  });

  it('turns counter-clockwise about the average place', () => {
    expect(selectionCentre(TABLE, refs)).toEqual({ x: 2, y: 4 });
    const turned = rotateObjects(TABLE, refs, 30);
    expectRows(row(turned), [
      [1.634, 2.634, 0.5, 15],
      [0.634, 4.366, 0.5, 15],
      [3.7321, 5, 1.6],
      // The front point turns, and the depth of 14 m stays
      [5.2321, 19.2321, 2.4019, 0, 0],
    ]);
    expect(turned.surfaces[0].orientationDeg).toBeCloseTo(30, 9);
  });

  it('flips left and right about the same centre', () => {
    expectRows(row(flipObjects(TABLE, refs)), [
      [1, 5, 0.5, 15],
      [1, 3, 0.5, 15],
      [4, 4, 1.6],
      [4, 18, 7, 0, 0],
    ]);
  });

  it('keeps azimuths in (−180, 180]', () => {
    const scene = rotateObjects(TABLE, refs, -165);
    expect(scene.pointSources[0].orientation.azimuthDeg).toBe(180);
  });
});

describe('F06 AC3: pure functions', () => {
  const nothing = { x: 0, y: 0, z: 0 };

  it('gives the same scene when nothing changes', () => {
    const scene = deepFreeze(structuredClone(TABLE));
    const refs = allRefs(scene);
    const mic: SceneObjectRef[] = [{ kind: 'virtual-mic', id: 'm' }];
    const zone: SceneObjectRef[] = [{ kind: 'surface', id: 'z' }];
    const missing: SceneObjectRef[] = [{ kind: 'point-source', id: 'gone' }];
    const results = [
      moveObjects(scene, refs, nothing),
      moveObjects(scene, refs, { x: 1e-10, y: 0, z: 0 }),
      moveObjects(scene, refs, { x: Number.NaN, y: 0, z: 0 }),
      moveObjects(scene, missing, { x: 1, y: 0, z: 0 }),
      rotateObjects(scene, refs, 0),
      rotateObjects(scene, refs, 360),
      rotateObjects(scene, refs, Number.POSITIVE_INFINITY),
      rotateObjects(scene, mic, 30),
      rotateObjects(scene, zone, 360),
      flipObjects(scene, mic),
      flipObjects(scene, zone),
      removeObjects(scene, missing),
      duplicateObjects(scene, missing).scene,
      duplicateObjects(scene, refs, { x: Number.NaN, y: 0, z: 0 }).scene,
    ];
    results.forEach((result) => expect(result).toBe(scene));
    expect(selectionCentre(scene, zone)).toBeNull();
  });

  it('does not raise an object that is already below the lowest height', () => {
    const low = moveObjects(TABLE, allRefs(TABLE), { x: 0, y: 0, z: -0.45 });
    const lower = { ...low, virtualMics: [{ ...low.virtualMics[0], position: nothing }] };
    expect(moveObjects(lower, allRefs(lower), { x: 0, y: 0, z: -1 })).toBe(lower);
  });

  it('counts a repeated reference once', () => {
    const [a] = allRefs(TABLE);
    const refs = [a, a, ...allRefs(TABLE)];
    expect(selectionCentre(TABLE, refs)).toEqual({ x: 2, y: 4 });
    expect(copyObjects(TABLE, refs).pointSources).toHaveLength(2);
  });

  it('never gives −0', () => {
    const straight = {
      ...TABLE,
      pointSources: [
        { ...source('a', 0), orientation: { azimuthDeg: 0, tiltDeg: 0, rollDeg: 0 } },
        source('b', 4),
      ],
    };
    const refs = allRefs(straight);
    expect(hasNegativeZero(flipObjects(straight, refs))).toBe(false);
    expect(hasNegativeZero(moveObjects(straight, refs, { x: -0, y: -0, z: -0 }))).toBe(false);
    expect(hasNegativeZero(rotateObjects(straight, refs, -360))).toBe(false);
  });

  it.each(DEMO_VENUE_PRESETS.map((preset) => [preset.id, preset.createScene()] as const))(
    'gives valid projects with unique IDs on %s',
    (_, demo) => {
      const scene = deepFreeze(demo);
      const refs = allRefs(scene);
      const delta = { x: 0.5, y: -1, z: -1 };
      const results = [
        moveObjects(scene, refs, delta),
        rotateObjects(scene, refs, 30),
        flipObjects(scene, refs),
        removeObjects(scene, refs),
        duplicateObjects(scene, refs).scene,
        pasteObjects(duplicateObjects(scene, refs).scene, copyObjects(scene, refs), delta).scene,
      ];
      for (const result of results) {
        const text = serializeProjectBundle(result, DEFAULT_COLORMAP_CONFIG, []);
        expect(validateWssProjectV1(JSON.parse(text)).issues).toEqual([]);
        const ids = [...result.dspGroups, ...allRefs(result)].map((item) => item.id);
        expect(new Set(ids).size).toBe(ids.length);
        expect(hasNegativeZero(result)).toBe(false);
      }
    },
  );
});

const MODES: SubArrayMode[] = ['broadside', 'cardioid-csa', 'end-fire', 'delay-arc'];
const ROWS: SubArrayRowPlacement[] = ['centered', 'left', 'right'];

/** Every mode and row, with pairs, odd rows and stacks of three, layers and spacing by width. */
const ARRAYS: SubArrayInstance[] = MODES.flatMap((mode) =>
  ROWS.flatMap((rowPlacement) =>
    [1, 4, 5, 6].flatMap((boxCount) =>
      [undefined, 1, 2].flatMap((boxesPerColumn) =>
        [undefined, 5].map((arrayWidthM) => ({
          ...ARRAY,
          mode,
          rowPlacement,
          boxCount,
          boxesPerColumn,
          arrayWidthM,
          origin: { x: 1, y: 2.5, z: 0.35 },
          azimuthDeg: 20,
        })),
      ),
    ),
  ),
);

const MIC = { ...CLUB.virtualMics[0], id: 'm', position: { x: 9, y: -1, z: 1.65 } };

function arrayScene(array: SubArrayInstance): ProjectScene {
  return { ...TABLE, pointSources: [], subArrays: [array], virtualMics: [MIC] };
}

/** Everything that places and drives a box, without its name. */
function signature(box: GeneratedSubCabinet, mirrorAboutY?: number): string {
  const isMirrored = mirrorAboutY !== undefined;
  const { x, y, z } = box.position;
  const azimuth = box.orientation.azimuthDeg * (isMirrored ? -1 : 1);
  const values = [
    x,
    isMirrored ? 2 * mirrorAboutY - y : y,
    z,
    (((azimuth % 360) + 360) % 360) % 360,
    box.trimDelayMs,
    box.trimGainDb,
  ];
  // Adding 0 turns a rounded −0 into 0
  return [...values.map((v) => (Math.round(v * 1e6) / 1e6 + 0) % 360), box.invertPolarity].join(
    ' ',
  );
}

/** The single box of an odd, centred cardioid row has a fixed side. */
function hasFixedSingleBox(array: SubArrayInstance): boolean {
  const isStackOfThree = (array.boxesPerColumn ?? 1) === 1 && array.boxCount % 3 === 0;
  return (
    array.mode === 'cardioid-csa' &&
    array.rowPlacement === 'centered' &&
    array.boxCount % 2 === 1 &&
    array.boxCount > 1 &&
    !isStackOfThree
  );
}

describe('F06 AC4: sub arrays', () => {
  const refs: SceneObjectRef[] = [
    { kind: 'sub-array', id: ARRAY.id },
    { kind: 'virtual-mic', id: 'm' },
  ];

  function points(scene: ProjectScene): { x: number; y: number; z: number }[] {
    const boxes = expandSubwooferArray(scene.subArrays[0]);
    return [...boxes.map((box) => box.position), scene.virtualMics[0].position];
  }

  function distances(scene: ProjectScene): number[] {
    const all = points(scene);
    return all.flatMap((a) => all.map((b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)));
  }

  it.each(MODES)('keeps distances in a turn and comes back after 12 steps: %s', (mode) => {
    for (const array of ARRAYS.filter((a) => a.mode === mode)) {
      const start = arrayScene(array);
      let scene = start;
      for (let step = 0; step < 12; step++) {
        scene = rotateObjects(scene, refs, 30);
        distances(scene).forEach((d, i) => expect(d).toBeCloseTo(distances(start)[i], 6));
      }
      points(scene).forEach((p, i) => {
        const was = points(start)[i];
        expect(Math.hypot(p.x - was.x, p.y - was.y, p.z - was.z)).toBeLessThan(1e-6);
      });
      expect(scene.subArrays[0].azimuthDeg).toBeCloseTo(array.azimuthDeg, 6);
    }
  });

  it('mirrors every box with its delay, gain and polarity', () => {
    for (const array of ARRAYS.filter((a) => !hasFixedSingleBox(a))) {
      const scene = arrayScene(array);
      const centre = selectionCentre(scene, refs)!.y;
      const flipped = flipObjects(scene, refs);
      const mirrored = expandSubwooferArray(array).map((box) => signature(box, centre));
      const after = expandSubwooferArray(flipped.subArrays[0]).map((box) => signature(box));
      expect(after.sort(), JSON.stringify(array)).toEqual(mirrored.sort());
      expect(flipObjects(flipped, refs).subArrays[0].rowPlacement).toBe(array.rowPlacement);
    }
  });

  it('keeps the single box of an odd, centred cardioid row at its left end', () => {
    const fixed = ARRAYS.filter(hasFixedSingleBox);
    expect(fixed.length).toBeGreaterThan(0);
    for (const array of fixed) {
      const scene = arrayScene({ ...array, azimuthDeg: 0 });
      const centre = selectionCentre(scene, refs)!.y;
      const flipped = flipObjects(scene, refs);
      const before = expandSubwooferArray(scene.subArrays[0]);
      const after = expandSubwooferArray(flipped.subArrays[0]);
      const origin = flipped.subArrays[0].origin;

      // Seen from its origin the flipped array is laid out as before, single box included
      const local = (boxes: GeneratedSubCabinet[], y: number): string[] =>
        boxes.map((b) => signature({ ...b, position: { ...b.position, y: b.position.y - y } }));
      expect(local(after, origin.y)).toEqual(local(before, scene.subArrays[0].origin.y));

      // Every place but the two ends is the mirror image of an old one
      const ys = after.map((b) => b.position.y);
      const isInner = (y: number): boolean =>
        y > Math.min(...ys) + 1e-6 && y < Math.max(...ys) - 1e-6;
      const mirrored = before.map((box) => signature(box, centre));
      for (const box of after.filter((b) => isInner(b.position.y))) {
        expect(mirrored).toContain(signature(box));
      }
      const single = after.filter((b) => b.label.includes(`#${array.boxCount}`));
      expect(single).toHaveLength(array.boxesPerColumn ?? 1);
      for (const box of single) expect(box.position.y).toBeCloseTo(Math.max(...ys), 6);
      expect(after.map((box) => signature(box)).sort()).not.toEqual(mirrored.sort());
    }
  });

  it('applies to the primary box of a pair, also across the centre line', () => {
    const scene = {
      ...TABLE,
      pointSources: [source('a', 1)],
      virtualMics: [{ ...MIC, position: { ...MIC.position, y: -3 } }],
    };
    const [flipped] = flipObjects(scene, allRefs(scene)).pointSources;
    expect(flipped.position.y).toBe(-3);
    expect(flipped.mirrorLeftRight).toBe(true);
    expect(flipped.orientation.azimuthDeg).toBe(15);
  });
});

describe('F06 AC5: copies', () => {
  const pair = { ...source('tops', 3), name: 'Main L (2)', dspGroupId: 'grp-mains' };
  const scene: ProjectScene = deepFreeze({
    ...TABLE,
    pointSources: [{ ...pair, id: 'first', name: 'Main L' }, pair],
  });

  it('numbers taken names and IDs, replacing a number at the end', () => {
    const refs: SceneObjectRef[] = [{ kind: 'point-source', id: 'tops' }];
    const once = duplicateObjects(scene, refs);
    expect(once.created).toEqual([{ kind: 'point-source', id: 'tops-2' }]);
    expect(once.scene.pointSources.at(-1)).toMatchObject({ id: 'tops-2', name: 'Main L (3)' });
    expect(once.scene.pointSources.at(-1)!.position).toEqual({ x: 2, y: 3, z: 0.5 });
    const twice = duplicateObjects(once.scene, once.created);
    expect(twice.scene.pointSources.at(-1)).toMatchObject({ id: 'tops-3', name: 'Main L (4)' });
  });

  it('treats the names and IDs of DSP groups as taken', () => {
    const groups = [{ ...CLUB.dspGroups[0], id: 'tops', name: 'Spare' }];
    const copied = copyObjects({ ...scene, pointSources: [{ ...pair, name: 'Spare' }] }, [
      { kind: 'point-source', id: 'tops' },
    ]);
    const empty = { ...scene, pointSources: [], dspGroups: groups };
    const [copy] = pasteObjects(empty, copied, { x: 1, y: 0, z: 0 }).scene.pointSources;
    expect(copy).toMatchObject({ id: 'tops-2', name: 'Spare (2)' });
  });

  it('adds copies at the end, in the order of the lists and of the scene', () => {
    const result = duplicateObjects(scene, [...allRefs(scene)].reverse());
    expect(result.created.map(({ kind, id }) => `${kind}:${id}`)).toEqual([
      'point-source:first-2',
      'point-source:tops-2',
      'surface:z-2',
      'virtual-mic:m-2',
    ]);
    expect(result.scene.pointSources.map((s) => s.id)).toEqual([
      'first',
      'tops',
      'first-2',
      'tops-2',
    ]);
    expect(result.scene.surfaces[1]).toMatchObject({ xStart: 5, xEnd: 19 });
  });

  it('keeps names and IDs that are free again after a deletion', () => {
    const refs = allRefs(scene);
    const copied = copyObjects(scene, refs);
    const emptied = removeObjects(scene, refs);
    const pasted = pasteObjects(emptied, copied, { x: 1, y: 0, z: 0 });
    expect(pasted.created).toEqual(refs);
    expect(pasted.scene.pointSources.map((s) => s.name)).toEqual(['Main L', 'Main L (2)']);
  });

  it('gives a missing DSP group the one that a new object gets', () => {
    const copied = copyObjects({ ...CLUB, subArrays: [ARRAY] }, allRefs(CLUB));
    const other = DEMO_VENUE_PRESETS[1].createScene();
    const [first, second] = other.dspGroups;
    const dsp = { ...first.dsp, lowPass: { ...first.dsp.lowPass, topology: 'off' as const } };
    const lowPassed = {
      ...second,
      id: 'low',
      dsp: {
        ...second.dsp,
        lowPass: { ...first.dsp.lowPass, topology: 'linkwitz-riley-24' as const },
      },
    };
    const target = { ...other, dspGroups: [{ ...first, id: 'full', dsp }, lowPassed] };
    const { scene: pasted } = pasteObjects(target, copied, { x: 1, y: 0, z: 0 });
    expect(pasted.pointSources.at(-1)!.dspGroupId).toBe('full');
    expect(pasted.subArrays.at(-1)!.dspGroupId).toBe('low');
  });
});

describe('F27 AC1: spread and copy to the other side', () => {
  const refs = allRefs(TABLE);
  const zone: SceneObjectRef[] = [{ kind: 'surface', id: 'z' }];

  it('spreads evenly along the longer axis and leaves zones', () => {
    const spread = spreadObjects(TABLE, refs);
    expectRows(row(spread), [
      [1, 3, 0.5, -15],
      [2.5, 3.5, 0.5, -15],
      [4, 4, 1.6],
      [4, 18, 1, 0, 0],
    ]);
    expect(spread.surfaces).toBe(TABLE.surfaces);
  });

  it('keeps the present order of objects that are level', () => {
    const at = (id: string, x: number, y: number): PointSourceInstance => ({
      ...source(id, y),
      position: { x, y, z: 0.5 },
    });
    const scene = {
      ...TABLE,
      pointSources: [at('a', 0.1, -3), at('b', 1.1, -3), at('c', 2.1, -3), at('d', 0.1, 3)],
      virtualMics: [],
    };
    const spread = spreadObjects(scene, allRefs(scene));
    spread.pointSources.forEach((s, i) => {
      expect(s.position.x).toBeCloseTo(0.1, 4);
      expect(s.position.y).toBeCloseTo([-3, -1, 1, 3][i], 4);
    });
  });

  it('copies to the other side of the stage', () => {
    const { scene, created } = copyToOtherSide(TABLE, refs);
    expect(created.map((ref) => ref.kind)).toEqual([
      'point-source',
      'point-source',
      'surface',
      'virtual-mic',
    ]);
    const added = scene.pointSources.slice(2);
    expectRows(
      added.map((s) => [s.position.x, s.position.y, s.orientation.azimuthDeg]),
      [
        [1, -3, 15],
        [1, -5, 15],
      ],
    );
    expect(scene.virtualMics[1].position).toEqual({ x: 4, y: -4, z: 1.6 });
    expect(scene.surfaces[1].yCenter).toBe(-1);
    expect(hasNegativeZero(scene)).toBe(false);
  });

  it('keeps piles together when it spreads', () => {
    const at = (id: string, y: number, z: number): PointSourceInstance => ({
      ...source(id, y),
      position: { x: 0, y, z },
    });
    const pointSources = [at('a', 0, 0.3), at('b', 1, 0.3), at('c', 1, 0.9), at('d', 6, 0.3)];
    const scene = { ...TABLE, pointSources, virtualMics: [], subArrays: [] };
    const spread = spreadObjects(scene, allRefs(scene));
    expect(spread.pointSources.map(({ position }) => position.y)).toEqual([0, 3, 3, 6]);
  });

  it('copies nothing to a place that is taken', () => {
    const first = copyToOtherSide(TABLE, refs);
    expect(first.created).toHaveLength(refs.length);
    const second = copyToOtherSide(first.scene, first.created);
    expect(second.created).toEqual([]);
    expect(second.scene).toBe(first.scene);
  });

  it('makes a pair into two sources, named like its twin', () => {
    const pair = { ...source('a', 3), name: 'Main L (2)', mirrorLeftRight: true };
    const scene = deepFreeze({ ...TABLE, pointSources: [pair] });
    const result = copyToOtherSide(scene, [{ kind: 'point-source', id: 'a' }]);
    expect(result.scene.pointSources).toMatchObject([
      { name: 'Main L (2)', mirrorLeftRight: false },
      { name: 'Main R (2)', mirrorLeftRight: false, position: { x: 1, y: -3, z: 0.5 } },
    ]);
  });

  it('mirrors a one-sided array', () => {
    const array = { ...ARRAY, name: 'Subs L', rowPlacement: 'left' as const, azimuthDeg: 10 };
    const scene = { ...TABLE, subArrays: [{ ...array, origin: { x: 0, y: 2, z: 0.35 } }] };
    const result = copyToOtherSide(scene, [{ kind: 'sub-array', id: array.id }]);
    expect(result.scene.subArrays[1]).toMatchObject({
      name: 'Subs R',
      rowPlacement: 'right',
      azimuthDeg: -10,
      origin: { x: 0, y: -2, z: 0.35 },
    });
  });

  it('flips about a given plane, zones alone too', () => {
    expect(flipObjects(TABLE, zone, 0).surfaces[0].yCenter).toBe(-1);
  });
});

describe('F27 AC2: actions that change nothing', () => {
  it('gives the same scene', () => {
    const centred = { ...source('a', 0.001), mirrorLeftRight: true };
    const scene = deepFreeze({ ...TABLE, pointSources: [centred, source('b', 5)] });
    const refs = allRefs(scene);
    const one: SceneObjectRef[] = [{ kind: 'point-source', id: 'a' }];
    const spread = spreadObjects(TABLE, allRefs(TABLE));
    const left = copyToOtherSide(scene, one);
    expect(left).toEqual({ scene, created: [] });
    expect(left.scene).toBe(scene);
    expect(copyToOtherSide(scene, []).scene).toBe(scene);
    expect(spreadObjects(scene, one)).toBe(scene);
    expect(spreadObjects(scene, refs.slice(0, 2))).toBe(scene);
    expect(spreadObjects(spread, allRefs(spread))).toBe(spread);
    expect(flipObjects(scene, refs, Number.NaN)).toBe(scene);
  });
});
