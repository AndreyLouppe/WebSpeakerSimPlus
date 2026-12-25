// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Levels and arrival times at microphones and at any other point. */

import { evaluatePointLevels, expandSceneRadiators } from '../../src/physics/summation-solver.js';
import { evaluateVirtualMicFromRadiators } from '../../src/physics/virtual-mic-solver.js';
import type { ProjectScene } from '../../src/model/project-types.js';
import { SILENCE_SPL_DB } from '../../src/physics/coverage-stats.js';
import type { Band } from './bands.js';
import { earHeightAt } from './edit.js';
import { ToolError, listForMessage } from './errors.js';
import { cleanName, short } from './format.js';
import type { Project } from './project-file.js';
import { describeSummation } from './summation.js';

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

/** Groups that have a source that is not muted. */
export function listActiveGroups(scene: ProjectScene): string[] {
  const used = new Set(
    [...scene.pointSources, ...scene.subArrays]
      .filter((source) => !source.muted)
      .map((source) => source.dspGroupId),
  );
  return scene.dspGroups.filter(({ id, dsp }) => used.has(id) && !dsp.muted).map(({ id }) => id);
}

/** The scene with the sources of one group alone. */
export function onlyGroup(scene: ProjectScene, groupId: string): ProjectScene {
  return {
    ...scene,
    pointSources: scene.pointSources.filter((source) => source.dspGroupId === groupId),
    subArrays: scene.subArrays.filter((source) => source.dspGroupId === groupId),
  };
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
