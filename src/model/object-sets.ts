// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Named combinations of the sources, or of the audience areas, that are on. No DOM. */

import { listFilterStateTexts } from './group-solo.js';
import { mapLineArrays, readLineArrays } from './line-arrays.js';
import type {
  LineArrayInstance,
  PointSourceInstance,
  ProjectScene,
  SubArrayInstance,
} from './project-types.js';

/** What a set switches: sources with sub arrays and line arrays, or audience areas. */
export type SetKind = 'source' | 'area';

/** A named combination of switches. */
export interface ObjectSet {
  readonly id: string;
  /** 1 to 60 characters. */
  readonly name: string;
  /** What is on; everything else of the kind is off. Those that no longer exist are ignored: undo can bring them back. */
  readonly memberIds: readonly string[];
}

/** Longest name of a set, in characters. */
export const MAX_SET_NAME_LENGTH = 60;

const FIELDS = { source: 'sourceSets', area: 'areaSets' } as const satisfies Record<
  SetKind,
  keyof ProjectScene
>;

/** IDs that a set of this kind can hold, in project order: point sources, sub arrays, then line arrays; or audience zones. */
export function listMemberIds(scene: ProjectScene, kind: SetKind): string[] {
  return listSwitches(scene, kind).map(({ id }) => id);
}

/** Those that are on. A source is on when neither it nor its DSP group is muted; an area when enabled. */
export function listActiveIds(scene: ProjectScene, kind: SetKind): string[] {
  return listSwitches(scene, kind).flatMap(({ id, isOn }) => (isOn ? [id] : []));
}

/** Everything that makes sound: point sources, sub arrays, then line arrays. */
export function listSources(
  scene: ProjectScene,
): (PointSourceInstance | SubArrayInstance | LineArrayInstance)[] {
  return [...scene.pointSources, ...scene.subArrays, ...readLineArrays(scene)];
}

/** The loudspeakers a source is made of: one model, or that of each box of a line array. */
export function listSpeakerIds(
  source: { readonly speakerId: string } | Pick<LineArrayInstance, 'boxes'>,
): string[] {
  return 'boxes' in source ? source.boxes.map(({ speakerId }) => speakerId) : [source.speakerId];
}

function listSwitches(
  scene: ProjectScene,
  kind: SetKind,
): { readonly id: string; readonly isOn: boolean }[] {
  if (kind === 'area') {
    return scene.surfaces
      .filter(({ role }) => role === 'audience')
      .map(({ id, enabled }) => ({ id, isOn: enabled }));
  }
  const mutedGroups = new Set(scene.dspGroups.filter(({ dsp }) => dsp.muted).map(({ id }) => id));
  return listSources(scene).map(({ id, muted, dspGroupId }) => ({
    id,
    isOn: !muted && !mutedGroups.has(dspGroupId),
  }));
}

/** The sets of a project that may come from a stranger: what is not a set is left out, names are trimmed and cut. */
export function readObjectSets(scene: ProjectScene, kind: SetKind): ObjectSet[] {
  const raw: unknown = scene[FIELDS[kind]];
  if (!Array.isArray(raw)) return [];
  const sets = new Map<string, ObjectSet>();
  for (const entry of raw as unknown[]) {
    if (typeof entry !== 'object' || entry === null) continue;
    const { id, name, memberIds } = entry as Readonly<Record<string, unknown>>;
    if (typeof id !== 'string' || typeof name !== 'string' || !isTextList(memberIds)) continue;
    const cleaned = cleanSetName(name);
    if (cleaned !== '' && !sets.has(id)) sets.set(id, { id, name: cleaned, memberIds });
  }
  return [...sets.values()];
}

/** The scene with sets that can be read as they are. The same object when they already can. */
export function repairObjectSets(scene: ProjectScene): ProjectScene {
  return (['source', 'area'] as const).reduce((repaired, kind) => {
    const raw: unknown = scene[FIELDS[kind]];
    const sets = readObjectSets(scene, kind);
    const isReadable =
      raw === undefined ||
      (Array.isArray(raw) &&
        raw.length === sets.length &&
        sets.every(({ name }, i) => name === (raw[i] as ObjectSet).name));
    return isReadable ? repaired : withSets(repaired, kind, sets);
  }, scene);
}

function isTextList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

/** The name as it is stored, empty when it is blank. Never ends with half of a character. */
export function cleanSetName(name: string): string {
  return name
    .trim()
    .slice(0, MAX_SET_NAME_LENGTH)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trim();
}

/** Entries that the lists have by themselves. */
const RESERVED_NAMES = ['All', 'Custom'];

/** Why no set may have this name, blank or that of another entry of the list; null when one may. */
export function explainRefusedName(name: string): string | null {
  const key = cleanSetName(name).toLowerCase();
  if (key === '') return 'A set needs a name.';
  const reserved = RESERVED_NAMES.find((entry) => entry.toLowerCase() === key);
  return reserved === undefined
    ? null
    : `"${reserved}" is already an entry of the list. Choose another name.`;
}

/** The set called `name`, without regard to case. */
export function findSetByName(
  scene: ProjectScene,
  kind: SetKind,
  name: string,
): ObjectSet | undefined {
  const key = cleanSetName(name).toLowerCase();
  return readObjectSets(scene, kind).find((set) => set.name.toLowerCase() === key);
}

/** The first set whose existing members are exactly what is on; null when all or none is on. */
export function findCurrentSet(scene: ProjectScene, kind: SetKind): ObjectSet | null {
  const active = listActiveIds(scene, kind).length;
  if (active === 0 || active === listMemberIds(scene, kind).length) return null;
  return readObjectSets(scene, kind).find((set) => isSetOn(scene, kind, set)) ?? null;
}

/** True when the existing members of `set` are exactly what is on: true for each of two twins. */
export function isSetOn(scene: ProjectScene, kind: SetKind, { memberIds }: ObjectSet): boolean {
  const members = new Set(memberIds);
  return isSameList(
    listMemberIds(scene, kind).filter((id) => members.has(id)),
    listActiveIds(scene, kind),
  );
}

/** Switches on `ids` and the rest of the kind off. The same object when nothing changes, or when none of `ids` exists. */
export function activateMembers(
  scene: ProjectScene,
  kind: SetKind,
  ids: readonly string[],
): ProjectScene {
  const wanted = new Set(ids);
  if (!listMemberIds(scene, kind).some((id) => wanted.has(id))) return scene;
  if (kind === 'area') {
    const surfaces = editList(
      scene.surfaces,
      ({ role, id, enabled }) => role === 'audience' && enabled !== wanted.has(id),
      (surface) => ({ ...surface, enabled: !surface.enabled }),
    );
    return surfaces === scene.surfaces ? scene : { ...scene, surfaces };
  }

  const mutedIsWrong = (source: { readonly id: string; readonly muted: boolean }): boolean =>
    source.muted === wanted.has(source.id);
  const pointSources = editList(scene.pointSources, mutedIsWrong, (source) => ({
    ...source,
    muted: !source.muted,
  }));
  const subArrays = editList(scene.subArrays, mutedIsWrong, (array) => ({
    ...array,
    muted: !array.muted,
  }));
  // A muted group would keep the sources of the set silent
  const heardGroups = new Set(
    listSources(scene)
      .filter(({ id }) => wanted.has(id))
      .map(({ dspGroupId }) => dspGroupId),
  );
  const dspGroups = editList(
    scene.dspGroups,
    ({ id, dsp }) => dsp.muted && heardGroups.has(id),
    (group) => ({ ...group, dsp: { ...group.dsp, muted: false } }),
  );
  const lined = mapLineArrays(scene, (array) =>
    mutedIsWrong(array) ? { ...array, muted: !array.muted } : array,
  );
  const isSame =
    lined === scene &&
    pointSources === scene.pointSources &&
    subArrays === scene.subArrays &&
    dspGroups === scene.dspGroups;
  return isSame ? scene : { ...lined, pointSources, subArrays, dspGroups };
}

/** The same list when no item needs the edit. */
function editList<T>(
  list: readonly T[],
  needsEdit: (item: T) => boolean,
  edit: (item: T) => T,
): readonly T[] {
  return list.some(needsEdit) ? list.map((item) => (needsEdit(item) ? edit(item) : item)) : list;
}

/** Stores what is on as `name`, in the set of that name if there is one. The same object when the name is blank or reserved, or nothing is on. */
export function saveCurrentSet(scene: ProjectScene, kind: SetKind, name: string): ProjectScene {
  const cleaned = cleanSetName(name);
  const memberIds = listActiveIds(scene, kind);
  if (explainRefusedName(cleaned) !== null || memberIds.length === 0) return scene;
  const sets = readObjectSets(scene, kind);
  const replaced = findSetByName(scene, kind, cleaned);
  if (!replaced) {
    return withSets(scene, kind, [...sets, { id: newSetId(scene), name: cleaned, memberIds }]);
  }
  if (replaced.name === cleaned && isSameList(replaced.memberIds, memberIds)) return scene;
  return withSets(
    scene,
    kind,
    sets.map((set) => (set.id === replaced.id ? { ...set, name: cleaned, memberIds } : set)),
  );
}

/** The same object when the name is blank, reserved or taken by another set, or the ID unknown. */
export function renameObjectSet(
  scene: ProjectScene,
  kind: SetKind,
  id: string,
  name: string,
): ProjectScene {
  const cleaned = cleanSetName(name);
  const sets = readObjectSets(scene, kind);
  const renamed = sets.find((set) => set.id === id);
  if (explainRefusedName(cleaned) !== null || !renamed || renamed.name === cleaned) return scene;
  const key = cleaned.toLowerCase();
  if (sets.some((set) => set.id !== id && set.name.toLowerCase() === key)) return scene;
  return withSets(
    scene,
    kind,
    sets.map((set) => (set.id === id ? { ...set, name: cleaned } : set)),
  );
}

/** The scene without the set; the switches stay. The same object when the ID is unknown. */
export function deleteObjectSet(scene: ProjectScene, kind: SetKind, id: string): ProjectScene {
  const sets = readObjectSets(scene, kind);
  const kept = sets.filter((set) => set.id !== id);
  return kept.length === sets.length ? scene : withSets(scene, kind, kept);
}

/** `Subs only (2 of 5)`, `3 of 5` without a name, null when all are on or there is none. */
export function describeActive(scene: ProjectScene, kind: SetKind): string | null {
  const total = listMemberIds(scene, kind).length;
  const active = listActiveIds(scene, kind).length;
  if (active === total) return null;
  const count = `${active} of ${total}`;
  const name = findCurrentSet(scene, kind)?.name;
  return name === undefined ? count : `${name} (${count})`;
}

/** What a picture or a report says when not all is on: `Solo: Subs`, `Sources: Subs only (2 of 5)`. Empty when all is. */
export function listActiveTexts(scene: ProjectScene): string[] {
  const sources = describeActive(scene, 'source');
  const areas = describeActive(scene, 'area');
  return [
    ...listFilterStateTexts(scene),
    ...(sources === null ? [] : [`Sources: ${sources}`]),
    ...(areas === null ? [] : [`Areas: ${areas}`]),
  ];
}

/** Without a set, the scene is as it was before there were any. */
function withSets(scene: ProjectScene, kind: SetKind, sets: readonly ObjectSet[]): ProjectScene {
  const { [FIELDS[kind]]: _previous, ...rest } = scene;
  return sets.length === 0 ? rest : { ...rest, [FIELDS[kind]]: sets };
}

/** ID for a new set: `set-1`, or the first number that no object of the project has. */
export function newSetId(scene: ProjectScene): string {
  const taken = new Set(
    [
      ...scene.pointSources,
      ...scene.subArrays,
      ...readLineArrays(scene),
      ...scene.surfaces,
      ...scene.dspGroups,
      ...scene.virtualMics,
      ...scene.reflectors,
      ...readObjectSets(scene, 'source'),
      ...readObjectSets(scene, 'area'),
    ].map(({ id }) => id),
  );
  let number = 1;
  while (taken.has(`set-${number}`)) number++;
  return `set-${number}`;
}

function isSameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}
