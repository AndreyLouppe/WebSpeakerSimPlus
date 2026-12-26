// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Beside the reference tests of F10: change of shape, new breaks, overlaps, bounds, copies and words. */

import { describe, expect, it, vi } from 'vitest';
import { describeVenueCut } from './zone-text.js';
import { ProjectStore } from './project-store.js';
import { createEmptyScene, zoneOf } from './zone-test-scene.js';
import { copyToOtherSide, flipObjects, rotateObjects } from './group-edit.js';
import {
  addBreak,
  zoneToWorld,
  besideZone,
  isArcZone,
  outlineOf,
  shareInVenue,
  areaOf,
  boundsOf,
  changeShape,
  continueZone,
  copySlope,
  cornersOf,
  floorHeightAt,
  listOverlaps,
  middleOf,
  resolveZoneShape,
  withOrientation,
  worldToZone,
  type ZoneKind,
} from './zone-geometry.js';
import {
  describeBreaks,
  describeFloor,
  describeOutline,
  describeSpecialShape,
  describeZone,
  describeZoneShape,
} from './zone-text.js';

const sceneOf = (...zones: ReturnType<typeof zoneOf>[]) => ({
  ...createEmptyScene(),
  surfaces: zones,
});

describe('changeShape', () => {
  const start = zoneOf({ orientationDeg: 20, breaks: [{ d: 4, z: 1 }], yCenter: 3 });
  const kinds: ZoneKind[] = ['trapezoid', 'right-trapezoid', 'sector', 'ring'];

  it.each(kinds.flatMap((from) => kinds.map((to) => [from, to] as const)))(
    '%s to %s keeps the place, the direction, the floor and about the size',
    (from, to) => {
      const old = changeShape(start, from);
      const next = changeShape(old, to);
      const [a, b] = [resolveZoneShape(old), resolveZoneShape(next)];
      expect(b.kind).toBe(to);
      expect(b.front).toEqual(a.front);
      expect(b.depthM).toBe(a.depthM);
      expect(b.orientationDeg).toBe(20);
      expect(b.profile).toEqual(a.profile);
      // Between the two arcs the sweep stays, so the size follows from the radius
      if (from !== to && isArcZone(a) && isArcZone(b)) expect(b.sweepDeg).toBe(a.sweepDeg);
      else expect(Math.abs(areaOf(next) / areaOf(old) - 1)).toBeLessThan(0.05);
    },
  );

  it('is undone by the way back, apart from the measures of an arc, which change no figure', () => {
    const plain = zoneOf({});
    for (const kind of kinds) {
      const back = changeShape(changeShape(plain, kind), 'trapezoid');
      const { sweepDeg: _sweep, innerRadiusM: _radius, ...rest } = back;
      expect(rest).toStrictEqual(plain);
      expect(resolveZoneShape(back).profile).toEqual(resolveZoneShape(plain).profile);
      expect(areaOf(back)).toBe(areaOf(plain));
      expect(outlineOf(back)).toEqual(outlineOf(plain));
    }
  });

  it.each([
    ['ring', ['trapezoid', 'ring']],
    ['ring', ['sector', 'ring']],
    ['ring', ['right-trapezoid', 'sector', 'trapezoid', 'ring']],
    ['sector', ['trapezoid', 'sector']],
    ['sector', ['ring', 'sector']],
  ] as const)('keeps sweep and radius of a %s on the way %j', (start, way) => {
    const arc = {
      ...changeShape(zoneOf({}), start),
      sweepDeg: 60,
      ...(start === 'ring' && { innerRadiusM: 8 }),
    };
    const back = way.reduce<ReturnType<typeof zoneOf>>(
      (zone, kind) => changeShape(zone, kind),
      arc,
    );
    const { sweepDeg, innerRadiusM } = resolveZoneShape(back);
    expect([sweepDeg, innerRadiusM]).toEqual([60, start === 'ring' ? 8 : 0]);
  });

  it('keeps the defaults of an arc that names no measures', () => {
    const ring = zoneOf({ shape: 'ring' });
    const back = changeShape(changeShape(ring, 'trapezoid'), 'ring');
    expect(resolveZoneShape(back)).toMatchObject({ sweepDeg: 90, innerRadiusM: 5 });
  });

  it('keeps the size of an arc that has grown since', () => {
    const ring = { ...changeShape(zoneOf({}), 'ring'), sweepDeg: 120, innerRadiusM: 10 };
    const back = changeShape(ring, 'trapezoid');
    // Chords of 120°, 2·sin 60° times the radius
    expect(back).toMatchObject({ widthStart: 17.3, widthEnd: 34.6 });
  });

  it('takes the other straight side, and a zone that was entered backwards', () => {
    const left = changeShape(zoneOf({}), 'right-trapezoid');
    expect('straightSide' in left).toBe(false);
    expect(changeShape(left, 'right-trapezoid', 'right').straightSide).toBe('right');
    const backwards = zoneOf({ xStart: 14, xEnd: 4, widthStart: 6, zStart: 2 });
    const turned = withOrientation(changeShape(backwards, 'right-trapezoid'), 90);
    expect(turned).toMatchObject({ xStart: 4, xEnd: 14, widthStart: 12, widthEnd: 6, zEnd: 2 });
    expect(resolveZoneShape(turned).orientationDeg).toBe(90);
  });

  it('makes a very wide zone a larger ring, not one that goes around', () => {
    const wide = zoneOf({ widthStart: 60, widthEnd: 60 });
    const { sweepDeg, innerRadiusM } = resolveZoneShape(changeShape(wide, 'ring'));
    expect(sweepDeg).toBe(120);
    expect(innerRadiusM).toBeCloseTo(60 / ((120 * Math.PI) / 180) - 5, 1);
  });
});

describe('breaks', () => {
  it('adds one on the floor, between the last break and the back', () => {
    const once = addBreak(zoneOf({ zEnd: 1 }));
    expect(once.breaks).toEqual([{ d: 5, z: 0.5 }]);
    const twice = addBreak({ ...once, breaks: [{ d: 7, z: 0.2 }] });
    expect(twice.breaks).toEqual([
      { d: 7, z: 0.2 },
      { d: 8.5, z: 0.6 },
    ]);
    expect(floorHeightAt(twice, 12.5, 0)).toBeCloseTo(0.6, 9);
  });

  it('adds it in the last part that has room when the last break is at the back', () => {
    const next = addBreak(
      zoneOf({
        zEnd: 2,
        breaks: [
          { d: 4, z: 0 },
          { d: 10, z: 1 },
        ],
      }),
    );
    expect(next.breaks).toEqual([
      { d: 4, z: 0 },
      { d: 7, z: 0.5 },
      { d: 10, z: 1 },
    ]);
  });

  it('copies to a zone that was entered backwards, front to front', () => {
    const from = zoneOf({ zStart: 1, zEnd: 2, breaks: [{ d: 5, z: 1 }] });
    const copy = copySlope(from, zoneOf({ xStart: 40, xEnd: 20 }));
    expect(copy).toMatchObject({ xStart: 20, xEnd: 40, zStart: 1, zEnd: 2 });
    expect(copy.breaks).toEqual([{ d: 10, z: 1 }]);
  });
});

describe('the venue', () => {
  const plan = { xMin: 0, xMax: 20, yMin: -10, yMax: 10 };

  it.each([
    ['inside', {}, 1],
    ['along its edge', { xStart: 10, xEnd: 20 }, 1],
    ['half beyond', { xStart: 15, xEnd: 25 }, 0.5],
    ['beside', { yCenter: 30 }, 0],
    ['without an area', { xEnd: 4 }, 1],
    ['turned, a quarter beyond two edges', { xStart: 20, xEnd: 30, yCenter: 10, widthStart: 4 }, 0],
  ] as const)('holds the share of a zone %s', (_name, patch, share) => {
    expect(shareInVenue(zoneOf(patch), plan)).toBeCloseTo(share, 6);
  });

  it('is said to hold a part, or nothing', () => {
    expect(describeVenueCut(zoneOf({}), plan)).toBeNull();
    expect(describeVenueCut(zoneOf({ xStart: 16.6, xEnd: 26.6 }), plan)).toBe(
      'Only 34 % of this zone is inside the venue: the rest is not on the map and not counted. Enlarge the venue or move the zone.',
    );
    expect(describeVenueCut(zoneOf({ yCenter: 30 }), plan)).toBe(
      'This zone is outside the venue: it is not on the map and not counted. Enlarge the venue or move the zone.',
    );
    // Neither 0 nor 100 % of a zone that is partly inside
    expect(describeVenueCut(zoneOf({ xStart: 19.999, xEnd: 29.999 }), plan)).toContain('outside');
    expect(describeVenueCut(zoneOf({ xStart: 19.98, xEnd: 29.98 }), plan)).toContain('Only 1 %');
    expect(describeVenueCut(zoneOf({ xStart: 10.02, xEnd: 20.02 }), plan)).toContain('Only 99 %');
  });

  it('holds the share of a ring by its outline', () => {
    const ring = zoneOf({ shape: 'ring', sweepDeg: 360, innerRadiusM: 5, xStart: 35, xEnd: 40 });
    expect(shareInVenue(ring, { xMin: 20, xMax: 40, yMin: -20, yMax: 20 })).toBeCloseTo(1, 6);
    expect(shareInVenue(ring, { xMin: 20, xMax: 40, yMin: 0, yMax: 20 })).toBeCloseTo(0.5, 3);
  });
});

describe('a zone entered backwards', () => {
  it('keeps the breaks at their places when an edit turns it forwards, a step the same way round', () => {
    const backwards = zoneOf({
      xStart: 14,
      xEnd: 4,
      breaks: [
        { d: 4, z: 1 },
        { d: 4, z: 2 },
        { d: 12, z: 3 },
      ],
    });
    // From the old front at 14 m: 10 m deep, the step 4 m behind it, one break beyond the back
    expect(withOrientation(backwards, 0).breaks).toEqual([
      { d: -2, z: 3 },
      { d: 6, z: 2 },
      { d: 6, z: 1 },
    ]);
    expect(resolveZoneShape(backwards).profile).toHaveLength(2);
  });
});

describe('the breaks as typed', () => {
  const two = [
    { d: 8, z: 1 },
    { d: 4, z: 0 },
  ];
  const zoneIn = (store: ProjectStore) => store.scene.surfaces[0];

  it('are put in order within the undo step of the last value, and only right after it', () => {
    const store = new ProjectStore(sceneOf(zoneOf({})));
    store.setBreaks('zone', two, 'typed');
    store.settleBreaks('zone');
    expect(zoneIn(store).breaks).toEqual([two[1], two[0]]);
    store.undo();
    expect(zoneIn(store).breaks).toBeUndefined();
    // After an undo and a redo, ordering would take away what can be redone
    store.redo();
    store.undo();
    store.settleBreaks('zone');
    expect(store.redo()).toBe(true);
  });

  it('leave the time of later edits running', () => {
    let now = 1000;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const store = new ProjectStore(sceneOf(zoneOf({})));
    store.setBreaks('zone', two, 'typed');
    store.settleBreaks('zone');
    store.updateSurface('zone', { zEnd: 1 }, 'later');
    now += 5000;
    store.updateSurface('zone', { zEnd: 2 }, 'later');
    store.undo();
    expect(zoneIn(store).zEnd).toBe(1);
    clock.mockRestore();
  });
});

describe('besideZone', () => {
  it('turns a ring about its centre by the sweep, to the left, and the next one goes on', () => {
    const ring = zoneOf({ shape: 'ring', sweepDeg: 60, innerRadiusM: 6, zEnd: 2 });
    const next = besideZone(ring);
    const after = besideZone(next);
    // The centre lies 6 m in front of (4, 0)
    expect(resolveZoneShape(next)).toMatchObject({ orientationDeg: 60, sweepDeg: 60 });
    expect(resolveZoneShape(next).front.x).toBeCloseTo(-2 + 3, 9);
    expect(resolveZoneShape(next).front.y).toBeCloseTo(6 * Math.sin(Math.PI / 3), 9);
    expect(resolveZoneShape(after).orientationDeg).toBe(120);
    // They share a side: 60° further on at the same radius is the same floor
    for (const [zone, other] of [
      [ring, next],
      [next, after],
    ]) {
      const [p, q] = [
        zoneToWorld(zone, 4, (Math.PI / 6) * 10),
        zoneToWorld(other, 4, -(Math.PI / 6) * 10),
      ];
      expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeCloseTo(0, 9);
    }
    expect([next.id, next.name, after.name]).toEqual(['zone-2', 'Zone (2)', 'Zone (3)']);
    expect(next).toMatchObject({ zEnd: 2, innerRadiusM: 6, enabled: true });
    expect(listOverlaps(sceneOf(ring, next, after))).toEqual([]);
  });

  it('puts a sector beside, corner on corner, with its breaks', () => {
    const fan = zoneOf({
      shape: 'sector',
      sweepDeg: 45,
      orientationDeg: 170,
      breaks: [{ d: 3, z: 1 }],
    });
    const next = besideZone(fan);
    expect(resolveZoneShape(next)).toMatchObject({ orientationDeg: -145, front: { x: 4, y: 0 } });
    expect(next.breaks).toEqual(fan.breaks);
  });
});

describe('listOverlaps', () => {
  const area = (...zones: ReturnType<typeof zoneOf>[]): number =>
    listOverlaps(sceneOf(...zones))[0]?.areaM2 ?? 0;
  const second = (patch: Parameters<typeof zoneOf>[0]) => zoneOf({ id: 'b', ...patch });

  it('gives the area by hand', () => {
    const square = zoneOf({ widthStart: 10, widthEnd: 10 });
    expect(area(square, second({ xStart: 12, xEnd: 30, widthStart: 4, widthEnd: 4 }))).toBeCloseTo(
      8,
      9,
    );
    // A square and the same turned by 45° around its middle share an octagon: 2(√2 − 1) of it
    const [x, y] = [9 - 5 * Math.SQRT1_2, -5 * Math.SQRT1_2];
    const turned = second({
      xStart: x,
      xEnd: x + 10,
      yCenter: y,
      widthStart: 10,
      widthEnd: 10,
      orientationDeg: 45,
    });
    expect(area(square, turned)).toBeCloseTo(200 * (Math.SQRT2 - 1), 6);
    // Half a ring around (4 − 5, 0), and a square over its right half
    const ring = zoneOf({ shape: 'ring', sweepDeg: 180 });
    const half = second({ xStart: -1, xEnd: 40, yCenter: -20, widthStart: 40, widthEnd: 40 });
    expect(area(ring, half) / areaOf(ring)).toBeCloseTo(0.5, 3);
  });

  it('finds a sliver of a small angle, and nothing in zones side by side, behind or switched off', () => {
    const square = zoneOf({ widthStart: 10, widthEnd: 10 });
    // Turned by 2° around its corner: a triangle of 10² · tan 2° / 2, about
    const beside = second({ yCenter: 10, widthStart: 10, widthEnd: 10 });
    expect(listOverlaps(sceneOf(square, beside))).toEqual([]);
    const sliver = area(square, { ...beside, orientationDeg: -2 });
    expect(sliver).toBeGreaterThan(1.5);
    expect(sliver).toBeLessThan(2.1);
    expect(listOverlaps(sceneOf(square, { ...square, id: 'b', enabled: false }))).toEqual([]);
    for (const kind of ['trapezoid', 'right-trapezoid', 'sector', 'ring'] as const) {
      const zone = changeShape(zoneOf({ orientationDeg: 33, widthEnd: 40 }), kind);
      expect(listOverlaps(sceneOf(zone, continueZone(zone))), kind).toEqual([]);
    }
  });

  it('does not count the hole of a ring', () => {
    const ring = zoneOf({ shape: 'ring', sweepDeg: 360 });
    const inside = second({ xStart: -3, xEnd: 1, widthStart: 4, widthEnd: 4 });
    expect(listOverlaps(sceneOf(ring, inside))).toEqual([]);
  });
});

describe('places of a zone', () => {
  it('has the box of its outline, and exact edges without a turn', () => {
    expect(boundsOf(zoneOf({ xStart: 1.5, xEnd: 18.5, breaks: [{ d: 3, z: 4 }] }))).toEqual({
      xMin: 1.5,
      xMax: 18.5,
      yMin: -6,
      yMax: 6,
      zMax: 4,
    });
    const { xMin, xMax, yMax } = boundsOf(zoneOf({ shape: 'ring', sweepDeg: 360 }));
    expect([xMin, xMax, yMax].map((value) => Math.round(value * 10) / 10)).toEqual([-16, 14, 15]);
  });

  it('puts a name inside every shape', () => {
    for (const kind of ['trapezoid', 'right-trapezoid', 'sector', 'ring'] as const) {
      const zone = changeShape(zoneOf({ orientationDeg: 110, widthEnd: 20 }), kind, 'right');
      const { x, y } = middleOf(zone, 0.7, 0.5);
      expect(worldToZone(zone, x, y).isInside, kind).toBe(true);
      expect(worldToZone(zone, x, y).d).toBeCloseTo(7, 9);
    }
  });
});

describe('edits of zones alone', () => {
  const ref = { kind: 'surface', id: 'zone' } as const;

  it('turns one around its front point, and back without a field', () => {
    const scene = sceneOf(zoneOf({}));
    const turned = rotateObjects(scene, [ref], 40);
    expect(turned.surfaces[0]).toMatchObject({
      xStart: 4,
      xEnd: 14,
      yCenter: 0,
      orientationDeg: 40,
    });
    expect(rotateObjects(turned, [ref], -40).surfaces[0]).toStrictEqual(scene.surfaces[0]);
  });

  it('copies a zone on the center line to the other side only when that is another place', () => {
    const copies = (patch: Parameters<typeof zoneOf>[0]): number =>
      copyToOtherSide(sceneOf(zoneOf(patch)), [ref]).created.length;
    expect(copies({})).toBe(0);
    expect(copies({ shape: 'ring' })).toBe(0);
    expect(copies({ orientationDeg: 180 })).toBe(0);
    expect(copies({ orientationDeg: 25 })).toBe(1);
    expect(copies({ shape: 'right-trapezoid', widthEnd: 20 })).toBe(1);
  });

  it('changes the straight side in a flip', () => {
    const scene = sceneOf(zoneOf({ shape: 'right-trapezoid', widthEnd: 20 }));
    const flipped = flipObjects(scene, [ref]);
    expect(flipped.surfaces[0].straightSide).toBe('right');
    expect(flipObjects(flipped, [ref]).surfaces[0]).toStrictEqual(scene.surfaces[0]);
  });
});

describe('zones in words', () => {
  it('says nothing about a zone along X with one slope', () => {
    const plain = zoneOf({ zEnd: 1 });
    expect([describeZone(plain), describeSpecialShape(plain), describeBreaks(plain)]).toEqual([
      null,
      null,
      null,
    ]);
    expect(describeFloor(plain)).toBe('10 % up for 10 m');
  });

  it('names shape, direction, steps and slopes', () => {
    const zone = zoneOf({
      shape: 'ring',
      sweepDeg: 70,
      orientationDeg: -30,
      zEnd: -0.32,
      breaks: [
        { d: 6, z: 0 },
        { d: 6, z: 0.5 },
        { d: 6, z: 0 },
      ],
    });
    expect(describeZoneShape(zone)).toBe('Ring sector, 70° wide, inner radius 5 m');
    expect(describeZone(zone)).toBe(
      'Ring sector, 70° wide, inner radius 5 m, turned to −30°; floor level for 6 m, ' +
        'then a step of 0.5 m up, then a step of 0.5 m down, then 8 % down for 4 m',
    );
    expect(describeSpecialShape(zoneOf({ shape: 'right-trapezoid', straightSide: 'right' }))).toBe(
      'Right-angled, right side straight',
    );
  });

  it('gives the corners in order', () => {
    const turned = zoneOf({ orientationDeg: 90 });
    expect(describeOutline(turned)).toBe(
      'front at (4, 0), 10 m deep, corners (10, 0), (10, 10), (−2, 10), (−2, 0)',
    );
    expect(describeOutline(zoneOf({ shape: 'sector' }))).toBe(
      'corner at (4, 0), 10 m deep, back arc from (11.07, −7.07) to (11.07, 7.07)',
    );
    const right = zoneOf({ shape: 'right-trapezoid', widthEnd: 20 });
    expect(describeOutline(right)).toContain('corners (4, −6), (14, −14), (14, 6), (4, 6)');
    expect(describeOutline({ ...right, straightSide: 'right' })).toContain(
      'corners (4, −6), (14, −6), (14, 14), (4, 6)',
    );
    expect(cornersOf(zoneOf({ shape: 'sector' }))[3]).toEqual({ x: 4, y: 0 });
  });
});
