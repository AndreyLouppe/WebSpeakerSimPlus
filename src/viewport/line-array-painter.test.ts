// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { getBuiltinSpeakerMap } from '../library/builtin-speakers.js';
import { ProjectStore } from '../model/project-store.js';
import type { ProjectScene } from '../model/project-types.js';
import type { OccupiedPillRect } from './cad-grid-ruler.js';
import { drawLineArrays } from './line-array-painter.js';

const PX_PER_M = 50;

/** Draws `scene` and lists the closed outlines, in meters from the centre of the view, their opacities, the arcs, lines and texts. */
function draw(scene: ProjectScene, mode: 'plan' | 'section', selectedId?: string) {
  const outlines: [number, number][][] = [];
  const lines: [number, number][][] = [];
  const texts: string[] = [];
  const opacities: number[] = [];
  const opacityStack: number[] = [];
  let opacity = 1;
  let arcs = 0;
  let path: [number, number][] = [];
  let isClosed = false;
  const point = (x: number, y: number): [number, number] => [
    (x - 500) / PX_PER_M,
    (500 - y) / PX_PER_M,
  ];
  const calls: Record<string, unknown> = {
    beginPath: () => {
      path = [];
      isClosed = false;
    },
    closePath: () => (isClosed = true),
    moveTo: (x: number, y: number) => path.push(point(x, y)),
    lineTo: (x: number, y: number) => path.push(point(x, y)),
    fill: () => {
      if (path.length < 4) return;
      outlines.push(path);
      opacities.push(opacity);
    },
    save: () => opacityStack.push(opacity),
    restore: () => (opacity = opacityStack.pop() ?? 1),
    arc: () => arcs++,
    stroke: () => path.length === 2 && !isClosed && lines.push(path),
    measureText: () => ({ width: 40 }),
    fillText: (text: string) => texts.push(text),
  };
  const ctx = new Proxy({} as CanvasRenderingContext2D, {
    get: (_target, key) => calls[String(key)] ?? (() => undefined),
    set: (_target, key, value) => {
      if (key === 'globalAlpha') opacity = value as number;
      return true;
    },
  });
  const occupiedPills: OccupiedPillRect[] = [];
  drawLineArrays(ctx, {
    mode,
    occupiedPills,
    scene,
    speakerMap: getBuiltinSpeakerMap(),
    selected: selectedId ? { kind: 'line-array', id: selectedId } : null,
    groupColors: new Map(),
    camera: { centerX: 0, centerV: 0, pixelsPerMeter: PX_PER_M },
    cssWidth: 1000,
    cssHeight: 1000,
  });
  return { outlines, opacities, arcs, lines, texts, occupiedPills };
}

describe('drawLineArrays', () => {
  const store = new ProjectStore();
  const { id } = store.addLineArray({ position: { x: 0, y: 3, z: 6 }, tiltDeg: -20 });
  const { scene } = store;

  it('draws the boxes true to scale in the section, once for a pair at 0°', () => {
    const { outlines, lines, texts } = draw(scene, 'section');
    expect(outlines).toHaveLength(6);
    // The handle, 3.2 m along the tilt of the top box
    expect(lines).toHaveLength(1);
    const [[fromX, fromZ], [toX, toZ]] = lines[0];
    expect(Math.hypot(toX - fromX, toZ - fromZ)).toBeCloseTo(3.2, 9);
    expect(Math.atan2(toZ - fromZ, toX - fromX)).toBeCloseTo((-20 * Math.PI) / 180, 9);
    expect(texts).toEqual(['Line Array 1 [6]']);
    const heights = outlines.flat().map(([, z]) => z);
    expect(Math.max(...heights)).toBeGreaterThan(6);
    // Six fronts of 0.25 m, tilted by 20° to 30°
    expect(Math.min(...heights)).toBeCloseTo(6 - 1.36, 1);
  });

  it('draws both of a pair in plan, mirrored', () => {
    const { outlines, lines, texts } = draw(scene, 'plan');
    expect(outlines).toHaveLength(12);
    // One handle: the pointer finds none at the counterpart
    expect(lines).toHaveLength(1);
    expect(lines[0][0][1]).toBeCloseTo(3, 6);
    expect(texts).toEqual(['Line Array 1 (Mirror) [6]', 'Line Array 1 [6]']);
    const sides = outlines.map((outline) => Math.sign(outline[0][1]));
    expect(sides.filter((side) => side > 0)).toHaveLength(6);
  });

  it('draws the aims of a selected array in the section, down to the ears', () => {
    const { lines: all, texts } = draw(scene, 'section', id);
    // Each line twice, with a dark edge for the colours of the map; the handle comes last
    const lines = all.slice(0, -1).filter((_, i) => i % 2 === 1);
    expect(lines).toHaveLength(6);
    expect(all.slice(0, -1).filter((_, i) => i % 2 === 0)).toEqual(lines);
    const [zone] = scene.surfaces.filter(({ role }) => role === 'audience');
    for (const [, [, z]] of lines) expect(z).toBeCloseTo(zone.zStart + zone.earHeightM, 2);
    expect(texts).toEqual(['Line Array 1 (3.0 m off) [6]']);
  });

  it('keeps the labels of others off the boxes', () => {
    const { outlines, occupiedPills } = draw(scene, 'section');
    const holds = ([x, z]: [number, number]): boolean =>
      occupiedPills.some(
        (pill) =>
          pill.x <= 500 + x * PX_PER_M + 0.01 &&
          pill.x + pill.w >= 500 + x * PX_PER_M - 0.01 &&
          pill.y <= 500 - z * PX_PER_M + 0.01 &&
          pill.y + pill.h >= 500 - z * PX_PER_M - 0.01,
      );
    expect(outlines.flat().filter((corner) => !holds(corner))).toEqual([]);
  });

  it('pales a muted array in both views, and takes its coverage away', () => {
    const muted = { ...scene, lineArrays: scene.lineArrays!.map((la) => ({ ...la, muted: true })) };
    for (const mode of ['plan', 'section'] as const) {
      const [on, off] = [draw(scene, mode), draw(muted, mode)];
      expect(off.outlines).toEqual(on.outlines);
      expect(Math.max(...off.opacities)).toBeLessThan(0.5 * Math.max(...on.opacities));
      expect(off.texts.at(-1)).toBe('Line Array 1 [6] (M)');
      // The point it hangs from stays
      expect(on.arcs - off.arcs).toBe(mode === 'plan' ? 2 : 0);
    }
  });

  it('pales in the section what is far from its plane, each of a pair by its own distance', () => {
    const place = (sliceYM: number, angleDeg: number): ProjectScene => ({
      ...scene,
      sectionBounds: { ...scene.sectionBounds, sliceYM, angleDeg, throughXM: 0 },
    });
    const [near, far] = [draw(place(3, 0), 'section'), draw(place(9, 0), 'section')];
    expect(near.opacities[0]).toBe(1);
    expect(far.opacities[0]).toBeLessThan(0.7);
    // Turned, both are in the section: the plane goes through the array at y 3, not through its twin
    const { outlines, opacities } = draw(place(3, 30), 'section');
    expect(outlines).toHaveLength(12);
    const [twin, own] = [opacities[0], opacities[6]];
    expect(own).toBe(1);
    expect(twin).toBeCloseTo(0.65 * far.opacities[0], 9);
  });

  it('draws nothing in a scene without line arrays', () => {
    expect(draw(new ProjectStore().scene, 'section')).toMatchObject({
      outlines: [],
      arcs: 0,
      lines: [],
      texts: [],
    });
  });
});
