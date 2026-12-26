// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Levels and arrival times at microphones and at any other point. */

import { describeMissedPlane } from '../../src/charts/level-distance-chart.js';
import { evaluatePointLevels, expandSceneRadiators } from '../../src/physics/summation-solver.js';
import { evaluateVirtualMicFromRadiators } from '../../src/physics/virtual-mic-solver.js';
import type { ProjectScene } from '../../src/model/project-types.js';
import { SILENCE_SPL_DB, THRESHOLD_OF_HEARING_DB } from '../../src/physics/coverage-stats.js';
import { listActiveGroups, onlyGroup } from '../../src/physics/group-sound.js';
import {
  cutAudienceAreas,
  groupTouchingCuts,
  spreadAlongCut,
  type AudienceCut,
} from '../../src/physics/level-profile.js';
import {
  resolveSectionPlane,
  sectionToWorld,
  withSectionPlane,
  type SectionPlane,
} from '../../src/model/section-plane.js';
import { outlineOf } from '../../src/model/zone-geometry.js';
import type { Band } from './bands.js';
import { earHeightAt } from './edit.js';
import { ToolError, listForMessage } from './errors.js';
import { cleanName, short } from './format.js';
import type { Project } from './project-file.js';
import { describeSummation } from './summation.js';

export { listActiveGroups };

/** A point as given by the caller; without z, at ear height. */
export interface PointInput {
  readonly x: number;
  readonly y: number;
  readonly z?: number | undefined;
  readonly name?: string | undefined;
}

/** A point with a name and a height. */
export interface PlacedPoint {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** A sound that reaches a point, direct or reflected by the ground. */
export interface Arrival {
  readonly source: string;
  readonly group: string;
  readonly reflected: boolean;
  readonly timeMs: number;
  readonly levelDb: number;
  readonly distanceM: number;
}

/** Levels in dB by name of band; `null` where nothing is heard. */
export type BandLevels = Readonly<Record<string, number | null>>;

/** What is computed at one point. */
export interface PointResult extends PlacedPoint {
  readonly levels: BandLevels;
  /** Each group alone, by ID. */
  readonly groups?: Readonly<Record<string, BandLevels>>;
  /** What the groups would give if they all arrived in phase: the level cannot be higher. */
  readonly inPhase?: BandLevels;
  readonly arrivals?: readonly Arrival[];
}

/** Bands that the microphones of the app read themselves. */
const MIC_READINGS = {
  dBA: 'broadbandSplADb',
  dBC: 'broadbandSplCDb',
  dBZ: 'broadbandSplZDb',
} as const;

/** Turns the ID of a microphone, or coordinates, into a point. */
export function resolvePlace(scene: ProjectScene, place: string | PointInput): PlacedPoint {
  if (typeof place === 'string') {
    const mic = scene.virtualMics.find(({ id }) => id === place);
    if (!mic) {
      const ids = scene.virtualMics.map(({ id }) => id);
      throw new ToolError(
        `No microphone "${place}". Microphones: ${listForMessage(ids)}. Or give a point: {"x": 10, "y": 0}.`,
      );
    }
    return { name: mic.id, ...mic.position };
  }
  const { x, y, z = earHeightAt(scene, x, y), name } = place;
  return { name: name ? cleanName(name) : `${short(x)}, ${short(y)}`, x, y, z };
}

/** Points spread evenly from one end of a line to the other; at ear height when no end has a height. */
export function resolveLine(
  scene: ProjectScene,
  line: { readonly from: PointInput; readonly to: PointInput; readonly count: number },
): PlacedPoint[] {
  const { from, to, count } = line;
  const [start, end] = [resolvePlace(scene, from), resolvePlace(scene, to)];
  const hasHeight = from.z !== undefined || to.z !== undefined;
  return Array.from({ length: count }, (_, i) => {
    const t = i / (count - 1);
    const between = (a: number, b: number): number => a + (b - a) * t;
    const names = { 0: from.name, [count - 1]: to.name };
    return resolvePlace(scene, {
      x: between(from.x, to.x),
      y: between(from.y, to.y),
      z: hasHeight ? between(start.z, end.z) : undefined,
      name: names[i],
    });
  });
}

/** Points along the section plane on one audience zone. */
export interface SectionArea {
  readonly zone: string;
  readonly points: readonly PlacedPoint[];
}

/** How the level changes from the front edge to the rear edge of a zone; `null` where one is silent. */
export interface SectionChange {
  readonly zone: string;
  readonly band: string;
  readonly all: number | null;
  readonly groups?: Readonly<Record<string, number | null>>;
}

/** Points on each audience zone that the section cuts, `count` per zone, at ear height. */
export function resolveSection(
  scene: ProjectScene,
  section: {
    readonly zones?: readonly string[] | undefined;
    readonly count: number;
  },
): SectionArea[] {
  const { zones, count } = section;
  const plane = resolveSectionPlane(scene);
  const audience = scene.surfaces.filter((zone) => zone.enabled && zone.role === 'audience');
  if (audience.length === 0) {
    throw new ToolError('No audience zone in the project, or none is enabled.');
  }
  const unknown = zones?.find((id) => !audience.some((zone) => zone.id === id));
  if (unknown !== undefined) {
    const known = audience.map(({ id }) => id);
    throw new ToolError(`No enabled audience zone "${unknown}". Zones: ${listForMessage(known)}.`);
  }
  const chosen = audience.filter(({ id }) => zones?.includes(id) ?? true);
  // Put down first: the plane can follow a zone that is left out
  const cuts = cutAudienceAreas({ ...withSectionPlane(scene, {}), surfaces: chosen });
  if (cuts.length === 0) {
    const sides = chosen.flatMap((zone) => outlineOf(zone).map(({ y }) => y));
    const range = `${short(Math.min(...sides))} to ${short(Math.max(...sides))}`;
    const where = plane.angleDeg === 0 ? `: they lie between Y = ${range} m` : '';
    throw new ToolError(`${describeMissedPlane(plane)}${where}.`);
  }
  const runs = groupTouchingCuts(cuts);
  return runs.map((run, i) => {
    const zone = run[0].surfaceId;
    const before = runs.slice(0, i).filter(([cut]) => cut.surfaceId === zone).length;
    return {
      zone: before === 0 ? zone : `${zone}, part ${before + 1}`,
      points: placeAlongRun(run, count, plane),
    };
  });
}

function placeAlongRun(
  run: readonly [AudienceCut, ...AudienceCut[]],
  count: number,
  plane: SectionPlane,
): PlacedPoint[] {
  const axis = plane.angleDeg === 0 ? 'x' : 'D';
  const whole = { ...run[0], xEnd: run[run.length - 1].xEnd };
  const places =
    run.length === 1
      ? spreadAlongCut(run[0], count - 1)
      : spreadAlongCut(whole, count - 1).map(({ d }) => ({ d, z: heightAlongRun(run, d) }));
  return places.map(({ d, z }) => ({
    name: `${whole.surfaceId} ${axis} ${short(d)}`,
    ...sectionToWorld(plane, d, z),
  }));
}

function heightAlongRun(run: readonly AudienceCut[], d: number): number {
  const { xStart, xEnd, zStart, zEnd } = run.find((cut) => d <= cut.xEnd) ?? run[run.length - 1];
  return zStart + ((zEnd - zStart) * (d - xStart)) / (xEnd - xStart);
}

/** Change from front to back on each area, band by band. `results` holds the points of `areas` in order. */
export function listSectionChanges(
  areas: readonly SectionArea[],
  results: readonly PointResult[],
  bands: readonly Band[],
): SectionChange[] {
  let start = 0;
  return areas.flatMap(({ zone, points }) => {
    const [front, rear] = [results[start], results[start + points.length - 1]];
    start += points.length;
    return bands.map(({ label }) => ({
      zone,
      band: label,
      all: subtractLevels(rear.levels[label], front.levels[label]),
      ...(front.groups && {
        groups: Object.fromEntries(
          Object.entries(front.groups).map(([id, own]) => [
            id,
            subtractLevels(rear.groups?.[id]?.[label] ?? null, own[label]),
          ]),
        ),
      }),
    }));
  });
}

/** `null` when nobody hears one of the levels. */
export function subtractLevels(a: number | null, b: number | null): number | null {
  const areHeard = a !== null && b !== null && Math.min(a, b) > THRESHOLD_OF_HEARING_DB;
  return areHeard ? a - b : null;
}

/** Levels of `bands` at `points`, optionally of each group alone and with the arrivals. */
export function evaluatePoints(
  project: Project,
  points: readonly PlacedPoint[],
  bands: readonly Band[],
  options: { readonly perGroup?: boolean; readonly arrivals?: boolean } = {},
): PointResult[] {
  const { scene } = project;
  const all = evaluateLevels(project, scene, points, bands);
  const evaluateGroups = (from: ProjectScene): (readonly [string, BandLevels[]])[] =>
    listActiveGroups(from).map((id) => [
      id,
      evaluateLevels(project, onlyGroup(from, id), points, bands),
    ]);
  const byGroup = options.perGroup ? evaluateGroups(scene) : null;
  // "In phase" is a question about phase: added as power, a left/right pair would already be too low.
  const withPhase =
    byGroup && describeSummation(scene)
      ? evaluateGroups({ ...scene, summation: undefined })
      : byGroup;
  return points.map((point, i) => ({
    ...point,
    levels: all[i],
    ...(byGroup &&
      withPhase && {
        groups: Object.fromEntries(byGroup.map(([id, levels]) => [id, levels[i]])),
        inPhase: addInPhase(
          bands,
          withPhase.map(([, levels]) => levels[i]),
        ),
      }),
    ...(options.arrivals && { arrivals: listArrivals(project, point) }),
  }));
}

function addInPhase(bands: readonly Band[], groups: readonly BandLevels[]): BandLevels {
  return Object.fromEntries(
    bands.map(({ label }) => {
      const amplitudes = groups.flatMap((levels) => 10 ** ((levels[label] ?? -Infinity) / 20));
      const sum = amplitudes.reduce((total, amplitude) => total + amplitude, 0);
      return [label, sum > 0 ? 20 * Math.log10(sum) : null];
    }),
  );
}

function evaluateLevels(
  project: Project,
  scene: ProjectScene,
  points: readonly PlacedPoint[],
  bands: readonly Band[],
): BandLevels[] {
  const results = points.map((): Record<string, number | null> => ({}));
  const record = (i: number, label: string, levelDb: number): void => {
    results[i][label] = levelDb > SILENCE_SPL_DB ? levelDb : null;
  };

  if (bands.some(({ label }) => label in MIC_READINGS)) {
    const radiators = expandSceneRadiators(scene, project.speakers);
    points.forEach((point, i) => {
      const response = evaluateVirtualMicFromRadiators(asMic(point), scene, radiators);
      for (const { label } of bands) {
        if (label in MIC_READINGS) {
          record(i, label, response[MIC_READINGS[label as keyof typeof MIC_READINGS]]);
        }
      }
    });
  }
  for (const { label, selection } of bands) {
    if (label in MIC_READINGS) continue;
    const levels = evaluatePointLevels(
      { ...scene, bandSelection: selection },
      project.speakers,
      points,
    );
    levels.forEach((levelDb, i) => record(i, label, levelDb));
  }
  return results.map((levels) =>
    Object.fromEntries(bands.map(({ label }) => [label, levels[label] ?? null])),
  );
}

/** True for the bands that a point has from the calculation of the microphones. */
export function isReadAsMicrophone({ label }: Band): boolean {
  return label in MIC_READINGS;
}

function listArrivals(project: Project, point: PlacedPoint): Arrival[] {
  const { scene, speakers } = project;
  const radiators = expandSceneRadiators(scene, speakers);
  return evaluateVirtualMicFromRadiators(asMic(point), scene, radiators).arrivals.map(
    (arrival) => ({
      source: arrival.radiatorId,
      group: arrival.dspGroupId,
      reflected: arrival.isReflection,
      timeMs: arrival.arrivalTimeMs,
      levelDb: arrival.levelDbSpl,
      distanceM: arrival.distanceM,
    }),
  );
}

function asMic(point: PlacedPoint): ProjectScene['virtualMics'][0] {
  const { name, x, y, z } = point;
  return { id: name, name, color: '#ffffff', position: { x, y, z }, enabled: true };
}
