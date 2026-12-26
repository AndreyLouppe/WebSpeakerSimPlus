// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** The handles of a zone in the plan: AC6 of `docs/parity/features/F10-zone-shapes.md`. */

import { describe, expect, it, vi } from 'vitest';
import { ProjectStore } from '../model/project-store.js';
import type { AudienceSurface, VirtualMicInstance } from '../model/project-types.js';
import { resolveSectionPlane, withSectionPlane } from '../model/section-plane.js';
import { resolveZoneShape } from '../model/zone-geometry.js';
import { createEmptyScene, zoneOf } from '../model/zone-test-scene.js';
import { paintViewportCadOverlay } from './canvas-cad-painter.js';
import { screenToWorld, worldToScreen, type ViewportCamera2D } from './viewport-coords.js';
import { ViewportGestureController } from './viewport-interaction.js';
import type { ZoneHandle, ZoneHandlePart } from './zone-handles.js';

const [WIDTH, HEIGHT] = [1000, 800];
/** 20 px for one metre: the zone of the tests is 200 px deep and 240 px wide. */
const CAMERA: ViewportCamera2D = { centerX: 9, centerV: 0, pixelsPerMeter: 20 };
type Xy = readonly [number, number];
type Modifiers = Partial<Pick<PointerEvent, 'ctrlKey' | 'metaKey' | 'shiftKey'>>;

const micAt = (x: number, y: number): VirtualMicInstance => ({
  ...new ProjectStore().scene.virtualMics[0],
  id: `mic-${x}-${y}`,
  enabled: true,
  position: { x, y, z: 1.6 },
});

/** The zone, selected alone, with the section out of the way. */
function setUp(
  patch: Partial<AudienceSurface> = {},
  { camera = CAMERA, mics = [] as VirtualMicInstance[], mode = 'plan' as 'plan' | 'section' } = {},
) {
  const store = new ProjectStore(
    withSectionPlane(
      {
        ...createEmptyScene(),
        surfaces: [zoneOf({ id: 'other', xStart: 30, xEnd: 40 }), zoneOf(patch)],
        virtualMics: mics,
      },
      { sliceYM: 500 },
    ),
  );
  store.setSelection({ kind: 'surface', id: 'zone' });
  let hasPanned = false;
  const gestures = new ViewportGestureController(
    mode,
    store,
    () => (hasPanned = true),
    () => undefined,
  );
  const handles = (): readonly ZoneHandle[] =>
    gestures.layOutZoneHandles(camera, WIDTH, HEIGHT)?.handles ?? [];
  const placeOf = (part: ZoneHandlePart): Xy => {
    const at = handles().find((handle) => handle.part === part)!.at;
    const { u, v } = screenToWorld(camera, WIDTH, HEIGHT, at.px, at.py);
    return [u, v];
  };
  const down = ([u, v]: Xy, ev: Modifiers = {}): void => {
    const { px, py } = worldToScreen(camera, WIDTH, HEIGHT, u, v);
    gestures.onPointerDown({ button: 0, ...ev } as PointerEvent, camera, WIDTH, HEIGHT, px, py);
  };
  const move = ([u, v]: Xy, ev = { shiftKey: false }): void => {
    const { px, py } = worldToScreen(camera, WIDTH, HEIGHT, u, v);
    gestures.onPointerMove(camera, WIDTH, HEIGHT, px, py, ev);
  };
  const readout = (): string | null | undefined =>
    gestures.layOutZoneHandles(camera, WIDTH, HEIGHT)?.readout;
  const zone = (): AudienceSurface => store.scene.surfaces.find(({ id }) => id === 'zone')!;
  /** Takes a handle from its middle through places, and lets it go. */
  const drag = (part: ZoneHandlePart, ...places: readonly Xy[]): string | null | undefined => {
    down(placeOf(part));
    places.forEach((place) => move(place));
    const text = readout();
    gestures.onPointerUp();
    return text;
  };
  return {
    store,
    gestures,
    handles,
    placeOf,
    down,
    move,
    drag,
    readout,
    zone,
    hasPanned: () => hasPanned,
  };
}

const partsOf = (handles: readonly ZoneHandle[]): string[] => handles.map(({ part }) => part);
const near = ([x, y]: Xy): unknown[] => [expect.closeTo(x, 6), expect.closeTo(y, 6)];
/** Without the last bits of a sum. */
const numbersOf = (zone: AudienceSurface): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(zone).map(([key, value]) => [
      key,
      typeof value === 'number' ? Number(value.toFixed(6)) : (value as unknown),
    ]),
  );
const polar = (angleDeg: number, radius: number, [x, y]: Xy = [0, 0]): Xy => [
  x + radius * Math.cos((angleDeg * Math.PI) / 180),
  y + radius * Math.sin((angleDeg * Math.PI) / 180),
];

describe('where the handles are', () => {
  it('stand on a turned trapezoid: middle, rod in front, middle of the back, back left corner', () => {
    // 90°: 10 m along +Y from (4, 0), left is −X
    const { placeOf, handles } = setUp({ orientationDeg: 90, widthEnd: 8 });
    expect(partsOf(handles())).toEqual(['move', 'turn', 'depth', 'size']);
    expect(placeOf('move')).toEqual(near([4, 5]));
    expect(placeOf('turn')).toEqual(near([4, -2]));
    expect(placeOf('depth')).toEqual(near([4, 10]));
    expect(placeOf('size')).toEqual(near([0, 10]));
    expect(handles().map(({ cursor }) => cursor)).toEqual([
      'move',
      'grab',
      'ns-resize',
      'ew-resize',
    ]);
  });

  it('stand on the arcs of a ring', () => {
    // Center (−1, 0), radii 5 and 15
    const { placeOf } = setUp({ shape: 'ring', sweepDeg: 60, innerRadiusM: 5 });
    expect(placeOf('move')).toEqual(near([9, 0]));
    expect(placeOf('depth')).toEqual(near([14, 0]));
    expect(placeOf('size')).toEqual(near(polar(30, 15, [-1, 0])));
  });

  it.each([
    ['left', -6],
    ['right', 6],
  ] as const)(
    'of a right-angled zone, take the corner beside the %s side',
    (straightSide, sign) => {
      const { placeOf } = setUp({ shape: 'right-trapezoid', straightSide, widthEnd: 8 });
      expect(placeOf('size')).toEqual(near([14, sign === -6 ? -2 : 2]));
    },
  );

  it('are those of one visible zone selected alone, in the plan', () => {
    expect(setUp({}, { mode: 'section' }).handles()).toEqual([]);
    expect(setUp({ enabled: false }).handles()).toEqual([]);
    const { store, handles } = setUp();
    store.toggleSelectedObject({ kind: 'surface', id: 'other' });
    expect(handles()).toEqual([]);
    store.setSelection({ kind: 'surface', id: 'zone' });
    expect(handles()).toHaveLength(4);
    store.setSelectSeveral(true);
    expect(handles()).toEqual([]);
    store.setSelectSeveral(false);
    store.setSelection(null);
    expect(handles()).toEqual([]);
  });

  it('leave out the least useful first on a small zone, and never cover each other', () => {
    const at = (pixelsPerMeter: number): string[] => {
      const handles = setUp({}, { camera: { ...CAMERA, pixelsPerMeter } }).handles();
      handles.forEach((a, i) =>
        handles.slice(i + 1).forEach((b) => {
          expect(Math.hypot(a.at.px - b.at.px, a.at.py - b.at.py)).toBeGreaterThanOrEqual(28);
        }),
      );
      return partsOf(handles);
    };
    expect(at(6)).toEqual(['move', 'turn', 'depth', 'size']);
    expect(at(5)).toEqual(['move', 'turn', 'size']);
    expect(at(1.5)).toEqual(['move', 'turn']);
    expect(partsOf(setUp({ xEnd: 4 }).handles())).toEqual(['move']);
  });

  it('stand clear of a microphone, which is taken before them', () => {
    const { placeOf, down, move, gestures, store, zone } = setUp({}, { mics: [micAt(9, 0)] });
    const [x, y] = placeOf('move');
    expect(Math.hypot(x - 9, y)).toBeGreaterThanOrEqual(1.4);
    const before = zone();
    down([9, 0]);
    move([9, 2]);
    gestures.onPointerUp();
    expect(store.scene.virtualMics[0].position.y).toBeCloseTo(2, 9);
    expect(zone()).toBe(before);
  });

  it('keep the middle one in a crowd of microphones, for its rim', () => {
    const mics = Array.from({ length: 121 }, (_, i) => micAt(4 + (i % 11), Math.floor(i / 11) - 5));
    const { placeOf, handles } = setUp({}, { mics });
    expect(partsOf(handles())).toEqual(['move', 'turn']);
    expect(placeOf('move')).toEqual(near([9, 0]));
  });

  it('stand clear of the handle and the label of the section', () => {
    const { store, gestures, placeOf } = setUp();
    store.setSectionPlane({ sliceYM: 0 });
    const zoomed = { centerX: 10, centerV: 0, pixelsPerMeter: 48 };
    const at = gestures.layOutZoneHandles(zoomed, WIDTH, HEIGHT)!;
    expect(partsOf(at.handles)).toEqual(['move', 'turn', 'depth', 'size']);
    expect(placeOf('depth')).toEqual(near([14, 0]));
    // Where the label lies on the back edge, the handle goes aside along it
    const behind = { centerX: 5, centerV: 0, pixelsPerMeter: 48 };
    const depth = gestures
      .layOutZoneHandles(behind, WIDTH, HEIGHT)!
      .handles.find(({ part }) => part === 'depth')!;
    expect(depth.spot.aside).not.toBe(0);
  });

  it('leave the corner to the colour scale', () => {
    const { gestures } = setUp({ yCenter: -8 });
    const partsAt = (centerX: number): string[] =>
      partsOf(gestures.layOutZoneHandles({ ...CAMERA, centerX }, WIDTH, HEIGHT)!.handles);
    // The right corner of the back, at (14, −14), is no way out: its left one is under a microphone
    const covered = setUp({ yCenter: -13 }, { mics: [micAt(14, -7)] });
    const under = { ...CAMERA, centerX: -8 };
    expect(partsAt(-8)).toContain('size');
    expect(partsOf(covered.gestures.layOutZoneHandles(under, WIDTH, HEIGHT)!.handles)).toEqual([
      'move',
      'turn',
      'depth',
    ]);
  });

  it('stay in view when the middle is not', () => {
    const { gestures } = setUp();
    const camera = { centerX: 4, centerV: 0, pixelsPerMeter: 110 };
    const { handles } = gestures.layOutZoneHandles(camera, WIDTH, HEIGHT)!;
    const move = handles.find(({ part }) => part === 'move')!;
    expect(move.at.px).toBeLessThan(WIDTH);
    expect(partsOf(handles)).not.toContain('depth');
  });
});

describe('a drag of a handle', () => {
  it('moves the zone without turning it, in steps of 5 cm, with its heights', () => {
    const breaks = [{ d: 3, z: 0.5 }];
    const { zone, drag, store, placeOf } = setUp({ orientationDeg: 30, breaks });
    const before = zone();
    const [x, y] = placeOf('move');
    expect(drag('move', [x + 1, y], [x + 2.02, y - 3.01])).toBe('Front X 6.00 m, Y -3.00 m');
    expect(numbersOf(zone())).toEqual({ ...before, xStart: 6, xEnd: 16, yCenter: -3 });
    store.undo();
    expect(zone()).toEqual(before);
    expect(store.canUndo).toBe(false);
  });

  it('turns it around its front point, by the angle of the pointer in whole degrees', () => {
    const { zone, drag, store } = setUp({ orientationDeg: 12.5 });
    const before = zone();
    // The ball stands behind the front point, at 192.5°
    const text = drag('turn', polar(220, 2, [4, 0]), polar(192.5 + 40.3, 5, [4, 0]));
    expect(text).toBe('Direction 52.5°');
    expect(zone()).toEqual({ ...before, orientationDeg: 52.5 });
    store.undo();
    expect(zone()).toEqual(before);
  });

  it('turns to the multiples of 15° with Shift, and leaves no field at 0°', () => {
    const { zone, down, move, placeOf, gestures } = setUp({ orientationDeg: 12.5 });
    down(placeOf('turn'), { shiftKey: true });
    move(polar(192.5 + 20, 3, [4, 0]), { shiftKey: true });
    expect(zone().orientationDeg).toBe(30);
    move(polar(180, 3, [4, 0]), { shiftKey: true });
    expect(zone()).not.toHaveProperty('orientationDeg');
    move(polar(5, 3, [4, 0]), { shiftKey: true });
    expect(zone().orientationDeg).toBe(180);
    gestures.onPointerUp();
  });

  it('changes the depth along the direction, and not under 0.5 m; the breaks stay', () => {
    const breaks = [
      { d: 3, z: 0 },
      { d: 8, z: 1 },
    ];
    const { zone, drag, placeOf } = setUp({ orientationDeg: 90, breaks, zEnd: 2 });
    expect(placeOf('depth')).toEqual(near([4, 10]));
    // Beside the way, 3 m to the right
    expect(drag('depth', [7, 6.41])).toBe('Depth 6.40 m · last part 58.8 % up');
    expect(numbersOf(zone())).toEqual(
      numbersOf(zoneOf({ orientationDeg: 90, breaks, zEnd: 2, xEnd: 10.4 })),
    );
    expect(resolveZoneShape(zone()).profile.map(({ d }) => Number(d.toFixed(6)))).toEqual([
      0, 3, 6.4,
    ]);
    // From 6.4 m, where the last part was 58.8 % up
    expect(drag('depth', [4, -9])).toBe('Depth 0.50 m · last part 400 % up');
    expect(zone().breaks).toEqual(breaks);
  });

  it('does not make a sector grow again behind its corner', () => {
    const { zone, drag } = setUp({ shape: 'sector', sweepDeg: 90 });
    expect(drag('depth', [4, 7])).toBe('Depth 7.00 m');
    expect(resolveZoneShape(zone()).depthM).toBeCloseTo(7, 9);
    expect(drag('depth', [5, 0], [-2, 0.1])).toBe('Depth 0.50 m');
  });

  it('changes the back width on both sides, or on the slanted side alone, down to 0', () => {
    const both = setUp({ widthEnd: 8 });
    expect(both.drag('size', [13, 5.02])).toBe('Back width 10.05 m');
    expect(numbersOf(both.zone())).toEqual(zoneOf({ widthEnd: 10.05 }));
    expect(both.drag('size', [14, -3])).toBe('Back width 0.00 m');

    const one = setUp({ widthEnd: 8, shape: 'right-trapezoid' });
    // Straight on the left at 6, so the back goes from −2 to −5
    expect(one.drag('size', [14, -5])).toBe('Back width 11.00 m');
    const other = setUp({ widthEnd: 8, shape: 'right-trapezoid', straightSide: 'right' });
    expect(other.drag('size', [14, 5])).toBe('Back width 11.00 m');
  });

  it('changes the sweep angle as seen from the center of a ring, from 1 to 360°', () => {
    const ring = { shape: 'ring', sweepDeg: 60, innerRadiusM: 5 } as const;
    const from = (angle: number): Xy => polar(angle, 12, [-1, 0]);
    const { zone, drag, store, down, move, placeOf, gestures } = setUp(ring);
    expect(drag('size', from(45.2))).toBe('Sweep angle 90°');
    expect(zone()).toEqual(zoneOf({ ...ring, sweepDeg: 90 }));
    // Through the seam it stays full, and comes back from there
    down(placeOf('size'));
    [90, 135, 175, 200, 240].forEach((angle) => move(from(angle)));
    expect(zone().sweepDeg).toBe(360);
    [200, 175, 90].forEach((angle) => move(from(angle)));
    expect(zone().sweepDeg).toBe(180);
    [45, 5, -20, -90].forEach((angle) => move(from(angle)));
    expect(zone().sweepDeg).toBe(1);
    move(from(-20));
    move(from(31), { shiftKey: true });
    expect(zone().sweepDeg).toBe(60);
    gestures.onPointerUp();
    store.undo();
    expect(zone().sweepDeg).toBe(90);
  });

  it('works at the right corner too, when a microphone is on the left one', () => {
    const wide = setUp({ widthEnd: 8 }, { mics: [micAt(14, 4)] });
    expect(wide.placeOf('size')).toEqual(near([14, -4]));
    expect(wide.drag('size', [14, -5])).toBe('Back width 10.00 m');

    const ring = { shape: 'ring', sweepDeg: 60, innerRadiusM: 5 } as const;
    const [x, y] = polar(30, 15, [-1, 0]);
    const round = setUp(ring, { mics: [micAt(x, y)] });
    expect(round.placeOf('size')).toEqual(near([x, -y]));
    expect(round.drag('size', polar(-45, 15, [-1, 0]))).toBe('Sweep angle 90°');
  });

  it('is one undo step, however long the pointer rests', () => {
    const { store, zone, down, move, placeOf, gestures } = setUp();
    const before = zone();
    const clock = vi.spyOn(performance, 'now');
    clock.mockReturnValue(1_000);
    down(placeOf('depth'));
    move([15, 0]);
    clock.mockReturnValue(60_000);
    move([16, 0]);
    gestures.onPointerUp();
    clock.mockRestore();
    expect(numbersOf(zone())).toMatchObject({ xEnd: 16 });
    store.undo();
    expect(zone()).toEqual(before);
  });

  it('keeps what is seen of a zone that was entered backwards', () => {
    const backwards = {
      xStart: 14,
      xEnd: 4,
      widthStart: 6,
      zStart: 2,
      breaks: [{ d: 5, z: 9 }],
      shape: 'ring',
    } as const;
    const { zone, drag, placeOf, store } = setUp(backwards);
    expect(placeOf('depth')).toEqual(near([14, 0]));
    expect(placeOf('size')).toEqual(near([14, 3]));
    drag('move', [10, 0]);
    expect(zone()).toEqual(zoneOf({ ...backwards, xStart: 15, xEnd: 5 }));
    store.undo();
    // Turned forwards, the break is as far from the other end, at the same place
    const breaks = [{ d: 5, z: 9 }];
    drag('depth', [16, 0]);
    expect(zone()).toEqual(zoneOf({ xEnd: 16, widthEnd: 6, zEnd: 2, breaks }));
    store.undo();
    drag('turn', polar(270, 3, [4, 0]));
    expect(zone()).toEqual(zoneOf({ orientationDeg: 90, widthEnd: 6, zEnd: 2, breaks }));
  });

  it('says the slope of the last part when the depth changes it or leaves a break out', () => {
    // 10 m deep: level for 6 m, then 20 % up
    const sloped = { zEnd: 0.8, breaks: [{ d: 6, z: 0 }] };
    const { drag, store } = setUp(sloped);
    expect(drag('depth', [16, 0])).toBe('Depth 12.00 m · last part 13.3 % up');
    store.undo();
    expect(drag('depth', [9, 0])).toBe('Depth 5.00 m · last part 16 % up');
    store.undo();
    expect(drag('depth', [16, 0], [14, 0])).toBe('Depth 10.00 m');
  });

  it('says it for one slope too, not for level ground nor a step at the back', () => {
    expect(setUp({ zStart: 1 }).drag('depth', [12, 0])).toBe(
      'Depth 8.00 m · last part 12.5 % down',
    );
    expect(setUp().drag('depth', [12, 0])).toBe('Depth 8.00 m');
    const stepped = { zEnd: 1, breaks: [{ d: 10, z: 0 }] };
    // Pulled out, the step stays and the floor rises again behind it
    expect(setUp(stepped).drag('depth', [16, 0])).toBe('Depth 12.00 m · last part 50 % up');
    // Pulled in, the step is left out: one slope from front to back
    expect(setUp(stepped).drag('depth', [12, 0])).toBe('Depth 8.00 m · last part 12.5 % up');
  });

  it('takes along a section that is attached to the zone', () => {
    const { store, drag } = setUp();
    store.attachSection({ kind: 'zone', id: 'zone' });
    drag('turn', polar(210, 3, [4, 0]));
    expect(resolveSectionPlane(store.scene).angleDeg).toBe(30);
    expect(resolveSectionPlane(store.scene).attachedTo?.id).toBe('zone');
  });
});

describe('the depth handle', () => {
  it('takes another place on the back edge when the move handle stands near the first one', () => {
    // Microphones send the move handle back to 8 of 10 m, 20 px from the middle of the back edge
    const mics = [micAt(9, 0), micAt(6, 0)];
    const camera = { ...CAMERA, pixelsPerMeter: 10 };
    const { placeOf } = setUp({}, { camera, mics });
    expect(placeOf('move')).toEqual(near([12, 0]));
    const [x, y] = placeOf('depth');
    expect(x).toBeCloseTo(14, 6);
    expect(Math.abs(y)).toBeGreaterThan(1);
  });
});

describe('a press', () => {
  it('that moves by less than 3 px, or comes back, changes nothing', () => {
    const { store, zone, down, move, gestures, readout } = setUp({ xStart: 4.02, xEnd: 14 });
    const before = zone();
    const [x, y] = [9.01, 0];
    down([x, y]);
    move([x + 0.14, y]);
    expect(readout()).toBeNull();
    expect(zone()).toBe(before);
    move([x + 0.16, y]);
    expect(readout()).toBe('Front X 4.20 m, Y 0.00 m');
    gestures.onPointerCancel();
    move([x + 5, y]);
    expect(numbersOf(zone())).toMatchObject({ xStart: 4.2, xEnd: 14.18 });
    expect(readout()).toBeNull();
    store.undo();
    expect(store.canUndo).toBe(false);
  });

  it('beside the handles moves the view, and with Shift on the middle it measures', () => {
    const { zone, down, move, gestures, placeOf, hasPanned } = setUp();
    const before = zone();
    down([9, 1]);
    move([12, 1]);
    gestures.onPointerUp();
    expect(hasPanned()).toBe(true);
    down(placeOf('move'), { shiftKey: true });
    move([12, 1], { shiftKey: true });
    expect(gestures.rulerOverlay).not.toBeNull();
    expect(zone()).toBe(before);
  });

  it('with Ctrl on a handle takes the zone out of the selection', () => {
    const { store, zone, down, gestures, placeOf } = setUp();
    const before = zone();
    down(placeOf('move'), { ctrlKey: true });
    gestures.onPointerUp();
    expect(store.selectedObjects).toEqual([]);
    expect(zone()).toBe(before);
  });

  it('while dragging shows the grabbed handle alone, where it was taken on the zone', () => {
    const { down, move, handles, placeOf } = setUp({}, { mics: [micAt(9, 0), micAt(12, 0)] });
    const [x, y] = placeOf('move');
    down([x, y]);
    move([x + 3, y]);
    expect(partsOf(handles())).toEqual(['move']);
    expect(placeOf('move')).toEqual(near([x + 3, y]));
  });
});

describe('the picture on the screen', () => {
  /** What is written, and every path with the middle of its points, in meters. */
  function paint({ store, gestures }: ReturnType<typeof setUp>, isOnScreen: boolean) {
    const texts: string[] = [];
    const paths: { runs: Xy[]; middle: Xy }[] = [];
    let points: Xy[] = [];
    const add = (px: number, py: number): void => {
      const { u, v } = screenToWorld(CAMERA, WIDTH, HEIGHT, px, py);
      points.push([u, v]);
    };
    const keep = (): void => {
      const mean = (axis: 0 | 1): number =>
        points.reduce((sum, point) => sum + point[axis], 0) / points.length;
      paths.push({ runs: points, middle: [mean(0), mean(1)] });
    };
    const calls = {
      beginPath: () => (points = []),
      moveTo: add,
      lineTo: add,
      arc: add,
      fill: keep,
      stroke: keep,
      measureText: (text: string) => ({ width: 6 * text.length }),
      fillText: (text: string) => texts.push(text),
    };
    const ctx = new Proxy(calls, {
      get: (target, key) => Reflect.get(target, key) ?? (() => undefined),
    });
    paintViewportCadOverlay(ctx as unknown as CanvasRenderingContext2D, {
      mode: 'plan',
      scene: store.scene,
      speakerMap: new Map(),
      selected: store.selectedEntity,
      virtualMicResponses: [],
      camera: CAMERA,
      cssWidth: WIDTH,
      cssHeight: HEIGHT,
      ruler: null,
      ...(isOnScreen && { zoneHandles: gestures.layOutZoneHandles(CAMERA, WIDTH, HEIGHT) }),
    });
    return { texts, paths };
  }

  it('says the value beside the handle, which a saved picture does not have', () => {
    const setup = setUp();
    setup.down(setup.placeOf('depth'));
    setup.move([15, 0]);
    expect(paint(setup, true).texts).toContain('Depth 11.00 m');
    expect(paint(setup, false).texts).not.toContain('Depth 11.00 m');
  });

  it('shows each handle where the pointer finds it, with a rod from the front to the ball', () => {
    const setup = setUp({ orientationDeg: 30, widthEnd: 8 });
    const { paths } = paint(setup, true);
    for (const part of ['move', 'turn', 'depth', 'size'] as const) {
      expect(paths.map(({ middle }) => middle)).toContainEqual(near(setup.placeOf(part)));
    }
    const rod = [near([4, 0]), near(setup.placeOf('turn'))];
    // Twice: with its dark edge
    const isRod = ({ runs }: { readonly runs: readonly Xy[] }): boolean =>
      runs.length === 2 && Math.hypot(runs[0][0] - 4, runs[0][1]) < 1e-6;
    expect(paths.filter(isRod).map(({ runs }) => runs)).toEqual([rod, rod]);
    const saved = paint(setup, false).paths.map(({ middle }) => middle);
    expect(saved).not.toContainEqual(near(setup.placeOf('size')));
  });
});
