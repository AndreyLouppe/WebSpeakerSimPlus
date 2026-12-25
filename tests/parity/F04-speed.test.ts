// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * AC9 of `docs/parity/features/F04-level-distance.md`: on the club demo, the profile costs at most
 * 20 % of the two fine maps with 240 steps, and at most 25 % of the coarse ones with 60. Profile and
 * maps take turns in rounds; in each round the shortest time of each is kept and compared, so that a
 * machine that slows down between two rounds changes nothing. The best round decides.
 */

import { describe, expect, it } from 'vitest';
import { getBuiltinSpeakerMap } from '../../src/library/builtin-speakers.js';
import type { ProjectScene } from '../../src/model/project-types.js';
import { evaluateLevelProfile } from '../../src/physics/level-profile.js';
import { DEMO_VENUES, captureRequest, computePlan } from './speed-ratio.js';

const RUNS_PER_ROUND = 3;
/** Stops after this long, or earlier once a round is within the limit. */
const BUDGET_MS = 3500;

const speakers = getBuiltinSpeakerMap();
const club = DEMO_VENUES.find((v) => v.id === 'club-cardioid-pa')!.scene;

/** The floor of the club cut into five terraces, so that five areas share the steps. */
function terraces(scene: ProjectScene): ProjectScene {
  const floor = scene.surfaces.find((s) => s.id === 'surf-floor')!;
  const length = (floor.xEnd - floor.xStart) / 5;
  const steps = [0, 1, 2, 3, 4].map((i) => ({
    ...floor,
    id: `terrace-${i}`,
    xStart: floor.xStart + i * length,
    xEnd: floor.xStart + (i + 1) * length,
    zStart: 0.2 * i,
    zEnd: 0.2 * i,
  }));
  return { ...scene, surfaces: [...scene.surfaces.filter((s) => s !== floor), ...steps] };
}

function timeMs(run: () => void): number {
  const before = performance.now();
  run();
  return performance.now() - before;
}

describe.each([
  { areas: 1, scene: club },
  { areas: 5, scene: terraces(club) },
])('F04 AC9 · $areas area(s)', ({ areas, scene }) => {
  it.each([
    { quality: 'fine', steps: 240, limit: 0.2 },
    { quality: 'coarse', steps: 60, limit: 0.25 },
  ] as const)(
    '$steps steps, at most $limit of the $quality maps',
    { timeout: 30_000 },
    ({ quality, steps, limit }) => {
      // Plan and section, as the application asks for them; no microphone, no profile.
      const maps = { ...captureRequest(scene, quality), profileSteps: undefined };
      expect([maps.includePlanGrid ?? true, maps.includeSectionGrid ?? true]).toEqual([true, true]);
      const options = { maxBandSamples: maps.maxBandSamples };
      const profile = (): void => {
        evaluateLevelProfile(scene, speakers, steps, options);
      };
      expect(evaluateLevelProfile(scene, speakers, steps, options).areas).toHaveLength(areas);

      let best = Infinity;
      const start = performance.now();
      for (
        let round = 0;
        round < 3 || (best > limit && performance.now() - start < BUDGET_MS);
        round++
      ) {
        let mapsMs = Infinity;
        let profileMs = Infinity;
        for (let run = 0; run < RUNS_PER_ROUND; run++) {
          mapsMs = Math.min(
            mapsMs,
            timeMs(() => computePlan(maps)),
          );
          profileMs = Math.min(profileMs, timeMs(profile));
        }
        best = Math.min(best, profileMs / mapsMs);
      }
      expect(best).toBeLessThanOrEqual(limit);
    },
  );
});
