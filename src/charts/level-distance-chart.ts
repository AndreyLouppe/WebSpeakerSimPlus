// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Lines, bounds and texts of the `Level / Distance` tab. No DOM. */

import type { CursorReadoutModel, TraceSeries } from 'stagebus/charts';
import { describeActive } from '../model/object-sets.js';
import type { ProjectScene } from '../model/project-types.js';
import {
  describeSectionPlane,
  resolveSectionPlane,
  type SectionPlane,
} from '../model/section-plane.js';
import { THRESHOLD_OF_HEARING_DB } from '../physics/coverage-stats.js';
import {
  groupTouchingCuts,
  type LevelProfile,
  type LevelProfileArea,
} from '../physics/level-profile.js';
import type { ComputedPlotBounds } from './wss-chart-adapter.js';

/** Almost white, so that it stands out from the colors of the groups. */
const ALL_COLOR = '#f8fafc';
const ALL_LINE_WIDTH = 2.5;
const GROUP_LINE_WIDTH = 1.75;
/** Solid, dashed, dotted, in the order of the areas. */
const AREA_DASHES: readonly (readonly number[])[] = [[], [6, 4], [2, 3]];
const MIN_HEIGHT_DB = 20;
const MAX_HEIGHT_DB = 60;
const MARGIN_DB = 2;
/** The positions of a profile are 32-bit numbers. */
const POSITION_TOLERANCE_M = 1e-4;

/** Bounds of the graph before there is a line. */
export const EMPTY_LEVEL_DISTANCE_BOUNDS: ComputedPlotBounds = {
  xMin: 0,
  xMax: 30,
  yMin: 60,
  yMax: 110,
  yStep: 10,
};

/** One line of the graph: the whole system or one group, on one area. */
export interface LevelLine {
  /** Of the zone; a second part of it that the plane crosses, as behind a ring, adds its number. */
  readonly surfaceId: string;
  readonly areaName: string;
  /** Null for the whole system. */
  readonly groupId: string | null;
  /** `All`, `Heard` when not every source is on, or the name of the group. */
  readonly name: string;
  readonly color: string;
  /** Empty for the first area, then `[6, 4]`, `[2, 3]`, and again. */
  readonly lineDash: readonly number[];
  readonly xM: Float32Array;
  readonly levelsDb: Float32Array;
  /** Null at 0 dB SPL or less: nobody hears it. */
  readonly frontDb: number | null;
  readonly rearDb: number | null;
  /** `rearDb − frontDb`, null when one of them is. */
  readonly changeDb: number | null;
}

const audibleOrNull = (levelDb: number): number | null =>
  levelDb > THRESHOLD_OF_HEARING_DB ? levelDb : null;

/** Area by area, the whole first. Silent lines, and those whose zone or group is gone, are left out. */
export function listLevelLines(
  scene: ProjectScene,
  profile: LevelProfile | null | undefined,
): LevelLine[] {
  // In the list of sources, `All` means every source
  const nameOfWhole = describeActive(scene, 'source') === null ? 'All' : 'Heard';
  const areas = joinPieces(profile?.areas ?? []);
  const zoneIds = [...new Set(areas.map(({ surfaceId }) => surfaceId))];
  return areas.flatMap((area, index) => {
    const zone = scene.surfaces.find(({ id }) => id === area.surfaceId);
    if (!zone) return [];
    const parts = areas.filter(({ surfaceId }) => surfaceId === zone.id);
    const part =
      parts.length > 1 ? areas.slice(0, index).filter((a) => parts.includes(a)).length : 0;
    const zoneName = zone.name.trim() || 'Unnamed zone';
    const dash = AREA_DASHES[zoneIds.indexOf(zone.id) % AREA_DASHES.length];
    const all = { groupId: null, name: nameOfWhole, color: ALL_COLOR, levelsDb: area.allDb };
    const groups = area.groups.flatMap(({ groupId, levelsDb }) => {
      const group = scene.dspGroups.find(({ id }) => id === groupId);
      return group
        ? [{ groupId, name: group.name.trim() || 'Unnamed group', color: group.color, levelsDb }]
        : [];
    });
    return [all, ...groups]
      .filter(({ levelsDb }) => levelsDb.some((levelDb) => levelDb > THRESHOLD_OF_HEARING_DB))
      .map((line): LevelLine => {
        const frontDb = audibleOrNull(line.levelsDb[0]);
        const rearDb = audibleOrNull(line.levelsDb[line.levelsDb.length - 1]);
        return {
          surfaceId: part === 0 ? zone.id : `${zone.id}:${part + 1}`,
          areaName: parts.length > 1 ? `${zoneName}, part ${part + 1}` : zoneName,
          ...line,
          lineDash: dash,
          xM: area.xM,
          frontDb,
          rearDb,
          changeDb: subtractLevels(rearDb, frontDb),
        };
      });
  });
}

/** The pieces of one way through a zone as one area, so that its change counts from its front. */
function joinPieces(pieces: readonly LevelProfileArea[]): LevelProfileArea[] {
  return groupTouchingCuts(pieces).map((run) =>
    run.reduce((joined, piece) => ({
      ...joined,
      xEnd: piece.xEnd,
      zEnd: piece.zEnd,
      xM: concatenate(joined.xM, piece.xM),
      allDb: concatenate(joined.allDb, piece.allDb),
      groups: joined.groups.map((group, i) => ({
        ...group,
        levelsDb: concatenate(group.levelsDb, piece.groups[i].levelsDb),
      })),
    })),
  );
}

function concatenate(a: Float32Array, b: Float32Array): Float32Array {
  const all = new Float32Array(a.length + b.length);
  all.set(a);
  all.set(b, a.length);
  return all;
}

function subtractLevels(a: number | null, b: number | null): number | null {
  return a === null || b === null ? null : a - b;
}

/** The lines by area, in the same order. */
export function groupLinesByArea(lines: readonly LevelLine[]): LevelLine[][] {
  const areas = new Map<string, LevelLine[]>();
  for (const line of lines) {
    areas.set(line.surfaceId, [...(areas.get(line.surfaceId) ?? []), line]);
  }
  return Array.from(areas.values());
}

/** Whole meters, and multiples of 5 dB: 20 to 60 dB under the highest level. */
export function computeLevelDistanceBounds(lines: readonly LevelLine[]): ComputedPlotBounds {
  if (lines.length === 0) return EMPTY_LEVEL_DISTANCE_BOUNDS;
  let [xMin, xMax, lowDb, highDb] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const { xM, levelsDb } of lines) {
    xMin = Math.min(xMin, xM[0]);
    xMax = Math.max(xMax, xM[xM.length - 1]);
    for (const levelDb of levelsDb) {
      if (levelDb <= THRESHOLD_OF_HEARING_DB) continue;
      lowDb = Math.min(lowDb, levelDb);
      highDb = Math.max(highDb, levelDb);
    }
  }
  const yMax = 5 * Math.ceil((highDb + MARGIN_DB) / 5);
  const yMin = Math.min(
    yMax - MIN_HEIGHT_DB,
    Math.max(yMax - MAX_HEIGHT_DB, 5 * Math.floor((lowDb - MARGIN_DB) / 5)),
  );
  return {
    // An edge at 22 m is 22.000000x once it is a 32-bit number
    xMin: Math.floor(xMin + POSITION_TOLERANCE_M),
    xMax: Math.ceil(xMax - POSITION_TOLERANCE_M),
    yMin,
    yMax,
    yStep: yMax - yMin <= 30 ? 5 : 10,
  };
}

/** Traces of the graph: the groups first, so that no group covers the whole. */
export function buildLevelTraces(lines: readonly LevelLine[]): TraceSeries[] {
  const ordered = [
    ...lines.filter(({ groupId }) => groupId !== null),
    ...lines.filter(({ groupId }) => groupId === null),
  ];
  return ordered.map((line) => ({
    id: `${line.surfaceId}:${line.groupId ?? 'all'}`,
    color: line.color,
    x: line.xM,
    y: line.levelsDb,
    lineWidth: line.groupId === null ? ALL_LINE_WIDTH : GROUP_LINE_WIDTH,
    lineDash: line.lineDash,
  }));
}

/** Level of a line at `x`, between two points; null outside the line and where it is silent. */
function readLevelAt({ xM, levelsDb }: LevelLine, x: number): number | null {
  const last = xM.length - 1;
  if (x < xM[0] - POSITION_TOLERANCE_M || x > xM[last] + POSITION_TOLERANCE_M) return null;
  const next = xM.findIndex((position) => position >= x);
  const rear = next < 0 ? last : next;
  const front = Math.max(0, rear - 1);
  const t = rear === front ? 0 : Math.min(1, (x - xM[front]) / (xM[rear] - xM[front]));
  if (t === 0) return audibleOrNull(levelsDb[front]);
  if (t === 1) return audibleOrNull(levelsDb[rear]);
  if (audibleOrNull(levelsDb[front]) === null || audibleOrNull(levelsDb[rear]) === null)
    return null;
  return levelsDb[front] + (levelsDb[rear] - levelsDb[front]) * t;
}

/** Cursor text at `domainX`: the level of each line there, and its change since the front edge. `D` at an angle. */
export function buildLevelDistanceReadout(
  lines: readonly LevelLine[],
  domainX: number,
  axis: 'x' | 'D' = 'x',
): CursorReadoutModel {
  const hasSeveralAreas = groupLinesByArea(lines).length > 1;
  return {
    domainX,
    headerText: `${axis} = ${formatMeters(domainX)} m`,
    rows: lines.flatMap((line) => {
      const levelDb = readLevelAt(line, domainX);
      if (levelDb === null) return [];
      const name = hasSeveralAreas ? `${line.areaName} · ${line.name}` : line.name;
      const change = formatLevelChange(subtractLevels(levelDb, line.frontDb));
      return [
        {
          color: line.color,
          text: `${name}: ${formatLevel(levelDb)} dB (${change})`,
          highlightDomainY: levelDb,
        },
      ];
    }),
  };
}

/** One decimal, never `-0.0`. */
function formatMeters(valueM: number): string {
  const text = valueM.toFixed(1);
  return Number(text) === 0 ? '0.0' : text;
}

/** `104.2`, `−3.0` far outside the band of a group, or `—` for null. */
export function formatLevel(levelDb: number | null): string {
  return levelDb === null ? '—' : levelDb.toFixed(1).replace('-', '−');
}

/** `−12.1`, `+0.4`, `0.0`, or `—` for null. */
export function formatLevelChange(changeDb: number | null): string {
  if (changeDb === null) return '—';
  const size = Math.abs(changeDb).toFixed(1);
  if (Number(size) === 0) return '0.0';
  return `${changeDb < 0 ? '−' : '+'}${size}`;
}

/** Name of the horizontal axis, null at 0°: the distance is X, as everywhere else. */
export function nameDistanceAxis(scene: ProjectScene): string | null {
  return resolveSectionPlane(scene).angleDeg === 0 ? null : 'Distance along the section (m)';
}

/** Sentence for a plane that meets no audience area. */
export function describeMissedSection(sliceYM: number): string {
  return `The section at Y = ${formatMeters(sliceYM)} m cuts no audience zone`;
}

/** The same for a plane at any angle. */
export function describeMissedPlane(plane: SectionPlane): string {
  return plane.angleDeg === 0
    ? describeMissedSection(plane.yM)
    : `The section ${describeSectionPlane(plane)} cuts no audience zone`;
}

/** '' before the first result, and when there are lines. */
export function explainMissingLevelLines(
  scene: ProjectScene,
  profile: LevelProfile | null | undefined,
): string {
  if (!profile || listLevelLines(scene, profile).length > 0) return '';
  if (!scene.surfaces.some((zone) => zone.enabled && zone.role === 'audience')) {
    return 'No audience zone';
  }
  return profile.areas.length === 0
    ? describeMissedPlane({ ...resolveSectionPlane(scene), yM: profile.sliceYM })
    : 'No sound in the audience';
}
