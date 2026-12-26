// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * The space between the aims of two neighbouring boxes, as the section and the graph of the levels against
 * distance show it, and back: the gap under the pointer. On screen only, and without any level.
 */

import type { SpeakerDefinition } from '../library/speaker-schema.js';
import type { LineArrayInstance, ProjectScene } from '../model/project-types.js';
import {
  placeInView,
  resolveSectionPlane,
  sectionToWorld,
  worldToSection,
} from '../model/section-plane.js';
import { listSplayRegions, traceAims, type EarPlace } from '../physics/splay-regions.js';
import type { OccupiedPillRect } from './cad-grid-ruler.js';
import { endOfAim } from './line-array-layout.js';
import { worldToScreen, type ViewportCamera2D, type WorldPoint2D } from './viewport-coords.js';

/** Pieces that are no farther apart along the section are one. */
const TOUCH_M = 0.01;

/** The space between the aims of box `gap`, counted from 0, and of the one below it, in the section. */
export interface SplayRegionShape {
  readonly gap: number;
  /** The upper box, the end of its aim, the end of the lower aim, the lower box. */
  readonly corners: readonly [WorldPoint2D, WorldPoint2D, WorldPoint2D, WorldPoint2D];
  /** The audience between the two aims, piece by piece. */
  readonly ears: readonly (readonly [WorldPoint2D, WorldPoint2D])[];
  /** The positions along the section where it has such a piece, the lowest first, none over another. */
  readonly reach: readonly Span[];
}

interface Span {
  readonly from: number;
  readonly to: number;
}

/** All of them for `array`, from the top. */
export function layOutSplayRegions(
  scene: ProjectScene,
  array: LineArrayInstance,
  speakers: ReadonlyMap<string, SpeakerDefinition>,
): SplayRegionShape[] {
  const plane = resolveSectionPlane(scene);
  const aims = traceAims(scene, array, speakers).map(({ box, end }) => ({
    start: placeInView('section', plane, box.position),
    target: placeInView('section', plane, endOfAim(box, end)),
  }));
  const { x: xM, y: yM } = array.position;
  const axis = { xM, yM, angleDeg: array.azimuthDeg };
  const reference = worldToSection(axis, array.position).d;
  const inView = ({ d, z }: EarPlace): WorldPoint2D =>
    placeInView('section', plane, sectionToWorld(axis, reference + d, z));
  return listSplayRegions(scene, array, speakers).map(({ gap, stretches }) => {
    const upper = aims[gap];
    const lower = aims[gap + 1];
    const ears = stretches.map(({ from, to }) => [inView(from), inView(to)] as const);
    return {
      gap,
      corners: [upper.start, upper.target, lower.target, lower.start],
      ears,
      reach: join(ears.map(([a, b]) => ({ from: Math.min(a.u, b.u), to: Math.max(a.u, b.u) }))),
    };
  });
}

/** The spans, with those that touch or overlap as one. */
function join(spans: readonly Span[]): Span[] {
  const joined: Span[] = [];
  for (const { from, to } of [...spans].sort((a, b) => a.from - b.from)) {
    const last = joined[joined.length - 1];
    if (last && from <= last.to + TOUCH_M) {
      joined[joined.length - 1] = { from: last.from, to: Math.max(last.to, to) };
    } else {
      joined.push({ from, to });
    }
  }
  return joined;
}

/** The gap whose space is at `point` of the section, null for none. */
export function findSplayGapAt(
  regions: readonly SplayRegionShape[],
  { u, v }: WorldPoint2D,
): number | null {
  const isInside = ({ corners }: SplayRegionShape): boolean => {
    let crossings = 0;
    corners.forEach((a, i) => {
      const b = corners[(i + 1) % corners.length];
      if (a.v > v !== b.v > v && u < a.u + ((v - a.v) / (b.v - a.v)) * (b.u - a.u)) crossings++;
    });
    return crossings % 2 === 1;
  };
  return regions.find(isInside)?.gap ?? null;
}

/** The gap whose audience is at `d` along the section, the narrowest one; null for none. */
export function findSplayGapOver(regions: readonly SplayRegionShape[], d: number): number | null {
  let found: { readonly gap: number; readonly width: number } | null = null;
  for (const { gap, reach } of regions) {
    for (const { from, to } of reach) {
      if (d < from || d > to) continue;
      if (!found || to - from < found.width) found = { gap, width: to - from };
    }
  }
  return found?.gap ?? null;
}

/** `Boxes 4 and 5`, as the inspector numbers them. */
export function nameSplayGap(gap: number): string {
  return `Boxes ${gap + 1} and ${gap + 2}`;
}

/** Sent by a view of `regions` when the pointer comes to another gap, or leaves them (null). */
export type SplayGapEvent = CustomEvent<number | null>;

/** The event for `gap`, up to the application. */
export function createSplayGapEvent(gap: number | null): SplayGapEvent {
  return new CustomEvent('splay-gap', { detail: gap, bubbles: true, composed: true });
}

/** Draws one region over the map, with the stretch where it meets the ears. */
export function drawSplayRegion(
  ctx: CanvasRenderingContext2D,
  { gap, corners, ears }: SplayRegionShape,
  camera: ViewportCamera2D,
  cssWidth: number,
  cssHeight: number,
  occupiedPills?: OccupiedPillRect[],
): void {
  const toScreen = ({ u, v }: WorldPoint2D) => worldToScreen(camera, cssWidth, cssHeight, u, v);
  const points = corners.map(toScreen);
  ctx.save();
  ctx.beginPath();
  points.forEach(({ px, py }, i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
  ctx.closePath();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
  ctx.fill();
  const [, upper, lower] = points;
  const trace = (color: string, width: number, along: readonly (typeof points)[number][]): void => {
    ctx.beginPath();
    along.forEach(({ px, py }, i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  };
  for (const [color, width] of [
    ['rgba(6, 9, 17, 0.8)', 4],
    ['#ffffff', 2],
  ] as const) {
    trace(color, width, points.slice(0, 2));
    trace(color, width, points.slice(2));
    for (const piece of ears) trace(color, width + 2, piece.map(toScreen));
  }

  // Two thirds down, between the aims, where the names of the boxes and of the zones seldom are
  const middle = (axis: 'px' | 'py'): number =>
    (points[0][axis] + points[3][axis]) / 6 + (upper[axis] + lower[axis]) / 3;
  const label = nameSplayGap(gap);
  ctx.font = 'bold 11px -apple-system, BlinkMacSystemFont, sans-serif';
  const width = ctx.measureText(label).width;
  const x = Math.max(6, Math.min(cssWidth - width - 6, middle('px') - width / 2));
  const y = Math.max(4, Math.min(cssHeight - 18, middle('py') - 7));
  ctx.fillStyle = 'rgba(6, 9, 17, 0.85)';
  ctx.fillRect(x - 4, y - 2, width + 8, 17);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(label, x, y);
  occupiedPills?.push({ x: x - 4, y: y - 2, w: width + 8, h: 17 });
  ctx.restore();
}
