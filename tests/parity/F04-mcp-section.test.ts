// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * AC13 of `docs/parity/features/F04-level-distance.md`: `evaluate_points` with `section`, against the
 * profile of the app on the same project file. The profile itself is tested against a closed form in
 * `F04-level-profile.test.ts`. Beside the `evaluate_points` tests of `F26-mcp-figures.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { evaluateLevelProfile } from '../../src/physics/level-profile.js';
import { singleBand } from './reference-field.js';
import {
  Workbench,
  demoProject,
  expectNear,
  openInApp,
  type Args,
  type PointsResult,
} from './F26-mcp-workbench.js';

vi.setConfig({ testTimeout: 60_000 });

interface SectionResult extends PointsResult {
  changes: {
    zone: string;
    band: string;
    all: number | null;
    groups?: Record<string, number | null>;
  }[];
}

const FILE = 'venue.wss-project.json';
const ZONES = ['surf-orchestra', 'surf-balcony'];
/** The two bands of the criterion, with the names that the tool gives them. */
const BANDS = [63, 2000];

let bench: Workbench;
beforeEach(() => {
  bench = new Workbench();
  bench.write(FILE, demoProject('theater-raked-balcony'));
});
afterEach(() => bench.dispose());

const run = (args: Args): Promise<SectionResult> =>
  bench.run<SectionResult>('evaluate_points', { project: FILE, bands: BANDS, ...args });

describe('F04 · AC13: evaluate_points along the section', () => {
  it.each([
    { name: 'the plane of the project', section: {}, y: 3.5 },
    { name: 'another plane', section: { y: -1 }, y: -1 },
  ])('$name: the levels of the profile at both edges', async ({ section, y }) => {
    const { scene, speakers } = openInApp(bench.text(FILE));
    const at = { ...scene, sectionBounds: { ...scene.sectionBounds, sliceYM: y } };
    const output = await bench.call('evaluate_points', {
      project: FILE,
      bands: BANDS,
      section,
      perGroup: true,
    });
    const { points, changes } = JSON.parse(JSON.stringify(output.data)) as SectionResult;

    // 11 points per area by default, and no microphone beside them.
    expect(points).toHaveLength(22);
    expect(changes).toHaveLength(ZONES.length * BANDS.length);
    const labels = Object.keys(points[0].levels);
    expect(labels).toHaveLength(2);

    BANDS.forEach((hz, b) => {
      const band = labels[b];
      const profile = evaluateLevelProfile(
        { ...at, bandSelection: singleBand(hz, 1 / 3) },
        speakers,
      );
      expect(profile.areas.map((a) => a.surfaceId)).toEqual(ZONES);
      profile.areas.forEach((area, a) => {
        const own = points.slice(11 * a, 11 * (a + 1));
        const last = area.xM.length - 1;
        own.forEach((point, i) => {
          expect(point.name.startsWith(`${area.surfaceId} x `), point.name).toBe(true);
          expectNear(point.x, area.xStart + ((area.xEnd - area.xStart) * i) / 10, 0.006);
          expect(point.y).toBeCloseTo(y, 2);
          expectNear(point.z, area.zStart + ((area.zEnd - area.zStart) * i) / 10, 0.006);
        });
        const change = changes.find((c) => c.zone === area.surfaceId && c.band === band)!;
        expect(change, `${area.surfaceId}, ${band}`).toBeDefined();
        for (const [point, k] of [
          [own[0], 0],
          [own[10], last],
        ] as const) {
          expectNear(point.levels[band], area.allDb[k], 0.01);
          for (const group of area.groups) {
            const level = point.groups?.[group.groupId]?.[band];
            // Null at -110 dB or less, as the spec says
            if (group.levelsDb[k] <= -110) expect(level, group.groupId).toBeNull();
            else expectNear(level, group.levelsDb[k], 0.01);
          }
        }
        expectNear(change.all, area.allDb[last] - area.allDb[0], 0.02);
        expect(Object.keys(change.groups ?? {})).toEqual(area.groups.map((g) => g.groupId));
        for (const group of area.groups) {
          const [front, rear] = [group.levelsDb[0], group.levelsDb[last]];
          const own = change.groups?.[group.groupId];
          // Nobody hears a group at 0 dB SPL (changed after the review)
          if (Math.min(front, rear) <= 0) expect(own, group.groupId).toBeNull();
          else expectNear(own, rear - front, 0.02);
        }
      });
      expect(output.text).toContain(`, ${band}: all `);
    });
    const lines = output.text.split('\n').filter((l) => l.startsWith('Front to back, '));
    expect(lines).toHaveLength(ZONES.length * BANDS.length);
  });

  it('takes the zones and the number of points asked for, beside other points', async () => {
    const { points, changes } = await run({
      section: { y: 0, zones: ['surf-balcony'], count: 3 },
      points: [{ x: 5, y: 0, name: 'extra' }],
    });
    expect(points).toHaveLength(4);
    expect(points.filter((p) => p.name.startsWith('surf-balcony x ')).map((p) => p.x)).toEqual([
      15, 20.5, 26,
    ]);
    expect(points.map((p) => p.name)).toContain('extra');
    expect(changes.map((c) => c.zone)).toEqual(['surf-balcony', 'surf-balcony']);
    expect(changes[0].groups).toBeUndefined();
  });

  it('has no change where nothing plays', async () => {
    const { scene } = openInApp(bench.text(FILE));
    const set = Object.fromEntries(scene.dspGroups.map(({ id }) => [`${id}.dsp.muted`, true]));
    const { changes } = await run({ section: { y: 0 }, set });
    expect(changes.map((c) => c.all)).toEqual([null, null, null, null]);
  });

  it('refuses a plane that cuts nothing, with the Y range of the zones', async () => {
    const message = await bench.failure('evaluate_points', { project: FILE, section: { y: 30 } });
    expect(message).toContain('The section at Y = 30.0 m cuts no audience zone');
    // The balcony, the widest zone, runs from −9 to 9 m.
    expect(message).toMatch(/[-−]9(\.0)?\b/);
    expect(message).toMatch(/(^|[^-−\d.])9(\.0)?\b/);
  });

  it('refuses a count outside 2 to 200, and more than 500 points in all', async () => {
    const call = (args: Args) => bench.call('evaluate_points', { project: FILE, ...args });
    for (const count of [1, 201]) await expect(call({ section: { count } })).rejects.toThrow();
    const line = { from: { x: 2, y: 0 }, to: { x: 20, y: 0 }, count: 101 };
    await expect(call({ section: { y: 0, count: 200 }, line, bands: [63] })).rejects.toThrow(/500/);
    const { points } = await run({ section: { y: 0, count: 200 }, bands: [63] });
    expect(points).toHaveLength(400);
  });
});
