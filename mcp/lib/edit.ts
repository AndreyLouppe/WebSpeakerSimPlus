// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Changes to a project, checked as a whole: either everything is right, or nothing changes. */

import type { SpeakerDefinition } from '../../src/library/speaker-schema.js';
import type { AudienceSurface, ProjectScene } from '../../src/model/project-types.js';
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
} from './objects.js';
import { changeProject, type Project } from './project-file.js';

/** What to change: removals first, then additions, then values. */
export interface EditRequest {
  readonly remove?: readonly string[];
  readonly add?: Omit<Additions, 'speakers'>;
  /** Loudspeakers to store in the file, already read. */
  readonly speakers?: readonly SpeakerDefinition[];
  readonly set?: Readonly<Record<string, unknown>>;
}

/** The changed project and the list of what changed. */
export interface EditOutcome {
  readonly project: Project;
  readonly changes: readonly AppliedChange[];
  readonly added: readonly string[];
  readonly removed: readonly string[];
  /** Changes made on top of the request, in words. */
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

  const problems = listProblems(draft.scene).filter((problem) => !known.has(problemKey(problem)));
  if (problems.length > 0) {
    throw new ToolError(
      problems
        .slice(0, 8)
        .map(({ name, message }) => `${name}: ${message}`)
        .join('\n'),
    );
  }
  assertReferences(draft.scene, speakerIds, new Set([...added, ...changes.map((c) => c.name)]));

  const touched = new Set([...added, ...changes.map((change) => change.name)]);
  const notes = extendVenue(draft, (zone) =>
    [...touched].some(
      (name) => name === zone.id || name.replace(/^\w+:/, '').startsWith(`${zone.id}.`),
    ),
  );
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

/** The project with `set` applied, for a calculation that writes nothing. */
export function tryChanges(
  project: Project,
  set: Readonly<Record<string, unknown>> | undefined,
): Project {
  return set && Object.keys(set).length > 0 ? editProject(project, { set }).project : project;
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
    reflectors: keep(scene.reflectors),
  };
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
  const added = [...groups, ...sources, ...subArrays, ...zones, ...mics].map(({ id }) => id);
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
  return added;
}

/** Values outside their limits, wherever they are in the scene. */
function listProblems(scene: ProjectScene): { name: string; message: string }[] {
  const problems = listObjects(scene).flatMap(({ collection, object }) => {
    const result = OBJECT_RULES[collection].safeParse(object);
    return result.success
      ? []
      : result.error.issues.map(({ path, message }) => ({
          name: [object.id, ...path.map(String)].join('.'),
          message,
        }));
  });
  const result = SCENE_RULES.safeParse(scene);
  if (!result.success) {
    for (const { path, message } of result.error.issues) {
      problems.push({ name: ['scene', ...path.map(String)].join('.'), message });
    }
  }
  return problems;
}

function problemKey(problem: { readonly name: string; readonly message: string }): string {
  return `${problem.name}: ${problem.message}`;
}

/** Fails when a source that was added or changed uses a group or a loudspeaker that does not exist. */
function assertReferences(
  scene: ProjectScene,
  speakerIds: ReadonlySet<string>,
  touched: ReadonlySet<string>,
): void {
  if (scene.dspGroups.length === 0) throw new ToolError('A project needs at least one group.');
  const groupIds = new Set(scene.dspGroups.map(({ id }) => id));
  const isTouched = (id: string, field: string): boolean =>
    touched.has(id) || [...touched].some((name) => name.endsWith(`${id}.${field}`));

  for (const source of [...scene.pointSources, ...scene.subArrays]) {
    if (!speakerIds.has(source.speakerId) && isTouched(source.id, 'speakerId')) {
      throw new ToolError(
        `${source.id}: unknown loudspeaker "${source.speakerId}". Known: ${listForMessage(speakerIds)}.`,
      );
    }
    if (!groupIds.has(source.dspGroupId) && isTouched(source.id, 'dspGroupId')) {
      throw new ToolError(
        `${source.id}: unknown group "${source.dspGroupId}". Groups: ${listForMessage(groupIds)}.`,
      );
    }
  }
}

/**
 * Moves the edges of the venue outwards so that they contain the zones selected by `isTouched`: the
 * app leaves the part of a zone outside the venue out of its figures.
 */
function extendVenue(draft: Draft, isTouched: (zone: AudienceSurface) => boolean): string[] {
  const { planBounds: plan, sectionBounds: section } = draft.scene;
  const zones = draft.scene.surfaces.filter((zone) => zone.enabled && isTouched(zone));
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
