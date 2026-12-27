// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Listening to some DSP groups alone, and what a reader must know about solo and bypass. No DOM. */

import { GLOBAL_FILTER_NAME, isGroupBypassed, readGlobalFilter } from './filter-chain.js';
import type { DspGroup, ProjectScene } from './project-types.js';

/** The groups that are heard alone, and those that were muted before the first of them. */
export interface GroupSolo {
  readonly groupIds: readonly string[];
  readonly mutedBefore: readonly string[];
}

/**
 * The solo of a project that may come from a stranger, null without one. It counts only as long as the
 * mute switches, the only ones that a calculation reads, are as it has set them.
 */
export function readSolo(scene: Pick<ProjectScene, 'dspGroups' | 'solo'>): GroupSolo | null {
  const raw: unknown = scene.solo;
  if (typeof raw !== 'object' || raw === null) return null;
  const { groupIds, mutedBefore } = raw as Readonly<Record<string, unknown>>;
  if (!isTextList(groupIds) || !isTextList(mutedBefore)) return null;
  const pick = (ids: readonly string[]): string[] =>
    scene.dspGroups.map(({ id }) => id).filter((id) => ids.includes(id));
  const solo = { groupIds: pick(groupIds), mutedBefore: pick(mutedBefore) };
  const isInForce =
    solo.groupIds.length > 0 &&
    scene.dspGroups.every(({ id, dsp }) => dsp.muted !== solo.groupIds.includes(id));
  return isInForce ? solo : null;
}

function isTextList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

/** Puts a group in solo or takes it out. With the last one out, every group gets its switch back. */
export function toggleSolo(scene: ProjectScene, groupId: string): ProjectScene {
  const inSolo = readSolo(scene)?.groupIds ?? [];
  return withSolo(
    scene,
    inSolo.includes(groupId) ? inSolo.filter((id) => id !== groupId) : [...inSolo, groupId],
  );
}

/** The scene with these groups in solo, none to end it. IDs that no group has are ignored. */
export function withSolo(scene: ProjectScene, groupIds: readonly string[]): ProjectScene {
  const before = readSolo(scene);
  const known = scene.dspGroups.map(({ id }) => id).filter((id) => groupIds.includes(id));
  const { solo: _previous, ...rest } = scene;
  if (known.length === 0) {
    return before ? withMuted(rest, (id) => before.mutedBefore.includes(id)) : dropSolo(scene);
  }
  const mutedBefore =
    before?.mutedBefore ?? scene.dspGroups.filter(({ dsp }) => dsp.muted).map(({ id }) => id);
  return {
    ...withMuted(rest, (id) => !known.includes(id)),
    solo: { groupIds: known, mutedBefore },
  };
}

function withMuted(scene: ProjectScene, isMuted: (id: string) => boolean): ProjectScene {
  return {
    ...scene,
    dspGroups: scene.dspGroups.map((group) => {
      const muted = isMuted(group.id);
      return group.dsp.muted === muted ? group : { ...group, dsp: { ...group.dsp, muted } };
    }),
  };
}

function dropSolo(scene: ProjectScene): ProjectScene {
  if (scene.solo === undefined) return scene;
  const { solo: _ended, ...rest } = scene;
  return rest;
}

/**
 * What an edit makes of a solo: a group that is new joins the muted ones, one that is gone leaves it, and
 * with the last one in solo every other gets its switch back. A switch that was moved by hand ends it, and
 * the switches stay as they are. Every edit of a scene goes through it.
 */
export function settleSolo(before: ProjectScene, after: ProjectScene): ProjectScene {
  if (after.solo === undefined || after === before) return after;
  if (after.dspGroups === before.dspGroups && after.solo === before.solo) return after;
  const remaining = new Set(after.dspGroups.map(({ id }) => id));
  const solo = readSolo(before);
  if (
    solo &&
    after.solo === before.solo &&
    before.dspGroups.some(({ id }) => !remaining.has(id)) &&
    !solo.groupIds.some((id) => remaining.has(id))
  ) {
    return withMuted(dropSolo(after), (id) => solo.mutedBefore.includes(id));
  }
  const known = new Set(before.dspGroups.map(({ id }) => id));
  const settled =
    after.solo === before.solo && solo
      ? withMuted(
          after,
          (id) =>
            !known.has(id) || Boolean(after.dspGroups.find((group) => group.id === id)?.dsp.muted),
        )
      : after;
  return readSolo(settled) ? settled : dropSolo(after);
}

/** Names of what is in solo and of what is bypassed. */
export interface FilterState {
  readonly solo: readonly string[];
  readonly bypassed: readonly string[];
}

/** Both empty when every group plays with all its filters. */
export function readFilterState(scene: ProjectScene): FilterState {
  const nameOf = ({ name }: DspGroup): string => name;
  const inSolo = readSolo(scene)?.groupIds ?? [];
  return {
    solo: scene.dspGroups.filter(({ id }) => inSolo.includes(id)).map(nameOf),
    bypassed: [
      ...scene.dspGroups.filter(isGroupBypassed).map(nameOf),
      ...(readGlobalFilter(scene).bypassed ? [GLOBAL_FILTER_NAME] : []),
    ],
  };
}

/** What stands wherever levels stand: `Solo: Tops`, `Bypassed: Subs, Global Filter`. */
export function listFilterStateTexts(scene: ProjectScene): string[] {
  const { solo, bypassed } = readFilterState(scene);
  return [
    ...(solo.length > 0 ? [`Solo: ${solo.join(', ')}`] : []),
    ...(bypassed.length > 0 ? [`Bypassed: ${bypassed.join(', ')}`] : []),
  ];
}
