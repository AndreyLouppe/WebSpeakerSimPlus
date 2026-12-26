// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Puts the selected boxes on top of, below, beside another object, or on the ground, from the
 * real size of the boxes (`src/model/box-placement.ts`). Every function is pure.
 */

import type { CabinetDimensionsMeters, SpeakerDefinition } from '../library/speaker-schema.js';
import { placeLineArrayBoxes } from '../physics/line-array.js';
import { listBoxCorners } from '../physics/line-array-figures.js';
import { formatMirroredSourceLabel, listLineArrayTwins } from '../physics/radiator-expander.js';
import { expandSubwooferArray, SUB_ARRAY_FALLBACK_BOX } from '../physics/sub-array-designer.js';
import {
  buildOrientationMatrix,
  DEG_TO_RAD,
  distanceVec3,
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
import { readLineArrays } from './line-arrays.js';
import type {
  LineArrayInstance,
  PointSourceInstance,
  ProjectScene,
  SubArrayInstance,
} from './project-types.js';

type Refs = readonly SceneObjectRef[];
type Speakers = ReadonlyMap<string, SpeakerDefinition>;
/** Where boxes go: against those of a target, or on the ground. */
export type BoxPlacement = 'on-top' | 'below' | 'left' | 'right' | 'ground';

/** One cabinet, or a whole line array, which only moves as one piece. */
interface Box {
  /** Its centre; of a line array, the middle of its front. */
  readonly position: Vec3;
  readonly corners: readonly Vec3[];
}

/** Bounds in the frame of the target: x along its direction, y to its left, z up. */
interface Extent {
  readonly min: Vec3;
  readonly max: Vec3;
}

/** Places in plan and heights closer than this are the same. */
const SAME_PLACE_M = 0.001;
/** Boxes closer than this touch each other: places are typed in centimetres. */
const CONTACT_M = 0.01;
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
  const count = listBoxObjects(selected).length;
  if (count === 0) return null;
  if (placement === 'ground') {
    const lowest = extentOf(boxesOf(selected, speakers), 0).min.z;
    return shiftObjects(scene, refs, { x: 0, y: 0, z: -lowest });
  }

  const others = listOthers(scene, refs);
  const other = others.find(({ ref }) => isSame(ref, target))?.object;
  if (!other) return null;
  const azimuthDeg = 'orientation' in other ? other.orientation.azimuthDeg : other.azimuthDeg;
  // One object alone turns like the target; a block of several keeps its shape
  const turned = count === 1 ? aimObjects(scene, refs, azimuthDeg) : scene;
  const boxes = boxesOf(copyObjects(turned, refs), speakers);
  const isPile = boxes.every(
    (box) => planDistance(box.position, boxes[0].position) <= SAME_PLACE_M,
  );
  let under = objectBoxes(other, speakers);
  if (isPile && (placement === 'on-top' || placement === 'below')) {
    under = nearestPile(under, boxes[0].position);
  }

  const neighbours = others.flatMap(({ object }) => objectBoxes(object, speakers));
  const block = extentOf(boxes, azimuthDeg);
  const base = extentOf(under, azimuthDeg);
  const move = offset(block, base, pileExtent(base, neighbours, azimuthDeg), placement);
  if (placement === 'below' && block.min.z + move.z < -SAME_PLACE_M) return null;
  const placed = shiftObjects(turned, refs, fromFrame(move, azimuthDeg));
  const { pointSources, lineArrays = [] } = copyObjects(placed, refs);
  const pairs = [...pointSources, ...lineArrays].filter((s) => s.mirrorLeftRight);
  return pairs.some((s) => reachesOwnTwin(s, speakers)) ? null : placed;
}

/** An object that boxes can be put against. */
export interface PlacementCandidate {
  readonly ref: SceneObjectRef;
  readonly name: string;
}

/** The sources and line arrays, with the twins of pairs, and the sub arrays that are not selected. */
export function listTargets(scene: ProjectScene, refs: Refs): PlacementCandidate[] {
  return listOthers(scene, refs).map(({ ref, object }) => ({ ref, name: object.name }));
}

/** The object nearest to the selection; of those as near, the highest. */
export function nearestTarget(scene: ProjectScene, refs: Refs): SceneObjectRef | null {
  const selected = copyObjects(scene, refs);
  const own = [
    ...selected.pointSources.map((s) => s.position),
    ...selected.subArrays.map((a) => a.origin),
    ...readLineArrays(selected).map((a) => a.position),
  ];
  if (own.length === 0) return null;
  const mean = (axis: 'x' | 'y' | 'z'): number =>
    own.reduce((sum, p) => sum + p[axis], 0) / own.length;
  const centre = { x: mean('x'), y: mean('y'), z: mean('z') };

  let best: { ref: SceneObjectRef; distance: number; height: number } | null = null;
  for (const { ref, object } of listOthers(scene, refs)) {
    // The usual size is enough to find which one is near
    for (const { position } of objectBoxes(object, new Map())) {
      const distance = distanceVec3(position, centre);
      const isNearer = !best || distance < best.distance - SAME_PLACE_M;
      const isHigher =
        best && distance <= best.distance + SAME_PLACE_M && position.z > best.height + SAME_PLACE_M;
      if (isNearer || isHigher) best = { ref, distance, height: position.z };
    }
  }
  return best?.ref ?? null;
}

type BoxObject = PointSourceInstance | SubArrayInstance | LineArrayInstance;

function listBoxObjects(objects: CopiedObjects): BoxObject[] {
  return [...objects.pointSources, ...objects.subArrays, ...readLineArrays(objects)];
}

/** Everything with boxes that is not selected. The twin of a pair has the ID of its radiator. */
function listOthers(scene: ProjectScene, refs: Refs): { ref: SceneObjectRef; object: BoxObject }[] {
  const sources = scene.pointSources
    .filter(({ id }) => !refs.some((ref) => ref.kind === 'point-source' && ref.id === id))
    .flatMap((s) => (hasTwin(s) ? [s, twinOf(s)] : [s]));
  const arrays = scene.subArrays.filter(
    ({ id }) => !refs.some((ref) => ref.kind === 'sub-array' && ref.id === id),
  );
  const lines = readLineArrays(scene)
    .filter(({ id }) => !refs.some((ref) => ref.kind === 'line-array' && ref.id === id))
    .flatMap(listLineArrayTwins);
  return [
    ...sources.map((s) => ({ ref: { kind: 'point-source' as const, id: s.id }, object: s })),
    ...arrays.map((a) => ({ ref: { kind: 'sub-array' as const, id: a.id }, object: a })),
    ...lines.map((a) => ({ ref: { kind: 'line-array' as const, id: a.id }, object: a })),
  ];
}

function hasTwin({ mirrorLeftRight, position }: PointSourceInstance): boolean {
  return mirrorLeftRight && Math.abs(position.y) > SAME_PLACE_M;
}

/** The second box of a pair, as `expandSceneRadiators` places it. */
function twinOf(source: PointSourceInstance): PointSourceInstance {
  const { position, orientation } = source;
  return {
    ...source,
    id: `${source.id}:mirror`,
    name: formatMirroredSourceLabel(source.name),
    position: { ...position, y: -position.y },
    orientation: {
      azimuthDeg: -orientation.azimuthDeg,
      tiltDeg: orientation.tiltDeg,
      rollDeg: -orientation.rollDeg,
    },
  };
}

/** Whether a box of a pair touches the centre line, where the two would share the same space. */
function reachesOwnTwin(
  source: PointSourceInstance | LineArrayInstance,
  speakers: Speakers,
): boolean {
  const { min, max } = extentOf(objectBoxes(source, speakers), 0);
  return min.y < -SAME_PLACE_M && max.y > SAME_PLACE_M;
}

/**
 * The boxes of the target with all that stands on them or carries them: something put on top goes
 * above the whole pile, and something put beside it stands as low as the pile.
 */
function pileExtent(base: Extent, neighbours: readonly Box[], azimuthDeg: number): Extent {
  let pile = base;
  let rest = neighbours.map((box) => extentOf([box], azimuthDeg));
  for (;;) {
    const touching = rest.filter(
      (box) =>
        overlaps(box, base) &&
        (Math.abs(box.min.z - pile.max.z) <= CONTACT_M ||
          Math.abs(box.max.z - pile.min.z) <= CONTACT_M),
    );
    if (touching.length === 0) break;
    rest = rest.filter((box) => !touching.includes(box));
    const all = [pile, ...touching];
    pile = {
      min: {
        x: base.min.x,
        y: Math.min(...all.map((e) => e.min.y)),
        z: Math.min(...all.map((e) => e.min.z)),
      },
      max: {
        x: base.max.x,
        y: Math.max(...all.map((e) => e.max.y)),
        z: Math.max(...all.map((e) => e.max.z)),
      },
    };
  }
  return pile;
}

function overlaps(a: Extent, b: Extent): boolean {
  return (['x', 'y'] as const).every(
    (axis) => Math.min(a.max[axis], b.max[axis]) - Math.max(a.min[axis], b.min[axis]) > CONTACT_M,
  );
}

function isSame(a: SceneObjectRef, b: SceneObjectRef | null): boolean {
  return b !== null && a.kind === b.kind && a.id === b.id;
}

/** Without the twins of left/right pairs. */
function boxesOf(objects: CopiedObjects, speakers: Speakers): Box[] {
  return listBoxObjects(objects).flatMap((o) => objectBoxes(o, speakers));
}

function objectBoxes(object: BoxObject, speakers: Speakers): Box[] {
  if ('boxes' in object) return [lineArrayOutline(object, speakers)];
  const size = speakers.get(object.speakerId)?.dimensionsMeters ?? SUB_ARRAY_FALLBACK_BOX;
  if (!('origin' in object)) {
    const { position, orientation } = object;
    return [{ position, corners: cabinetCorners(position, orientation, size) }];
  }
  // The speed of sound only sets delays
  return expandSubwooferArray(object, undefined, size).map(({ position, orientation }) => ({
    position,
    corners: cabinetCorners(position, orientation, size),
  }));
}

/** The boxes as they are drawn, taken together. */
function lineArrayOutline(array: LineArrayInstance, speakers: Speakers): Box {
  const placed = placeLineArrayBoxes(array, speakers);
  const [top, bottom] = [placed[0].frontTop, placed[placed.length - 1].frontBottom];
  return {
    position: { x: (top.x + bottom.x) / 2, y: (top.y + bottom.y) / 2, z: (top.z + bottom.z) / 2 },
    corners: placed.flatMap((box, i) =>
      listBoxCorners(box, speakers.get(array.boxes[i].speakerId)),
    ),
  };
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

/** The eight corners of a cabinet in the world. */
function cabinetCorners(
  position: Vec3,
  orientation: EulerOrientationDeg,
  size: CabinetDimensionsMeters,
): Vec3[] {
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
    .flatMap(({ corners }) => corners)
    .map((p) => ({ x: p.x * cos + p.y * sin, y: p.y * cos - p.x * sin, z: p.z }));
  const bound = (pick: (...values: number[]) => number): Vec3 => ({
    x: pick(...points.map((p) => p.x)),
    y: pick(...points.map((p) => p.y)),
    z: pick(...points.map((p) => p.z)),
  });
  return { min: bound(Math.min), max: bound(Math.max) };
}

/** How far the block has to go: centred on the target `under`, against the whole `pile`. */
function offset(
  block: Extent,
  under: Extent,
  pile: Extent,
  placement: Exclude<BoxPlacement, 'ground'>,
): Vec3 {
  const centred = (axis: 'x' | 'y'): number =>
    (under.min[axis] + under.max[axis] - block.min[axis] - block.max[axis]) / 2;
  if (placement === 'on-top' || placement === 'below') {
    const z = placement === 'on-top' ? pile.max.z - block.min.z : pile.min.z - block.max.z;
    return { x: centred('x'), y: centred('y'), z };
  }
  // Left and right as seen from behind the target, undersides level
  const y = placement === 'left' ? pile.max.y - block.min.y : pile.min.y - block.max.y;
  return { x: centred('x'), y, z: pile.min.z - block.min.z };
}

function fromFrame(move: Vec3, azimuthDeg: number): Vec3 {
  const cos = Math.cos(azimuthDeg * DEG_TO_RAD);
  const sin = Math.sin(azimuthDeg * DEG_TO_RAD);
  return { x: move.x * cos - move.y * sin, y: move.x * sin + move.y * cos, z: move.z };
}
