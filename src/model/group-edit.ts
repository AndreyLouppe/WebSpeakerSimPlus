// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Edits applied to several selected objects at once: move, turn, flip, remove, copy and paste
 * (`src/model/group-edit.ts`). Every function is pure and leaves the given scene as it is.
 */

import { DEG_TO_RAD, type Vec3 } from '../physics/transform3d.js';
import type {
  AudienceSurface,
  PointSourceInstance,
  ProjectScene,
  SubArrayInstance,
  SubArrayRowPlacement,
  VirtualMicInstance,
} from './project-types.js';

/** One selected object. */
export interface SceneObjectRef {
  readonly kind: 'point-source' | 'sub-array' | 'surface' | 'virtual-mic';
  readonly id: string;
}

type Refs = readonly SceneObjectRef[];
type Lists = 'pointSources' | 'subArrays' | 'surfaces' | 'virtualMics';
/** The copied objects, as they were when copied. */
export type CopiedObjects = Pick<ProjectScene, Lists>;

/** A scene with copies added, and which objects they are. */
export interface CopyResult {
  readonly scene: ProjectScene;
  /** In the order of `Lists`, then of the scene. */
  readonly created: Refs;
}

/** A change for each kind of object; a kind without one stays as it is. */
interface ObjectEdits {
  readonly source?: (source: PointSourceInstance) => PointSourceInstance;
  readonly array?: (array: SubArrayInstance) => SubArrayInstance;
  readonly surface?: (surface: AudienceSurface) => AudienceSurface;
  readonly mic?: (mic: VirtualMicInstance) => VirtualMicInstance;
}

/** 1 nm, and as much in degrees: below this, a change is only rounding. */
const SAME_TOLERANCE = 1e-9;
/** The lowest height that the fields of the inspector accept. */
const MIN_HEIGHT_M = 0.05;
const DUPLICATE_OFFSET: Vec3 = { x: 1, y: 0, z: 0 };

/** Null without a source, an array or a microphone. */
export function selectionCentre(scene: ProjectScene, refs: Refs): Pick<Vec3, 'x' | 'y'> | null {
  const places = placedPoints(copyObjects(scene, refs));
  if (places.length === 0) return null;
  const x = places.reduce((sum, p) => sum + p.x, 0) / places.length;
  const y = places.reduce((sum, p) => sum + p.y, 0) / places.length;
  return { x, y };
}

/** Moves all by one distance; a move down stops for all at the lowest height. */
export function moveObjects(scene: ProjectScene, refs: Refs, delta: Vec3): ProjectScene {
  if (!isFiniteVec3(delta)) return scene;
  const stopped = { ...delta, z: limitDrop(copyObjects(scene, refs), delta.z) };
  return editObjects(scene, refs, translation(stopped));
}

/** Positive is counter-clockwise. Azimuths end between −180 (excluded) and 180. */
export function rotateObjects(scene: ProjectScene, refs: Refs, angleDeg: number): ProjectScene {
  const centre = selectionCentre(scene, refs);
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
  // Zones have no direction, so they do not turn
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
    mic: (m) => ({ ...m, position: turn(m.position) }),
  });
}

/** About the plane y = centre. */
export function flipObjects(scene: ProjectScene, refs: Refs): ProjectScene {
  const centre = selectionCentre(scene, refs);
  if (centre === null) return scene;
  const across = (y: number): number => unsignedZero(2 * centre.y - y);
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
    surface: (s) => ({ ...s, yCenter: across(s.yCenter) }),
    mic: (m) => ({ ...m, position: mirror(m.position) }),
  });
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
  return withLists(scene, {
    pointSources: keep(scene.pointSources, 'point-source'),
    subArrays: keep(scene.subArrays, 'sub-array'),
    surfaces: keep(scene.surfaces, 'surface'),
    virtualMics: keep(scene.virtualMics, 'virtual-mic'),
  });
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
  return {
    pointSources: pick(scene.pointSources, 'point-source'),
    subArrays: pick(scene.subArrays, 'sub-array'),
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

  const lists: CopiedObjects = {
    pointSources: append(scene.pointSources, copied.pointSources, 'point-source', (s) => ({
      ...move.source(s),
      dspGroupId: keptGroupId(scene, s.dspGroupId, false),
    })),
    subArrays: append(scene.subArrays, copied.subArrays, 'sub-array', (a) => ({
      ...move.array(a),
      dspGroupId: keptGroupId(scene, a.dspGroupId, true),
    })),
    surfaces: append(scene.surfaces, copied.surfaces, 'surface', move.surface),
    virtualMics: append(scene.virtualMics, copied.virtualMics, 'virtual-mic', move.mic),
  };
  return { scene: withLists(scene, lists), created };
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
    surface: (s) => ({
      ...s,
      xStart: unsignedZero(s.xStart + delta.x),
      xEnd: unsignedZero(s.xEnd + delta.x),
      yCenter: unsignedZero(s.yCenter + delta.y),
      zStart: unsignedZero(s.zStart + delta.z),
      zEnd: unsignedZero(s.zEnd + delta.z),
    }),
    mic: (m) => ({ ...m, position: shift(m.position) }),
  };
}

/** A move down stops for all when the lowest placed object reaches the limit. */
function limitDrop(selected: CopiedObjects, dz: number): number {
  if (dz >= 0) return dz;
  const lowest = Math.min(...placedPoints(selected).map((p) => p.z));
  // An object already below the limit does not go up
  return unsignedZero(Math.max(dz, Math.min(0, MIN_HEIGHT_M - lowest)));
}

/** Reference points of sources, arrays and microphones; zones have none. */
function placedPoints(objects: CopiedObjects): Vec3[] {
  return [
    ...objects.pointSources.map((s) => s.position),
    ...objects.subArrays.map((a) => a.origin),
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
  return withLists(scene, {
    pointSources: apply(scene.pointSources, 'point-source', edits.source),
    subArrays: apply(scene.subArrays, 'sub-array', edits.array),
    surfaces: apply(scene.surfaces, 'surface', edits.surface),
    virtualMics: apply(scene.virtualMics, 'virtual-mic', edits.mic),
  });
}

/** The same scene object when every list is the one it had. */
function withLists(scene: ProjectScene, lists: CopiedObjects): ProjectScene {
  const unchanged = (Object.keys(lists) as Lists[]).every((key) => lists[key] === scene[key]);
  return unchanged ? scene : { ...scene, ...lists };
}

function idsOfKind(refs: Refs, kind: SceneObjectRef['kind']): ReadonlySet<string> {
  return new Set(refs.filter((ref) => ref.kind === kind).map((ref) => ref.id));
}

function isSame(before: unknown, after: unknown, key = ''): boolean {
  if (Object.is(before, after)) return true;
  if (typeof before === 'number' && typeof after === 'number') {
    const difference = after - before;
    // −180° and 180° are one direction
    const isAngle = key === 'azimuthDeg' || key === 'rollDeg';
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
function keptGroupId(scene: ProjectScene, groupId: string, isArray: boolean): string {
  if (scene.dspGroups.some((g) => g.id === groupId)) return groupId;
  const lowPassed = isArray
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
