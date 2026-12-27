// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Changes to a project, checked as a whole: either everything is right, or nothing changes. */

import { isDeepStrictEqual } from 'node:util';
import type { SpeakerDefinition } from '../../src/library/speaker-schema.js';
import { readSolo, settleSolo } from '../../src/model/group-solo.js';
import { readLineArrays, withLineArrays } from '../../src/model/line-arrays.js';
import {
  activateMembers,
  describeActive,
  listMemberIds,
  listSources,
  listSpeakerIds,
  newSetId,
  type SetKind,
} from '../../src/model/object-sets.js';
import type { AudienceSurface, ProjectScene } from '../../src/model/project-types.js';
import { releaseLostSection } from '../../src/model/section-plane.js';
import { areaOf, boundsOf, isArcZone, resolveZoneShape } from '../../src/model/zone-geometry.js';
import { nameZoneShape } from '../../src/model/zone-text.js';
import { resolvePlanPointSurface } from '../../src/physics/coverage-stats.js';
import { ToolError, listForMessage } from './errors.js';
import { short } from './format.js';
import {
  RESERVED_IDS,
  applyChanges,
  createDraft,
  findObjects,
  listObjects,
  withVenueBounds,
  type AppliedChange,
  type Draft,
  PRECISION_FIELD,
} from './naming.js';
import {
  OBJECT_RULES,
  SCENE_RULES,
  completeGroup,
  completeLineArray,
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
  const opened = draft.scene;
  const removed = request.remove ?? [];
  const speakers = request.speakers ?? [];

  const removedSpeakerIds = removeObjects(draft, project, removed);
  const speakerIds = new Set([...project.speakers.keys(), ...speakers.map((s) => s.id)]);
  for (const id of removedSpeakerIds) speakerIds.delete(id);
  const added = [...speakers.map((s) => s.id), ...addObjects(draft, request.add ?? {})];
  const settled = settleSolo(opened, draft.scene);
  draft.scene = settled;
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
  draft.scene = settleSolo(settled, draft.scene);
  assertReferences(project.scene, draft.scene, speakerIds);
  assertSets(project.scene, draft.scene);
  const replaced = speakers.filter(({ id }) => project.storedSpeakerIds.has(id));
  const notes = [
    ...replaced.map(({ id }) => `The loudspeaker ${id} of the file was replaced.`),
    ...activated,
    ...describeFreedSection(project.scene, draft.scene),
    ...describeSoloEnd(project.scene, draft.scene),
    ...extendVenue(draft, project.scene.surfaces),
    ...describeZoneValues(project.scene, draft.scene, changes, request.add?.zones ?? []),
  ];
  return {
    project: changeProject(project, {
      scene: draft.scene,
      colormap: draft.colormap,
      addedSpeakers: speakers,
      removedSpeakerIds,
      isPrecisionChosen: changes.some(({ name }) => name === PRECISION_FIELD),
    }),
    changes,
    added,
    removed,
    notes,
  };
}

/** Which of the values named for a zone do nothing for its shape, and what a change of shape has made of it. */
function describeZoneValues(
  before: ProjectScene,
  after: ProjectScene,
  changes: readonly AppliedChange[],
  added: readonly object[],
): string[] {
  return after.surfaces.flatMap((zone) => {
    const shape = resolveZoneShape(zone);
    const name = nameZoneShape(shape).toLowerCase();
    const kind = shape.kind === 'trapezoid' ? 'a trapezoid' : `a ${name}`;
    const prefixes = [`${zone.id}.`, `surfaces:${zone.id}.`];
    const named = [
      ...changes.flatMap(({ name: field }) =>
        prefixes.filter((p) => field.startsWith(p)).map((p) => field.slice(p.length)),
      ),
      ...added.filter((input) => (input as AudienceSurface).id === zone.id).flatMap(Object.keys),
    ];
    const isUseless = (field: string): boolean =>
      (field === 'sweepDeg' && !isArcZone(shape)) ||
      (field === 'innerRadiusM' && shape.kind !== 'ring') ||
      (field === 'straightSide' && shape.kind !== 'right-trapezoid') ||
      ((field === 'widthStart' || field === 'widthEnd') && isArcZone(shape));
    const notes = [...new Set(named.filter(isUseless))].map(
      (field) => `${zone.id}.${field} does nothing for ${kind}.`,
    );
    const old = before.surfaces.find(({ id }) => id === zone.id);
    if (!old || resolveZoneShape(old).kind === shape.kind) return notes;
    const measures = isArcZone(shape)
      ? `${short(shape.sweepDeg)}° wide, ` +
        (shape.kind === 'ring' ? `inner radius ${short(shape.innerRadiusM)} m` : 'from a corner')
      : `front width ${short(shape.widthStart)} m, back width ${short(shape.widthEnd)} m`;
    return [
      ...notes,
      `${zone.id} is now ${kind}: ${measures}, ${short(shape.depthM)} m deep, ` +
        `${short(areaOf(zone), 0)} m² (before ${short(areaOf(old), 0)} m²).`,
    ];
  });
}

function describeFreedSection(before: ProjectScene, after: ProjectScene): string[] {
  const object = nameSectionObject(before);
  if (object === '' || nameSectionObject(after) !== '') return [];
  return [`The section no longer follows ${object}: it lies ${describeSection(after)}.`];
}

function describeSoloEnd(before: ProjectScene, after: ProjectScene): string[] {
  if (!readSolo(before) || readSolo(after)) return [];
  const muted = after.dspGroups.filter(({ dsp }) => dsp.muted).map(({ id }) => id);
  return [`The solo has ended. Muted groups: ${muted.join(', ') || 'none'}.`];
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
  draft.scene = withLineArrays(draft.scene, keep(readLineArrays(scene)));
  draft.scene = releaseLostSection(scene, draft.scene);
  for (const field of Object.values(SET_FIELDS)) {
    const kept = keep(scene[field] ?? []);
    if (kept.length > 0) draft.scene = { ...draft.scene, [field]: kept };
    else delete (draft.scene as { sourceSets?: unknown; areaSets?: unknown })[field];
  }
  const sources = listSources(draft.scene);
  for (const group of scene.dspGroups) {
    const users = sources.filter((source) => source.dspGroupId === group.id).map((s) => s.id);
    if (doomed.has(group) && users.length > 0) {
      throw new ToolError(
        `Cannot remove the group "${group.id}": used by ${listForMessage(users)}. Remove them too, or give them another dspGroupId first.`,
      );
    }
  }
  for (const id of storedSpeakers) {
    const users = sources.filter((source) => listSpeakerIds(source).includes(id)).map((s) => s.id);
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
  const { groups = [], sources = [], subArrays = [], lineArrays = [], zones = [], mics = [] } = add;
  const { sourceSets = [], areaSets = [] } = add;
  const named = [...sourceSets, ...areaSets].flatMap(({ id }) =>
    id === undefined ? [] : [{ id }],
  );
  const added = [
    ...[...groups, ...sources, ...subArrays, ...lineArrays, ...zones, ...mics, ...named],
  ].map(({ id }) => id);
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
  const withLines = withLineArrays(withZones, [
    ...readLineArrays(scene),
    ...lineArrays.map((s) => completeLineArray(s, groupOf(s))),
  ]);
  draft.scene = {
    ...withLines,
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
        const wanted = kind === 'source' ? 'loudspeaker, sub array or line array' : 'audience zone';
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
  for (const list of ['pointSources', 'subArrays', 'lineArrays'] as const) {
    const previous = new Map((before[list] ?? []).map((source) => [source.id, source]));
    for (const source of after[list] ?? []) {
      const { id, dspGroupId } = source;
      const old = previous.get(id);
      const oldSpeakerIds = old ? listSpeakerIds(old) : [];
      const speakerId = listSpeakerIds(source).find(
        (wanted) => !speakerIds.has(wanted) && !oldSpeakerIds.includes(wanted),
      );
      if (speakerId !== undefined) {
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
  const boxes = zones.map((zone) => ({ ...boundsOf(zone), earHeightM: zone.earHeightM }));
  // A turned corner has a long tail of decimals: to the next centimeter outwards
  const outwards = (value: number, round: (cm: number) => number): number => {
    const cm = value * 100;
    return Math.abs(cm - Math.round(cm)) < 1e-6 ? value : round(cm) / 100;
  };
  const edges = {
    xMin: Math.min(plan.xMin, ...boxes.map((box) => outwards(box.xMin, Math.floor))),
    xMax: Math.max(plan.xMax, ...boxes.map((box) => outwards(box.xMax, Math.ceil))),
    yMin: Math.min(plan.yMin, ...boxes.map((box) => outwards(box.yMin, Math.floor))),
    yMax: Math.max(plan.yMax, ...boxes.map((box) => outwards(box.yMax, Math.ceil))),
    zMax: Math.max(section.zMax, ...boxes.map((box) => box.zMax + box.earHeightM)),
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
