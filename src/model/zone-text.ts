// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Shape, direction and floor of a zone in words, for the inspector, the report and the MCP server. No DOM. */

import { formatShort } from './format-number.js';
import type { AudienceSurface, ProjectScene, ZoneBreak } from './project-types.js';
import { formatPlaneNumber, formatSectionAngle } from './section-plane.js';
import {
  cornersOf,
  isPlainZone,
  resolveZoneShape,
  shareInVenue,
  type ZoneShape,
} from './zone-geometry.js';

/** Under this, a slope is none. */
const LEVEL_PERCENT = 0.05;
const STEP_LENGTH_M = 1e-9;

/** `Trapezoid`, `Right-angled, left side straight`, `Circular sector`, `Ring sector`. */
export function nameZoneShape({
  kind,
  straightSide,
}: Pick<ZoneShape, 'kind' | 'straightSide'>): string {
  switch (kind) {
    case 'trapezoid':
      return 'Trapezoid';
    case 'right-trapezoid':
      return `Right-angled, ${straightSide} side straight`;
    case 'sector':
      return 'Circular sector';
    case 'ring':
      return 'Ring sector';
  }
}

/** `Ring sector, 57° wide, inner radius 5 m`. The widths of a straight shape stand elsewhere. */
export function describeZoneShape(zone: AudienceSurface): string {
  const shape = resolveZoneShape(zone);
  const name = nameZoneShape(shape);
  if (shape.kind === 'sector') return `${name}, ${formatSectionAngle(shape.sweepDeg)} wide`;
  if (shape.kind !== 'ring') return name;
  const radius = formatShort(shape.innerRadiusM);
  return `${name}, ${formatSectionAngle(shape.sweepDeg)} wide, inner radius ${radius} m`;
}

/** Shape and direction, or null for a trapezoid along X, which needs no word. */
export function describeSpecialShape(zone: AudienceSurface): string | null {
  const { kind, orientationDeg } = resolveZoneShape(zone);
  const direction = orientationDeg === 0 ? '' : `turned to ${formatSectionAngle(orientationDeg)}`;
  if (kind === 'trapezoid') return direction ? `Trapezoid, ${direction}` : null;
  return [describeZoneShape(zone), direction].filter(Boolean).join(', ');
}

/** `level for 6 m, then 8 % up for 8 m`. A step is told as `a step of 0.5 m up`. */
export function describeFloor(zone: AudienceSurface): string {
  const { profile } = resolveZoneShape(zone);
  const parts = profile.slice(1).flatMap((to, i): string[] => {
    const from = profile[i];
    const [length, rise] = [to.d - from.d, to.z - from.z];
    if (length <= STEP_LENGTH_M) {
      const way = rise > 0 ? 'up' : 'down';
      return rise === 0 ? [] : [`a step of ${formatShort(Math.abs(rise))} m ${way}`];
    }
    return [`${describeSlope((100 * rise) / length)} for ${formatShort(length)} m`];
  });
  return parts.join(', then ');
}

/** `level`, `8 % up` or `8 % down`. */
function describeSlope(percent: number): string {
  if (Math.abs(percent) < LEVEL_PERCENT) return 'level';
  const way = percent > 0 ? 'up' : 'down';
  return `${formatShort(Math.round(Math.abs(percent) * 10) / 10)} % ${way}`;
}

/** Slope of the last part of a floor that has a length, in percent, positive up. */
function lastSlope(profile: readonly ZoneBreak[]): number {
  for (let i = profile.length - 1; i > 0; i--) {
    const [from, to] = [profile[i - 1], profile[i]];
    if (to.d - from.d > STEP_LENGTH_M) return (100 * (to.z - from.z)) / (to.d - from.d);
  }
  return 0;
}

/**
 * ` · last part 22.8 % up`, where a change of depth leaves a break out or changes the slope of the last part;
 * else nothing.
 */
export function describeDepthChange(before: AudienceSurface, after: AudienceSurface): string {
  const [old, next] = [before, after].map((zone) => resolveZoneShape(zone).profile);
  const [was, is] = [lastSlope(old), lastSlope(next)];
  const isSame = next.length >= old.length && Math.abs(is - was) < LEVEL_PERCENT;
  return isSame ? '' : ` · last part ${describeSlope(is)}`;
}

/** The floor with its breaks, or null when front and back height say all of it. */
export function describeBreaks(zone: AudienceSurface): string | null {
  return resolveZoneShape(zone).profile.length > 2 ? describeFloor(zone) : null;
}

/** What the fields of a zone along X with one slope do not say: null for such a zone. */
export function describeZone(zone: AudienceSurface): string | null {
  if (isPlainZone(resolveZoneShape(zone))) return null;
  const breaks = describeBreaks(zone);
  const texts = [describeSpecialShape(zone), breaks && `floor ${breaks}`];
  return texts.filter((text) => text !== null).join('; ');
}

/** Where the zone lies: its front, its depth and its corners, for a reader without the picture. */
export function describeOutline(zone: AudienceSurface): string {
  const shape = resolveZoneShape(zone);
  const { depthM, front } = shape;
  const corners = cornersOf(zone).map(formatPlace);
  const start = `front at ${formatPlace(front)}, ${formatShort(depthM)} m deep`;
  if (shape.kind === 'sector') {
    return `corner at ${formatPlace(front)}, ${formatShort(depthM)} m deep, back arc from ${corners[1]} to ${corners[2]}`;
  }
  return shape.kind === 'ring'
    ? `${start}, front arc from ${corners[0]} to ${corners[3]}, back arc from ${corners[1]} to ${corners[2]}`
    : `${start}, corners ${corners.join(', ')}`;
}

/** What the map leaves out of a zone that reaches beyond the venue, or null. */
export function describeVenueCut(
  zone: AudienceSurface,
  planBounds: ProjectScene['planBounds'],
): string | null {
  const share = shareInVenue(zone, planBounds);
  // Under this, the grid has no point beyond the venue
  if (share > 0.9995) return null;
  const advice = 'Enlarge the venue or move the zone.';
  if (share < 0.0005) {
    return `This zone is outside the venue: it is not on the map and not counted. ${advice}`;
  }
  const percent = Math.min(99, Math.max(1, Math.round(100 * share)));
  return `Only ${percent} % of this zone is inside the venue: the rest is not on the map and not counted. ${advice}`;
}

/** `(3.5, −2)`, a place in the plan. */
export function formatPlace({ x, y }: { readonly x: number; readonly y: number }): string {
  return `(${formatPlaneNumber(x)}, ${formatPlaneNumber(y)})`;
}
