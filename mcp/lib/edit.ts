// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Changes to a project, checked as a whole: either everything is right, or nothing changes. */

import { isDeepStrictEqual } from 'node:util';
import type { SpeakerDefinition } from '../../src/library/speaker-schema.js';
import {
  activateMembers,
  describeActive,
  listMemberIds,
  newSetId,
  type SetKind,
} from '../../src/model/object-sets.js';
import type { AudienceSurface, ProjectScene } from '../../src/model/project-types.js';
import { releaseLostSection } from '../../src/model/section-plane.js';
import { resolvePlanPointSurface } from '../../src/physics/coverage-stats.js';
import { ToolError, listForMessage } from './errors.js';
import {
  RESERVED_IDS,
  applyChanges,
  createDraft,
  findObjects,
  listObjects,
  withVenueBounds,
  type AppliedChange,
  type Draft,
} from './naming.js';
import {
  OBJECT_RULES,
  SCENE_RULES,
  completeGroup,
  completeMic,
  completeSource,
  completeSubArray,
  completeZone,
  type Additions,
  type NewSet,
} from './objects.js';
import { changeProject, type Project } from './project-file.js';
import { describeSection, nameSectionObject } from './section.js';
import { listIssues } from './tool.js';

/** What to change: removals first, then additions, then values, then what is on. */
export interface EditRequest {
  readonly remove?: readonly string[];
  readonly add?: Omit<Additions, 'speakers'>;
  /** Loudspeakers to store in the file, already read. */
  readonly speakers?: readonly SpeakerDefinition[];
  readonly set?: Readonly<Record<string, unknown>>;
  /** IDs of sets, `all-sources` or `all-areas`: one for the sources and one for the areas at most. */
  readonly activate?: readonly string[];
}

const SET_FIELDS = { source: 'sourceSets', area: 'areaSets' } as const;
const KINDS = ['source', 'area'] as const satisfies readonly SetKind[];

/** The changed project and the list of what changed. */
export interface EditOutcome {
  readonly project: Project;
  readonly changes: readonly AppliedChange[];
  readonly added: readonly string[];
  readonly removed: readonly string[];
  /** What the request did not ask for in so many words. */
  readonly notes: readonly string[];
}

/** Applies `request` to `project`. Throws before anything is written when one part of it is wrong. */
export function editProject(project: Project, request: EditRequest): EditOutcome {
  const known = new Set(listProblems(project.scene).map(problemKey));
  const draft = createDraft(project);
  const removed = request.remove ?? [];
  const speakers = request.speakers ?? [];

  const removedSpeakerIds = removeObjects(draft, project, removed);
  const speakerIds = new Set([...project.speakers.keys(), ...speakers.map((s) => s.id)]);
  for (const id of removedSpeakerIds) speakerIds.delete(id);
  const added = [...speakers.map((s) => s.id), ...addObjects(draft, request.add ?? {})];
  const changes = applyChanges(draft, request.set ?? {});
  const activated = activateSets(draft, request.activate ?? []);

  const problems = listProblems(draft.scene).filter((problem) => !known.has(problemKey(problem)));
  if (problems.length > 0) {
    throw new ToolError(
      problems
        .slice(0, 8)
        .map(({ name, message }) => `${name}: ${message}`)
        .join('\n'),
    );
  }
  assertReferences(project.scene, draft.scene, speakerIds);
  assertSets(project.scene, draft.scene);
  const replaced = speakers.filter(({ id }) => project.storedSpeakerIds.has(id));
  const notes = [
    ...replaced.map(({ id }) => `The loudspeaker ${id} of the file was replaced.`),
    ...activated,
    ...describeFreedSection(project.scene, draft.scene),
    ...extendVenue(draft, project.scene.surfaces),
  ];
  return {
    project: changeProject(project, {
      scene: draft.scene,
      colormap: draft.colormap,
      addedSpeakers: speakers,
      removedSpeakerIds,
    }),
    changes,
    added,
    removed,
    notes,
  };
}

function describeFreedSection(before: ProjectScene, after: ProjectScene): string[] {
  const object = nameSectionObject(before);
  if (object === '' || nameSectionObject(after) !== '') return [];
  return [`The section no longer follows ${object}: it lies ${describeSection(after)}.`];
}

/** The project with `set` applied, for a calculation that writes nothing; itself if nothing changes. */
export function tryChanges(
  project: Project,
  set: Readonly<Record<string, unknown>> | undefined,
): Project {
  if (!set) return project;
  const { project: changed, changes } = editProject(project, { set });
  const isSame = changes.every(({ before, after }) => isDeepStrictEqual(before, after));
  return isSame ? project : changed;
}

/** Ear height at a place: that of the zone there, otherwise that of the project. */
export function earHeightAt(scene: ProjectScene, x: number, y: number): number {
  return resolvePlanPointSurface(scene.surfaces, x, y, scene.defaultListenerHeightM).z;
}

/** Removes objects from `draft`; returns the IDs that are loudspeakers stored in the file. */
function removeObjects(draft: Draft, project: Project, names: readonly string[]): string[] {
  const storedSpeakers: string[] = [];
  const doomed = new Set<object>();
  for (const name of names) {
    const objects = findObjects(draft.scene, name);
    if (objects.length > 1) {
      const options = objects.map(({ collection, object }) => `${collection}:${object.id}`);
      throw new ToolError(`"${name}" is the ID of several objects: ${options.join(', ')}.`);
    }
    if (objects[0]?.collection === 'reflectors') {
      throw new ToolError(`"${name}" cannot be removed: set "${name}.enabled" to false.`);
    }
    if (objects.length === 1) doomed.add(objects[0].object);
    else if (project.storedSpeakerIds.has(name)) storedSpeakers.push(name);
    else {
      const ids = listObjects(draft.scene).map(({ object }) => object.id);
      throw new ToolError(
        `Cannot remove "${name}": no such ID. IDs: ${listForMessage([...ids, ...project.storedSpeakerIds])}.`,
      );
    }
  }

  const { scene } = draft;
  const keep = <T extends object>(list: readonly T[]): T[] => list.filter((o) => !doomed.has(o));
  draft.scene = {
    ...scene,
    dspGroups: keep(scene.dspGroups),
    pointSources: keep(scene.pointSources),
    subArrays: keep(scene.subArrays),
    surfaces: keep(scene.surfaces),
    virtualMics: keep(scene.virtualMics),
  };
  draft.scene = releaseLostSection(scene, draft.scene);
  for (const field of Object.values(SET_FIELDS)) {
    const kept = keep(scene[field] ?? []);
    if (kept.length > 0) draft.scene = { ...draft.scene, [field]: kept };
    else delete (draft.scene as { sourceSets?: unknown; areaSets?: unknown })[field];
  }
  const sources = [...draft.scene.pointSources, ...draft.scene.subArrays];
  for (const group of scene.dspGroups) {
    const users = sources.filter((source) => source.dspGroupId === group.id).map((s) => s.id);
    if (doomed.has(group) && users.length > 0) {
      throw new ToolError(
        `Cannot remove the group "${group.id}": used by ${listForMessage(users)}. Remove them too, or give them another dspGroupId first.`,
      );
    }
  }
  for (const id of storedSpeakers) {
    const users = sources.filter((source) => source.speakerId === id).map((s) => s.id);
    if (users.length > 0) {
      throw new ToolError(
        `Cannot remove the loudspeaker "${id}": used by ${listForMessage(users)}.`,
      );
    }
  }
  return storedSpeakers;
}

/** Adds the new objects to `draft`, in the order they depend on each other; returns their IDs. */
function addObjects(draft: Draft, add: Omit<Additions, 'speakers'>): string[] {
  const { groups = [], sources = [], subArrays = [], zones = [], mics = [] } = add;
  const { sourceSets = [], areaSets = [] } = add;
  const named = [...sourceSets, ...areaSets].flatMap(({ id }) =>
    id === undefined ? [] : [{ id }],
  );
  const added = [...groups, ...sources, ...subArrays, ...zones, ...mics, ...named].map(
    ({ id }) => id,
  );
  const taken = new Set(listObjects(draft.scene).map(({ object }) => object.id));
  for (const id of added) {
    if (RESERVED_IDS.has(id)) throw new ToolError(`"${id}" cannot be an ID: it has a meaning.`);
    if (taken.has(id)) throw new ToolError(`The ID "${id}" is already used.`);
    taken.add(id);
  }

  const { scene } = draft;
  const dspGroups = [
    ...scene.dspGroups,
    ...groups.map((group, i) => completeGroup(group, scene.dspGroups.length + i)),
  ];
  const groupOf = (source: { readonly id: string; readonly dspGroupId?: string }): string => {
    if (source.dspGroupId !== undefined) return source.dspGroupId;
    if (dspGroups.length === 1) return dspGroups[0].id;
    const ids = dspGroups.map(({ id }) => id);
    throw new ToolError(`${source.id}: dspGroupId is needed. Groups: ${listForMessage(ids)}.`);
  };
  const withZones = {
    ...scene,
    dspGroups,
    pointSources: [...scene.pointSources, ...sources.map((s) => completeSource(s, groupOf(s)))],
    subArrays: [...scene.subArrays, ...subArrays.map((s) => completeSubArray(s, groupOf(s)))],
    surfaces: [
      ...scene.surfaces,
      ...zones.map((zone) => completeZone(zone, scene.defaultListenerHeightM)),
    ],
  };
  draft.scene = {
    ...withZones,
    virtualMics: [
      ...scene.virtualMics,
      ...mics.map((mic, i) =>
        completeMic(mic, scene.virtualMics.length + i, (x, y) => earHeightAt(withZones, x, y)),
      ),
    ],
  };
  const generated = [
    ...addSets(draft, 'source', sourceSets),
    ...addSets(draft, 'area', areaSets),
  ].filter((id) => !added.includes(id));
  return [...added, ...generated];
}

/** Adds sets to `draft`, with an ID for those that have none; returns their IDs. */
function addSets(draft: Draft, kind: SetKind, sets: readonly NewSet[]): string[] {
  // Those with an ID first: a new ID must not take one of them
  const ordered = [...sets].sort((a, b) => Number(b.id !== undefined) - Number(a.id !== undefined));
  return ordered.map(({ id = newSetId(draft.scene), name, memberIds }) => {
    const field = SET_FIELDS[kind];
    const others = draft.scene[field] ?? [];
    draft.scene = { ...draft.scene, [field]: [...others, { id, name, memberIds }] };
    return id;
  });
}

/** Switches on what each set holds, and the rest of its kind off; returns what to say about it. */
function activateSets(draft: Draft, names: readonly string[]): string[] {
  const chosen = new Map<SetKind, string>();
  return names.map((name) => {
    const { kind, memberIds } = findActivation(draft.scene, name);
    const other = chosen.get(kind);
    if (other !== undefined) {
      throw new ToolError(`activate: "${name}" would undo "${other}". Give one of them.`);
    }
    chosen.set(kind, name);
    const all = listMemberIds(draft.scene, kind);
    if (!all.some((id) => memberIds.includes(id))) {
      throw new ToolError(`activate: nothing that "${name}" switches on is in the project.`);
    }
    const mutedBefore = new Set(draft.scene.dspGroups.filter((g) => g.dsp.muted).map((g) => g.id));
    draft.scene = activateMembers(draft.scene, kind, memberIds);
    const unmuted = draft.scene.dspGroups.filter((g) => mutedBefore.has(g.id) && !g.dsp.muted);
    const groups = unmuted.map(({ id }) => id).join(', ');
    return [
      `${kind === 'source' ? 'Sources' : 'Areas'} on: ${describeActive(draft.scene, kind) ?? 'all'}.`,
      ...(groups === '' ? [] : [`Groups no longer muted: ${groups}.`]),
    ].join(' ');
  });
}

function findActivation(
  scene: ProjectScene,
  name: string,
): { readonly kind: SetKind; readonly memberIds: readonly string[] } {
  for (const kind of KINDS) {
    if (name === `all-${kind}s`) return { kind, memberIds: listMemberIds(scene, kind) };
    const set = scene[SET_FIELDS[kind]]?.find(({ id }) => id === name);
    if (set) return { kind, memberIds: set.memberIds };
  }
  const ids = KINDS.flatMap((kind) => (scene[SET_FIELDS[kind]] ?? []).map(({ id }) => id));
  throw new ToolError(
    `activate: no set has the ID "${name}". Known: ${listForMessage([...ids, 'all-sources', 'all-areas'])}.`,
  );
}

/** Fails when a new or changed set holds something of another kind, or has the name of another set. */
function assertSets(before: ProjectScene, after: ProjectScene): void {
  for (const kind of KINDS) {
    const field = SET_FIELDS[kind];
    const sets = after[field] ?? [];
    const known = new Set(listMemberIds(after, kind));
    for (const set of sets) {
      const old = before[field]?.find(({ id }) => id === set.id);
      const unknown = set.memberIds.filter((id) => !known.has(id) && !old?.memberIds.includes(id));
      if (unknown.length > 0) {
        const wanted = kind === 'source' ? 'loudspeaker or sub array' : 'audience zone';
        throw new ToolError(
          `${set.id}: no ${wanted} has the ID ${listForMessage(unknown)}. Known: ${listForMessage(known)}.`,
        );
      }
      const twin = sets.find(
        ({ id, name }) => id !== set.id && name.toLowerCase() === set.name.toLowerCase(),
      );
      if (twin && set.name !== old?.name) {
        throw new ToolError(`${set.id}: the name "${set.name}" is that of the set ${twin.id}.`);
      }
    }
  }
}

/** Values outside their limits, wherever they are in the scene. */
function listProblems(scene: ProjectScene): { name: string; message: string }[] {
  const problems = listObjects(scene).flatMap(({ collection, object }) => {
    const result = OBJECT_RULES[collection].safeParse(object);
    return result.success
      ? []
      : listIssues(result.error.issues).map(({ path, message }) => ({
          name: [object.id, ...path.map(String)].join('.'),
          message,
        }));
  });
  const result = SCENE_RULES.safeParse(scene);
  if (!result.success) {
    for (const { path, message } of listIssues(result.error.issues)) {
      problems.push({ name: ['scene', ...path.map(String)].join('.'), message });
    }
  }
  return problems;
}

function problemKey(problem: { readonly name: string; readonly message: string }): string {
  return `${problem.name}: ${problem.message}`;
}

/** Fails when a source gets a group or a loudspeaker that does not exist. */
function assertReferences(
  before: ProjectScene,
  after: ProjectScene,
  speakerIds: ReadonlySet<string>,
): void {
  if (after.dspGroups.length === 0) throw new ToolError('A project needs at least one group.');
  const groupIds = new Set(after.dspGroups.map(({ id }) => id));
  for (const list of ['pointSources', 'subArrays'] as const) {
    const previous = new Map(before[list].map((source) => [source.id, source]));
    for (const { id, speakerId, dspGroupId } of after[list]) {
      const old = previous.get(id);
      if (!speakerIds.has(speakerId) && speakerId !== old?.speakerId) {
        throw new ToolError(
          `${id}: unknown loudspeaker "${speakerId}". Known: ${listForMessage(speakerIds)}.`,
        );
      }
      if (!groupIds.has(dspGroupId) && dspGroupId !== old?.dspGroupId) {
        throw new ToolError(
          `${id}: unknown group "${dspGroupId}". Groups: ${listForMessage(groupIds)}.`,
        );
      }
    }
  }
}

/**
 * Moves the edges of the venue outwards so that they contain the zones that are not among `before`:
 * the app leaves the part of a zone outside the venue out of its figures.
 */
function extendVenue(draft: Draft, before: readonly AudienceSurface[]): string[] {
  const { planBounds: plan, sectionBounds: section } = draft.scene;
  const zones = draft.scene.surfaces.filter(
    (zone) => zone.enabled && !before.some((old) => isDeepStrictEqual(old, zone)),
  );
  const halfWidth = (zone: AudienceSurface): number => Math.max(zone.widthStart, zone.widthEnd) / 2;
  const edges = {
    xMin: Math.min(plan.xMin, ...zones.map((z) => Math.min(z.xStart, z.xEnd))),
    xMax: Math.max(plan.xMax, ...zones.map((z) => Math.max(z.xStart, z.xEnd))),
    yMin: Math.min(plan.yMin, ...zones.map((z) => z.yCenter - halfWidth(z))),
    yMax: Math.max(plan.yMax, ...zones.map((z) => z.yCenter + halfWidth(z))),
    zMax: Math.max(section.zMax, ...zones.map((z) => Math.max(z.zStart, z.zEnd) + z.earHeightM)),
  };
  const moved = (['xMin', 'xMax', 'yMin', 'yMax', 'zMax'] as const).filter(
    (edge) => edges[edge] !== (edge === 'zMax' ? section.zMax : plan[edge]),
  );
  if (moved.length === 0) return [];
  draft.scene = withVenueBounds(
    draft.scene,
    Object.fromEntries(moved.map((edge) => [edge, edges[edge]])),
  );
  const list = moved.map((edge) => `${edge} ${edges[edge]}`).join(', ');
  return [`The venue was extended to contain the zones: ${list} m.`];
}
