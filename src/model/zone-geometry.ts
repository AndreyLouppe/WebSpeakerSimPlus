// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Shape, direction and slope of a zone (`src/model/zone-geometry.ts`): the only place that knows the
 * formulas and the defaults of the optional fields. Maps, section, painters, group edits, report and MCP server
 * share it.
 *
 * `d` is the distance from the front in the direction of the zone, `v` to its left. On an arc, `d` runs
 * along the radius and `v` along the arc through the place itself.
 */

import { DEG_TO_RAD, type Vec3 } from '../physics/transform3d.js';
import type { AudienceSurface, ProjectScene, ZoneBreak } from './project-types.js';
import {
  cutZone,
  sectionDirection,
  sectionToWorld,
  wrapSectionAngle,
  type SectionPlane,
  type ZoneCut,
} from './section-plane.js';

/** `trapezoid` is a zone without the field `shape`. */
export type ZoneKind = 'trapezoid' | 'right-trapezoid' | 'sector' | 'ring';

interface Xy {
  readonly x: number;
  readonly y: number;
}

/** What a zone is, with every default filled in. */
export interface ZoneShape {
  readonly kind: ZoneKind;
  /** 0 along +X, positive towards +Y, in (−180, 180]. */
  readonly orientationDeg: number;
  readonly depthM: number;
  /** Middle of the front edge, corner of a sector, middle of the inner arc of a ring. */
  readonly front: Xy;
  readonly widthStart: number;
  readonly widthEnd: number;
  readonly straightSide: 'left' | 'right';
  readonly sweepDeg: number;
  /** 0 unless the zone is a ring. */
  readonly innerRadiusM: number;
  /** The floor from `d` 0 to the depth; two points with the same `d` are a step. */
  readonly profile: readonly ZoneBreak[];
}

/** Two zones on the same ground. */
export interface ZoneOverlap {
  readonly ids: readonly [string, string];
  readonly areaM2: number;
}

/** Sweep of a sector or a ring that names none. */
export const DEFAULT_SWEEP_DEG = 90;
/** Inner radius of a ring that names none. */
export const DEFAULT_INNER_RADIUS_M = 5;
/** 1 nm: the border is inside. */
const ON_BORDER_M = 1e-9;
/** A shorter way through the zone counts as none, as in `cutZone`. */
const MIN_RUN_M = 0.1;
/** Two ends of pieces closer than this are one. */
const SAME_END_M = 1e-6;
/** A piece may be off the floor by 1 cm; this leaves room for rounding. */
const PIECE_ERROR_M = 0.008;
const PARALLEL_SLOPE = 1e-12;
const MAX_ARC_STEP_RAD = Math.PI / 4;
const MIN_OVERLAP_M2 = 0.5;
const MIN_DEPTH_M = 1;
/** A shorter part of the floor has no room for a break of its own: they are placed to the centimeter. */
const MIN_PART_M = 0.02;
/** A zone that becomes an arc is not wider than this, but has a larger radius. */
const MAX_NEW_RING_DEG = 120;
const MAX_NEW_SECTOR_DEG = 180;
const MIN_NEW_SWEEP_DEG = 5;
/** Sizes this near are the same after the rounding of an angle. */
const SAME_SIZE_SHARE = 0.1;

/** The only reader of the optional fields. Damaged values count as absent. */
export function resolveZoneShape(zone: AudienceSurface): ZoneShape {
  const isTurnable = zone.xEnd - zone.xStart > 0;
  const { xStart, xEnd, yCenter, widthStart, widthEnd, zStart, zEnd } = forwardZone(zone);
  const depthM = xEnd - xStart;
  const kind = isTurnable ? readKind(zone.shape) : 'trapezoid';
  const { sweepDeg, innerRadiusM } = zone;
  return {
    kind,
    orientationDeg:
      isTurnable && isFiniteNumber(zone.orientationDeg) ? wrapSectionAngle(zone.orientationDeg) : 0,
    depthM,
    front: { x: xStart, y: yCenter },
    widthStart,
    widthEnd,
    straightSide: zone.straightSide === 'right' ? 'right' : 'left',
    sweepDeg:
      isFiniteNumber(sweepDeg) && sweepDeg > 0 && sweepDeg <= 360 ? sweepDeg : DEFAULT_SWEEP_DEG,
    innerRadiusM:
      kind !== 'ring'
        ? 0
        : isFiniteNumber(innerRadiusM) && innerRadiusM > 0
          ? innerRadiusM
          : DEFAULT_INNER_RADIUS_M,
    profile: [
      { d: 0, z: zStart },
      ...(isTurnable ? readBreaks(zone) : [])
        .filter(({ d }) => d >= 0 && d <= depthM)
        .sort((a, b) => a.d - b.d),
      // Without a depth, the front is all there is
      { d: depthM, z: depthM > ON_BORDER_M ? zEnd : zStart },
    ],
  };
}

/** Whether the zone is one that existed before shapes, directions and breaks. */
export function isPlainZone({ kind, orientationDeg, profile }: ZoneShape): boolean {
  return kind === 'trapezoid' && orientationDeg === 0 && profile.length === 2;
}

/** Whether the front and the back of the zone are arcs. */
export function isArcZone({ kind }: Pick<ZoneShape, 'kind'>): boolean {
  return kind === 'sector' || kind === 'ring';
}

/** The breaks that can be read, also those outside the depth, as they are listed. */
export function readBreaks({ breaks }: Pick<AudienceSurface, 'breaks'>): ZoneBreak[] {
  const listed: readonly unknown[] = Array.isArray(breaks) ? breaks : [];
  return listed.filter((item): item is ZoneBreak => {
    if (typeof item !== 'object' || item === null) return false;
    const { d, z } = item as Partial<ZoneBreak>;
    return isFiniteNumber(d) && isFiniteNumber(z);
  });
}

/** The place `d` behind the front and `v` to the left. */
export function zoneToWorld(zone: AudienceSurface, d: number, v: number): Xy {
  return shapeToWorld(resolveZoneShape(zone), d, v);
}

/** `d` and `v` of a place, and whether it lies in the zone. */
export function worldToZone(
  zone: AudienceSurface,
  x: number,
  y: number,
): { readonly d: number; readonly v: number; readonly isInside: boolean } {
  return prepareLocator(resolveZoneShape(zone))(x, y);
}

/** Floor at a place, null outside. At a step, the higher side. */
export function floorHeightAt(zone: AudienceSurface, x: number, y: number): number | null {
  const shape = resolveZoneShape(zone);
  const { d, isInside } = prepareLocator(shape)(x, y);
  return isInside ? floorAtDistance(shape.profile, d) : null;
}

/**
 * Height of the ears at any place, null outside or when the zone is off. Prepare it once for a map: the
 * shape is resolved here, not at every place.
 */
export function prepareEarHeight(zone: AudienceSurface): (x: number, y: number) => number | null {
  if (!zone.enabled) return () => null;
  const shape = resolveZoneShape(zone);
  if (isPlainZone(shape)) return (x, y) => plainEarHeight(zone, x, y);
  const locate = prepareLocator(shape);
  return (x, y) => {
    const { d, isInside } = locate(x, y);
    return isInside ? floorAtDistance(shape.profile, d) + zone.earHeightM : null;
  };
}

/** Front right, back right, back left and front left. At the front of a sector, both are its corner. */
export function cornersOf(zone: AudienceSurface): readonly [Xy, Xy, Xy, Xy] {
  const shape = resolveZoneShape(zone);
  const at = (d: number, side: 0 | 1): Xy => shapeToWorld(shape, d, edgesAt(shape, d)[side]);
  return [at(0, 0), at(shape.depthM, 0), at(shape.depthM, 1), at(0, 1)];
}

/** Counter-clockwise from the front right corner; arcs become chords that are at most `maxErrorM` off. */
export function outlineOf(zone: AudienceSurface, maxErrorM = 0.02): Xy[] {
  const shape = resolveZoneShape(zone);
  const { depthM, innerRadiusM } = shape;
  const at = (d: number, v: number): Xy => shapeToWorld(shape, d, v);
  if (!isArcZone(shape)) return [...cornersOf(zone)];
  const sweep = shape.sweepDeg * DEG_TO_RAD;
  // The count depends on the radius and the sweep only, so that zones one behind the other share their points
  const arc = (d: number): Xy[] => {
    const radius = innerRadiusM + d;
    const chord = 2 * Math.acos(Math.max(-1, 1 - maxErrorM / radius));
    const count = Math.ceil(sweep / Math.min(MAX_ARC_STEP_RAD, chord));
    return Array.from({ length: count + 1 }, (_, i) => at(d, (i / count - 0.5) * sweep * radius));
  };
  if (shape.kind === 'sector') return [at(0, 0), ...arc(depthM)];
  const [first, ...inner] = arc(0);
  return [first, ...arc(depthM), ...inner.reverse()];
}

/**
 * `share` of the depth behind the front, on the line halfway between the sides, or `aside` of the way from there
 * to the left side.
 */
export function middleOf(zone: AudienceSurface, share = 0.5, aside = 0): Xy {
  const shape = resolveZoneShape(zone);
  const d = shape.depthM * share;
  const [right, left] = edgesAt(shape, d);
  return shapeToWorld(shape, d, (right + left) / 2 + (aside * (left - right)) / 2);
}

/** In m², seen from above. */
export function areaOf(zone: AudienceSurface): number {
  const shape = resolveZoneShape(zone);
  const { depthM, innerRadiusM, widthStart, widthEnd } = shape;
  if (!isArcZone(shape)) return ((widthStart + widthEnd) / 2) * depthM;
  return (shape.sweepDeg / 2) * DEG_TO_RAD * depthM * (depthM + 2 * innerRadiusM);
}

/** The floor along the plane of the section, ordered by D. Pieces that touch share their end. */
export function cutZonePieces(
  plane: Pick<SectionPlane, 'xM' | 'yM' | 'angleDeg'>,
  zone: AudienceSurface,
): ZoneCut[] {
  const shape = resolveZoneShape(zone);
  if (isPlainZone(shape)) {
    const cut = cutZone(plane, zone);
    return cut ? [cut] : [];
  }
  const start = toLocal(shape, sectionToWorld(plane, 0, 0));
  const { x: ux, y: uy } = sectionDirection(plane);
  const { x: cos, y: sin } = sectionDirection({ angleDeg: shape.orientationDeg });
  const step: Local = { a: ux * cos + uy * sin, l: uy * cos - ux * sin };
  return isArcZone(shape) ? cutArcs(shape, start, step) : cutStraight(shape, start, step);
}

/** The box around a zone, seen from above, and its highest floor. */
export function boundsOf(zone: AudienceSurface): {
  readonly xMin: number;
  readonly xMax: number;
  readonly yMin: number;
  readonly yMax: number;
  readonly zMax: number;
} {
  const outline = outlineOf(zone, 0.005);
  // Without the rounding of a turn, an edge at 18.5 m is at 18.5 m
  const tidy = (value: number): number => Number(value.toFixed(9));
  const [xs, ys] = [outline.map(({ x }) => tidy(x)), outline.map(({ y }) => tidy(y))];
  return {
    xMin: Math.min(...xs),
    xMax: Math.max(...xs),
    yMin: Math.min(...ys),
    yMax: Math.max(...ys),
    zMax: Math.max(...resolveZoneShape(zone).profile.map(({ z }) => z)),
  };
}

/** Another shape at the same front point, as deep and about as large; the floor stays. */
export function changeShape(
  zone: AudienceSurface,
  kind: ZoneKind,
  straightSide: 'left' | 'right' = 'left',
): AudienceSurface {
  const from = resolveZoneShape(zone);
  if (kind === from.kind && isArcZone(from)) return zone;
  const {
    shape: _shape,
    straightSide: _side,
    sweepDeg: storedSweep,
    innerRadiusM: storedRadius,
    ...rest
  } = forwardZone(zone);
  const depthM = Math.max(from.depthM, MIN_DEPTH_M);
  // The measures of an arc stay with the zone while another shape has no use for them
  const sweep = isArcZone(from) ? from.sweepDeg : storedSweep;
  const radius = from.kind === 'ring' ? from.innerRadiusM : storedRadius;
  const base = {
    ...rest,
    xEnd: rest.xStart + depthM,
    ...(sweep !== undefined && { sweepDeg: sweep }),
    ...(radius !== undefined && { innerRadiusM: radius }),
  };
  if (kind === 'sector' || kind === 'ring') {
    const meanWidth = areaOf(zone) / depthM;
    if (sweep !== undefined) {
      const fitted = meanWidth / (sweep * DEG_TO_RAD) - depthM / 2;
      const innerRadiusM = Math.max(DEFAULT_INNER_RADIUS_M, Math.round(fitted * 10) / 10);
      return {
        ...base,
        shape: kind,
        ...(kind === 'ring' && radius === undefined && { innerRadiusM }),
      };
    }
    const widest = kind === 'ring' ? MAX_NEW_RING_DEG : MAX_NEW_SECTOR_DEG;
    const middle = depthM / 2 + (kind === 'ring' ? DEFAULT_INNER_RADIUS_M : 0);
    const sweepDeg = Math.round(
      Math.min(widest, Math.max(MIN_NEW_SWEEP_DEG, meanWidth / middle / DEG_TO_RAD)),
    );
    const fitted = meanWidth / (sweepDeg * DEG_TO_RAD) - depthM / 2;
    const innerRadiusM = Math.max(DEFAULT_INNER_RADIUS_M, Math.round(fitted * 10) / 10);
    return {
      ...base,
      shape: kind,
      sweepDeg,
      ...(kind === 'ring' && radius === undefined && { innerRadiusM }),
    };
  }
  const straight = {
    ...base,
    ...(kind === 'right-trapezoid' && {
      shape: kind,
      ...(straightSide === 'right' && { straightSide }),
    }),
  };
  if (!isArcZone(from)) return straight;
  // The widths from before the arc are still there; an arc that has grown since gives its own
  const keptWidth = (zone.widthStart + zone.widthEnd) / 2;
  const meanWidth = areaOf(zone) / depthM;
  if (Math.abs(keptWidth / meanWidth - 1) < SAME_SIZE_SHARE) return straight;
  const half = Math.min(90, from.sweepDeg / 2) * DEG_TO_RAD;
  const chord = (radius: number): number =>
    Math.max(1, Math.round(20 * radius * Math.sin(half)) / 10);
  return {
    ...straight,
    widthStart: chord(from.innerRadiusM),
    widthEnd: chord(from.innerRadiusM + depthM),
  };
}

/**
 * One more break, on the floor so that nothing moves yet: in the middle of the part behind the last break, or of the
 * last part that has room. Typed to the distance of another one, it is then already behind it.
 */
export function addBreak(zone: AudienceSurface): AudienceSurface {
  const { profile } = resolveZoneShape(zone);
  const parts = profile.slice(1).map((to, i) => ({ from: profile[i], to }));
  const hasRoom = ({ from, to }: (typeof parts)[number]): boolean => to.d - from.d >= MIN_PART_M;
  const { from, to } = parts.filter(hasRoom).at(-1) ?? parts[parts.length - 1];
  const added = { d: roundToCm((from.d + to.d) / 2), z: roundToCm((from.z + to.z) / 2) };
  // Of two breaks at one place the first listed is in front: the sort keeps that order
  return { ...zone, breaks: [...readBreaks(zone), added].sort((a, b) => a.d - b.d) };
}

/** The next zone behind: its front is the back of this one, its floor level at the height of that back. */
export function continueZone(zone: AudienceSurface): AudienceSurface {
  const shape = resolveZoneShape(zone);
  const { depthM } = shape;
  const front = middleOf(zone, 1);
  const z = shape.profile[shape.profile.length - 1].z;
  return {
    ...nextIdentity(zone),
    role: zone.role,
    enabled: true,
    xStart: front.x,
    xEnd: front.x + depthM,
    yCenter: front.y,
    widthStart: shape.widthEnd,
    widthEnd: shape.widthEnd,
    zStart: z,
    zEnd: z,
    earHeightM: zone.earHeightM,
    ...(shape.orientationDeg !== 0 && { orientationDeg: shape.orientationDeg }),
    ...(isArcZone(shape) && {
      shape: 'ring',
      sweepDeg: shape.sweepDeg,
      innerRadiusM: shape.innerRadiusM + depthM,
    }),
  };
}

/** `to` with the heights, the breaks and the ear height of `from`; the breaks are scaled to its depth. */
export function copySlope(from: AudienceSurface, to: AudienceSurface): AudienceSurface {
  const { profile, depthM } = resolveZoneShape(from);
  const { breaks: _old, ...target } = forwardZone(to);
  const depth = target.xEnd - target.xStart;
  const breaks = profile
    .slice(1, -1)
    .map(({ d, z }) => ({ d: Math.min(depth, (d * depth) / depthM), z }));
  return {
    ...target,
    zStart: profile[0].z,
    zEnd: profile[profile.length - 1].z,
    earHeightM: from.earHeightM,
    ...(breaks.length > 0 && { breaks }),
  };
}

/**
 * The next zone to the left of an arc: the same, turned about the centre of its circle by the sweep angle, so
 * that one side is shared.
 */
export function besideZone(zone: AudienceSurface): AudienceSurface {
  const { sweepDeg, innerRadiusM, front } = resolveZoneShape(zone);
  const center = zoneToWorld(zone, -innerRadiusM, 0);
  const { x: cos, y: sin } = sectionDirection({ angleDeg: sweepDeg });
  const [dx, dy] = [front.x - center.x, front.y - center.y];
  const turned = turnZone(zone, sweepDeg, {
    x: unsignedZero(center.x + dx * cos - dy * sin),
    y: unsignedZero(center.y + dx * sin + dy * cos),
  });
  return { ...turned, ...nextIdentity(zone), enabled: true };
}

/** Moved without turning. The breaks are heights of the room, so they rise with the zone. */
export function moveZone(zone: AudienceSurface, delta: Vec3): AudienceSurface {
  return {
    ...zone,
    xStart: unsignedZero(zone.xStart + delta.x),
    xEnd: unsignedZero(zone.xEnd + delta.x),
    yCenter: unsignedZero(zone.yCenter + delta.y),
    zStart: unsignedZero(zone.zStart + delta.z),
    zEnd: unsignedZero(zone.zEnd + delta.z),
    ...(delta.z !== 0 &&
      Array.isArray(zone.breaks) && {
        breaks: readBreaks(zone).map(({ d, z }) => ({ d, z: unsignedZero(z + delta.z) })),
      }),
  };
}

/** Turned by `angleDeg`, with its front point taken to `front`. */
export function turnZone(zone: AudienceSurface, angleDeg: number, front: Xy): AudienceSurface {
  const { orientationDeg, depthM } = resolveZoneShape(zone);
  return withOrientation(
    { ...forwardZone(zone), xStart: front.x, xEnd: front.x + depthM, yCenter: front.y },
    orientationDeg + angleDeg,
  );
}

/** Mirrored about the line `Y = planeY`. */
export function flipZone(zone: AudienceSurface, planeY: number): AudienceSurface {
  const { kind, orientationDeg, straightSide } = resolveZoneShape(zone);
  const flipped = { ...zone, yCenter: unsignedZero(2 * planeY - zone.yCenter) };
  const turned = orientationDeg === 0 ? flipped : withOrientation(flipped, -orientationDeg);
  if (kind !== 'right-trapezoid') return turned;
  const { straightSide: _side, ...rest } = turned;
  return straightSide === 'left' ? { ...rest, straightSide: 'right' } : rest;
}

/** Whether both zones start at the same place, reach as deep and point the same way. */
export function isSameZonePlace(
  a: AudienceSurface,
  b: AudienceSurface,
  toleranceM: number,
): boolean {
  const [p, q] = [resolveZoneShape(a), resolveZoneShape(b)];
  const side = ({ kind, straightSide }: ZoneShape): string =>
    kind === 'right-trapezoid' ? straightSide : '';
  return (
    Math.hypot(p.front.x - q.front.x, p.front.y - q.front.y, p.depthM - q.depthM) <= toleranceM &&
    wrapSectionAngle(p.orientationDeg - q.orientationDeg) === 0 &&
    side(p) === side(q)
  );
}

/** Pairs of visible zones on the same ground, over 0.5 m². */
export function listOverlaps(scene: Pick<ProjectScene, 'surfaces'>): ZoneOverlap[] {
  const zones = scene.surfaces
    .filter(({ enabled }) => enabled)
    .map((zone) => ({ id: zone.id, outline: outlineOf(zone, 0.005) }));
  return zones.flatMap((a, i) =>
    zones.slice(i + 1).flatMap((b): ZoneOverlap[] => {
      const areaM2 = sharedArea(a.outline, b.outline);
      return areaM2 > MIN_OVERLAP_M2 ? [{ ids: [a.id, b.id], areaM2 }] : [];
    }),
  );
}

/** Without the field at 0°, so that such a zone is saved as ever. */
export function withOrientation(zone: AudienceSurface, angleDeg: number): AudienceSurface {
  const { orientationDeg: _old, ...rest } = forwardZone(zone);
  const wrapped = wrapSectionAngle(angleDeg);
  return wrapped === 0 ? rest : { ...rest, orientationDeg: wrapped };
}

/** Meters from the front point along the direction of the zone, and to its left. */
interface Local {
  readonly a: number;
  readonly l: number;
}

/**
 * A zone entered from the back to the front is the same ground the other way round. It counts as a trapezoid with
 * one slope, whatever else it says: shape and direction go, or an edit that turns it forwards would bring them out.
 * The breaks stay, each at its place on the ground, and count again once the zone lies forwards.
 */
export function forwardZone(zone: AudienceSurface): AudienceSurface {
  if (!(zone.xEnd < zone.xStart)) return zone;
  const {
    orientationDeg: _angle,
    shape: _shape,
    straightSide: _side,
    breaks: _breaks,
    ...rest
  } = zone;
  const span = zone.xStart - zone.xEnd;
  // Listed back to front, so that the two sides of a step stay in their order
  const breaks = readBreaks(zone)
    .map(({ d, z }) => ({ d: unsignedZero(span - d), z }))
    .reverse();
  return {
    ...rest,
    ...(breaks.length > 0 && { breaks }),
    xStart: zone.xEnd,
    xEnd: zone.xStart,
    widthStart: zone.widthEnd,
    widthEnd: zone.widthStart,
    zStart: zone.zEnd,
    zEnd: zone.zStart,
  };
}

function readKind(shape: unknown): ZoneKind {
  return shape === 'right-trapezoid' || shape === 'sector' || shape === 'ring'
    ? shape
    : 'trapezoid';
}

/** The formula from before the shapes, which gives the same numbers to the last bit. */
function plainEarHeight(zone: AudienceSurface, x: number, y: number): number | null {
  const xMin = Math.min(zone.xStart, zone.xEnd);
  const xMax = Math.max(zone.xStart, zone.xEnd);
  if (x < xMin || x > xMax) {
    return null;
  }

  const span = zone.xEnd - zone.xStart;
  const u = Math.abs(span) > 1e-9 ? (x - zone.xStart) / span : 0;
  const widthAtX = zone.widthStart + (zone.widthEnd - zone.widthStart) * u;
  const halfWidth = Math.max(0, widthAtX * 0.5);

  if (Math.abs(y - zone.yCenter) > halfWidth) {
    return null;
  }

  const deckZ = zone.zStart + (zone.zEnd - zone.zStart) * u;
  return deckZ + zone.earHeightM;
}

/** `v` of the right and of the left side of a straight shape. */
function sidesAt(shape: ZoneShape, d: number): [right: number, left: number] {
  const { widthStart, widthEnd, depthM } = shape;
  const share = depthM > ON_BORDER_M ? d / depthM : 0;
  const width = Math.max(0, widthStart + (widthEnd - widthStart) * share);
  if (shape.kind !== 'right-trapezoid') return [-width / 2, width / 2];
  const front = widthStart / 2;
  return shape.straightSide === 'left' ? [front - width, front] : [-front, width - front];
}

/** `v` of the right and of the left side of any shape. */
function edgesAt(shape: ZoneShape, d: number): [right: number, left: number] {
  if (!isArcZone(shape)) return sidesAt(shape, d);
  const half = (shape.sweepDeg / 2) * DEG_TO_RAD * (shape.innerRadiusM + d);
  return [-half, half];
}

function toLocal({ front, orientationDeg }: ZoneShape, { x, y }: Xy): Local {
  const { x: cos, y: sin } = sectionDirection({ angleDeg: orientationDeg });
  const [dx, dy] = [x - front.x, y - front.y];
  return { a: dx * cos + dy * sin, l: dy * cos - dx * sin };
}

function shapeToWorld(shape: ZoneShape, d: number, v: number): Xy {
  const { front, orientationDeg, innerRadiusM } = shape;
  const radius = innerRadiusM + d;
  const angle = isArcZone(shape) && radius > 0 ? v / radius : 0;
  const a = isArcZone(shape) ? radius * Math.cos(angle) - innerRadiusM : d;
  const l = isArcZone(shape) ? radius * Math.sin(angle) : v;
  const { x: cos, y: sin } = sectionDirection({ angleDeg: orientationDeg });
  return { x: front.x + a * cos - l * sin, y: front.y + a * sin + l * cos };
}

function prepareLocator(
  shape: ZoneShape,
): (
  x: number,
  y: number,
) => { readonly d: number; readonly v: number; readonly isInside: boolean } {
  const { front, depthM, innerRadiusM } = shape;
  const { x: cos, y: sin } = sectionDirection({ angleDeg: shape.orientationDeg });
  const isArc = isArcZone(shape);
  const halfSweep = (shape.sweepDeg * DEG_TO_RAD) / 2;
  return (x, y) => {
    const [dx, dy] = [x - front.x, y - front.y];
    const [a, l] = [dx * cos + dy * sin, dy * cos - dx * sin];
    const radius = isArc ? Math.sqrt((a + innerRadiusM) ** 2 + l * l) : 0;
    const d = isArc ? radius - innerRadiusM : a;
    const isDeep = d >= -ON_BORDER_M && d <= depthM + ON_BORDER_M;
    if (isArc) {
      const angle = Math.atan2(l, a + innerRadiusM);
      // At the center every direction is the same place
      const isBeside =
        radius <= ON_BORDER_M || (Math.abs(angle) - halfSweep) * radius <= ON_BORDER_M;
      return { d, v: angle * radius, isInside: isDeep && isBeside };
    }
    if (!isDeep) return { d, v: l, isInside: false };
    const [right, left] = sidesAt(shape, d);
    return { d, v: l, isInside: l >= right - ON_BORDER_M && l <= left + ON_BORDER_M };
  };
}

/** The higher side at a step. */
function floorAtDistance(profile: readonly ZoneBreak[], d: number): number {
  const at = Math.min(profile[profile.length - 1].d, Math.max(0, d));
  let floor = -Infinity;
  for (let i = 1; i < profile.length; i++) {
    const [p, q] = [profile[i - 1], profile[i]];
    if (at < p.d - ON_BORDER_M || at > q.d + ON_BORDER_M) continue;
    const length = q.d - p.d;
    const z =
      length <= ON_BORDER_M ? Math.max(p.z, q.z) : p.z + ((q.z - p.z) * (at - p.d)) / length;
    floor = Math.max(floor, z);
  }
  return floor;
}

/** The line of the floor around `d`, between two breaks. */
function lineOfFloor(profile: readonly ZoneBreak[], d: number): { at: ZoneBreak; slope: number } {
  for (let i = 1; i < profile.length; i++) {
    const [p, q] = [profile[i - 1], profile[i]];
    if (d <= q.d && q.d - p.d > ON_BORDER_M) return { at: p, slope: (q.z - p.z) / (q.d - p.d) };
  }
  return { at: profile[profile.length - 1], slope: 0 };
}

/** `ends`, in order, without those outside or at an end of the run. */
function splitRun(from: number, to: number, ends: readonly number[]): [number, number][] {
  const inner = ends
    .filter((end) => end > from + SAME_END_M && end < to - SAME_END_M)
    .sort((a, b) => a - b)
    .filter((end, i, all) => i === 0 || end - all[i - 1] > SAME_END_M);
  const all = [from, ...inner, to];
  return all.slice(1).map((end, i) => [all[i], end]);
}

function cutStraight(shape: ZoneShape, start: Local, step: Local): ZoneCut[] {
  const { depthM, profile } = shape;
  let [from, to] = [-Infinity, Infinity];
  const sidesOver = [sidesAt(shape, 0), sidesAt(shape, depthM)];
  const slopes = [0, 1].map((side) => (sidesOver[1][side] - sidesOver[0][side]) / depthM);
  // Room left on each of the four sides: `room + slope · D`
  for (const [room, slope] of [
    [start.a, step.a],
    [depthM - start.a, -step.a],
    [start.l - sidesOver[0][0] - slopes[0] * start.a, step.l - slopes[0] * step.a],
    [sidesOver[0][1] + slopes[1] * start.a - start.l, slopes[1] * step.a - step.l],
  ]) {
    if (Math.abs(slope) < PARALLEL_SLOPE) {
      if (room < -ON_BORDER_M) return [];
    } else if (slope > 0) from = Math.max(from, -room / slope);
    else to = Math.min(to, -room / slope);
  }
  if (!(to - from >= MIN_RUN_M - ON_BORDER_M)) return [];
  if (Math.abs(step.a) < PARALLEL_SLOPE) {
    const z = floorAtDistance(profile, start.a);
    return [{ dStart: from, dEnd: to, zStart: z, zEnd: z }];
  }
  const ends = profile.map(({ d }) => (d - start.a) / step.a);
  return splitRun(from, to, ends).map(([dStart, dEnd]) => {
    const { at, slope } = lineOfFloor(profile, start.a + (step.a * (dStart + dEnd)) / 2);
    const floorAt = (along: number): number => at.z + slope * (start.a + step.a * along - at.d);
    return { dStart, dEnd, zStart: floorAt(dStart), zEnd: floorAt(dEnd) };
  });
}

function cutArcs(shape: ZoneShape, start: Local, step: Local): ZoneCut[] {
  const { innerRadiusM, depthM, profile } = shape;
  const [a, l] = [start.a + innerRadiusM, start.l];
  // The place of the line nearest to the center, and how far it passes
  const foot = -(a * step.a + l * step.l);
  const miss = Math.abs(a * step.l - l * step.a);
  const radiusAt = (along: number): number => Math.hypot(along - foot, miss);
  const crossCircle = (radius: number): number[] => {
    if (radius <= miss) return [];
    const half = Math.sqrt(radius ** 2 - miss ** 2);
    return [foot - half, foot + half];
  };
  const halfSweep = (shape.sweepDeg * DEG_TO_RAD) / 2;
  const sides = [-1, 1].flatMap((sign) => {
    const [cos, sin] = [Math.cos(halfSweep), sign * Math.sin(halfSweep)];
    const across = step.a * sin - step.l * cos;
    return Math.abs(across) < PARALLEL_SLOPE ? [] : [(l * cos - a * sin) / across];
  });
  const isInside = (along: number): boolean => {
    const radius = radiusAt(along);
    const angle = Math.atan2(l + step.l * along, a + step.a * along);
    return (
      radius >= innerRadiusM &&
      radius <= innerRadiusM + depthM &&
      (Math.abs(angle) - halfSweep) * radius <= ON_BORDER_M
    );
  };
  const outer = crossCircle(innerRadiusM + depthM);
  if (outer.length === 0) return [];
  const runs: [number, number][] = [];
  for (const [from, to] of splitRun(outer[0], outer[1], [
    foot,
    ...crossCircle(innerRadiusM),
    ...sides,
  ])) {
    if (!isInside((from + to) / 2)) continue;
    const last = runs.at(-1);
    if (last?.[1] === from) last[1] = to;
    else runs.push([from, to]);
  }

  /** A chord of the curve that the floor makes along the line, split where it is farthest off. */
  const chords = (from: number, to: number, at: ZoneBreak, slope: number): ZoneCut[] => {
    const [first, last] = [radiusAt(from), radiusAt(to)];
    const rise = (last - first) / (to - from);
    const worst = foot + (rise * miss) / Math.sqrt(Math.max(Number.MIN_VALUE, 1 - rise ** 2));
    const middle = Math.min(to, Math.max(from, worst));
    const error = Math.abs(slope * (first + rise * (middle - from) - radiusAt(middle)));
    if (error > PIECE_ERROR_M) {
      return [...chords(from, middle, at, slope), ...chords(middle, to, at, slope)];
    }
    const floorAt = (radius: number): number => at.z + slope * (radius - innerRadiusM - at.d);
    return [{ dStart: from, dEnd: to, zStart: floorAt(first), zEnd: floorAt(last) }];
  };
  const breaks = profile.flatMap(({ d }) => crossCircle(innerRadiusM + d));
  return runs
    .filter(([from, to]) => to - from >= MIN_RUN_M - ON_BORDER_M)
    .flatMap(([from, to]) => splitRun(from, to, breaks))
    .flatMap(([from, to]) => {
      const { at, slope } = lineOfFloor(profile, radiusAt((from + to) / 2) - innerRadiusM);
      return chords(from, to, at, slope);
    });
}

/** The share of the area of a zone that lies within the venue: what the grid of the map counts of it. */
export function shareInVenue(
  zone: AudienceSurface,
  { xMin, xMax, yMin, yMax }: ProjectScene['planBounds'],
): number {
  const outline = outlineOf(zone, 0.005);
  const venue = [
    { x: xMin, y: yMin },
    { x: xMax, y: yMin },
    { x: xMax, y: yMax },
    { x: xMin, y: yMax },
  ];
  const area = sharedArea(outline, outline);
  return area > 0 ? Math.min(1, sharedArea(outline, venue) / area) : 1;
}

/** Area that two outlines share, exact: strips between all corners and crossings. */
function sharedArea(a: readonly Xy[], b: readonly Xy[]): number {
  const range = (points: readonly Xy[], axis: 'x' | 'y'): [number, number] => {
    const values = points.map((p) => p[axis]);
    return [Math.min(...values), Math.max(...values)];
  };
  const [[ax0, ax1], [bx0, bx1]] = [range(a, 'x'), range(b, 'x')];
  const [[ay0, ay1], [by0, by1]] = [range(a, 'y'), range(b, 'y')];
  const [from, to] = [Math.max(ax0, bx0), Math.min(ax1, bx1)];
  if (from >= to || Math.max(ay0, by0) >= Math.min(ay1, by1)) return 0;

  const edges = (points: readonly Xy[]): [Xy, Xy][] =>
    points
      .map((p, i): [Xy, Xy] => [p, points[(i + 1) % points.length]])
      .filter(([p, q]) => p.x !== q.x);
  const [edgesA, edgesB] = [edges(a), edges(b)];
  const yOf = ([p, q]: [Xy, Xy], x: number): number =>
    p.y + ((q.y - p.y) * (x - p.x)) / (q.x - p.x);
  const slopeOf = ([p, q]: [Xy, Xy]): number => (q.y - p.y) / (q.x - p.x);
  const crossings = edgesA.flatMap((one) =>
    edgesB.flatMap((other) => {
      const difference = slopeOf(one) - slopeOf(other);
      if (Math.abs(difference) < PARALLEL_SLOPE) return [];
      return [(yOf(other, 0) - yOf(one, 0)) / difference];
    }),
  );
  const xs = [from, to, ...[...a, ...b].map((p) => p.x), ...crossings]
    .filter((x) => x >= from && x <= to)
    .sort((p, q) => p - q);
  /** Where the line at `x` runs through the outline, as pairs of an entry and an exit. */
  const spans = (list: readonly [Xy, Xy][], x: number): [number, number][] => {
    const ys = list
      .filter(([p, q]) => (p.x < x && q.x > x) || (q.x < x && p.x > x))
      .map((edge) => yOf(edge, x))
      .sort((p, q) => p - q);
    return ys.flatMap((y, i): [number, number][] =>
      i % 2 === 0 && i + 1 < ys.length ? [[y, ys[i + 1]]] : [],
    );
  };
  let area = 0;
  for (let i = 1; i < xs.length; i++) {
    const width = xs[i] - xs[i - 1];
    if (width < ON_BORDER_M) continue;
    const middle = (xs[i] + xs[i - 1]) / 2;
    for (const [low, high] of spans(edgesA, middle)) {
      for (const [otherLow, otherHigh] of spans(edgesB, middle)) {
        area += width * Math.max(0, Math.min(high, otherHigh) - Math.max(low, otherLow));
      }
    }
  }
  return area;
}

/** The id and the name of a zone made from another one. */
function nextIdentity({ id, name }: AudienceSurface): { id: string; name: string } {
  return {
    id: nextNumber(id, /-(\d+)$/, (n) => `-${n}`),
    name: nextNumber(name, / \((\d+)\)$/, (n) => ` (${n})`),
  };
}

/** `Zone` becomes `Zone (2)`, and `Zone (2)` becomes `Zone (3)`. */
function nextNumber(text: string, numberAtEnd: RegExp, numbered: (n: number) => string): string {
  const found = numberAtEnd.exec(text);
  return text.replace(numberAtEnd, '') + numbered(found ? Number(found[1]) + 1 : 2);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function roundToCm(value: number): number {
  return Math.round(value * 100) / 100;
}

/** −0 becomes 0. */
function unsignedZero(value: number): number {
  return value + 0;
}
