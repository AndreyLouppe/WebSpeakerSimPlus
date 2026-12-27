// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * One way to name any value of a project: `<id>.<field>`, with the field names of the project file,
 * plus `scene.<field>`, `colormap.<field>` and `venue.<edge>`. Used to change values, to try them and
 * to sweep them.
 */

import {
  RELATIVE_TOLERANCES_DB,
  resolveRelativeToleranceDb,
  type ColormapConfig,
  type RelativeToleranceDb,
} from '../../src/model/colormap-config.js';
import {
  readGlobalFilter,
  withGlobalFilter,
  type GlobalFilter,
} from '../../src/model/filter-chain.js';
import { readSolo, withSolo } from '../../src/model/group-solo.js';
import { mapLineArrays, readLineArrays, withLineArrays } from '../../src/model/line-arrays.js';
import { ProjectStore } from '../../src/model/project-store.js';
import type {
  DspGroup,
  AudienceSurface,
  LineArrayInstance,
  ProjectScene,
  SectionBounds2D,
} from '../../src/model/project-types.js';
import { resolveSectionPlane, withSectionPlane } from '../../src/model/section-plane.js';
import { DEFAULT_INNER_RADIUS_M, DEFAULT_SWEEP_DEG } from '../../src/model/zone-geometry.js';
import {
  DEFAULT_BROADBAND_PRECISION,
  resolveBroadbandPrecision,
} from '../../src/physics/broadband-tones.js';
import { resolveSummationSettings } from '../../src/physics/summation-mode.js';
import { parseBand } from './bands.js';
import { ToolError, listForMessage } from './errors.js';
import { completeBoxes, completeEqBands } from './objects.js';
import { isRecord } from './project-file.js';
import { chooseSection, nameSectionObject } from './section.js';

/** Lists of the scene whose objects have an ID. */
export const COLLECTIONS = [
  'dspGroups',
  'pointSources',
  'subArrays',
  'lineArrays',
  'surfaces',
  'virtualMics',
  'reflectors',
  'sourceSets',
  'areaSets',
] as const;

/** Name of one of these lists. */
export type CollectionName = (typeof COLLECTIONS)[number];

/** Private copy of a project's scene and view settings, free to change. */
export interface Draft {
  scene: ProjectScene;
  colormap: ColormapConfig;
}

/** One value changed in a draft, under its full name. */
export interface AppliedChange {
  readonly name: string;
  readonly before: unknown;
  readonly after: unknown;
}

/** An object of the scene, with the list it belongs to. */
export interface SceneObject {
  readonly collection: CollectionName;
  readonly object: JsonObject & { readonly id: string };
}

type JsonObject = Record<string, unknown>;
type VenueEdge = 'xMin' | 'xMax' | 'yMin' | 'yMax' | 'zMax';

/** What the first part of a name designates. */
interface Target {
  /** `scene`, `colormap`, `venue`, or the list of an object with an ID. */
  readonly kind: (typeof ROOTS)[number] | CollectionName;
  readonly object: JsonObject;
}

interface Field {
  readonly target: Target;
  readonly keys: readonly string[];
}

/** A possible reading of the first part of a name, with the rest of it. */
interface Candidate {
  readonly target: Target;
  readonly rest: string;
}

const ROOTS = ['scene', 'colormap', 'venue'] as const;

/** What the app understands when a sub array lacks these fields. A width of 0: the spacing counts. */
const SUB_ARRAY_DEFAULTS = { boxesPerColumn: 1, rowPlacement: 'centered', arrayWidthM: 0 } as const;

/** The same for a zone. `trapezoid` is here the name of a zone without a shape. */
const ZONE_DEFAULTS = {
  orientationDeg: 0,
  shape: 'trapezoid',
  straightSide: 'left',
  sweepDeg: DEFAULT_SWEEP_DEG,
  innerRadiusM: DEFAULT_INNER_RADIUS_M,
  breaks: [],
} as const;

/** Absent from a file when off, and `null` here. */
const TOLERANCE = 'colormap.relativeToleranceDb';
/** Tones per 1/3 octave of broadband levels. Absent from a file when 8. */
export const PRECISION_FIELD = 'scene.broadbandPrecision';
/** IDs of the groups that are heard alone. Kept in a file with the switches from before. */
const SOLO_FIELD = 'scene.solo';
/** Fields that say where a free section lies. */
const SECTION_PLACE = ['sliceYM', 'angleDeg', 'throughXM'];

/** Words that cannot be the ID of a new object. */
export const RESERVED_IDS: ReadonlySet<string> = new Set([...ROOTS, 'all-sources', 'all-areas']);

/** Copies the parts of a project that can change. */
export function createDraft(source: Readonly<Draft>): Draft {
  return { scene: structuredClone(source.scene), colormap: structuredClone(source.colormap) };
}

/** Applies `changes` (name to value) to `draft`. The edges of the venue move together, at the end. */
export function applyChanges(
  draft: Draft,
  changes: Readonly<Record<string, unknown>>,
): AppliedChange[] {
  const source = draft.scene;
  // Asked now: the changes also reach the groups of `source`
  const hadSolo = readSolo(source) !== null;
  draft.scene = withOptionalFields(source);
  const colormapBefore = draft.colormap;
  draft.colormap = withToleranceField(colormapBefore);
  const applied: AppliedChange[] = [];
  const edges: Partial<Record<VenueEdge, number>> = {};

  for (const [name, value] of Object.entries(changes)) {
    const { target, keys } = findField(draft, name);
    assign(target, keys, value, (path, before) => {
      const after = readKeys(target.object, path);
      if (target.kind === 'venue') edges[path[0] as VenueEdge] = after as number;
      applied.push({ name: fullName(draft, target, path), before, after: structuredClone(after) });
    });
  }

  const isSet = (...names: string[]): boolean => applied.some(({ name }) => names.includes(name));
  if (isSet('colormap.minSplDb', 'colormap.maxSplDb') && !isSet('colormap.rangeMode')) {
    // As in the app: limits given by hand replace those that follow the levels.
    applied.push(...applyChanges(draft, { 'colormap.rangeMode': 'manual' }));
  }

  for (const { id, arrayWidthM = 0 } of draft.scene.subArrays) {
    // As in the app: a spacing given by hand replaces the width it followed from.
    if (arrayWidthM > 0 && isSet(`${id}.spacingM`) && !isSet(`${id}.arrayWidthM`)) {
      applied.push(...applyChanges(draft, { [`subArrays:${id}.arrayWidthM`]: 0 }));
    }
  }

  draft.scene = withoutUnnamedFields(draft.scene, source, applied, hadSolo);
  draft.colormap = withoutToleranceNull(draft.colormap, colormapBefore, applied);
  draft.scene = withNamedSection(draft.scene, source, applied);
  if (Object.keys(edges).length > 0) draft.scene = withVenueBounds(draft.scene, edges);
  const venue = describeVenue(draft.scene);
  return applied.map((change) =>
    change.name.startsWith('venue.')
      ? { ...change, after: readKeys(venue, [change.name.slice(6)]) }
      : change,
  );
}

/** Full name and present value of the field that `name` designates. */
export function readValue(
  draft: Readonly<Draft>,
  name: string,
): { readonly name: string; readonly value: unknown } {
  const { target, keys } = findField(
    {
      scene: withOptionalFields(draft.scene),
      colormap: withToleranceField(draft.colormap),
    },
    name,
  );
  return { name: fullName(draft, target, keys), value: readKeys(target.object, keys) };
}

/** The colormap with its tolerance, which `null` turns off, so that every form can name it. */
function withToleranceField(colormap: ColormapConfig): ColormapConfig {
  const relativeToleranceDb = resolveRelativeToleranceDb(colormap);
  return { ...colormap, relativeToleranceDb } as ColormapConfig;
}

/** A tolerance that no change named stays as the file has it; off leaves no field. */
function withoutToleranceNull(
  colormap: ColormapConfig,
  before: ColormapConfig,
  applied: readonly AppliedChange[],
): ColormapConfig {
  const { relativeToleranceDb, ...rest } = colormap;
  if (!applied.some(({ name }) => name === TOLERANCE)) {
    return 'relativeToleranceDb' in before
      ? { ...rest, relativeToleranceDb: before.relativeToleranceDb }
      : rest;
  }
  return relativeToleranceDb ? { ...rest, relativeToleranceDb } : rest;
}

/** The scene with the fields that a file can leave out, so that they can be named like the others. */
function withOptionalFields(scene: ProjectScene): ProjectScene {
  const subArrays = scene.subArrays.map((subArray) => ({ ...SUB_ARRAY_DEFAULTS, ...subArray }));
  const surfaces = scene.surfaces.map(
    (zone) => ({ ...ZONE_DEFAULTS, ...zone }) as unknown as AudienceSurface,
  );
  const { xM, yM, angleDeg } = resolveSectionPlane(scene);
  const place = { sliceYM: yM, angleDeg, throughXM: xM, attachedTo: nameSectionObject(scene) };
  // In a draft, the object is named by its ID alone, '' for none
  const sectionBounds = { ...scene.sectionBounds, ...place } as unknown as SectionBounds2D;
  return {
    ...mapLineArrays(scene, withBoxGains),
    subArrays,
    surfaces,
    summation: resolveSummationSettings(scene),
    // In a draft, the default has its number
    broadbandPrecision: resolveBroadbandPrecision(scene) as ProjectScene['broadbandPrecision'],
    sectionBounds,
    dspGroups: scene.dspGroups.map(
      (group) => ({ bypassed: false, ...group }) as unknown as DspGroup,
    ),
    // A copy: a draft is written to, and the defaults are shared
    globalFilter: structuredClone(
      readGlobalFilter(scene),
    ) as unknown as ProjectScene['globalFilter'],
    // In a draft, the groups alone
    solo: (readSolo(scene)?.groupIds ?? []) as unknown as ProjectScene['solo'],
  };
}

/** A line array whose boxes all have a gain, so that it can be named. */
function withBoxGains(array: LineArrayInstance): LineArrayInstance {
  return { ...array, boxes: array.boxes.map((box) => ({ gainDb: 0, ...box })) };
}

/** Line arrays whose boxes have a gain only where `source` has one or where `names` name it. */
function withoutUnnamedGains(
  scene: ProjectScene,
  source: ProjectScene,
  names: ReadonlySet<string>,
): ProjectScene {
  const before = new Map(readLineArrays(source).map((array) => [array.id, array]));
  const isNamed = (field: string): boolean => names.has(field) || names.has(`lineArrays:${field}`);
  // Not by `mapLineArrays`, that repairs: a wrong value must reach the check of the limits
  return withLineArrays(
    scene,
    (scene.lineArrays ?? []).map((array) => {
      if (isNamed(`${array.id}.boxes`)) return array;
      const boxes = array.boxes.map((box, i) => {
        const { gainDb: _default, ...rest } = box;
        const had = before.get(array.id)?.boxes[i];
        const keeps = (had && 'gainDb' in had) || isNamed(`${array.id}.boxes.${i}.gainDb`);
        return keeps ? box : rest;
      });
      return { ...array, boxes };
    }),
  );
}

/**
 * The scene with its section as in `source`, or as `changes` want it: through the object they name, or
 * at the place they give. A new place frees a section that followed an object, from where it was.
 */
function withNamedSection(
  scene: ProjectScene,
  source: ProjectScene,
  changes: readonly AppliedChange[],
): ProjectScene {
  const wanted = scene.sectionBounds as unknown as JsonObject;
  const [placed, attached] = [SECTION_PLACE, ['attachedTo']].map((fields) =>
    fields.some((key) => changes.some(({ name }) => name === `scene.sectionBounds.${key}`)),
  );
  const { angleDeg: _angle, throughXM: _x, attachedTo: _object, ...bounds } = scene.sectionBounds;
  const stored = Object.entries(source.sectionBounds).filter(([key]) =>
    [...SECTION_PLACE, 'attachedTo'].includes(key),
  );
  const unchanged = {
    ...scene,
    sectionBounds: { ...bounds, ...Object.fromEntries(stored) } as SectionBounds2D,
  };
  if (attached && wanted.attachedTo !== '') {
    const through = wanted.attachedTo as string;
    return chooseSection(unchanged, { through, ...(placed && { y: bounds.sliceYM }) });
  }
  if (!attached && !placed) return unchanged;
  const { sliceYM, angleDeg, throughXM } = scene.sectionBounds;
  return withSectionPlane({ ...scene, sectionBounds: bounds }, { sliceYM, angleDeg, throughXM });
}

/**
 * The scene without the optional fields that `source` leaves out and that no change names. A layer
 * count of 1 is not the same as none: stacks of three then follow the height of their box.
 */
function withoutUnnamedFields(
  edited: ProjectScene,
  source: ProjectScene,
  changes: readonly AppliedChange[],
  hadSolo: boolean,
): ProjectScene {
  const names = new Set(changes.map(({ name }) => name));
  const scene = withoutUnnamedGains(edited, source, names);
  const subArrays = scene.subArrays.map((subArray, i) => {
    const entries = Object.entries(subArray).filter(([key, value]) => {
      if (
        !Object.hasOwn(SUB_ARRAY_DEFAULTS, key) ||
        readKeys(source.subArrays[i], [key]) === value
      ) {
        return true;
      }
      const field = `${subArray.id}.${key}`;
      const isNamed = names.has(field) || names.has(`subArrays:${field}`);
      return isNamed && !(key === 'arrayWidthM' && value === 0);
    });
    return Object.fromEntries(entries) as unknown as typeof subArray;
  });
  const surfaces = scene.surfaces.map((zone, i) => {
    const before = source.surfaces[i] as unknown as JsonObject;
    const entries = Object.entries(zone).flatMap(([key, value]): [string, unknown][] => {
      if (!Object.hasOwn(ZONE_DEFAULTS, key)) return [[key, value]];
      const isNamed = [...names].some((name) =>
        [`${zone.id}.${key}`, `surfaces:${zone.id}.${key}`].some(
          (field) => name === field || name.startsWith(`${field}.`),
        ),
      );
      if (!isNamed) return Object.hasOwn(before, key) ? [[key, before[key]]] : [];
      const isDefault =
        (key === 'orientationDeg' && value === 0) ||
        (key === 'shape' && value === 'trapezoid') ||
        (key === 'breaks' && Array.isArray(value) && value.length === 0);
      return isDefault ? [] : [[key, value]];
    });
    return Object.fromEntries(entries) as unknown as typeof zone;
  });
  const dspGroups = scene.dspGroups.map((group, i) => {
    const { bypassed, ...others } = group;
    const isNamed =
      names.has(`${group.id}.bypassed`) || names.has(`dspGroups:${group.id}.bypassed`);
    // A wrong value must reach the check of the limits; only `false` is the default
    const value: unknown = isNamed ? bypassed : source.dspGroups[i].bypassed;
    return value === undefined || value === false
      ? others
      : ({ ...others, bypassed: value } as typeof group);
  });
  const { summation, broadbandPrecision, globalFilter, solo, ...rest } = scene;
  const isGlobalNamed = [...names].some((name) => name.startsWith('scene.globalFilter'));
  const isSummationNamed = [...names].some((name) => name.startsWith('scene.summation'));
  // Not by `withBroadbandPrecision`, that repairs: a wrong value must reach the check of the limits
  const precision = names.has(PRECISION_FIELD)
    ? { broadbandPrecision }
    : pickField(source, 'broadbandPrecision');
  const isDefaultPrecision =
    (precision.broadbandPrecision as unknown) === DEFAULT_BROADBAND_PRECISION;
  const kept = {
    ...rest,
    dspGroups,
    subArrays,
    surfaces,
    ...(isSummationNamed ? { summation } : pickField(source, 'summation')),
    ...(!isDefaultPrecision && precision),
    ...pickField(source, 'globalFilter'),
    ...pickField(source, 'solo'),
  };
  // Not repaired: a wrong value must reach the check of the limits
  const filtered = isGlobalNamed ? withGlobalFilter(kept, globalFilter as GlobalFilter) : kept;
  return names.has(SOLO_FIELD) ? withNamedSolo(filtered, solo, hadSolo) : filtered;
}

/** The scene with the groups of `value` in solo, after the mute switches were set. */
function withNamedSolo(scene: ProjectScene, value: unknown, hadSolo: boolean): ProjectScene {
  const ids = scene.dspGroups.map(({ id }) => id);
  const wanted: unknown[] = Array.isArray(value) ? value : [value];
  const unknown = wanted.filter((id) => typeof id !== 'string' || !ids.includes(id));
  if (unknown.length > 0 || !Array.isArray(value)) {
    throw new ToolError(
      `${SOLO_FIELD}: give a list of group IDs, [] for none. Groups: ${listForMessage(ids)}.`,
    );
  }
  // The switches of before the solo would be lost
  if (hadSolo && !readSolo(scene)) {
    throw new ToolError(
      `${SOLO_FIELD}: the file already has a solo, which a mute switch ends. Set the switches and the solo in two calls.`,
    );
  }
  return withSolo(scene, wanted as string[]);
}

/** `{ [key]: value }` when `scene` has the field, otherwise nothing. */
function pickField<K extends keyof ProjectScene>(
  scene: ProjectScene,
  key: K,
): Partial<Pick<ProjectScene, K>> {
  return Object.hasOwn(scene, key) ? ({ [key]: scene[key] } as Pick<ProjectScene, K>) : {};
}

/** The scene with new edges for the plan and the section, limited as in the app. */
export function withVenueBounds(
  scene: ProjectScene,
  patch: Readonly<Partial<Record<VenueEdge, number>>>,
): ProjectScene {
  const store = new ProjectStore(scene, 1);
  store.setVenueBounds(patch);
  return store.scene;
}

/** All the objects of the scene that have an ID. */
export function listObjects(scene: ProjectScene): SceneObject[] {
  return COLLECTIONS.flatMap((collection) =>
    (scene[collection] ?? []).map((object) => ({
      collection,
      object: object as unknown as SceneObject['object'],
    })),
  );
}

/** Objects whose ID is `name`, or `<list>:<id>` when an ID is used in several lists. */
export function findObjects(scene: ProjectScene, name: string): SceneObject[] {
  const { list, path } = splitList(name);
  return listObjects(scene).filter(
    ({ collection, object }) => object.id === path && (!list || list === collection),
  );
}

function findField(draft: Readonly<Draft>, name: string): Field {
  const candidates = findTargets(draft, name);
  // An ID can hold dots and begin like another name: the longest ID that has the field wins.
  const matches =
    candidates.map((sameId) => matchFields(sameId)).find((fields) => fields.length > 0) ?? [];

  if (matches.length === 1) {
    const [{ target, keys }] = matches;
    if (keys.at(-1) === 'id') throw new ToolError(`${name}: an ID cannot be changed.`);
    if (isInsideList(target, keys)) {
      throw new ToolError(
        `${name}: name an object by its ID, as in "tops.position.z"; add and remove objects with "add" and "remove".`,
      );
    }
    return matches[0];
  }
  if (matches.length > 1) {
    const names = matches.map((match) => fullName(draft, match.target, match.keys));
    throw new ToolError(`"${name}" can mean several values: ${listForMessage(names)}.`);
  }
  const [[{ target }]] = candidates;
  const known = listKeys(target.object)
    .filter((path) => path.at(-1) !== 'id' && !isInsideList(target, path))
    .filter((path) => !isRecord(readKeys(target.object, path)))
    .map((path) => path.join('.'));
  throw new ToolError(`"${name}": no such field. Fields: ${listForMessage(known)}.`);
}

/** Fields that `candidates` have under the rest of the name: written in full, otherwise shortened. */
function matchFields(candidates: readonly Candidate[]): Field[] {
  const split = candidates.map(({ target, rest }) => ({
    target,
    keys: rest === '' ? [] : rest.split('.'),
  }));
  const exact = split.filter(({ target, keys }) => hasKeys(target.object, keys));
  if (exact.length > 0) return exact;
  return split.flatMap(({ target, keys }) =>
    listKeys(target.object)
      .filter((path) => isShortenedForm(keys, path) && !isInsideList(target, path))
      .map((path) => ({ target, keys: path })),
  );
}

/** What `name` can begin with: one list per ID, the longest ID first. */
function findTargets(draft: Readonly<Draft>, name: string): Candidate[][] {
  const { list, path } = splitList(name);
  const root = list ? undefined : ROOTS.find((r) => path === r || path.startsWith(`${r}.`));
  if (root) {
    const object = root === 'venue' ? describeVenue(draft.scene) : draft[root];
    const target = { kind: root, object: object as unknown as JsonObject };
    return [[{ target, rest: path.slice(root.length + 1) }]];
  }

  const objects = listObjects(draft.scene).filter((o) => !list || o.collection === list);
  const owners = objects.filter(({ object: { id } }) => path === id || path.startsWith(`${id}.`));
  if (owners.length === 0) {
    throw new ToolError(
      `"${name}" does not start with an ID of the project. ` +
        `IDs: ${listForMessage(objects.map(({ object }) => object.id))}. ` +
        `Other starts: ${ROOTS.join(', ')}.`,
    );
  }
  const lengths = [...new Set(owners.map(({ object }) => object.id.length))];
  return lengths
    .sort((a, b) => b - a)
    .map((length) =>
      owners
        .filter(({ object }) => object.id.length === length)
        .map(({ collection, object }) => ({
          target: { kind: collection, object },
          rest: path.slice(length + 1),
        })),
    );
}

/** Splits `dspGroups:main.name` into its list and the rest. */
function splitList(name: string): { list: CollectionName | undefined; path: string } {
  const colon = name.indexOf(':');
  const list = COLLECTIONS.find((collection) => collection === name.slice(0, colon));
  return { list, path: list ? name.slice(colon + 1) : name };
}

/** Name that designates this field and no other: the list comes first only when an ID is used twice. */
function fullName(draft: Readonly<Draft>, target: Target, keys: readonly string[]): string {
  const { kind, object } = target;
  if (kind === 'scene' || kind === 'colormap' || kind === 'venue') return [kind, ...keys].join('.');
  const id = String(object.id);
  const twins = findObjects(draft.scene, id).filter((twin) => hasKeys(twin.object, keys));
  return [twins.length > 1 ? `${kind}:${id}` : id, ...keys].join('.');
}

/** True for a path that goes through one of the lists of the scene, whose objects are named by ID. */
function isInsideList(target: Target, keys: readonly string[]): boolean {
  return target.kind === 'scene' && COLLECTIONS.some((collection) => collection === keys[0]);
}

/** True when `typed` keeps the last name of `full` and leaves out only names before it. */
function isShortenedForm(typed: readonly string[], full: readonly string[]): boolean {
  if (typed.length === 0 || typed.at(-1) !== full.at(-1)) return false;
  let next = 0;
  for (const key of full) if (key === typed[next]) next++;
  return next === typed.length;
}

/** Paths of all the values below `object`, containers included. */
function listKeys(object: unknown, prefix: readonly string[] = []): string[][] {
  if (typeof object !== 'object' || object === null) return [];
  return Object.entries(object).flatMap(([key, value]) => [
    [...prefix, key],
    ...listKeys(value, [...prefix, key]),
  ]);
}

function hasKeys(object: unknown, keys: readonly string[]): boolean {
  let current = object;
  for (const key of keys) {
    if (typeof current !== 'object' || current === null || !Object.hasOwn(current, key)) {
      return false;
    }
    current = (current as JsonObject)[key];
  }
  return true;
}

function readKeys(object: unknown, keys: readonly string[]): unknown {
  return keys.reduce<unknown>((current, key) => (current as JsonObject)[key], object);
}

/** Writes `value` at `keys`. Objects are merged field by field; lists and single values are replaced. */
function assign(
  target: Target,
  keys: readonly string[],
  value: unknown,
  onChange: (keys: readonly string[], before: unknown) => void,
): void {
  const label = [
    target.kind === 'scene' ? 'scene' : String(target.object.id ?? target.kind),
    ...keys,
  ];
  const name = label.join('.');
  const current = readKeys(target.object, keys);

  if (name === TOLERANCE) {
    if (value !== null && !RELATIVE_TOLERANCES_DB.includes(value as RelativeToleranceDb)) {
      throw new ToolError(
        `${TOLERANCE} must be ${RELATIVE_TOLERANCES_DB.join(', ')} or null (off), not ${JSON.stringify(value)?.slice(0, 60)}.`,
      );
    }
    replace(value);
    return;
  }
  if (name === 'scene.bandSelection') {
    const selection = isRecord(value) ? value : parseBand(asBandName(value), 'third').selection;
    replace(selection);
    return;
  }
  if (isRecord(current)) {
    if (!isRecord(value)) throw typeError(name, current, value);
    for (const [key, inner] of Object.entries(value)) {
      if (key === 'id') throw new ToolError(`${name}.id: an ID cannot be changed.`);
      if (!Object.hasOwn(current, key)) {
        const known = Object.keys(current).filter((k) => k !== 'id');
        throw new ToolError(`${name}.${key}: no such field. Fields: ${listForMessage(known)}.`);
      }
      assign(target, [...keys, key], inner, onChange);
    }
    return;
  }
  const isSameType = Array.isArray(current)
    ? Array.isArray(value)
    : typeof current === typeof value;
  if (!isSameType || value === null || (typeof value === 'number' && !Number.isFinite(value))) {
    throw typeError(name, current, value);
  }
  if (keys.at(-1) === 'eqBands') replace(completeEqBands(value as unknown[]));
  else if (keys.at(-1) === 'boxes') replace(completeBoxes(value as unknown[]));
  else replace(value);

  function replace(next: unknown): void {
    const before = structuredClone(current);
    const parent = readKeys(target.object, keys.slice(0, -1)) as JsonObject;
    parent[keys[keys.length - 1]] = structuredClone(next);
    onChange(keys, before);
  }
}

function asBandName(value: unknown): string | number {
  if (typeof value === 'string' || typeof value === 'number') return value;
  throw new ToolError('scene.bandSelection must be a band, for example "A", 63 or "40-100".');
}

function typeError(name: string, current: unknown, value: unknown): ToolError {
  const expected = Array.isArray(current)
    ? 'a list'
    : isRecord(current)
      ? `an object with ${Object.keys(current)
          .filter((key) => key !== 'id')
          .join(', ')}`
      : `a ${typeof current}`;
  const received = JSON.stringify(value)?.slice(0, 60) ?? 'nothing';
  return new ToolError(`${name} must be ${expected}, not ${received}.`);
}

function describeVenue(scene: ProjectScene): JsonObject {
  return { ...scene.planBounds, zMax: scene.sectionBounds.zMax };
}
