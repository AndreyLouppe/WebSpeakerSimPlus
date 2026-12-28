// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Reads and edits the line arrays of a project, which may come from a stranger. No DOM. */

import type { Vec3 } from '../physics/transform3d.js';
import type { LineArrayBox, LineArrayInstance, ProjectScene } from './project-types.js';

/** Most boxes in one array. */
export const MAX_LINE_ARRAY_BOXES = 24;
/** Widest angle between two boxes, in degrees: some boxes of a constant curvature need 18, one names 40. */
export const MAX_SPLAY_DEG = 45;
/** Widest angle that is chosen for a box whose file names none, in degrees. */
export const USUAL_MAX_SPLAY_DEG = 15;
/** Step of the splay angles, in degrees. */
export const SPLAY_STEP_DEG = 0.5;

const NONE: readonly LineArrayInstance[] = [];

/** Every usable line array; one that needs no repair is the same object as in the project. */
export function readLineArrays(
  scene: Pick<ProjectScene, 'lineArrays'>,
): readonly LineArrayInstance[] {
  const raw: unknown = scene.lineArrays;
  if (!Array.isArray(raw) || raw.length === 0) return NONE;
  const ids = new Set<string>();
  const arrays = (raw as unknown[]).flatMap((entry) => {
    const array = readLineArray(entry);
    if (!array || ids.has(array.id)) return [];
    ids.add(array.id);
    return [array];
  });
  return arrays.length === raw.length && arrays.every((array, i) => array === raw[i])
    ? (raw as LineArrayInstance[])
    : arrays;
}

function readLineArray(value: unknown): LineArrayInstance | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Partial<Record<keyof LineArrayInstance, unknown>>;
  if (typeof raw.id !== 'string' || raw.id === '' || !Array.isArray(raw.boxes)) return null;
  const boxes = readBoxes(raw.boxes);
  if (boxes.length === 0) return null;

  const at = (typeof raw.position === 'object' && raw.position) || {};
  const { x, y, z } = at as Partial<Record<keyof Vec3, unknown>>;
  const isPlaced = [x, y, z].every(Number.isFinite);
  const array: LineArrayInstance = {
    id: raw.id,
    name: typeof raw.name === 'string' ? raw.name : 'Line Array',
    dspGroupId: typeof raw.dspGroupId === 'string' ? raw.dspGroupId : '',
    setup: raw.setup === 'stacked' ? 'stacked' : 'flown',
    position: isPlaced ? (at as Vec3) : { x: toFinite(x), y: toFinite(y), z: toFinite(z) },
    azimuthDeg: toFinite(raw.azimuthDeg),
    tiltDeg: toFinite(raw.tiltDeg),
    mirrorLeftRight: raw.mirrorLeftRight === true,
    trimGainDb: toFinite(raw.trimGainDb),
    trimDelayMs: toFinite(raw.trimDelayMs),
    invertPolarity: raw.invertPolarity === true,
    muted: raw.muted === true,
    boxes,
  };
  const isSound = (Object.keys(array) as (keyof LineArrayInstance)[]).every(
    (key) => array[key] === raw[key],
  );
  return isSound ? (value as LineArrayInstance) : array;
}

/** How many boxes the array holds in the project, when it is more than one array may have. */
export function countCutBoxes(
  { lineArrays }: Pick<ProjectScene, 'lineArrays'>,
  id: string,
): number | null {
  const raw: unknown = lineArrays;
  if (!Array.isArray(raw)) return null;
  const boxes = (raw as Partial<LineArrayInstance>[]).find((array) => array?.id === id)?.boxes;
  return Array.isArray(boxes) && boxes.length > MAX_LINE_ARRAY_BOXES ? boxes.length : null;
}

/** The same list when every box is usable. */
function readBoxes(raw: readonly unknown[]): readonly LineArrayBox[] {
  const boxes = raw.slice(0, MAX_LINE_ARRAY_BOXES).flatMap((value) => {
    if (typeof value !== 'object' || value === null) return [];
    const { speakerId, splayDeg, gainDb } = value as Partial<Record<keyof LineArrayBox, unknown>>;
    if (typeof speakerId !== 'string') return [];
    const splay = clampSplayDeg(toFinite(splayDeg));
    const hasGain = gainDb === undefined || Number.isFinite(gainDb);
    return splay === splayDeg && hasGain
      ? [value as LineArrayBox]
      : [{ speakerId, splayDeg: splay, ...(hasGain && { gainDb: gainDb as number }) }];
  });
  return boxes.length === raw.length && boxes.every((box, i) => box === raw[i])
    ? (raw as LineArrayBox[])
    : boxes;
}

function toFinite(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** A splay angle within its limits. */
export function clampSplayDeg(splayDeg: number): number {
  return Math.max(0, Math.min(MAX_SPLAY_DEG, splayDeg));
}

/** The scene with these line arrays; without any, it is as if there had never been one. */
export function withLineArrays(
  scene: ProjectScene,
  lineArrays: readonly LineArrayInstance[],
): ProjectScene {
  if (lineArrays.length > 0) return { ...scene, lineArrays };
  if (!('lineArrays' in scene)) return scene;
  const { lineArrays: _none, ...rest } = scene;
  return rest;
}

/** The scene with every line array edited. The same object when none changes. */
export function mapLineArrays(
  scene: ProjectScene,
  edit: (array: LineArrayInstance) => LineArrayInstance,
): ProjectScene {
  const before = readLineArrays(scene);
  const after = before.map(edit);
  return after.every((array, i) => array === before[i]) ? scene : withLineArrays(scene, after);
}
