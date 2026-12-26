// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { getBuiltinSpeakerMap } from '../library/builtin-speakers.js';
import { ProjectStore } from '../model/project-store.js';
import type { AudienceSurface, LineArrayInstance, ProjectScene } from '../model/project-types.js';
import { withSectionPlane } from '../model/section-plane.js';
import { listSplayRegions } from '../physics/splay-regions.js';
import {
  drawSplayRegion,
  findSplayGapAt,
  findSplayGapOver,
  layOutSplayRegions,
  nameSplayGap,
  type SplayRegionShape,
} from './splay-region-overlay.js';

const speakers = getBuiltinSpeakerMap();

/** An array at 6 m whose tilts are `tiltsDeg`, on a flat zone from 4 to 24 m in front of it. */
function setUp(
  tiltsDeg: readonly number[],
  patch: Partial<LineArrayInstance> = {},
  scenePatch: Partial<ProjectScene> = {},
): { scene: ProjectScene; array: LineArrayInstance; regions: SplayRegionShape[] } {
  const store = new ProjectStore();
  const [floor] = store.scene.surfaces.filter(({ role }) => role === 'audience');
  const zone: AudienceSurface = {
    ...floor,
    xStart: 4,
    xEnd: 24,
    yCenter: 0,
    widthStart: 20,
    widthEnd: 20,
    zStart: 0,
    zEnd: 0,
    earHeightM: 1.65,
  };
  const array: LineArrayInstance = {
    id: 'main',
    name: 'Main',
    dspGroupId: store.scene.dspGroups[0].id,
    setup: 'flown',
    position: { x: 0, y: 0, z: 6 },
    azimuthDeg: 0,
    tiltDeg: tiltsDeg[0],
    mirrorLeftRight: false,
    trimGainDb: 0,
    trimDelayMs: 0,
    invertPolarity: false,
    muted: false,
    boxes: tiltsDeg.map((tiltDeg, i) => ({
      speakerId: 'builtin-line-8-100',
      splayDeg: i === 0 ? 0 : tiltsDeg[i - 1] - tiltDeg,
    })),
    ...patch,
  };
  const scene: ProjectScene = { ...store.scene, surfaces: [zone], ...scenePatch };
  return { scene, array, regions: layOutSplayRegions(scene, array, speakers) };
}

describe('the space between two aims', () => {
  it('meets the ears where the regions of the calculation do, seen along X', () => {
    const { scene, array, regions } = setUp([-12, -16, -24, -36]);
    const expected = listSplayRegions(scene, array, speakers);
    expect(regions).toHaveLength(3);
    regions.forEach(({ gap, reach, corners }, i) => {
      const { fromM, toM } = expected[i];
      expect(gap).toBe(i);
      // Further down, the aims come down nearer
      expect(reach).toHaveLength(1);
      expect(reach[0].from).toBeCloseTo(toM ?? NaN, 2);
      expect(reach[0].to).toBeCloseTo(fromM ?? NaN, 2);
      expect(corners[1]).toEqual({
        u: expect.closeTo(fromM ?? NaN, 6),
        v: expect.closeTo(1.65, 3),
      });
      expect(corners[2]).toEqual({ u: expect.closeTo(toM ?? NaN, 6), v: expect.closeTo(1.65, 3) });
      expect(corners[0].u).toBeLessThan(0.1);
      expect(corners[0].v).toBeGreaterThan(corners[3].v);
    });
  });

  it('ends where the audience does, past an aim that meets no ears', () => {
    // Over the last row, on the floor, in front of the first row, and again
    const { scene, array, regions } = setUp([0, -5, -20, -60, -68]);
    const onFloor = listSplayRegions(scene, array, speakers)[1].toM;
    expect(onFloor).toBeGreaterThan(9);
    const [open, far, near, below] = regions.map(({ reach }) => reach);
    expect(open).toEqual([]);
    expect(far).toEqual([{ from: expect.closeTo(onFloor ?? NaN, 2), to: 24 }]);
    expect(near).toEqual([{ from: 4, to: far[0].from }]);
    expect(below).toEqual([]);
    expect(regions.map(({ corners }) => corners[1].u > 24)).toEqual([true, true, false, false]);
    // From above the last row down to below the first one: everything
    expect(setUp([-2, -62]).regions[0].reach).toEqual([{ from: 4, to: 24 }]);
  });

  it('has none beside the audience', () => {
    const { regions } = setUp([-12, -16], { azimuthDeg: 180 });
    expect(regions[0].reach).toEqual([]);
  });

  it('follows the plane of the section, and an array that looks against it', () => {
    const plain = setUp([-5, -12, -20]);
    const turned = withSectionPlane(plain.scene, { angleDeg: 180 });
    const against = layOutSplayRegions(turned, plain.array, speakers);
    const [{ from, to }] = plain.regions[1].reach;
    const [seen] = against[1].reach;
    expect(seen.to - seen.from).toBeCloseTo(to - from, 6);
  });
});

describe('the gap under the pointer', () => {
  const { regions } = setUp([-5, -12, -20, -34]);
  const [, middle] = regions;

  it('is found in the section between the two aims, and nowhere else', () => {
    regions.forEach(({ gap, corners }) => {
      const mean = (axis: 'u' | 'v'): number => corners.reduce((sum, c) => sum + c[axis] / 4, 0);
      expect(findSplayGapAt(regions, { u: mean('u'), v: mean('v') })).toBe(gap);
    });
    const [, end] = middle.corners;
    expect(findSplayGapAt(regions, { u: end.u - 0.2, v: end.v + 0.01 })).toBe(1);
    expect(findSplayGapAt(regions, { u: end.u, v: end.v - 0.5 })).toBeNull();
    expect(findSplayGapAt(regions, { u: 2, v: 8 })).toBeNull();
    expect(findSplayGapAt([], { u: 5, v: 3 })).toBeNull();
  });

  it('is found in the graph by its distance, the narrowest one when some lie over each other', () => {
    const [{ from, to }] = middle.reach;
    expect(findSplayGapOver(regions, (from + to) / 2)).toBe(1);
    expect(findSplayGapOver(regions, to + 0.1)).toBe(0);
    expect(findSplayGapOver(regions, 23)).toBe(0);
    expect(findSplayGapOver(regions, from - 0.1)).toBe(2);
    expect(findSplayGapOver(regions, 1)).toBeNull();
    const wide = { ...regions[0], gap: 7, reach: [{ from: 0, to: 30 }] };
    expect(findSplayGapOver([wide, ...regions], (from + to) / 2)).toBe(1);
    expect(findSplayGapOver([{ ...wide, reach: [] }], 5)).toBeNull();
  });
});

it('is drawn from box to ears and back, with its name inside the view', () => {
  const [region] = setUp([-12, -20]).regions;
  const drawn: { fills: number[][][]; lines: number[][][]; texts: [string, number, number][] } = {
    fills: [],
    lines: [],
    texts: [],
  };
  let path: number[][] = [];
  const calls: Record<string, unknown> = {
    beginPath: () => (path = []),
    moveTo: (x: number, y: number) => path.push([x, y]),
    lineTo: (x: number, y: number) => path.push([x, y]),
    fill: () => drawn.fills.push(path),
    stroke: () => drawn.lines.push(path),
    measureText: () => ({ width: 80 }),
    fillText: (text: string, x: number, y: number) => drawn.texts.push([text, x, y]),
  };
  const ctx = new Proxy({} as CanvasRenderingContext2D, {
    get: (_target, key) => calls[String(key)] ?? (() => undefined),
    set: () => true,
  });
  const draw = (centerX: number): void =>
    drawSplayRegion(ctx, region, { centerX, centerV: 0, pixelsPerMeter: 10 }, 400, 200);
  draw(0);
  const onScreen = region.corners.map(({ u, v }) => [200 + 10 * u, 100 - 10 * v]);
  expect(drawn.fills).toEqual([onScreen]);
  // The audience between the aims, from the nearer end to the farther one
  expect(drawn.lines).toContainEqual([
    [expect.closeTo(onScreen[2][0], 1), expect.closeTo(onScreen[2][1], 1)],
    [expect.closeTo(onScreen[1][0], 1), expect.closeTo(onScreen[1][1], 1)],
  ]);
  draw(100);
  expect(drawn.texts.map(([text]) => text)).toEqual(['Boxes 1 and 2', 'Boxes 1 and 2']);
  expect(nameSplayGap(4)).toBe('Boxes 5 and 6');
  for (const [, x, y] of drawn.texts) {
    expect(x).toBeGreaterThanOrEqual(6);
    expect(x + 80).toBeLessThanOrEqual(394);
    expect(y).toBeGreaterThanOrEqual(4);
  }
});
