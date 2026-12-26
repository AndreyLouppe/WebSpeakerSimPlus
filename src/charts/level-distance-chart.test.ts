// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { getBuiltinSpeakerMap } from '../library/builtin-speakers.js';
import { getDemoPresetById } from '../library/demo-presets.js';
import { activateMembers, listMemberIds } from '../model/object-sets.js';
import { withSectionPlane } from '../model/section-plane.js';
import type { ProjectScene } from '../model/project-types.js';
import { evaluateLevelProfile } from '../physics/level-profile.js';
import {
  buildLevelDistanceReadout,
  buildLevelTraces,
  computeLevelDistanceBounds,
  describeMissedSection,
  explainMissingLevelLines,
  nameDistanceAxis,
  listLevelLines,
  type LevelLine,
} from './level-distance-chart.js';

function line(x: number[], levels: number[], patch: Partial<LevelLine> = {}): LevelLine {
  return {
    surfaceId: 'floor',
    areaName: 'Floor',
    groupId: null,
    name: 'All',
    color: '#f8fafc',
    lineDash: [],
    xM: Float32Array.from(x),
    levelsDb: Float32Array.from(levels),
    frontDb: levels[0],
    rearDb: levels[levels.length - 1],
    changeDb: levels[levels.length - 1] - levels[0],
    ...patch,
  };
}

describe('levels against distance: beside the reference tests', () => {
  it('reads both edges of a zone that does not start on a 32-bit number', () => {
    const lines = [line([2.3, 12.1, 22.1], [100, 95, 90])];
    expect(buildLevelDistanceReadout(lines, 2.3).rows[0].text).toBe('All: 100.0 dB (0.0)');
    expect(buildLevelDistanceReadout(lines, 22.1).rows[0].text).toBe('All: 90.0 dB (−10.0)');
  });

  it('gives no level between a silent point and the next one', () => {
    const lines = [line([0, 10, 20], [90, -120, 80])];
    expect(buildLevelDistanceReadout(lines, 5).rows).toEqual([]);
    expect(buildLevelDistanceReadout(lines, 10).rows).toEqual([]);
    expect(buildLevelDistanceReadout(lines, 20).rows[0].highlightDomainY).toBe(80);
  });

  it('keeps whole meters whole after the way through 32-bit numbers', () => {
    const lines = [line([2 - 1e-6, 22 + 2e-6], [100, 90])];
    expect(computeLevelDistanceBounds(lines)).toMatchObject({ xMin: 2, xMax: 22 });
  });

  it('draws every All after every group, also those of the next areas', () => {
    const subs = { groupId: 'subs', name: 'Subs', color: '#ff0000' };
    const back = { surfaceId: 'back', areaName: 'Back', lineDash: [6, 4] };
    const [x, levels] = [
      [0, 10],
      [90, 80],
    ];
    const lines = [
      line(x, levels),
      line(x, levels, subs),
      line(x, levels, back),
      line(x, levels, { ...subs, ...back }),
    ];
    expect(buildLevelTraces(lines).map(({ id }) => id)).toEqual([
      'floor:subs',
      'back:subs',
      'floor:all',
      'back:all',
    ]);
  });

  it('says "Heard" for the whole when not every source is on', () => {
    const scene = getDemoPresetById('club-cardioid-pa').createScene();
    const profileOf = (from: ProjectScene) =>
      evaluateLevelProfile(from, getBuiltinSpeakerMap(), 24);
    const nameOfWhole = (from: ProjectScene): string[] => [
      ...new Set(
        listLevelLines(from, profileOf(from))
          .filter(({ groupId }) => groupId === null)
          .map(({ name }) => name),
      ),
    ];
    expect(nameOfWhole(scene)).toEqual(['All']);
    const [first] = listMemberIds(scene, 'source');
    expect(nameOfWhole(activateMembers(scene, 'source', [first]))).toEqual(['Heard']);
  });

  it('writes no minus sign before zero', () => {
    expect(describeMissedSection(-0.04)).toContain('Y = 0.0 m');
    expect(buildLevelDistanceReadout([], -0.04).headerText).toBe('x = 0.0 m');
  });

  it('at an angle, names the axis and the plane that cuts no zone', () => {
    const scene = getDemoPresetById('club-cardioid-pa').createScene();
    const across = withSectionPlane(scene, { angleDeg: 90, throughXM: 19 });
    expect(nameDistanceAxis(scene)).toBeNull();
    expect(nameDistanceAxis(across)).toBe('Distance along the section (m)');
    expect(explainMissingLevelLines(across, { sliceYM: 0, areas: [] })).toBe(
      'The section at 90° through X = 19 m, Y = 0 m cuts no audience zone',
    );
    expect(buildLevelDistanceReadout([], 3, 'D').headerText).toBe('D = 3.0 m');
  });

  it('counts the change from the front of the zone over its breaks, and names two parts of a ring', () => {
    const club = getDemoPresetById('club-cardioid-pa').createScene();
    const [floor] = club.surfaces;
    const linesOf = (patch: Partial<typeof floor>) => {
      const scene = { ...club, surfaces: [{ ...floor, ...patch }] };
      const profile = evaluateLevelProfile(scene, getBuiltinSpeakerMap(), 60);
      const lines = listLevelLines(scene, profile).filter(({ groupId }) => groupId === null);
      return { profile, lines };
    };
    const { profile, lines } = linesOf({ zEnd: 0.88, breaks: [{ d: 6, z: 0 }] });
    expect(profile.areas).toHaveLength(2);
    expect(lines).toHaveLength(1);
    const [front, back] = profile.areas;
    expect(lines[0]).toMatchObject({ surfaceId: floor.id, areaName: floor.name });
    expect(lines[0].frontDb).toBe(front.allDb[0]);
    expect(lines[0].rearDb).toBe(back.allDb.at(-1));
    expect(lines[0].xM).toHaveLength(front.xM.length + back.xM.length);

    const ring = linesOf({ shape: 'ring', sweepDeg: 360, innerRadiusM: 3, xEnd: 9 }).lines;
    expect(ring.map(({ surfaceId, areaName }) => [surfaceId, areaName])).toEqual([
      [floor.id, `${floor.name}, part 1`],
      [`${floor.id}:2`, `${floor.name}, part 2`],
    ]);
    expect(ring[0].lineDash).toEqual(ring[1].lineDash);
  });
});
