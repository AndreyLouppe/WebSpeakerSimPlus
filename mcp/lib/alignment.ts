// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Delays and polarities that bring groups in phase at one point, around their crossovers. */

import { listSources, listSpeakerIds } from '../../src/model/object-sets.js';
import type { DspGroup, ProjectScene } from '../../src/model/project-types.js';
import {
  computeLoss,
  findDisturbance,
  matchArrival,
  matchPhase,
  roundDelayMs,
} from '../../src/physics/group-alignment.js';
import {
  findCrossover,
  formsCardioid,
  isSameBand,
  isTurnedAway,
  observeEvenMuted,
  observeGroup,
  octaveAround,
  orderByBand,
  spread,
  type GroupAtPoint,
} from '../../src/physics/group-sound.js';
import { ToolError, listForMessage } from './errors.js';
import { formatHertz } from './bands.js';
import { listActiveGroups, type PlacedPoint } from './points.js';
import type { Project } from './project-file.js';

/** `arrival`: same first arrival. `phase`: highest sum around the crossover, as the app does. */
export type AlignmentMethod = 'phase' | 'arrival';

/** Setting of a group before and after. */
export interface GroupTiming {
  readonly id: string;
  readonly delayMs: number;
  readonly invertPolarity: boolean;
  readonly previousDelayMs: number;
  readonly previousInvertPolarity: boolean;
}

/** Two groups that share a crossover, and how far their sum is below a sum in perfect phase. */
export interface AlignedPair {
  readonly low: string;
  readonly high: string;
  readonly crossoverHz: number;
  /** Level of `low` minus that of `high`, around the crossover. */
  readonly levelGapDb: number;
  readonly lossBeforeDb: number;
  readonly lossAfterDb: number;
}

/** Result of an alignment. */
export interface Alignment {
  readonly groups: readonly GroupTiming[];
  readonly pairs: readonly AlignedPair[];
  /** Groups not aligned, because a louder one plays the same band: they move with it. */
  readonly leftOut: readonly LeftOutGroup[];
  /** Neighbours of the same band turned away from each other, as in a cardioid pair. */
  readonly facingAway: readonly { readonly id: string; readonly from: string }[];
  /** Muted groups that stay, and that will be out of phase with a moved one when they are on again. */
  readonly disturbed: readonly MutedDisturbance[];
}

/** A group that moves with another one. `muted`: the other half of a cardioid, not heard now. */
export interface LeftOutGroup {
  readonly id: string;
  readonly sameBandAs: string;
  readonly muted?: true;
}

/** What a muted group loses with a moved one, around `aroundHz`. */
export interface MutedDisturbance {
  readonly id: string;
  readonly from: string;
  readonly muted: true;
  readonly aroundHz: number;
  readonly lossBeforeDb: number;
  readonly lossAfterDb: number;
}

interface Timing {
  delayMs: number;
  invertPolarity: boolean;
}

/** What to do instead of an alignment with a subwoofer turned backwards. */
export const CARDIOID_ADVICE =
  'a subwoofer turned backwards needs the delay of a cardioid pair, not the one that brings both ' +
  'sounds together: sweep its delay with "rankBy": "stage" or "quiet"';

/** Computes the settings that align `groupIds`, or every group that has a source, at `point`. */
export function alignGroups(
  project: Project,
  point: PlacedPoint,
  options: {
    readonly groupIds?: readonly string[];
    readonly method?: AlignmentMethod;
    readonly crossoverHz?: number;
  } = {},
): Alignment {
  const { groupIds, method = 'phase', crossoverHz } = options;
  const selected = selectGroups(project.scene, groupIds)
    .map((group) => listenTo(project, group, point))
    .sort(orderByBand);
  if (crossoverHz !== undefined && selected.length !== 2) {
    throw new ToolError('crossoverHz is for two groups: list them with "groups".');
  }
  const { groups, leftOut: quieter } = groupIds
    ? { groups: selected, leftOut: [] }
    : setAsideSameBand(selected);
  const muted = listMutedGroups(project.scene).flatMap(
    (group) => observeEvenMuted(project.scene, project.speakers, group, point) ?? [],
  );
  const listedIds = selected.map(({ group }) => group.id);
  const activeIds = listActiveGroups(project.scene);
  const unlisted = project.scene.dspGroups
    .filter(({ id }) => activeIds.includes(id) && !listedIds.includes(id))
    .flatMap((group) => observeGroup(project.scene, project.speakers, group, point) ?? []);
  // The halves of a cardioid move together, also when only one was asked for or is heard
  const otherHalves = [...unlisted, ...muted].flatMap((own): LeftOutGroup[] => {
    const half = [...groups, ...selected].find((other) => formsCardioid(own, other));
    if (!half) return [];
    const pair = { id: own.group.id, sameBandAs: half.group.id };
    return [muted.includes(own) ? { ...pair, muted: true } : pair];
  });
  const leftOut: readonly LeftOutGroup[] = [...quieter, ...otherHalves];
  const crossovers = groups
    .slice(1)
    .map((high, i) => crossoverHz ?? findCrossover(groups[i], high));
  const gap = crossovers.indexOf(null);
  if (method === 'phase' && gap >= 0) throw noCrossover(groups[gap], groups[gap + 1]);

  const before = groups.map(({ group }) => timingOf(group));
  const after = before.map((timing) => ({ ...timing }));
  const totals = groups.map(({ arrivalMs }, i) => arrivalMs + before[i].delayMs);
  const anchor = totals.indexOf(Math.max(...totals));
  const alignTo = (reference: number, target: number): void => {
    const frequencyHz = crossovers[Math.min(reference, target)];
    after[target] =
      method === 'arrival' || frequencyHz === null
        ? matchArrival(groups[reference], after[reference], groups[target], frequencyHz)
        : matchPhase(groups[reference], after[reference], groups[target], frequencyHz);
  };
  for (let i = anchor - 1; i >= 0; i--) alignTo(i + 1, i);
  for (let i = anchor + 1; i < groups.length; i++) alignTo(i - 1, i);

  const timings = new Map(groups.map(({ group }, i) => [group.id, after[i]]));
  moveAlong(timings, quieter, project.scene);
  moveAlong(timings, otherHalves, project.scene);
  // A delay cannot be negative: the whole system waits instead.
  const shiftMs = Math.max(0, -Math.min(...[...timings.values()].map(({ delayMs }) => delayMs)));
  for (const timing of timings.values()) timing.delayMs = roundDelayMs(timing.delayMs + shiftMs);
  const observed = [...selected, ...unlisted, ...muted];

  return {
    groups: [...timings].map(([id, timing]) => {
      const previous = timingOf(findGroup(project.scene, id));
      return {
        id,
        ...timing,
        previousDelayMs: previous.delayMs,
        previousInvertPolarity: previous.invertPolarity,
      };
    }),
    pairs: crossovers.flatMap((frequencyHz, i) => {
      if (frequencyHz === null) return [];
      const [low, high] = [groups[i], groups[i + 1]];
      return {
        low: low.group.id,
        high: high.group.id,
        crossoverHz: frequencyHz,
        levelGapDb: computeLevelGap(low, high, octaveAround(frequencyHz)),
        lossBeforeDb: computeLoss(low, before[i], high, before[i + 1], frequencyHz),
        lossAfterDb: computeLoss(low, after[i], high, after[i + 1], frequencyHz),
      };
    }),
    leftOut,
    facingAway: [
      ...leftOut.map(({ id, sameBandAs }) => ({ id, from: sameBandAs })),
      ...groups.slice(1).map(({ group }, i) => ({ id: group.id, from: groups[i].group.id })),
    ].filter(({ id, from }) => {
      const [a, b] = [id, from].map((wanted) => observed.find(({ group }) => group.id === wanted));
      return a !== undefined && b !== undefined && isTurnedAway(a, b);
    }),
    disturbed: muted
      .filter(({ group }) => !timings.has(group.id))
      .flatMap((other) => findMutedDisturbance(other, selected, timings)),
  };
}

/** The largest loss of `other`, which stays, with one of those that move; none when all are small. */
function findMutedDisturbance(
  other: GroupAtPoint,
  moved: readonly GroupAtPoint[],
  timings: ReadonlyMap<string, Timing>,
): MutedDisturbance[] {
  return moved
    .flatMap((leader): MutedDisturbance[] => {
      const before = timingOf(leader.group);
      const after = timings.get(leader.group.id) ?? before;
      const found = findDisturbance(other, leader, before, after);
      if (!found) return [];
      const { aroundHz, beforeDb, afterDb } = found;
      const pair = { id: other.group.id, from: leader.group.id, muted: true } as const;
      return [{ ...pair, aroundHz, lossBeforeDb: beforeDb, lossAfterDb: afterDb }];
    })
    .sort((a, b) => a.lossAfterDb - a.lossBeforeDb - (b.lossAfterDb - b.lossBeforeDb))
    .slice(0, 1);
}

function timingOf({ dsp }: DspGroup): Timing {
  return { delayMs: dsp.delayMs, invertPolarity: dsp.invertPolarity };
}

function findGroup(scene: ProjectScene, id: string): DspGroup {
  const group = scene.dspGroups.find((candidate) => candidate.id === id);
  if (!group) throw new ToolError(`No group "${id}".`);
  return group;
}

/** Gives each group that was set aside the same change as the one it goes with. */
function moveAlong(
  timings: Map<string, Timing>,
  leftOut: readonly LeftOutGroup[],
  scene: ProjectScene,
): void {
  // The last one set aside goes with an aligned group; those before it may go with the last one.
  for (const { id, sameBandAs } of [...leftOut].reverse()) {
    const own = timingOf(findGroup(scene, id));
    const previous = timingOf(findGroup(scene, sameBandAs));
    const next = timings.get(sameBandAs) ?? previous;
    timings.set(id, {
      delayMs: own.delayMs + next.delayMs - previous.delayMs,
      invertPolarity: own.invertPolarity !== (next.invertPolarity !== previous.invertPolarity),
    });
  }
}

/** Groups with a source, none of which is heard. */
function listMutedGroups(scene: ProjectScene): DspGroup[] {
  const active = listActiveGroups(scene);
  const used = new Set(listSources(scene).map((s) => s.dspGroupId));
  return scene.dspGroups.filter(({ id }) => used.has(id) && !active.includes(id));
}

function selectGroups(scene: ProjectScene, ids: readonly string[] | undefined): DspGroup[] {
  const active = listActiveGroups(scene);
  const wanted = [...new Set(ids ?? active)];
  const mutedIds = listMutedGroups(scene).map(({ id }) => id);
  const muted = mutedIds.length > 0 ? ` Muted: ${listForMessage(mutedIds)}.` : '';
  for (const id of wanted) {
    if (!active.includes(id)) {
      throw new ToolError(
        `No active group "${id}". Groups with a source: ${listForMessage(active)}.${muted}`,
      );
    }
  }
  if (wanted.length < 2) {
    throw new ToolError(
      `At least two groups are needed. With a source: ${listForMessage(active)}.${muted}`,
    );
  }
  return scene.dspGroups.filter(({ id }) => wanted.includes(id));
}

function listenTo({ scene, speakers }: Project, group: DspGroup, point: PlacedPoint): GroupAtPoint {
  const sound = observeGroup(scene, speakers, group, point);
  if (sound) return sound;
  const missing = listSources(scene)
    .filter(({ dspGroupId }) => dspGroupId === group.id)
    .flatMap(listSpeakerIds);
  throw new ToolError(
    `The group ${group.id} makes no sound: ${listForMessage(new Set(missing))} is neither built in nor stored in the file.`,
  );
}

/**
 * Keeps the louder of two neighbours that play the same band: the mains and not a front fill, the
 * subwoofers that face the audience and not those turned backwards.
 */
function setAsideSameBand(all: readonly GroupAtPoint[]): {
  readonly groups: readonly GroupAtPoint[];
  readonly leftOut: Alignment['leftOut'];
} {
  const groups = [...all];
  const leftOut: { id: string; sameBandAs: string }[] = [];
  while (groups.length > 2) {
    const i = groups.findIndex(
      (low, at) => at + 1 < groups.length && isSameBand(low, groups[at + 1]),
    );
    if (i < 0) break;
    const [low, high] = [groups[i], groups[i + 1]];
    const common = spread(
      Math.max(low.lowEdgeHz, high.lowEdgeHz),
      Math.min(low.highEdgeHz, high.highEdgeHz),
    );
    const isLowQuieter = computeLevelGap(low, high, common) < 0;
    const [quiet, loud] = isLowQuieter ? [low, high] : [high, low];
    leftOut.push({ id: quiet.group.id, sameBandAs: loud.group.id });
    groups.splice(groups.indexOf(quiet), 1);
  }
  return { groups, leftOut };
}

function noCrossover(low: GroupAtPoint, high: GroupAtPoint): ToolError {
  const [a, b] = [low.group.id, high.group.id];
  const advice = isTurnedAway(low, high)
    ? `They are turned away from each other: ${CARDIOID_ADVICE}. `
    : `If they play the same band, align their first sounds: "groups": ["${a}", "${b}"], "method": "arrival". `;
  return new ToolError(
    `${a} and ${b} have no crossover in common: ${a} goes up to ${formatHertz(low.highEdgeHz)}, ${b} starts at ${formatHertz(high.lowEdgeHz)}. ${advice}` +
      'If they follow each other in frequency, give "crossoverHz" with these two "groups".',
  );
}

/** Level of `low` minus that of `high`, each alone, over `frequenciesHz`. */
function computeLevelGap(
  low: GroupAtPoint,
  high: GroupAtPoint,
  frequenciesHz: Float32Array,
): number {
  const energyOf = (group: GroupAtPoint): number =>
    group.pressure(frequenciesHz).reduce((sum, part) => sum + part * part, 0);
  return 10 * Math.log10(energyOf(low) / energyOf(high));
}
