// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Where a line array is on the screen: its boxes and its handle, for the painter and for the pointer. */

import type { SpeakerDefinition } from '../library/speaker-schema.js';
import type { AimEnd } from '../model/aim-distance.js';
import { readLineArrays } from '../model/line-arrays.js';
import type { LineArrayInstance, ProjectScene } from '../model/project-types.js';
import {
  facingInSection,
  placeInView,
  resolveSectionPlane,
  type SectionPlane,
} from '../model/section-plane.js';
import { placeLineArrayBoxes, type PlacedBox } from '../physics/line-array.js';
import { listBoxCorners } from '../physics/line-array-figures.js';
import {
  RAD_TO_DEG,
  buildOrientationMatrix,
  getForwardAxis,
  type Vec3,
} from '../physics/transform3d.js';
import { getAimHandleWorldPoint, hasAimHandle } from './cad-entity-painter.js';
import type { ViewportMode } from './cad-grid-ruler.js';
import { worldToScreen, type ViewportCamera2D, type WorldPoint2D } from './viewport-coords.js';

/** A place on the screen, in CSS pixels. */
export type ScreenPoint = readonly [x: number, y: number];

/** A view, and what it looks at. */
export interface LineArrayView {
  readonly mode: ViewportMode;
  readonly plane: SectionPlane;
  readonly speakerMap: ReadonlyMap<string, SpeakerDefinition>;
  readonly camera: ViewportCamera2D;
  readonly cssWidth: number;
  readonly cssHeight: number;
}

/** A line array on the screen. */
export interface LineArrayLayout {
  readonly placed: readonly PlacedBox[];
  /** From top to bottom, each true to scale. */
  readonly boxes: readonly { readonly outline: ScreenPoint[]; readonly front: ScreenPoint[] }[];
  /** The point that the position of the array names. */
  readonly reference: ScreenPoint;
  /** Turns the array: its direction in plan, its tilt in the section. Null when it points at the reader. */
  readonly handle: { readonly from: ScreenPoint; readonly to: ScreenPoint } | null;
}

/** What of a line array is under the pointer. */
export interface LineArrayHit {
  readonly id: string;
  readonly part: 'handle' | 'box';
}

/** The reference point and the handle are taken from as far as those of a point source. */
const HANDLE_HIT_PX = 12;
const REFERENCE_HIT_PX = 14;
/** A box can be a few pixels high. */
const BOX_MARGIN_PX = 4;
/** Length of an aim that meets no ears; one that goes down ends at the ground. */
const OPEN_AIM_LENGTH_M = 30;
/** Nearer to the point that the array turns about, the pointer names no direction. */
const MIN_ARM_M = 0.15;

/** Lays out the boxes, the reference point and the handle. */
export function layOutLineArray(array: LineArrayInstance, view: LineArrayView): LineArrayLayout {
  const { mode, plane, speakerMap, camera, cssWidth, cssHeight } = view;
  const onScreen = ({ u, v }: WorldPoint2D): ScreenPoint => {
    const { px, py } = worldToScreen(camera, cssWidth, cssHeight, u, v);
    return [px, py];
  };
  const toScreen = (point: Vec3): ScreenPoint => onScreen(placeInView(mode, plane, point));
  const placed = placeLineArrayBoxes(array, speakerMap);
  const from = handleStart(mode, array, placed);
  return {
    placed,
    boxes: placed.map((box, i) => {
      const corners = listBoxCorners(box, speakerMap.get(array.boxes[i].speakerId)).map(toScreen);
      return {
        outline: convexHull(corners),
        // On both sides of the box; from the side they are one line
        front: convexHull([corners[0], corners[1], corners[5], corners[4]]),
      };
    }),
    reference: toScreen(array.position),
    handle: hasAimHandle(mode, array, plane)
      ? { from: toScreen(from), to: onScreen(getAimHandleWorldPoint(mode, from, array, plane)) }
      : null,
  };
}

/** Where the line of an aim is drawn to: the ears, or what it would go on to. */
export function endOfAim({ position, azimuthDeg, tiltDeg }: PlacedBox, end: AimEnd): Vec3 {
  if (end.kind === 'hit') return end.point;
  const aim = getForwardAxis(buildOrientationMatrix({ azimuthDeg, tiltDeg, rollDeg: 0 }));
  const length =
    aim.z < 0 && position.z > 0
      ? Math.min(OPEN_AIM_LENGTH_M, -position.z / aim.z)
      : OPEN_AIM_LENGTH_M;
  return {
    x: position.x + aim.x * length,
    y: position.y + aim.y * length,
    z: position.z + aim.z * length,
  };
}

/** In the section, the handle lies on the aim of the box whose tilt is that of the array. */
function handleStart(
  mode: ViewportMode,
  { setup, position }: LineArrayInstance,
  placed: readonly PlacedBox[],
): Vec3 {
  if (mode === 'plan') return position;
  return placed[setup === 'stacked' ? placed.length - 1 : 0].position;
}

/** The line array under the pointer, the one drawn last first. Its symmetric counterpart follows and is not hit. */
export function hitLineArray(
  scene: ProjectScene,
  view: Omit<LineArrayView, 'plane'>,
  px: number,
  py: number,
  part: LineArrayHit['part'],
): LineArrayHit | null {
  const plane = resolveSectionPlane(scene);
  const isNear = ([x, y]: ScreenPoint, radiusPx: number): boolean =>
    Math.hypot(px - x, py - y) <= radiusPx;
  for (const array of [...readLineArrays(scene)].reverse()) {
    const { boxes, reference, handle } = layOutLineArray(array, { ...view, plane });
    const isHit =
      part === 'handle'
        ? handle !== null && isNear(handle.to, HANDLE_HIT_PX)
        : isNear(reference, REFERENCE_HIT_PX) ||
          boxes.some(({ outline }) => distanceToPolygon(outline, px, py) <= BOX_MARGIN_PX);
    if (isHit) return { id: array.id, part };
  }
  return null;
}

/**
 * Direction of the pointer seen from the reference point, about which the array turns: its azimuth in
 * plan, its height above the horizontal in the section. Null when the pointer is too near.
 */
export function pointerAngleDeg(
  mode: ViewportMode,
  plane: SectionPlane,
  { position, azimuthDeg }: LineArrayInstance,
  pointer: WorldPoint2D,
): number | null {
  const at = placeInView(mode, plane, position);
  // The section shows the aim of an array that is turned out of the plane shortened
  const facing = mode === 'section' ? facingInSection(plane, azimuthDeg) : 1;
  const du = (pointer.u - at.u) / facing;
  const dv = pointer.v - at.v;
  return Math.hypot(du, dv) < MIN_ARM_M ? null : Math.atan2(dv, du) * RAD_TO_DEG;
}

/** 0 inside a convex polygon that goes round the way `convexHull` does. */
function distanceToPolygon(points: readonly ScreenPoint[], px: number, py: number): number {
  let isInside = points.length > 2;
  let nearest = Infinity;
  points.forEach(([ax, ay], i) => {
    const [bx, by] = points[(i + 1) % points.length];
    const [dx, dy] = [bx - ax, by - ay];
    if (dx * (py - ay) - dy * (px - ax) < 0) isInside = false;
    const share = ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1);
    const t = Math.max(0, Math.min(1, share));
    nearest = Math.min(nearest, Math.hypot(px - ax - t * dx, py - ay - t * dy));
  });
  return isInside ? 0 : nearest;
}

/** Outline of a box seen from any side: the hull of its corners (Andrew's monotone chain). */
function convexHull(points: readonly ScreenPoint[]): ScreenPoint[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (ordered: readonly ScreenPoint[]): ScreenPoint[] => {
    const chain: ScreenPoint[] = [];
    for (const p of ordered) {
      while (chain.length >= 2) {
        const [a, b] = chain.slice(-2);
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 1e-9) break;
        chain.pop();
      }
      chain.push(p);
    }
    return chain.slice(0, -1);
  };
  return [...half(sorted), ...half([...sorted].reverse())];
}
