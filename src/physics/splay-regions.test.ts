// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { getBuiltinSpeakerMap } from '../library/builtin-speakers.js';
import { ProjectStore } from '../model/project-store.js';
import type { AudienceSurface, LineArrayInstance, ProjectScene } from '../model/project-types.js';
import { listSplayRegions, type SplayRegion } from './splay-regions.js';

const speakers = getBuiltinSpeakerMap();

function zone(
  id: string,
  xStart: number,
  xEnd: number,
  patch: Partial<AudienceSurface> = {},
): AudienceSurface {
  const [floor] = new ProjectStore().scene.surfaces.filter(({ role }) => role === 'audience');
  const flat = { yCenter: 0, widthStart: 20, widthEnd: 20, zStart: 0, zEnd: 0, earHeightM: 1.65 };
  return { ...floor, ...flat, id, name: id, xStart, xEnd, ...patch };
}

/** Eight boxes at 7 m with these angles, over the areas of the review. */
function regionsOf(
  tiltDeg: number,
  splays: readonly number[],
  surfaces: readonly AudienceSurface[],
): SplayRegion[] {
  const store = new ProjectStore();
  const array: LineArrayInstance = {
    id: 'main',
    name: 'Main',
    dspGroupId: store.scene.dspGroups[0].id,
    setup: 'flown',
    position: { x: 0, y: 0, z: 7 },
    azimuthDeg: 0,
    tiltDeg,
    mirrorLeftRight: false,
    trimGainDb: 0,
    trimDelayMs: 0,
    invertPolarity: false,
    muted: false,
    boxes: [0, ...splays].map((splayDeg) => ({ speakerId: 'builtin-line-8-100', splayDeg })),
  };
  const scene: ProjectScene = { ...store.scene, surfaces: [...surfaces] };
  return listSplayRegions(scene, array, speakers);
}

/** The stretches of one region, to the decimeter. */
const stretchesOf = ({ stretches }: SplayRegion): [number, number][] =>
  stretches.map(({ from, to }) => [Math.round(from.d * 10) / 10, Math.round(to.d * 10) / 10]);

describe('where the audience lies between two aims', () => {
  it('leaves the aisle between two areas out', () => {
    const regions = regionsOf(
      -6,
      [0.5, 1, 1, 1, 3, 8.5, 10],
      [zone('a', 4, 15), zone('b', 25, 40)],
    );
    const [from, to] = stretchesOf(regions[5])[0];
    expect(stretchesOf(regions[5])).toHaveLength(1);
    expect(from).toBeCloseTo(9.5, 0);
    expect(to).toBe(15);
    expect(stretchesOf(regions[4]).every(([a]) => a >= 25)).toBe(true);
    for (const region of regions) {
      for (const [a, b] of stretchesOf(region)) expect(a >= 25 || b <= 15, `${a}..${b}`).toBe(true);
    }
  });

  it('finds the balcony that the lower aim passes under, and the floor apart from it', () => {
    const balcony = zone('balcony', 28, 40, { zStart: 5, zEnd: 9 });
    const regions = regionsOf(6, [0.5, 2, 3.5, 4, 4, 7.5, 10], [zone('floor', 4, 40), balcony]);
    const [first, ...more] = regions[2].stretches;
    expect(more).toEqual([]);
    expect(first.from.d).toBeCloseTo(28, 6);
    expect(first.to.d).toBeCloseTo(33.3, 0);
    // The ears of the balcony, not those of the floor
    expect(first.from.z).toBeCloseTo(6.65, 6);
  });
});
