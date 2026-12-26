// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** The line of the section in the plan, and what stands beside the plane: F09 of `docs/parity`. */

import { describe, expect, it } from 'vitest';
import { ProjectStore } from '../model/project-store.js';
import type { ProjectScene } from '../model/project-types.js';
import { placeInView, resolveSectionPlane, worldToSection } from '../model/section-plane.js';
import { evaluateSectionGrid } from '../physics/summation-solver.js';
import { drawPointSources } from './cad-entity-painter.js';
import { paintViewportCadOverlay } from './canvas-cad-painter.js';
import { layOutSectionLine, sectionLineLabel } from './section-line.js';
import { selectHeatmapGrid } from './software-heatmap.js';
import { worldToScreen, type ViewportCamera2D } from './viewport-coords.js';
import { hitTestViewport, ViewportGestureController } from './viewport-interaction.js';

const WIDTH = 900;
const HEIGHT = 600;
const CAMERA: ViewportCamera2D = { centerX: 7, centerV: 0, pixelsPerMeter: 30 };

const planeOf = (store: ProjectStore) => resolveSectionPlane(store.scene);

function lineOf(scene: ProjectScene) {
  const layout = layOutSectionLine(scene, CAMERA, WIDTH, HEIGHT);
  if (!layout) throw new Error('The line is out of sight.');
  return layout;
}

function setUp(store: ProjectStore, mode: 'plan' | 'section' = 'plan') {
  const gestures = new ViewportGestureController(
    mode,
    store,
    () => undefined,
    () => undefined,
  );
  const drag = (
    from: { px: number; py: number },
    to: { px: number; py: number },
    shiftKey = false,
  ): void => {
    const ev = { button: 0, shiftKey } as PointerEvent;
    gestures.onPointerDown(ev, CAMERA, WIDTH, HEIGHT, from.px, from.py);
    for (const share of [0.3, 0.7, 1]) {
      const px = from.px + (to.px - from.px) * share;
      const py = from.py + (to.py - from.py) * share;
      gestures.onPointerMove(CAMERA, WIDTH, HEIGHT, px, py, ev);
    }
    gestures.onPointerUp();
  };
  return { gestures, drag };
}

describe('the line of the section in the plan', () => {
  it.each([0, 45, 90, 135, 180, -35, -90, -170])('at %s°, keeps its label in the view', (angle) => {
    const store = new ProjectStore();
    store.setSectionPlane({ angleDeg: angle, throughXM: 8, sliceYM: 1 });
    const { pill, handle } = lineOf(store.scene);
    expect(pill.x).toBeGreaterThanOrEqual(9.9);
    expect(pill.x + pill.w).toBeLessThanOrEqual(WIDTH - 9.9);
    expect(pill.y).toBeGreaterThanOrEqual(9.9);
    expect(pill.y + pill.h).toBeLessThanOrEqual(HEIGHT - 9.9);
    // The colour scale lies in the corner
    expect(pill.x + pill.w > WIDTH - 206 && pill.y + pill.h > HEIGHT - 42).toBe(false);
    const { kind } = hitTestViewport(
      'plan',
      store.scene,
      CAMERA,
      WIDTH,
      HEIGHT,
      handle.px,
      handle.py,
    ) ?? { kind: null };
    expect(kind).toBe('slice-handle');
  });

  it('keeps its handle clear of a microphone on the line', () => {
    const store = new ProjectStore();
    const { handle } = lineOf(store.scene);
    const x = CAMERA.centerX + (handle.px - WIDTH / 2) / CAMERA.pixelsPerMeter;
    store.updateVirtualMic('mic-foh', { position: { x, y: 0, z: 1.6 } });
    expect(Math.hypot(lineOf(store.scene).handle.px - handle.px)).toBeGreaterThanOrEqual(26);
  });

  it('cuts a long name', () => {
    const store = new ProjectStore();
    store.updatePointSource('ps-main-l', { name: 'Main hang of the left side of the stage' });
    store.attachSection({ kind: 'source', id: 'ps-main-l' });
    expect(sectionLineLabel(planeOf(store), 900)).toBe('Section −12° · Main hang of the left s…');
    expect(sectionLineLabel(planeOf(store), 250)).toBe('Section −12° · Main ha…');
  });

  it('dragged by its label, moves at right angles to itself and becomes free, in one step', () => {
    const store = new ProjectStore();
    store.attachSection({ kind: 'source', id: 'ps-main-l' });
    const before = planeOf(store);
    const { pill } = lineOf(store.scene);
    const from = { px: pill.x + pill.w / 2, py: pill.y + pill.h / 2 };
    // 3 m to the side, and 2 m along the line, which do not count
    const [u, n] = [-12, 78].map((deg) => (deg * Math.PI) / 180);
    const dx = 2 * Math.cos(u) + 3 * Math.cos(n);
    const dy = 2 * Math.sin(u) + 3 * Math.sin(n);
    setUp(store).drag(from, { px: from.px + 30 * dx, py: from.py - 30 * dy });
    const after = planeOf(store);
    expect(after).toMatchObject({ angleDeg: -12, attachedTo: null });
    const moved = worldToSection(before, { x: after.xM, y: after.yM, z: 0 });
    expect(moved.offM).toBeCloseTo(3, 2);
    expect(moved.d).toBeCloseTo(0, 2);
    store.undo();
    expect(planeOf(store)).toEqual(before);
  });

  it.each([
    [false, 33],
    [true, 30],
  ])('turned by its handle (Shift: %s), ends at %s° around its point', (shift, expected) => {
    const store = new ProjectStore();
    store.setSectionPlane({ throughXM: 4, sliceYM: 1 });
    const through = worldToScreen(CAMERA, WIDTH, HEIGHT, 4, 1);
    const radius = 200;
    const angle = (33.2 * Math.PI) / 180;
    const { handle } = lineOf(store.scene);
    setUp(store).drag(
      handle,
      { px: through.px + radius * Math.cos(angle), py: through.py - radius * Math.sin(angle) },
      shift,
    );
    expect(planeOf(store)).toMatchObject({ xM: 4, yM: 1, angleDeg: expected });
    store.undo();
    expect(planeOf(store).angleDeg).toBe(0);
    store.undo();
    expect(planeOf(store).xM).toBe(0);
  });
});

it('a handle on the far side of the point turns the line by as much, not by half a turn more', () => {
  const store = new ProjectStore();
  store.setSectionPlane({ throughXM: 20, sliceYM: 1 });
  const { handle } = lineOf(store.scene);
  expect(handle.px).toBeLessThan(worldToScreen(CAMERA, WIDTH, HEIGHT, 20, 1).px);
  setUp(store).drag(handle, { px: handle.px, py: handle.py + 40 });
  expect(planeOf(store).angleDeg).toBeGreaterThan(5);
  expect(planeOf(store).angleDeg).toBeLessThan(60);
});

/** Texts drawn in the section, with `selected` sources highlighted. */
function textsOf(scene: ProjectScene, selected: string | null = null): string[] {
  const texts: string[] = [];
  const ctx = new Proxy(
    {
      measureText: () => ({ width: 50 }),
      fillText: (text: string) => texts.push(text),
    },
    {
      get: (target, key) => Reflect.get(target, key) ?? (() => undefined),
      set: () => true,
    },
  ) as unknown as CanvasRenderingContext2D;
  paintViewportCadOverlay(ctx, {
    mode: 'section',
    scene,
    speakerMap: new ProjectStore().getSpeakerMap(),
    selected: selected ? { kind: 'point-source', id: selected } : null,
    virtualMicResponses: [],
    camera: CAMERA,
    cssWidth: WIDTH,
    cssHeight: HEIGHT,
    ruler: null,
  });
  return texts;
}

describe('what stands beside the plane', () => {
  it('has its distance after the name, at 0° too', () => {
    const store = new ProjectStore();
    store.updatePointSource('ps-main-l', { position: { x: 0.4, y: 4.5, z: 3.8 } });
    const atZero = textsOf(store.scene, 'ps-main-l');
    // Both boxes of the pair are at one place there
    expect(atZero).toContain('Main L (4.5 m off)');
    // Only what is selected says how far it is
    expect(textsOf(store.scene)).toContain('Main L');
    expect(textsOf(store.scene).some((text) => text.includes(' off)'))).toBe(false);
    expect(atZero.some((text) => text.startsWith('Main R'))).toBe(false);
    expect(atZero).toContain('FOH Mix Position');

    store.setSliceYM(-4);
    expect(textsOf(store.scene)).toContain('Main R');

    store.setSectionPlane({ angleDeg: 90, throughXM: 0.4, sliceYM: 0 });
    const across = textsOf(store.scene);
    expect(across).toContain('Main L');
    expect(across).toContain('Main R');
    expect(across).toContain('FOH Mix Position');
    // Behind the stage, the plane cuts no zone
    expect(across.some((text) => text.startsWith('Main Standing Floor'))).toBe(false);
    expect(across).toContain('D 0m');
  });

  it('has no distance after the name of a sub array that is not selected', () => {
    const store = new ProjectStore();
    store.setSliceYM(8);
    const { name } = store.scene.subArrays[0];
    const labels = textsOf(store.scene).filter((text) => text.startsWith(name));
    expect(labels.length).toBeGreaterThan(0);
    expect(labels.some((text) => text.includes(' off)'))).toBe(false);
  });

  it('keeps its distance when it is dragged in an angled section', () => {
    const store = new ProjectStore();
    store.setSectionPlane({ angleDeg: 35, throughXM: 5, sliceYM: 0 });
    const source = () => store.scene.pointSources[0].position;
    const before = worldToSection(planeOf(store), source());
    const { u, v } = placeInView('section', planeOf(store), source());
    const from = worldToScreen(CAMERA, WIDTH, HEIGHT, u, v);
    setUp(store, 'section').drag(from, { px: from.px + 60, py: from.py - 30 });
    const after = worldToSection(planeOf(store), source());
    expect(after.offM).toBeCloseTo(before.offM, 9);
    expect(after.d).toBeCloseTo(before.d + 2, 1);
    expect(after.z).toBeCloseTo(before.z + 1, 1);
  });

  it('is aimed by its tilt as the section shows it, shortened', () => {
    const store = new ProjectStore();
    store.updatePointSource('ps-main-l', {
      position: { x: 0, y: 0, z: 0 },
      orientation: { azimuthDeg: 60, tiltDeg: 0, rollDeg: 0 },
      mirrorLeftRight: false,
    });
    // At 1° the aim is seen at cos 59°
    store.setSectionPlane({ angleDeg: 1, throughXM: 0, sliceYM: 0 });
    const facing = Math.cos((59 * Math.PI) / 180);
    const at = (u: number, v: number) => worldToScreen(CAMERA, WIDTH, HEIGHT, u, v);
    setUp(store, 'section').drag(at(3.2 * facing, 0), at(4 * facing, 4));
    expect(store.scene.pointSources[0].orientation).toMatchObject({ azimuthDeg: 60, tiltDeg: 45 });
  });

  it('places levels that come late where they were computed', () => {
    const store = new ProjectStore();
    store.setSectionPlane({ angleDeg: 20, throughXM: 2, sliceYM: 0 });
    const sectionGrid = evaluateSectionGrid(store.scene, store.getSpeakerMap(), 5);
    const snapshot = { planGrid: null, sectionGrid, virtualMics: [] } as never;
    const place = () => selectHeatmapGrid(snapshot, 'section', planeOf(store))!;
    const before = place();
    expect(before.uMin).toBe(sectionGrid.bounds.xMin);
    // Three metres forward along the plane
    const [dx, dy] = [Math.cos(Math.PI / 9), Math.sin(Math.PI / 9)].map((part) => 3 * part);
    store.setSectionPlane({ throughXM: 2 + dx, sliceYM: dy });
    expect(place().uMin).toBeCloseTo(before.uMin - 3, 6);
    expect(place().uMax).toBeCloseTo(before.uMax - 3, 6);
  });
});

/** Ends of the straight strokes of the section, in meters from the one source of the project. */
function strokesFrom(store: ProjectStore): [u: number, v: number][] {
  const points: [number, number][] = [];
  const source = store.scene.pointSources[0].position;
  const at = placeInView('section', planeOf(store), source);
  const origin = worldToScreen(CAMERA, WIDTH, HEIGHT, at.u, at.v);
  const ctx = new Proxy(
    {
      measureText: () => ({ width: 50 }),
      lineTo: (px: number, py: number) =>
        points.push([
          (px - origin.px) / CAMERA.pixelsPerMeter,
          (origin.py - py) / CAMERA.pixelsPerMeter,
        ]),
    },
    {
      get: (target, key) => Reflect.get(target, key) ?? (() => undefined),
      set: () => true,
    },
  ) as unknown as CanvasRenderingContext2D;
  drawPointSources(ctx, {
    mode: 'section',
    scene: store.scene,
    speakerMap: store.getSpeakerMap(),
    selected: null,
    groupColors: new Map(),
    camera: CAMERA,
    cssWidth: WIDTH,
    cssHeight: HEIGHT,
  });
  return points;
}

/** One source at the origin of the section, turned as given. */
function oneSource(azimuthDeg: number, tiltDeg: number): ProjectStore {
  const store = new ProjectStore();
  const [first, ...others] = store.scene.pointSources;
  for (const { id } of others) store.removePointSource(id);
  store.updatePointSource(first.id, {
    position: { x: 2, y: 0, z: 4 },
    orientation: { azimuthDeg, tiltDeg, rollDeg: 0 },
    mirrorLeftRight: false,
  });
  return store;
}

const hasPoint = (points: [number, number][], u: number, v: number): boolean =>
  points.some(([a, b]) => Math.hypot(a - u, b - v) < 0.02);

const rad = (deg: number): number => (deg * Math.PI) / 180;

describe('aim and coverage in the section are the projections of the real directions', () => {
  it.each([0, 12, -40])('at %s°, for a source turned by 60° and tilted by −20°', (angle) => {
    const store = oneSource(60, -20);
    store.setSectionPlane({ angleDeg: angle, throughXM: 2, sliceYM: 0 });
    const half =
      store.getSpeakerMap().get(store.scene.pointSources[0].speakerId)!.nominalDispersionDeg
        .vertical / 2;
    const facing = Math.cos(rad(60 - angle));
    const along = (elevation: number, length: number): [number, number] => [
      length * Math.cos(rad(elevation)) * facing,
      length * Math.sin(rad(elevation)),
    ];
    const points = strokesFrom(store);
    expect(hasPoint(points, ...along(-20, 3.2))).toBe(true);
    expect(hasPoint(points, ...along(-20 + half, 6.5))).toBe(true);
    expect(hasPoint(points, ...along(-20 - half, 6.5))).toBe(true);
  });

  it('draws one that is turned backwards as backwards, at 0° too', () => {
    const points = strokesFrom(oneSource(180, -10));
    expect(hasPoint(points, -3.2 * Math.cos(rad(10)), -3.2 * Math.sin(rad(10)))).toBe(true);
  });

  it('gives no aim line to one whose projection is under a tenth', () => {
    // At 0° the aim of a source turned by 90° is its tilt alone: sin 3° is under a tenth
    const hidden = oneSource(90, -3);
    const length = (store: ProjectStore) =>
      strokesFrom(store).filter(
        ([u, v]) => Math.abs(Math.hypot(u, v) - 3.2 * Math.sin(rad(3))) < 0.02,
      );
    expect(length(hidden)).toEqual([]);
    // Steeper, the line is there: 3.2 · sin 20°
    expect(hasPoint(strokesFrom(oneSource(90, -20)), 0, -3.2 * Math.sin(rad(20)))).toBe(true);
  });
});

/** The plan, with a section that follows the left top, turned by −12.5°. */
function followingPlan() {
  const store = new ProjectStore();
  const { orientation } = store.scene.pointSources[0];
  store.updatePointSource('ps-main-l', { orientation: { ...orientation, azimuthDeg: -12.5 } });
  store.attachSection({ kind: 'source', id: 'ps-main-l' });
  return { store, ...setUp(store), layout: lineOf(store.scene) };
}

describe('a press on the line that hardly moves', () => {
  const center = ({ pill }: ReturnType<typeof lineOf>) => ({
    px: pill.x + pill.w / 2,
    py: pill.y + pill.h / 2,
  });

  it.each(['label', 'handle'])('on the %s, leaves the section attached', (part) => {
    const { store, drag, layout } = followingPlan();
    const before = store.scene;
    const from = part === 'label' ? center(layout) : layout.handle;
    drag(from, { px: from.px + 2, py: from.py + 2 });
    expect(store.scene).toBe(before);
    store.undo();
    // The step before this one is the attachment itself
    expect(planeOf(store).attachedTo).toBeNull();
  });

  it('turns from the exact angle once the handle is dragged', () => {
    const { store, drag, layout } = followingPlan();
    const through = worldToScreen(CAMERA, WIDTH, HEIGHT, planeOf(store).xM, planeOf(store).yM);
    const [x, y] = [layout.handle.px - through.px, layout.handle.py - through.py];
    // Ten degrees towards stage left
    const [cos, sin] = [Math.cos(rad(-10)), Math.sin(rad(-10))];
    drag(layout.handle, {
      px: through.px + x * cos - y * sin,
      py: through.py + x * sin + y * cos,
    });
    expect(planeOf(store).angleDeg).toBeCloseTo(-2.5, 9);
  });

  it('takes the handle within 14 px, and an object under the pointer before it', () => {
    const store = new ProjectStore();
    const { handle } = lineOf(store.scene);
    const hit = (dy: number) =>
      hitTestViewport('plan', store.scene, CAMERA, WIDTH, HEIGHT, handle.px, handle.py + dy)?.kind;
    expect(hit(13.5)).toBe('slice-handle');
    expect(hit(15)).not.toBe('slice-handle');
  });
});

describe('the followed object, dragged in the section', () => {
  it('says how far it was moved along and up since the press', () => {
    const store = new ProjectStore();
    store.attachSection({ kind: 'source', id: 'ps-main-l' });
    const { gestures } = setUp(store, 'section');
    const { u, v } = placeInView('section', planeOf(store), store.scene.pointSources[0].position);
    const from = worldToScreen(CAMERA, WIDTH, HEIGHT, u, v);
    const ev = { button: 0, shiftKey: false } as PointerEvent;
    gestures.onPointerDown(ev, CAMERA, WIDTH, HEIGHT, from.px, from.py);
    expect(gestures.movedText).toBeNull();
    gestures.onPointerMove(CAMERA, WIDTH, HEIGHT, from.px + 30, from.py - 6, ev);
    expect(gestures.movedText).toBe('moved 1.00 m along, 0.20 m up');
    // As in the panel, the view moves along with the plane, which the object took one meter on
    const moved = { ...CAMERA, centerX: CAMERA.centerX - 1 };
    gestures.onPointerMove(moved, WIDTH, HEIGHT, from.px - 15, from.py, ev);
    expect(gestures.movedText).toBe('moved -0.50 m along, 0.00 m up');
    gestures.onPointerUp();
    expect(gestures.movedText).toBeNull();

    // The next press counts from where the object is now
    const at = placeInView('section', planeOf(store), store.scene.pointSources[0].position);
    const next = worldToScreen(CAMERA, WIDTH, HEIGHT, at.u, at.v);
    gestures.onPointerDown(ev, CAMERA, WIDTH, HEIGHT, next.px, next.py);
    gestures.onPointerMove(CAMERA, WIDTH, HEIGHT, next.px, next.py - 30, ev);
    expect(gestures.movedText).toBe('moved 0.00 m along, 1.00 m up');
    gestures.onPointerUp();
  });
});
