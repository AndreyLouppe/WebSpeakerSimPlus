// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Edits applied to several selected objects at once: move, turn, flip, spread, remove, copy and paste
 * (`src/model/group-edit.ts`). Every function is pure and leaves the given scene as it is.
 */

import { formatMirroredSourceLabel } from '../physics/radiator-expander.js';
import { DEG_TO_RAD, type Vec3 } from '../physics/transform3d.js';
import { readLineArrays, withLineArrays } from './line-arrays.js';
import type {
  AudienceSurface,
  LineArrayInstance,
  PointSourceInstance,
  ProjectScene,
  SubArrayInstance,
  SubArrayRowPlacement,
  VirtualMicInstance,
} from './project-types.js';
import {
  flipZone,
  isSameZonePlace,
  moveZone,
  resolveZoneShape,
  turnZone,
} from './zone-geometry.js';

/** One selected object. */
export interface SceneObjectRef {
  readonly kind: 'point-source' | 'sub-array' | 'line-array' | 'surface' | 'virtual-mic';
  readonly id: string;
}

type Refs = readonly SceneObjectRef[];
type Lists = 'pointSources' | 'subArrays' | 'surfaces' | 'virtualMics';
/** The copied objects, as they were when copied. As in a scene, line arrays are absent when there is none. */
export type CopiedObjects = Pick<ProjectScene, Lists | 'lineArrays'>;

/** Every list, in the order in which its copies are named and selected. */
type SceneLists = Required<CopiedObjects>;

/** A scene with copies added, and which objects they are. */
export interface CopyResult {
  readonly scene: ProjectScene;
  /** Point sources, sub arrays, line arrays, zones, then microphones, in the order of the scene. */
  readonly created: Refs;
}

/** A change for each kind of object; a kind without one stays as it is. */
interface ObjectEdits {
  readonly source?: (source: PointSourceInstance) => PointSourceInstance;
  readonly array?: (array: SubArrayInstance) => SubArrayInstance;
  readonly lineArray?: (array: LineArrayInstance) => LineArrayInstance;
  readonly surface?: (surface: AudienceSurface) => AudienceSurface;
  readonly mic?: (mic: VirtualMicInstance) => VirtualMicInstance;
}

/** 1 nm, and as much in degrees: below this, a change is only rounding. */
const SAME_TOLERANCE = 1e-9;
/** The lowest height that the fields of the inspector accept. */
const MIN_HEIGHT_M = 0.05;
const DUPLICATE_OFFSET: Vec3 = { x: 1, y: 0, z: 0 };
/** As near to the centre line as a pair without a twin: its mirror image would be itself. */
const CENTRE_LINE_M = 0.001;
/** Objects closer than this are at the same place. */
const SAME_PLACE_M = 0.001;

/** Null without a source, an array or a microphone. */
export function selectionCentre(scene: ProjectScene, refs: Refs): Pick<Vec3, 'x' | 'y'> | null {
  const places = placedPoints(copyObjects(scene, refs));
  if (places.length === 0) return null;
  const x = places.reduce((sum, p) => sum + p.x, 0) / places.length;
  const y = places.reduce((sum, p) => sum + p.y, 0) / places.length;
  return { x, y };
}

/** The point of a turn or a flip: for zones alone, the middle of their front points. */
export function turningCentre(scene: ProjectScene, refs: Refs): Pick<Vec3, 'x' | 'y'> | null {
  const centre = selectionCentre(scene, refs);
  const zones = copyObjects(scene, refs).surfaces;
  if (centre !== null || zones.length === 0) return centre;
  const fronts = zones.map((zone) => resolveZoneShape(zone).front);
  return {
    x: fronts.reduce((sum, { x }) => sum + x, 0) / fronts.length,
    y: fronts.reduce((sum, { y }) => sum + y, 0) / fronts.length,
  };
}

/** Moves all by one distance; a move down stops for all at the lowest height. */
export function moveObjects(scene: ProjectScene, refs: Refs, delta: Vec3): ProjectScene {
  if (!isFiniteVec3(delta)) return scene;
  const stopped = { ...delta, z: limitDrop(copyObjects(scene, refs), delta.z) };
  return shiftObjects(scene, refs, stopped);
}

/** Like `moveObjects` without the lowest height: a box on the ground can be lower than that. */
export function shiftObjects(scene: ProjectScene, refs: Refs, delta: Vec3): ProjectScene {
  return isFiniteVec3(delta) ? editObjects(scene, refs, translation(delta)) : scene;
}

/** Gives sources and arrays one direction in plan; tilt and roll stay. */
export function aimObjects(scene: ProjectScene, refs: Refs, azimuthDeg: number): ProjectScene {
  if (!Number.isFinite(azimuthDeg)) return scene;
  const aimed = wrapDeg(azimuthDeg);
  return editObjects(scene, refs, {
    source: (s) => ({ ...s, orientation: { ...s.orientation, azimuthDeg: aimed } }),
    array: (a) => ({ ...a, azimuthDeg: aimed }),
    lineArray: (a) => ({ ...a, azimuthDeg: aimed }),
  });
}

/** Positive is counter-clockwise. Azimuths end between −180 (excluded) and 180. */
export function rotateObjects(scene: ProjectScene, refs: Refs, angleDeg: number): ProjectScene {
  const centre = turningCentre(scene, refs);
  if (centre === null || !Number.isFinite(angleDeg)) return scene;
  const cos = Math.cos(angleDeg * DEG_TO_RAD);
  const sin = Math.sin(angleDeg * DEG_TO_RAD);
  const turn = (p: Vec3): Vec3 => {
    const dx = p.x - centre.x;
    const dy = p.y - centre.y;
    return {
      x: unsignedZero(centre.x + dx * cos - dy * sin),
      y: unsignedZero(centre.y + dx * sin + dy * cos),
      z: p.z,
    };
  };
  return editObjects(scene, refs, {
    source: (s) => ({
      ...s,
      position: turn(s.position),
      orientation: {
        ...s.orientation,
        azimuthDeg: wrapDeg(s.orientation.azimuthDeg + angleDeg),
      },
    }),
    array: (a) => ({ ...a, origin: turn(a.origin), azimuthDeg: wrapDeg(a.azimuthDeg + angleDeg) }),
    lineArray: (a) => ({
      ...a,
      position: turn(a.position),
      azimuthDeg: wrapDeg(a.azimuthDeg + angleDeg),
    }),
    surface: (s) => turnZone(s, angleDeg, turn({ ...resolveZoneShape(s).front, z: 0 })),
    mic: (m) => ({ ...m, position: turn(m.position) }),
  });
}

/** `planeY`: by default through the centre. */
export function flipObjects(scene: ProjectScene, refs: Refs, planeY?: number): ProjectScene {
  const plane = planeY ?? turningCentre(scene, refs)?.y;
  if (plane === undefined || !Number.isFinite(plane)) return scene;
  const across = (y: number): number => unsignedZero(2 * plane - y);
  const mirror = (p: Vec3): Vec3 => ({ ...p, y: across(p.y) });
  // Of a left/right pair only the primary box changes; the twin follows from it
  return editObjects(scene, refs, {
    source: (s) => ({
      ...s,
      position: mirror(s.position),
      orientation: {
        ...s.orientation,
        azimuthDeg: wrapDeg(-s.orientation.azimuthDeg),
        rollDeg: wrapDeg(-s.orientation.rollDeg),
      },
    }),
    array: (a) => flipArray(a, mirror),
    lineArray: (a) => ({
      ...a,
      position: mirror(a.position),
      azimuthDeg: wrapDeg(-a.azimuthDeg),
    }),
    surface: (s) => flipZone(s, plane),
    mic: (m) => ({ ...m, position: mirror(m.position) }),
  });
}

/**
 * Sources, arrays and microphones at three places or more: the first and the last one along the
 * longer axis stay, the others go on the line between them at equal distances. What stands at the
 * same place in plan, such as a pile, stays together.
 */
export function spreadObjects(scene: ProjectScene, refs: Refs): ProjectScene {
  const selected = copyObjects(scene, refs);
  const items = [
    ...selected.pointSources.map((s) => ({ key: `point-source:${s.id}`, at: s.position })),
    ...selected.subArrays.map((a) => ({ key: `sub-array:${a.id}`, at: a.origin })),
    ...readLineArrays(selected).map((a) => ({ key: `line-array:${a.id}`, at: a.position })),
    ...selected.virtualMics.map((m) => ({ key: `virtual-mic:${m.id}`, at: m.position })),
  ];
  if (items.length < 3) return scene;
  const extent = (axis: 'x' | 'y'): number => {
    const values = items.map((item) => item.at[axis]);
    return Math.max(...values) - Math.min(...values);
  };
  const axis = extent('y') > extent('x') ? 'y' : 'x';
  // The sort is stable, so objects level with each other keep their order
  const ordered = [...items].sort((a, b) => a.at[axis] - b.at[axis]);
  const piles: (typeof items)[] = [];
  for (const item of ordered) {
    const pile = piles.find(
      ([{ at }]) => Math.hypot(at.x - item.at.x, at.y - item.at.y) <= SAME_PLACE_M,
    );
    if (pile) pile.push(item);
    else piles.push([item]);
  }
  if (piles.length < 3) return scene;
  const from = piles[0][0].at;
  const to = piles[piles.length - 1][0].at;
  const places = new Map(
    piles.flatMap((pile, i) => {
      const share = i / (piles.length - 1);
      const x = unsignedZero(from.x + (to.x - from.x) * share);
      const y = unsignedZero(from.y + (to.y - from.y) * share);
      return pile.map((item) => [item.key, { x, y }] as const);
    }),
  );
  return editObjects(scene, refs, {
    source: (s) => ({ ...s, position: { ...s.position, ...places.get(`point-source:${s.id}`) } }),
    array: (a) => ({ ...a, origin: { ...a.origin, ...places.get(`sub-array:${a.id}`) } }),
    lineArray: (a) => ({ ...a, position: { ...a.position, ...places.get(`line-array:${a.id}`) } }),
    mic: (m) => ({ ...m, position: { ...m.position, ...places.get(`virtual-mic:${m.id}`) } }),
  });
}

/**
 * Adds a mirror image about Y = 0 of everything off the centre line. A left/right pair becomes
 * two sources or two line arrays: the copy takes the place of the twin, so the sound stays as it was.
 */
export function copyToOtherSide(scene: ProjectScene, refs: Refs): CopyResult {
  const selected = copyObjects(scene, refs);
  const off = (y: number): boolean => Math.abs(y) > CENTRE_LINE_M;
  // A second copy at the same place would only double the sound
  const isFree = ({ x, y, z }: Vec3, taken: readonly Vec3[]): boolean =>
    off(y) && !taken.some((p) => Math.hypot(p.x - x, p.y + y, p.z - z) <= SAME_PLACE_M);
  const sourcePlaces = scene.pointSources.map((s) => s.position);
  const arrayPlaces = scene.subArrays.map((a) => a.origin);
  const linePlaces = readLineArrays(scene).map((a) => a.position);
  const micPlaces = scene.virtualMics.map((m) => m.position);
  const sideways: CopiedObjects = {
    pointSources: selected.pointSources.filter((s) => isFree(s.position, sourcePlaces)),
    subArrays: selected.subArrays.filter((a) => isFree(a.origin, arrayPlaces)),
    lineArrays: readLineArrays(selected).filter((a) => isFree(a.position, linePlaces)),
    surfaces: selected.surfaces.filter((s) => {
      const image = flipZone(s, 0);
      return !scene.surfaces.some((zone) => isSameZonePlace(zone, image, SAME_PLACE_M));
    }),
    virtualMics: selected.virtualMics.filter((m) => isFree(m.position, micPlaces)),
  };
  const mirrored = flipObjects({ ...scene, ...sideways }, refs, 0);
  const renamed = <T extends { readonly name: string }>(item: T): T => ({
    ...item,
    name: formatMirroredSourceLabel(item.name),
  });
  const copied = pasteObjects(
    scene,
    {
      pointSources: mirrored.pointSources.map((s) => ({ ...renamed(s), mirrorLeftRight: false })),
      subArrays: mirrored.subArrays.map(renamed),
      lineArrays: readLineArrays(mirrored).map((a) => ({ ...renamed(a), mirrorLeftRight: false })),
      surfaces: mirrored.surfaces.map(renamed),
      virtualMics: mirrored.virtualMics.map(renamed),
    },
    { x: 0, y: 0, z: 0 },
  );
  const pairs: Refs = [
    ...sideways.pointSources.map(({ id }) => ({ kind: 'point-source' as const, id })),
    ...readLineArrays(sideways).map(({ id }) => ({ kind: 'line-array' as const, id })),
  ];
  const unpaired = editObjects(copied.scene, pairs, {
    source: (s) => ({ ...s, mirrorLeftRight: false }),
    lineArray: (a) => ({ ...a, mirrorLeftRight: false }),
  });
  return { scene: unpaired, created: copied.created };
}

/** Takes the objects out of the scene; DSP groups stay. */
export function removeObjects(scene: ProjectScene, refs: Refs): ProjectScene {
  const keep = <T extends { readonly id: string }>(
    items: readonly T[],
    kind: SceneObjectRef['kind'],
  ): readonly T[] => {
    const ids = idsOfKind(refs, kind);
    const kept = items.filter((item) => !ids.has(item.id));
    return kept.length === items.length ? items : kept;
  };
  const lineArrays = readLineArrays(scene);
  return withLists(
    scene,
    {
      pointSources: keep(scene.pointSources, 'point-source'),
      subArrays: keep(scene.subArrays, 'sub-array'),
      lineArrays: keep(lineArrays, 'line-array'),
      surfaces: keep(scene.surfaces, 'surface'),
      virtualMics: keep(scene.virtualMics, 'virtual-mic'),
    },
    lineArrays,
  );
}

/** Collects the objects to paste later. */
export function copyObjects(scene: ProjectScene, refs: Refs): CopiedObjects {
  const pick = <T extends { readonly id: string }>(
    items: readonly T[],
    kind: SceneObjectRef['kind'],
  ): readonly T[] => {
    const ids = idsOfKind(refs, kind);
    return items.filter((item) => ids.has(item.id));
  };
  const lineArrays = pick(readLineArrays(scene), 'line-array');
  return {
    pointSources: pick(scene.pointSources, 'point-source'),
    subArrays: pick(scene.subArrays, 'sub-array'),
    ...(lineArrays.length > 0 && { lineArrays }),
    surfaces: pick(scene.surfaces, 'surface'),
    virtualMics: pick(scene.virtualMics, 'virtual-mic'),
  };
}

/** Adds copies, `delta` away from the originals, under free names and IDs. */
export function pasteObjects(scene: ProjectScene, copied: CopiedObjects, delta: Vec3): CopyResult {
  if (!isFiniteVec3(delta)) return { scene, created: [] };
  const all = [
    ...scene.dspGroups,
    ...scene.pointSources,
    ...scene.subArrays,
    ...readLineArrays(scene),
    ...scene.surfaces,
    ...scene.virtualMics,
  ];
  const names = new Set(all.map((item) => item.name));
  const ids = new Set(all.map((item) => item.id));
  const created: SceneObjectRef[] = [];
  const move = translation(delta);

  const append = <T extends { readonly id: string; readonly name: string }>(
    items: readonly T[],
    added: readonly T[],
    kind: SceneObjectRef['kind'],
    place: (item: T) => T,
  ): readonly T[] => {
    if (added.length === 0) return items;
    const copies = added.map((item) => {
      const id = takeFree(ids, item.id, /-\d+$/, (base, n) => `${base}-${n}`);
      const name = takeFree(names, item.name, / \(\d+\)$/, (base, n) => `${base} (${n})`);
      created.push({ kind, id });
      return { ...place(item), id, name };
    });
    return [...items, ...copies];
  };

  const lineArrays = readLineArrays(scene);
  const lists: SceneLists = {
    pointSources: append(scene.pointSources, copied.pointSources, 'point-source', (s) => ({
      ...move.source(s),
      dspGroupId: keptGroupId(scene, s.dspGroupId, false),
    })),
    subArrays: append(scene.subArrays, copied.subArrays, 'sub-array', (a) => ({
      ...move.array(a),
      dspGroupId: keptGroupId(scene, a.dspGroupId, true),
    })),
    lineArrays: append(lineArrays, readLineArrays(copied), 'line-array', (a) => ({
      ...move.lineArray(a),
      dspGroupId: keptGroupId(scene, a.dspGroupId, false),
    })),
    surfaces: append(scene.surfaces, copied.surfaces, 'surface', move.surface),
    virtualMics: append(scene.virtualMics, copied.virtualMics, 'virtual-mic', move.mic),
  };
  return { scene: withLists(scene, lists, lineArrays), created };
}

/** `delta` is (1, 0, 0) by default. */
export function duplicateObjects(
  scene: ProjectScene,
  refs: Refs,
  delta: Vec3 = DUPLICATE_OFFSET,
): CopyResult {
  return pasteObjects(scene, copyObjects(scene, refs), delta);
}

function translation(delta: Vec3): Required<ObjectEdits> {
  const shift = (p: Vec3): Vec3 => ({
    x: unsignedZero(p.x + delta.x),
    y: unsignedZero(p.y + delta.y),
    z: unsignedZero(p.z + delta.z),
  });
  return {
    source: (s) => ({ ...s, position: shift(s.position) }),
    array: (a) => ({ ...a, origin: shift(a.origin) }),
    lineArray: (a) => ({ ...a, position: shift(a.position) }),
    surface: (s) => moveZone(s, delta),
    mic: (m) => ({ ...m, position: shift(m.position) }),
  };
}

/** Lowest height of the reference point of a line array: that of a stack is its lowest edge, on the ground. */
export function lowestLineArrayZ({ setup }: Pick<LineArrayInstance, 'setup'>): number {
  return setup === 'stacked' ? 0 : MIN_HEIGHT_M;
}

/** A move down stops for all when the lowest placed object reaches the limit. */
function limitDrop(selected: CopiedObjects, dz: number): number {
  if (dz >= 0) return dz;
  const { lineArrays: _lines, ...others } = selected;
  const room = Math.min(
    ...placedPoints(others).map((p) => p.z - MIN_HEIGHT_M),
    ...readLineArrays(selected).map((a) => a.position.z - lowestLineArrayZ(a)),
  );
  // An object already below the limit does not go up
  return unsignedZero(Math.max(dz, Math.min(0, -room)));
}

/** Reference points of sources, arrays and microphones; zones have none. */
function placedPoints(objects: CopiedObjects): Vec3[] {
  return [
    ...objects.pointSources.map((s) => s.position),
    ...objects.subArrays.map((a) => a.origin),
    ...readLineArrays(objects).map((a) => a.position),
    ...objects.virtualMics.map((m) => m.position),
  ];
}

/**
 * The single box of an odd, centred cardioid row has no field for its side, so it stays at the
 * left end. End-fire ignores the row, which therefore stays as written.
 */
function flipArray(array: SubArrayInstance, mirror: (p: Vec3) => Vec3): SubArrayInstance {
  const flipped = {
    ...array,
    origin: mirror(array.origin),
    azimuthDeg: wrapDeg(-array.azimuthDeg),
  };
  const side = array.mode === 'end-fire' ? undefined : otherSide(array.rowPlacement);
  return side === undefined ? flipped : { ...flipped, rowPlacement: side };
}

function otherSide(row: SubArrayRowPlacement | undefined): SubArrayRowPlacement | undefined {
  if (row === 'left') return 'right';
  return row === 'right' ? 'left' : undefined;
}

function editObjects(scene: ProjectScene, refs: Refs, edits: ObjectEdits): ProjectScene {
  const apply = <T extends { readonly id: string }>(
    items: readonly T[],
    kind: SceneObjectRef['kind'],
    edit: ((item: T) => T) | undefined,
  ): readonly T[] => {
    if (!edit) return items;
    const ids = idsOfKind(refs, kind);
    let changed = false;
    const next = items.map((item) => {
      if (!ids.has(item.id)) return item;
      const edited = edit(item);
      if (isSame(item, edited)) return item;
      changed = true;
      return edited;
    });
    return changed ? next : items;
  };
  const lineArrays = readLineArrays(scene);
  return withLists(
    scene,
    {
      pointSources: apply(scene.pointSources, 'point-source', edits.source),
      subArrays: apply(scene.subArrays, 'sub-array', edits.array),
      lineArrays: apply(lineArrays, 'line-array', edits.lineArray),
      surfaces: apply(scene.surfaces, 'surface', edits.surface),
      virtualMics: apply(scene.virtualMics, 'virtual-mic', edits.mic),
    },
    lineArrays,
  );
}

/** The same scene object when every list is the one it had. `before`: the line arrays as they were read. */
function withLists(
  scene: ProjectScene,
  { lineArrays, ...lists }: SceneLists,
  before: SceneLists['lineArrays'],
): ProjectScene {
  const kept = lineArrays === before ? scene : withLineArrays(scene, lineArrays);
  const unchanged = (Object.keys(lists) as Lists[]).every((key) => lists[key] === scene[key]);
  return unchanged ? kept : { ...kept, ...lists };
}

function idsOfKind(refs: Refs, kind: SceneObjectRef['kind']): ReadonlySet<string> {
  return new Set(refs.filter((ref) => ref.kind === kind).map((ref) => ref.id));
}

function isSame(before: unknown, after: unknown, key = ''): boolean {
  if (Object.is(before, after)) return true;
  if (typeof before === 'number' && typeof after === 'number') {
    const difference = after - before;
    // −180° and 180° are one direction
    const isAngle = key === 'azimuthDeg' || key === 'rollDeg' || key === 'orientationDeg';
    return Math.abs(isAngle ? wrapDeg(difference) : difference) <= SAME_TOLERANCE;
  }
  if (typeof before !== 'object' || typeof after !== 'object' || !before || !after) return false;
  const a = before as Record<string, unknown>;
  const b = after as Record<string, unknown>;
  return Object.keys({ ...a, ...b }).every((k) => isSame(a[k], b[k], k));
}

/** Returns `wanted`, or the first free numbered form of it, and marks the result as taken. */
function takeFree(
  taken: Set<string>,
  wanted: string,
  numberAtEnd: RegExp,
  numbered: (base: string, n: number) => string,
): string {
  let free = wanted;
  const base = wanted.replace(numberAtEnd, '');
  for (let n = 2; taken.has(free); n++) free = numbered(base, n);
  taken.add(free);
  return free;
}

/** The group of the copy, or the one that a new object gets when it is not in the scene. */
function keptGroupId(scene: ProjectScene, groupId: string, isSub: boolean): string {
  if (scene.dspGroups.some((g) => g.id === groupId)) return groupId;
  const lowPassed = isSub
    ? scene.dspGroups.find((g) => g.dsp.lowPass.topology !== 'off')
    : undefined;
  return (lowPassed ?? scene.dspGroups[0])?.id ?? groupId;
}

/** Into (−180, 180]. A value already there is not touched, so that it gains no rounding. */
function wrapDeg(deg: number): number {
  if (deg > -180 && deg <= 180) return unsignedZero(deg);
  const turned = ((deg % 360) + 360) % 360;
  return unsignedZero(turned > 180 ? turned - 360 : turned);
}

/** −0 becomes 0. */
function unsignedZero(value: number): number {
  return value + 0;
}

function isFiniteVec3(v: Vec3): boolean {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}
