// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Puts the selected boxes on top of, below, beside another object, or on the ground, from the
 * real size of the boxes (`src/model/box-placement.ts`). Every function is pure.
 */

import type { CabinetDimensionsMeters, SpeakerDefinition } from '../library/speaker-schema.js';
import { expandSubwooferArray, SUB_ARRAY_FALLBACK_BOX } from '../physics/sub-array-designer.js';
import {
  buildOrientationMatrix,
  DEG_TO_RAD,
  localToWorldVec3,
  type EulerOrientationDeg,
  type Vec3,
} from '../physics/transform3d.js';
import {
  aimObjects,
  copyObjects,
  shiftObjects,
  type CopiedObjects,
  type SceneObjectRef,
} from './group-edit.js';
import type { PointSourceInstance, ProjectScene, SubArrayInstance } from './project-types.js';

type Refs = readonly SceneObjectRef[];
type Speakers = ReadonlyMap<string, SpeakerDefinition>;
/** Where boxes go: against those of a target, or on the ground. */
export type BoxPlacement = 'on-top' | 'below' | 'left' | 'right' | 'ground';

/** One cabinet; its position is its centre. */
interface Box {
  readonly position: Vec3;
  readonly orientation: EulerOrientationDeg;
  readonly size: CabinetDimensionsMeters;
}

/** Bounds in the frame of the target: x along its direction, y to its left, z up. */
interface Extent {
  readonly min: Vec3;
  readonly max: Vec3;
}

/** Places in plan and heights closer than this are the same. */
const SAME_PLACE_M = 0.001;
const HALVES = [-0.5, 0.5] as const;

/** Null when refused. `target` does not count for 'ground'. */
export function placeObjects(
  scene: ProjectScene,
  refs: Refs,
  placement: BoxPlacement,
  target: SceneObjectRef | null,
  speakers: Speakers,
): ProjectScene | null {
  const selected = copyObjects(scene, refs);
  const count = selected.pointSources.length + selected.subArrays.length;
  if (count === 0) return null;
  if (placement === 'ground') {
    const lowest = extentOf(boxesOf(selected, speakers), 0).min.z;
    return shiftObjects(scene, refs, { x: 0, y: 0, z: -lowest });
  }

  const other = targetObject(scene, refs, target);
  if (other === null) return null;
  const azimuthDeg = 'origin' in other ? other.azimuthDeg : other.orientation.azimuthDeg;
  // One object alone turns like the target; a block of several keeps its shape
  const turned = count === 1 ? aimObjects(scene, refs, azimuthDeg) : scene;
  const boxes = boxesOf(copyObjects(turned, refs), speakers);
  const stacked = placement === 'on-top' || placement === 'below';
  let under = objectBoxes(other, speakers);
  if (stacked && boxes.length === 1) under = nearestPile(under, boxes[0].position);

  const block = extentOf(boxes, azimuthDeg);
  const move = offset(block, extentOf(under, azimuthDeg), placement);
  if (placement === 'below' && block.min.z + move.z < -SAME_PLACE_M) return null;
  return shiftObjects(turned, refs, fromFrame(move, azimuthDeg));
}

/** The object nearest to the selection in plan; of those at the same place, the highest. */
export function nearestTarget(scene: ProjectScene, refs: Refs): SceneObjectRef | null {
  const selected = copyObjects(scene, refs);
  const own = [
    ...selected.pointSources.map((s) => s.position),
    ...selected.subArrays.map((a) => a.origin),
  ];
  if (own.length === 0) return null;
  const centre = {
    x: own.reduce((sum, p) => sum + p.x, 0) / own.length,
    y: own.reduce((sum, p) => sum + p.y, 0) / own.length,
  };

  // Box sizes are not needed: they change no place in plan
  const candidates = [
    ...scene.pointSources.map((s) => ({
      ref: { kind: 'point-source' as const, id: s.id },
      boxes: objectBoxes(s, new Map()),
    })),
    ...scene.subArrays.map((a) => ({
      ref: { kind: 'sub-array' as const, id: a.id },
      boxes: objectBoxes(a, new Map()),
    })),
  ]
    .filter(({ ref }) => !isSelected(refs, ref))
    .map(({ ref, boxes }) => {
      const pile = nearestPile(boxes, centre);
      const place = pile[0].position;
      const height = Math.max(...pile.map((box) => box.position.z));
      return { ref, place, height, distance: planDistance(place, centre) };
    });
  if (candidates.length === 0) return null;

  const nearest = candidates.reduce((best, c) => (c.distance < best.distance ? c : best));
  return candidates
    .filter((c) => planDistance(c.place, nearest.place) <= SAME_PLACE_M)
    .reduce((best, c) => (c.height > best.height + SAME_PLACE_M ? c : best)).ref;
}

function isSelected(refs: Refs, wanted: SceneObjectRef): boolean {
  return refs.some((ref) => ref.kind === wanted.kind && ref.id === wanted.id);
}

/** Null without a target that has a box and is not selected. */
function targetObject(
  scene: ProjectScene,
  refs: Refs,
  target: SceneObjectRef | null,
): PointSourceInstance | SubArrayInstance | null {
  if (target === null || isSelected(refs, target)) return null;
  const { pointSources, subArrays } = copyObjects(scene, [target]);
  return pointSources[0] ?? subArrays[0] ?? null;
}

/** Without the twins of left/right pairs. */
function boxesOf(objects: CopiedObjects, speakers: Speakers): Box[] {
  return [...objects.pointSources, ...objects.subArrays].flatMap((o) => objectBoxes(o, speakers));
}

function objectBoxes(object: PointSourceInstance | SubArrayInstance, speakers: Speakers): Box[] {
  const size = speakers.get(object.speakerId)?.dimensionsMeters ?? SUB_ARRAY_FALLBACK_BOX;
  if (!('origin' in object)) {
    return [{ position: object.position, orientation: object.orientation, size }];
  }
  // The speed of sound only sets delays
  return expandSubwooferArray(object, undefined, size).map(({ position, orientation }) => ({
    position,
    orientation,
    size,
  }));
}

/** The boxes at the place in plan nearest to `point`. */
function nearestPile(boxes: readonly Box[], point: Pick<Vec3, 'x' | 'y'>): Box[] {
  const nearest = boxes.reduce((best, box) =>
    planDistance(box.position, point) < planDistance(best.position, point) ? box : best,
  );
  return boxes.filter((box) => planDistance(box.position, nearest.position) <= SAME_PLACE_M);
}

function planDistance(a: Pick<Vec3, 'x' | 'y'>, b: Pick<Vec3, 'x' | 'y'>): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** The eight corners of a box in the world. */
function corners({ position, orientation, size }: Box): Vec3[] {
  const basis = buildOrientationMatrix(orientation);
  return HALVES.flatMap((d) =>
    HALVES.flatMap((w) =>
      HALVES.map((h) => {
        const local = { x: d * size.depth, y: w * size.width, z: h * size.height };
        const turned = localToWorldVec3(basis, local);
        return {
          x: position.x + turned.x,
          y: position.y + turned.y,
          z: position.z + turned.z,
        };
      }),
    ),
  );
}

function extentOf(boxes: readonly Box[], azimuthDeg: number): Extent {
  const cos = Math.cos(azimuthDeg * DEG_TO_RAD);
  const sin = Math.sin(azimuthDeg * DEG_TO_RAD);
  const points = boxes
    .flatMap(corners)
    .map((p) => ({ x: p.x * cos + p.y * sin, y: p.y * cos - p.x * sin, z: p.z }));
  const bound = (pick: (...values: number[]) => number): Vec3 => ({
    x: pick(...points.map((p) => p.x)),
    y: pick(...points.map((p) => p.y)),
    z: pick(...points.map((p) => p.z)),
  });
  return { min: bound(Math.min), max: bound(Math.max) };
}

/** How far the block has to go, in the frame of the target. */
function offset(block: Extent, under: Extent, placement: Exclude<BoxPlacement, 'ground'>): Vec3 {
  const centred = (axis: 'x' | 'y'): number =>
    (under.min[axis] + under.max[axis] - block.min[axis] - block.max[axis]) / 2;
  if (placement === 'on-top' || placement === 'below') {
    const z = placement === 'on-top' ? under.max.z - block.min.z : under.min.z - block.max.z;
    return { x: centred('x'), y: centred('y'), z };
  }
  // Left and right as seen from behind the target, undersides level
  const y = placement === 'left' ? under.max.y - block.min.y : under.min.y - block.max.y;
  return { x: centred('x'), y, z: under.min.z - block.min.z };
}

function fromFrame(move: Vec3, azimuthDeg: number): Vec3 {
  const cos = Math.cos(azimuthDeg * DEG_TO_RAD);
  const sin = Math.sin(azimuthDeg * DEG_TO_RAD);
  return { x: move.x * cos - move.y * sin, y: move.x * sin + move.y * cos, z: move.z };
}
