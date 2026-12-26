// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Zones as the painter draws them and as a click finds them: shapes, breaks, steps and names. */

import { describe, expect, it } from 'vitest';
import type { AudienceSurface } from '../model/project-types.js';
import { withSectionPlane } from '../model/section-plane.js';
import { changeShape, worldToZone, zoneToWorld } from '../model/zone-geometry.js';
import { createEmptyScene, zoneOf } from '../model/zone-test-scene.js';
import { drawSurfaces } from './cad-zone-painter.js';
import { screenToWorld, worldToScreen } from './viewport-coords.js';
import { hitTestViewport } from './viewport-interaction.js';

const camera = { centerX: 10, centerV: 0, pixelsPerMeter: 20 };
const [WIDTH, HEIGHT] = [800, 600];

/** Every stroke as runs of places in meters, and every name with its middle. */
function draw(mode: 'plan' | 'section', zone: AudienceSurface, plane = {}) {
  const strokes: { runs: [number, number][][]; alpha: number }[] = [];
  const names: { text: string; x: number; y: number }[] = [];
  let runs: [number, number][][] = [];
  const toWorld = (px: number, py: number): [number, number] => {
    const { u, v } = screenToWorld(camera, WIDTH, HEIGHT, px, py);
    return [Number(u.toFixed(6)), Number(v.toFixed(6))];
  };
  const calls = {
    globalAlpha: 1,
    beginPath: () => (runs = []),
    moveTo: (x: number, y: number) => runs.push([toWorld(x, y)]),
    lineTo: (x: number, y: number) => runs.at(-1)!.push(toWorld(x, y)),
    stroke: () => strokes.push({ runs, alpha: calls.globalAlpha }),
    measureText: (text: string) => ({ width: 5 * text.length }),
    fillText: (text: string, x: number, y: number) => {
      const [u, v] = toWorld(x + 2.5 * text.length, y + 6);
      names.push({ text, x: u, y: v });
    },
  };
  const ctx = new Proxy(calls, {
    get: (target, key) => Reflect.get(target, key) ?? (() => undefined),
  });
  const scene = withSectionPlane({ ...createEmptyScene(), surfaces: [zone] }, plane);
  drawSurfaces(ctx as unknown as CanvasRenderingContext2D, {
    mode,
    scene,
    selected: null,
    camera,
    cssWidth: WIDTH,
    cssHeight: HEIGHT,
  });
  return { strokes, names };
}

describe('zones in the section', () => {
  const stepped = zoneOf({
    zEnd: 1,
    breaks: [
      { d: 4, z: 0 },
      { d: 4, z: 0.5 },
    ],
  });
  const FLOOR = [
    [4, 0],
    [8, 0],
    [8, 0.5],
    [14, 1],
  ];

  it('draws floor and ears as one line with an upright step', () => {
    const [floor, ears] = draw('section', stepped).strokes;
    expect(floor.runs).toEqual([FLOOR]);
    expect(ears.runs).toEqual([FLOOR.map(([d, z]) => [d, z + 1.6])]);
    // The same through a plane at a small angle
    const turned = draw('section', stepped, { angleDeg: 0.001 }).strokes[0].runs;
    expect(turned).toHaveLength(1);
    expect(turned[0].map(([, z]) => z)).toEqual([0, 0, 0.5, 1]);
  });

  it('fades a zone along X beside the plane, and leaves out one that is turned', () => {
    expect(draw('section', stepped, { sliceYM: 5.9 }).strokes[0].alpha).toBe(1);
    const beside = draw('section', stepped, { sliceYM: 6.5 }).strokes[0];
    expect(beside).toEqual({ runs: [FLOOR], alpha: 0.4 });
    expect(draw('section', { ...stepped, orientationDeg: 5 }, { sliceYM: 9 }).strokes).toEqual([]);
  });

  it('draws both ways through a ring apart from each other', () => {
    const ring = zoneOf({ shape: 'ring', sweepDeg: 360 });
    const { strokes, names } = draw('section', ring);
    expect(strokes[0].runs.map((run) => [run[0][0], run.at(-1)![0]])).toEqual([
      [-16, -6],
      [4, 14],
    ]);
    expect(names).toHaveLength(1);
  });
});

describe('zones in the plan', () => {
  const shapes = (['trapezoid', 'right-trapezoid', 'sector', 'ring'] as const).map((kind) =>
    changeShape(zoneOf({ orientationDeg: 100, widthEnd: 18 }), kind),
  );

  it('draws the outline and the name inside, and a click finds the same', () => {
    for (const zone of shapes) {
      const { strokes, names } = draw('plan', zone);
      const [outline] = strokes[0].runs;
      for (const [x, y] of outline) {
        const { d, isInside } = worldToZone(zone, x, y);
        // On the border: a little further in is inside, a little further out is not
        expect(isInside || Math.abs(d) < 0.02 || Math.abs(d - 10) < 0.02).toBe(true);
      }
      expect(worldToZone(zone, names[0].x, names[0].y).isInside, zone.shape).toBe(true);

      const scene = { ...createEmptyScene(), surfaces: [zone] };
      const hit = (d: number, v: number) => {
        const { x, y } = zoneToWorld(zone, d, v);
        const { px, py } = worldToScreen(camera, WIDTH, HEIGHT, x, y);
        return hitTestViewport('plan', scene, camera, WIDTH, HEIGHT, px, py);
      };
      expect(hit(5, 1)).toEqual({ kind: 'surface', id: 'zone' });
      expect(hit(-0.5, 1)?.kind).not.toBe('surface');
      expect(hit(10.5, 1)?.kind).not.toBe('surface');
    }
  });

  it('keeps the name of a zone along X at its corner', () => {
    const { names } = draw('plan', zoneOf({}));
    // 6 px and 5 px from (4, 6), and half a text of 4 characters
    expect(names[0]).toEqual({ text: 'Zone', x: 4 + 16 / 20, y: 6 - 11 / 20 });
  });
});
