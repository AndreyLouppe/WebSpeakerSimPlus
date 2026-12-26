// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Where the aim of a loudspeaker meets the ears of the audience. No DOM. */

import { buildOrientationMatrix, getForwardAxis, type Vec3 } from '../physics/transform3d.js';
import type { ProjectScene } from './project-types.js';
import { boundsOf, prepareEarHeight } from './zone-geometry.js';

/** Where an aim ends: at the ears, over them, below them, or beside every zone. */
export type AimEnd =
  | {
      readonly kind: 'hit';
      /** Along the aim, from the loudspeaker. */
      readonly distanceM: number;
      readonly point: Vec3;
      readonly zoneName: string;
    }
  | { readonly kind: 'over' | 'below' | 'beside' };

/** Step along the aim within a zone, in meters. A crossing is then found to the millimeter. */
const STEP_M = 0.1;
const TOLERANCE_M = 1e-4;
/** An aim straight down needs an end: no floor is lower than this. */
const LOWEST_FLOOR_M = -100;

/** Finds the first place where an aim meets the ear height of an enabled audience zone. */
export function prepareAimEnd(
  scene: Pick<ProjectScene, 'surfaces'>,
): (from: Vec3, azimuthDeg: number, tiltDeg: number) => AimEnd {
  const zones = scene.surfaces
    .filter(({ role, enabled }) => role === 'audience' && enabled)
    .map((zone) => ({ name: zone.name, earAt: prepareEarHeight(zone), bounds: boundsOf(zone) }));

  return (from, azimuthDeg, tiltDeg) => {
    const aim = getForwardAxis(buildOrientationMatrix({ azimuthDeg, tiltDeg, rollDeg: 0 }));
    const at = (t: number): Vec3 => ({
      x: from.x + t * aim.x,
      y: from.y + t * aim.y,
      z: from.z + t * aim.z,
    });
    let nearest: { readonly t: number; readonly name: string } | null = null;
    let miss: 'over' | 'below' | 'beside' = 'beside';
    let missAt = Infinity;

    for (const { name, earAt, bounds } of zones) {
      const reach = crossBox(from, aim, bounds);
      if (!reach) continue;
      /** Height of the aim above the ears, null outside the zone. */
      const gapAt = (t: number): number | null => {
        const { x, y, z } = at(t);
        const ear = earAt(x, y);
        return ear === null ? null : z - ear;
      };
      const isAbove = (t: number): boolean | null => {
        const gap = gapAt(t);
        return gap === null ? null : gap > 0;
      };
      let before = isAbove(reach.from);
      let from0 = reach.from;
      const steps = Math.ceil((reach.to - reach.from) / STEP_M);
      for (let i = 0; i <= steps; i++) {
        const t = Math.min(reach.to, reach.from + i * STEP_M);
        const now = isAbove(t);
        if (now !== null && before === null) {
          // The edge of the zone lies between two steps: the aim is above or below the ears there
          from0 = bisect(from0, t, (s) => isAbove(s) !== null);
          before = isAbove(from0);
        }
        if (now !== null && now !== before) {
          const crossing = bisect(from0, t, (s) => isAbove(s) === now);
          if (!nearest || crossing < nearest.t) nearest = { t: crossing, name };
          break;
        }
        if (now !== null && t < missAt) {
          missAt = t;
          miss = now ? 'over' : 'below';
        }
        before = now;
        from0 = t;
      }
    }
    return nearest
      ? { kind: 'hit', distanceM: nearest.t, point: at(nearest.t), zoneName: nearest.name }
      : { kind: miss };
  };
}

/** The first distance in `[from, to]` at which `holds`, which is true at `to`. */
function bisect(from: number, to: number, holds: (t: number) => boolean): number {
  let [low, high] = [from, to];
  while (high - low > TOLERANCE_M) {
    const middle = (low + high) / 2;
    if (holds(middle)) high = middle;
    else low = middle;
  }
  return high;
}

/** The part of the aim over the box around a zone, null when it misses. */
function crossBox(
  from: Vec3,
  aim: Vec3,
  { xMin, xMax, yMin, yMax }: ReturnType<typeof boundsOf>,
): { readonly from: number; readonly to: number } | null {
  let start = 0;
  let end = aim.z < 0 ? Math.max(0, (LOWEST_FLOOR_M - from.z) / aim.z) : Infinity;
  for (const [place, step, min, max] of [
    [from.x, aim.x, xMin, xMax],
    [from.y, aim.y, yMin, yMax],
  ]) {
    if (Math.abs(step) < 1e-9) {
      if (place < min || place > max) return null;
      continue;
    }
    const [a, b] = [(min - place) / step, (max - place) / step];
    start = Math.max(start, Math.min(a, b));
    end = Math.min(end, Math.max(a, b));
  }
  return start <= end && Number.isFinite(end) ? { from: start, to: end } : null;
}
