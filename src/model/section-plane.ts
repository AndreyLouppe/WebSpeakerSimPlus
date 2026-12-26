// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * The vertical plane of the section: where it lies, how places are counted in it, and which part of a
 * zone it cuts (`src/model/section-plane.ts`). Views, solver and MCP server get it from here. No DOM.
 */

import { DEG_TO_RAD, type Vec3 } from '../physics/transform3d.js';
import { formatShort } from './format-number.js';
import type { SceneObjectRef } from './group-edit.js';
import { readLineArrays } from './line-arrays.js';
import type {
  AudienceSurface,
  ProjectScene,
  SectionAttachment,
  SectionBounds2D,
  ViewportBounds2D,
} from './project-types.js';
import { resolveZoneShape, zoneToWorld } from './zone-geometry.js';

/** Where the section lies. The angle is seen from above: 0° along +X, positive towards +Y. */
export interface SectionPlane {
  /** A point that the plane goes through. */
  readonly xM: number;
  readonly yM: number;
  /** Greater than −180°, up to 180°. */
  readonly angleDeg: number;
  /** Range of the distance D along the plane that the section shows. */
  readonly dMin: number;
  readonly dMax: number;
  readonly zMin: number;
  readonly zMax: number;
  /** The object that the plane follows. */
  readonly attachedTo: (SectionAttachment & { readonly name: string }) | null;
}

/** A place in the section, with its distance from the plane: positive to the left of the direction of D. */
export interface SectionPoint {
  readonly d: number;
  readonly z: number;
  readonly offM: number;
}

/** Part of a zone that lies in the plane, with the floor heights at its ends. */
export interface ZoneCut {
  /** Always less than `dEnd`. */
  readonly dStart: number;
  readonly dEnd: number;
  readonly zStart: number;
  readonly zEnd: number;
}

/** What `setSectionPlane` changes; the rest stays. */
export type SectionPlanePatch = Partial<
  Pick<SectionBounds2D, 'sliceYM' | 'angleDeg' | 'throughXM'>
>;

type View = 'plan' | 'section';
type Place = Pick<SectionPlane, 'xM' | 'yM' | 'angleDeg'>;

/** An object farther than this from the plane is not in the section: it is faded, with its distance. */
export const NEAR_PLANE_M = 1;
/** Below this, an angle is a rounding error of a turn. */
const ZERO_ANGLE_DEG = 1e-6;
/** A shorter cut, or a shorter way through the plan, counts as none. */
const MIN_CUT_LENGTH_M = 0.1;
/** Rounding errors must not move a plane off the edge of a zone. */
const EDGE_TOLERANCE_M = 1e-9;
const PARALLEL_SLOPE = 1e-12;

const KIND_OF_OBJECT = {
  'point-source': 'source',
  'sub-array': 'array',
  'line-array': 'line-array',
  'virtual-mic': 'mic',
  surface: 'zone',
} as const satisfies Record<SceneObjectRef['kind'], SectionAttachment['kind']>;

/** The same object, as the section names it. */
export function toSectionAttachment({ kind, id }: SceneObjectRef): SectionAttachment {
  return { kind: KIND_OF_OBJECT[kind], id };
}

/** The plane of a project that may come from a stranger. The only reader of the optional fields. */
export function resolveSectionPlane(scene: ProjectScene): SectionPlane {
  const { sectionBounds: bounds, planBounds } = scene;
  const target = findAttached(scene);
  const place = target?.place ?? {
    xM: finiteOr0(bounds.throughXM),
    yM: bounds.sliceYM,
    angleDeg: wrapSectionAngle(finiteOr0(bounds.angleDeg)),
  };
  const [dMin, dMax] =
    place.angleDeg === 0 ? [bounds.xMin, bounds.xMax] : crossPlan(place, planBounds);
  return {
    ...place,
    dMin,
    dMax,
    zMin: bounds.zMin,
    zMax: bounds.zMax,
    attachedTo: target && { ...target.ref, name: target.name },
  };
}

/** Wraps to (−180°, 180°]. */
export function wrapSectionAngle(angleDeg: number): number {
  if (Math.abs(angleDeg) < 180 && Math.abs(angleDeg) >= ZERO_ANGLE_DEG) return angleDeg;
  const wrapped = angleDeg - 360 * Math.round(angleDeg / 360);
  if (Math.abs(wrapped) < ZERO_ANGLE_DEG) return 0;
  return wrapped === -180 ? 180 : wrapped;
}

/** Horizontal direction in which D grows. */
export function sectionDirection({ angleDeg }: Pick<SectionPlane, 'angleDeg'>): {
  readonly x: number;
  readonly y: number;
} {
  if (angleDeg === 0) return { x: 1, y: 0 };
  return { x: Math.cos(angleDeg * DEG_TO_RAD), y: Math.sin(angleDeg * DEG_TO_RAD) };
}

/** The place in the plane at a distance and a height. */
export function sectionToWorld(plane: Place, d: number, z: number): Vec3 {
  if (plane.angleDeg === 0) return { x: d, y: plane.yM, z };
  const u = sectionDirection(plane);
  return { x: plane.xM + d * u.x, y: plane.yM + d * u.y, z };
}

/** Where a place lies in the section, and how far from the plane. */
export function worldToSection(plane: Place, point: Vec3): SectionPoint {
  if (plane.angleDeg === 0) return { d: point.x, z: point.z, offM: point.y - plane.yM };
  const u = sectionDirection(plane);
  const [dx, dy] = [point.x - plane.xM, point.y - plane.yM];
  return { d: dx * u.x + dy * u.y, z: point.z, offM: dy * u.x - dx * u.y };
}

/** `point` taken to another distance along the plane and height; how far it is from the plane stays. */
export function moveInSection(plane: Place, point: Vec3, to: { d: number; z: number }): Vec3 {
  if (plane.angleDeg === 0) return { x: to.d, y: point.y, z: to.z };
  const u = sectionDirection(plane);
  const step = to.d - worldToSection(plane, point).d;
  return { x: point.x + step * u.x, y: point.y + step * u.y, z: to.z };
}

/** Where a view draws `point`: across and up, in meters. The plan needs no plane. */
export function placeInView(view: View, plane: Place, point: Vec3): { u: number; v: number } {
  if (view === 'plan') return { u: point.x, v: point.y };
  const { d, z } = worldToSection(plane, point);
  return { u: d, v: z };
}

/** `point` dragged to another place of a view. What the view does not show stays. */
export function moveInView(
  view: View,
  plane: Place,
  point: Vec3,
  { u, v }: { readonly u: number; readonly v: number },
): Vec3 {
  return view === 'plan' ? { x: u, y: v, z: point.z } : moveInSection(plane, point, { d: u, z: v });
}

/** Cosine between D and the direction of a box, both seen from above: 1 along D, −1 against it. */
export function facingInSection(plane: Pick<Place, 'angleDeg'>, azimuthDeg: number): number {
  return Math.cos((azimuthDeg - plane.angleDeg) * DEG_TO_RAD);
}

/**
 * For a zone without direction, shape and breaks: null when the plane misses it or cuts less than 0.1 m.
 * `cutZonePieces()` cuts every zone.
 */
export function cutZone(plane: Place, zone: AudienceSurface): ZoneCut | null {
  const length = zone.xEnd - zone.xStart;
  if (Math.abs(length) < EDGE_TOLERANCE_M) return null;
  const u = sectionDirection(plane);
  const start = sectionToWorld(plane, 0, 0);
  // Both the way through the zone and its half width change linearly with D
  const shareAt = (d: number): number => (start.x + d * u.x - zone.xStart) / length;
  const shareSlope = u.x / length;
  const widening = (zone.widthEnd - zone.widthStart) / 2;
  const halfWidth = zone.widthStart / 2 + widening * shareAt(0);
  const beside = start.y - zone.yCenter;
  // Room left on each of the four sides: `room + slope · D`
  const sides: [room: number, slope: number][] = [
    [halfWidth - beside, widening * shareSlope - u.y],
    [halfWidth + beside, widening * shareSlope + u.y],
  ];
  let [from, to] = [-Infinity, Infinity];
  if (Math.abs(u.x) > PARALLEL_SLOPE) {
    const ends = [zone.xStart, zone.xEnd].map((x) => (x - start.x) / u.x);
    [from, to] = [Math.min(...ends), Math.max(...ends)];
  } else if (shareAt(0) < 0 || shareAt(0) > 1) return null;
  for (const [room, slope] of sides) {
    if (Math.abs(slope) < PARALLEL_SLOPE) {
      if (room < -EDGE_TOLERANCE_M) return null;
    } else if (slope > 0) from = Math.max(from, -room / slope);
    else to = Math.min(to, -room / slope);
  }
  if (!(to - from >= MIN_CUT_LENGTH_M - EDGE_TOLERANCE_M)) return null;
  const floorAt = (d: number): number => zone.zStart + (zone.zEnd - zone.zStart) * shareAt(d);
  return { dStart: from, dEnd: to, zStart: floorAt(from), zEnd: floorAt(to) };
}

/** The scene with a free section that `patch` changes; an attached one is first put down where it is. */
export function withSectionPlane(scene: ProjectScene, patch: SectionPlanePatch): ProjectScene {
  const plane = resolveSectionPlane(scene);
  return withStoredPlace(scene, {
    xM: patch.throughXM ?? plane.xM,
    yM: patch.sliceYM ?? plane.yM,
    angleDeg: wrapSectionAngle(patch.angleDeg ?? plane.angleDeg),
  });
}

/** The scene with its section attached to an object, or free where it is. The same scene without a change. */
export function withSectionAttachment(
  scene: ProjectScene,
  ref: SectionAttachment | null,
): ProjectScene {
  const { attachedTo } = resolveSectionPlane(scene);
  if (!ref) return attachedTo ? withSectionPlane(scene, {}) : scene;
  if (isSameAttachment(attachedTo, ref)) return scene;
  const { kind, id } = ref;
  const attached = {
    ...scene,
    sectionBounds: { ...scene.sectionBounds, attachedTo: { kind, id } },
  };
  const place = findAttached(attached)?.place;
  return place ? withStoredPlace(scene, place, { kind, id }) : scene;
}

/** `after`, with the section free at its last place when the object it followed is no longer there. */
export function releaseLostSection(before: ProjectScene, after: ProjectScene): ProjectScene {
  const ref = readAttachment(after);
  if (!ref || !isSameAttachment(readAttachment(before), ref)) return after;
  const lost = findAttached(before);
  return lost && !findAttached(after) ? withStoredPlace(after, lost.place) : after;
}

/** Whether both name the same object, or none. */
export function isSameAttachment(
  a: SectionAttachment | null,
  b: SectionAttachment | null,
): boolean {
  return a?.kind === b?.kind && a?.id === b?.id;
}

/** A coordinate or an angle beside an angle: one kind of minus sign in the whole text. */
export function formatPlaneNumber(value: number): string {
  return formatShort(value).replace('-', '−');
}

/** `−7°`, with up to two decimals. */
export function formatSectionAngle(angleDeg: number): string {
  return `${formatPlaneNumber(angleDeg)}°`;
}

/** Short name of the plane: `Y = 3.5 m` at 0°, else `−7° · Main L`. */
export function formatSectionPlane({ angleDeg, yM, attachedTo }: SectionPlane): string {
  // At 0° the texts read as before the feature, with one decimal at least
  if (angleDeg === 0) return `Y = ${formatShort(yM, 1)} m`;
  return attachedTo
    ? `${formatSectionAngle(angleDeg)} · ${attachedTo.name}`
    : formatSectionAngle(angleDeg);
}

/** The plane in a sentence, after "section": `at Y = 3.5 m`, `at −7° through Main L`. */
export function describeSectionPlane(plane: SectionPlane): string {
  const { xM, yM, angleDeg, attachedTo } = plane;
  const through = attachedTo ? ` through ${attachedTo.name}` : '';
  if (angleDeg === 0) return `at ${formatSectionPlane(plane)}${through}`;
  const at = `at ${formatSectionAngle(angleDeg)}`;
  if (attachedTo) return `${at}${through}`;
  return `${at} through X = ${formatPlaneNumber(xM)} m, Y = ${formatPlaneNumber(yM)} m`;
}

/** Writes the place without the fields that hold a default, so that a section at 0° is saved as ever. */
function withStoredPlace(
  scene: ProjectScene,
  { xM, yM, angleDeg }: Place,
  attachedTo?: SectionAttachment,
): ProjectScene {
  const {
    angleDeg: _angle,
    throughXM: _through,
    attachedTo: _attached,
    ...bounds
  } = scene.sectionBounds;
  return {
    ...scene,
    sectionBounds: {
      ...bounds,
      sliceYM: yM,
      ...(angleDeg !== 0 && { angleDeg }),
      ...(xM !== 0 && { throughXM: xM }),
      ...(attachedTo && { attachedTo }),
    },
  };
}

function finiteOr0(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function readAttachment({ sectionBounds }: ProjectScene): SectionAttachment | null {
  const raw: unknown = sectionBounds.attachedTo;
  if (typeof raw !== 'object' || raw === null) return null;
  const { kind, id } = raw as Partial<SectionAttachment>;
  const isKnown = Object.values(KIND_OF_OBJECT).some((known) => known === kind);
  return isKnown && typeof id === 'string' ? ({ kind, id } as SectionAttachment) : null;
}

function findAttached(scene: ProjectScene): {
  readonly ref: SectionAttachment;
  readonly name: string;
  readonly place: Place;
} | null {
  const ref = readAttachment(scene);
  if (!ref) return null;
  const byId = <T extends { readonly id: string }>(items: readonly T[]): T | undefined =>
    items.find(({ id }) => id === ref.id);
  const at = ({ name }: { readonly name: string }, x: number, y: number, azimuthDeg = 0) => ({
    ref,
    name,
    place: { xM: x, yM: y, angleDeg: wrapSectionAngle(azimuthDeg) },
  });
  switch (ref.kind) {
    case 'source': {
      const source = byId(scene.pointSources);
      if (!source) return null;
      return at(source, source.position.x, source.position.y, source.orientation.azimuthDeg);
    }
    case 'array': {
      const array = byId(scene.subArrays);
      return array ? at(array, array.origin.x, array.origin.y, array.azimuthDeg) : null;
    }
    case 'line-array': {
      const array = byId(readLineArrays(scene));
      return array ? at(array, array.position.x, array.position.y, array.azimuthDeg) : null;
    }
    case 'mic': {
      const mic = byId(scene.virtualMics);
      return mic ? at(mic, mic.position.x, mic.position.y) : null;
    }
    case 'zone': {
      const zone = byId(scene.surfaces);
      if (!zone) return null;
      const { orientationDeg, depthM } = resolveZoneShape(zone);
      if (orientationDeg === 0) return at(zone, (zone.xStart + zone.xEnd) / 2, zone.yCenter);
      const middle = zoneToWorld(zone, depthM / 2, 0);
      return at(zone, middle.x, middle.y, orientationDeg);
    }
  }
}

/** The part of the line that lies in the plan; one as long as the plan, around its point, when it misses. */
function crossPlan(place: Place, plan: ViewportBounds2D): [number, number] {
  const u = sectionDirection(place);
  let [from, to] = [-Infinity, Infinity];
  for (const [start, step, min, max] of [
    [place.xM, u.x, plan.xMin, plan.xMax],
    [place.yM, u.y, plan.yMin, plan.yMax],
  ]) {
    if (Math.abs(step) < PARALLEL_SLOPE) {
      if (start < min || start > max) to = -Infinity;
      continue;
    }
    const ends = [(min - start) / step, (max - start) / step];
    from = Math.max(from, Math.min(...ends));
    to = Math.min(to, Math.max(...ends));
  }
  const half = (plan.xMax - plan.xMin) / 2;
  return to - from >= MIN_CUT_LENGTH_M ? [from, to] : [-half, half];
}
