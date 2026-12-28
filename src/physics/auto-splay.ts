// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Proposes the tilt of a line array and the angles between its boxes, for an even level at ear height along
 * its axis. Contract: `docs/parity/features/F15-auto-splay.md`. No DOM.
 */

import type { SpeakerDefinition } from '../library/speaker-schema.js';
import { MAX_SPLAY_DEG, SPLAY_STEP_DEG, USUAL_MAX_SPLAY_DEG } from '../model/line-arrays.js';
import type { AudienceSurface, LineArrayInstance, ProjectScene } from '../model/project-types.js';
import { sectionToWorld, worldToSection } from '../model/section-plane.js';
import { cutZonePieces, prepareEarHeight } from '../model/zone-geometry.js';
import { SplaySolver, withSetting, type SplayFigures, type SplayPlace } from './splay-level.js';
import { RAD_TO_DEG } from './transform3d.js';
import { resolveMaxSplayDeg } from './waveguide.js';

export type { SplayBand, SplayFigures, SplayPlace } from './splay-level.js';

/**
 * `free`: every angle for itself, none smaller than the one above it except where its own box of a mixed array
 * allows no more; `arcuate`: one angle; `spiral`: angles that grow evenly. */
export type SplayStrategy = 'free' | 'arcuate' | 'spiral';

/** What to propose. */
export interface SplayOptions {
  readonly zoneIds: readonly string[];
  readonly strategy: SplayStrategy;
  readonly keepTilt: boolean;
}

/** A proposal with the figures of the present setting and its own. */
export interface SplayProposal {
  /** The same object as before when nothing better was found. */
  readonly array: LineArrayInstance;
  readonly before: SplayFigures;
  readonly after: SplayFigures;
}

const PLACE_STEP_M = 0.5;
const LEAST_TILT_DEG = -45;
const MOST_TILT_DEG = 15;
/** The tilt may lie so far below the direction to the highest place, or below level. */
const TILT_ROOM_BELOW_DEG = 10;
/** And so far above it: without this limit, the evenest proposal aims over the heads. */
const TILT_ROOM_ABOVE_DEG = 2;
/** Step of the growth from gap to gap in a spiral. */
const GROWTH_STEP_DEG = 0.25;
/** How fast the angles of the third start of the free search grow. */
const CURVE_POWERS = [2, 3, 4];
/** In a mixed array, the free search from the best curve alone stops short more often than not. */
const MIXED_CURVE_STARTS = 6;
/** Two places nearer than this are one, such as the edge that two zones share. */
const SAME_PLACE_M = 1e-6;
/** Less is no improvement: it is rounding. */
const LEAST_GAIN = 1e-6;
/** Settings between two reports of the progress. */
const SETTINGS_PER_STEP = 100;

/** Tilt and angles between the boxes, from the top. */
interface Setting {
  readonly tiltDeg: number;
  readonly gapsDeg: readonly number[];
}
interface Judged extends Setting {
  readonly figures: SplayFigures;
}
/**
 * What may be proposed: the tilts from the lowest, and the largest angle of each gap. No angle is smaller than
 * the one above it: the evenest settings of all jump up and down along the array, which nobody would hang.
 * Only a box that allows less than that has its largest angle.
 */
interface SettingRange {
  readonly tiltsDeg: readonly number[];
  readonly limitsDeg: readonly number[];
}

/**
 * The places on the axis of `array` where the audience of the chosen zones listens: every 0.5 m from the
 * reference point, in front of the array, the nearest first.
 */
export function listSplayPlaces(
  scene: Pick<ProjectScene, 'surfaces'>,
  array: LineArrayInstance,
  zoneIds: readonly string[],
): SplayPlace[] {
  const chosen = new Set(zoneIds);
  const places = scene.surfaces
    .filter(({ id, role, enabled }) => enabled && role === 'audience' && chosen.has(id))
    .flatMap((zone) => listPlacesInZone(zone, array))
    .sort((a, b) => a.distanceM - b.distanceM || a.point.z - b.point.z);
  return places.filter(
    ({ distanceM, point }, i) =>
      i === 0 ||
      places[i - 1].distanceM !== distanceM ||
      point.z - places[i - 1].point.z > SAME_PLACE_M,
  );
}

function listPlacesInZone(zone: AudienceSurface, array: LineArrayInstance): SplayPlace[] {
  const { x: xM, y: yM } = array.position;
  const axis = { xM, yM, angleDeg: array.azimuthDeg };
  // D of the section does not always start at its point
  const start = worldToSection(axis, array.position).d;
  const cuts = cutZonePieces(axis, zone).map(({ dStart, dEnd }) => [dStart - start, dEnd - start]);
  if (cuts.length === 0) return [];
  const earAt = prepareEarHeight(zone);
  const heightAt = (distanceM: number): number | null => {
    const { x, y } = sectionToWorld(axis, start + distanceM, 0);
    return earAt(x, y);
  };
  const first = Math.max(1, Math.ceil((Math.min(...cuts.flat()) - SAME_PLACE_M) / PLACE_STEP_M));
  const last = Math.floor((Math.max(...cuts.flat()) + SAME_PLACE_M) / PLACE_STEP_M);
  const places: SplayPlace[] = [];
  for (let n = first; n <= last; n++) {
    const distanceM = n * PLACE_STEP_M;
    const cut = cuts.find(
      ([from, to]) => distanceM >= from - SAME_PLACE_M && distanceM <= to + SAME_PLACE_M,
    );
    if (!cut) continue;
    // On an edge, rounding may put the place outside: the height just inside then
    const inside = Math.min(cut[1] - SAME_PLACE_M, Math.max(cut[0] + SAME_PLACE_M, distanceM));
    const z = heightAt(distanceM) ?? heightAt(inside);
    if (z !== null) places.push({ distanceM, point: sectionToWorld(axis, start + distanceM, z) });
  }
  return places;
}

/** The figures of `array` as it is, at places from `listSplayPlaces()`, of which it needs one at least. */
export function evaluateSplay(
  scene: ProjectScene,
  array: LineArrayInstance,
  speakers: ReadonlyMap<string, SpeakerDefinition>,
  places: readonly SplayPlace[],
): SplayFigures {
  const { tiltDeg, gapsDeg } = readSetting(array);
  return new SplaySolver(scene, array, speakers, places).evaluate(tiltDeg, gapsDeg);
}

/** Proposes a setting; null when no chosen zone has a place on the axis. The same input gives the same result. */
export function proposeSplay(
  scene: ProjectScene,
  array: LineArrayInstance,
  speakers: ReadonlyMap<string, SpeakerDefinition>,
  options: SplayOptions,
  onProgress?: (share: number) => void,
): SplayProposal | null {
  const search = searchSplay(scene, array, speakers, options);
  for (;;) {
    const step = search.next();
    if (step.done) return step.value;
    onProgress?.(step.value);
  }
}

/** `proposeSplay` in steps of some milliseconds, each with the share done, for callers that must stay awake. */
export function* searchSplay(
  scene: ProjectScene,
  array: LineArrayInstance,
  speakers: ReadonlyMap<string, SpeakerDefinition>,
  { zoneIds, strategy, keepTilt }: SplayOptions,
): Generator<number, SplayProposal | null> {
  const places = listSplayPlaces(scene, array, zoneIds);
  if (places.length === 0) return null;
  const solver = new SplaySolver(scene, array, speakers, places);
  const judge = (setting: Setting): Judged => ({
    ...setting,
    figures: solver.evaluate(setting.tiltDeg, setting.gapsDeg),
  });

  const present = judge(readSetting(array));
  const range: SettingRange = {
    tiltsDeg: keepTilt ? [array.tiltDeg] : listTilts(array, places),
    limitsDeg: listLimits(array, speakers),
  };
  const isFree = strategy === 'free';
  const lists = strategy === 'arcuate' ? listArcs(range) : listSpirals(range);
  const curves = isFree ? [...listCurves(range), ...listCutSpirals(range)] : [];
  // The free search takes several times as long as the lists before it
  const listShare = isFree ? 0.3 : 1;
  const settingCount = (lists.length + curves.length) * range.tiltsDeg.length;

  let done = 0;
  /** The best settings of the `count` best lists of `of`, the best one first. */
  function* findBest(
    of: readonly (readonly number[])[],
    count: number,
  ): Generator<number, Judged[]> {
    let best: Judged[] = [];
    for (const gapsDeg of of) {
      let ofList: Judged | null = null;
      for (const tiltDeg of range.tiltsDeg) {
        const next = judge({ tiltDeg, gapsDeg });
        if (!ofList || isBetter(next, ofList)) ofList = next;
        if (++done % SETTINGS_PER_STEP === 0) yield (listShare * done) / settingCount;
      }
      if (!ofList) continue;
      const rank = best.findIndex((other) => isBetter(ofList, other));
      best.splice(rank < 0 ? best.length : rank, 0, ofList);
      best = best.slice(0, count);
    }
    return best;
  }

  const found = yield* findBest(lists, 1);
  if (isFree) {
    const visited = new Set<string>();
    const curveStarts = yield* findBest(curves, isMixed(range) ? MIXED_CURVE_STARTS : 1);
    const starts = [...found, judge(roundSetting(present, range)), ...curveStarts];
    for (const [n, start] of starts.entries()) {
      const toShare = (ofThisStart: number): number =>
        listShare + ((1 - listShare) * (n + ofThisStart)) / starts.length;
      found.push(yield* improve(solver, start, range, visited, toShare));
      yield toShare(1);
    }
  }
  const best = found.reduce((least, next) => (isBetter(next, least) ? next : least), present);
  return {
    array: best === present ? array : withSetting(array, best.tiltDeg, best.gapsDeg),
    before: present.figures,
    after: best.figures,
  };
}

/**
 * Changes one gap, all gaps from one downwards or the tilt by a step, or moves a step from a gap to another,
 * and keeps what is better, until none of these changes helps. `visited` holds where the ways of several starts
 * ended: from the same setting, a way would only repeat itself.
 */
function* improve(
  solver: SplaySolver,
  start: Judged,
  range: SettingRange,
  visited: Set<string>,
  toShare: (ofThisStart: number) => number,
): Generator<number, Judged> {
  const moves = listMoves(range);
  let best = start;
  let done = 0;
  solver.keep(best.tiltDeg, best.gapsDeg);
  // Round and round through the changes: after a good one, the next of the list and not the first
  for (let failed = 0, m = 0; failed < moves.length; m = (m + 1) % moves.length) {
    failed++;
    const next = moves[m](best);
    if (!isWithin(next, range)) continue;
    const figures = solver.evaluate(next.tiltDeg, next.gapsDeg);
    if (++done % SETTINGS_PER_STEP === 0) {
      // How long it takes shows at the end only: ever nearer to the whole
      yield toShare(1 - 1 / (1 + done / (2 * moves.length)));
    }
    if (figures.cost >= best.figures.cost - LEAST_GAIN) continue;
    best = { ...next, figures };
    solver.keep(best.tiltDeg, best.gapsDeg);
    failed = 0;
  }
  return best;
}

type Move = (from: Setting) => Setting;

function listMoves({ tiltsDeg, limitsDeg }: SettingRange): Move[] {
  const steps = [-SPLAY_STEP_DEG, SPLAY_STEP_DEG];
  const change =
    (...changes: readonly (readonly [gap: number, stepDeg: number])[]): Move =>
    ({ tiltDeg, gapsDeg }) => {
      const next = [...gapsDeg];
      for (const [gap, stepDeg] of changes) next[gap] += stepDeg;
      return { tiltDeg, gapsDeg: next };
    };
  const gaps = limitsDeg.map((_, i) => i);
  const mixed = isMixed({ tiltsDeg, limitsDeg });
  /**
   * All gaps from one downwards. In a mixed array, a gap stops at its own limit, and one that is held there
   * under the angle above it stays while the others get smaller.
   */
  const changeFrom =
    (first: number, stepDeg: number): Move =>
    ({ tiltDeg, gapsDeg }) => {
      const next = [...gapsDeg];
      for (let gap = first; gap < next.length; gap++) {
        const limitDeg = limitsDeg[gap];
        if (!mixed) next[gap] += stepDeg;
        else if (stepDeg > 0) next[gap] = Math.min(limitDeg, next[gap] + stepDeg);
        else if (next[gap] < limitDeg || (next[gap - 1] ?? 0) < limitDeg) next[gap] += stepDeg;
      }
      return { tiltDeg, gapsDeg: next };
    };
  return [
    ...(tiltsDeg.length > 1
      ? steps.map((stepDeg): Move => ({ tiltDeg, gapsDeg }) => ({
          tiltDeg: tiltDeg + stepDeg,
          gapsDeg,
        }))
      : []),
    ...gaps.flatMap((gap) => steps.map((stepDeg) => change([gap, stepDeg]))),
    // One gap alone cannot leave a row of equal ones upwards without its neighbours
    ...gaps.flatMap((gap) => steps.map((stepDeg) => changeFrom(gap, stepDeg))),
    ...gaps.flatMap((from) =>
      gaps.flatMap((to) =>
        from === to ? [] : [change([from, -SPLAY_STEP_DEG], [to, SPLAY_STEP_DEG])],
      ),
    ),
  ];
}

/** Whether the boxes of the array allow different angles. */
function isMixed({ limitsDeg }: SettingRange): boolean {
  return new Set(limitsDeg).size > 1;
}

function isBetter(one: Judged, other: Judged): boolean {
  return one.figures.cost < other.figures.cost - LEAST_GAIN;
}

function isWithin({ tiltDeg, gapsDeg }: Setting, { tiltsDeg, limitsDeg }: SettingRange): boolean {
  return (
    tiltDeg >= tiltsDeg[0] &&
    tiltDeg <= tiltsDeg[tiltsDeg.length - 1] &&
    gapsDeg.every(
      (gap, i) => gap >= Math.min(gapsDeg[i - 1] ?? 0, limitsDeg[i]) && gap <= limitsDeg[i],
    )
  );
}

function readSetting({ tiltDeg, boxes }: LineArrayInstance): Setting {
  return { tiltDeg, gapsDeg: boxes.slice(1).map(({ splayDeg }) => splayDeg) };
}

/** The setting on the steps and within the limits, a smaller angle raised to the one above it. */
function roundSetting(
  { tiltDeg, gapsDeg }: Setting,
  { tiltsDeg, limitsDeg }: SettingRange,
): Setting {
  const clamp = (value: number, from: number, to: number): number =>
    Math.min(to, Math.max(from, value));
  let above = 0;
  return {
    tiltDeg:
      tiltsDeg.length === 1
        ? tiltsDeg[0]
        : clamp(toStep(tiltDeg), tiltsDeg[0], tiltsDeg[tiltsDeg.length - 1]),
    gapsDeg: gapsDeg.map(
      (gap, i) => (above = clamp(toStep(gap), Math.min(above, limitsDeg[i]), limitsDeg[i])),
    ),
  };
}

function toStep(angleDeg: number): number {
  return Math.round(angleDeg / SPLAY_STEP_DEG) * SPLAY_STEP_DEG;
}

/** The tilts that may be proposed, from the lowest: around the direction to the place seen highest. */
function listTilts({ position }: LineArrayInstance, places: readonly SplayPlace[]): number[] {
  const highDeg = Math.max(
    ...places.map(
      ({ distanceM, point }) => Math.atan2(point.z - position.z, distanceM) * RAD_TO_DEG,
    ),
  );
  const clamp = (tiltDeg: number): number =>
    Math.min(MOST_TILT_DEG, Math.max(LEAST_TILT_DEG, tiltDeg));
  const first = Math.ceil(clamp(Math.min(highDeg, 0) - TILT_ROOM_BELOW_DEG) / SPLAY_STEP_DEG);
  const last = Math.floor(clamp(highDeg + TILT_ROOM_ABOVE_DEG) / SPLAY_STEP_DEG);
  return Array.from({ length: last - first + 1 }, (_, i) => (first + i) * SPLAY_STEP_DEG);
}

/** The largest step of each gap: that of the narrower of its two boxes. */
function listLimits(
  { boxes }: LineArrayInstance,
  speakers: ReadonlyMap<string, SpeakerDefinition>,
): number[] {
  const limits = boxes.map(({ speakerId }) => {
    const speaker = speakers.get(speakerId);
    return Math.min(MAX_SPLAY_DEG, (speaker && resolveMaxSplayDeg(speaker)) ?? USUAL_MAX_SPLAY_DEG);
  });
  return limits
    .slice(1)
    .map((limit, i) => Math.floor(Math.min(limit, limits[i]) / SPLAY_STEP_DEG) * SPLAY_STEP_DEG);
}

/** The same angle in every gap. */
function listArcs({ limitsDeg }: SettingRange): number[][] {
  if (limitsDeg.length === 0) return [[]];
  const steps = Math.min(...limitsDeg) / SPLAY_STEP_DEG;
  return Array.from({ length: steps + 1 }, (_, i) => limitsDeg.map(() => i * SPLAY_STEP_DEG));
}

/** Angles that grow evenly from the top, each list once. */
function listSpirals({ limitsDeg }: SettingRange): number[][] {
  if (limitsDeg.length === 0) return [[]];
  const lists = new Map<string, number[]>();
  for (let firstDeg = 0; firstDeg <= limitsDeg[0]; firstDeg += SPLAY_STEP_DEG) {
    // Without a second gap, the growth changes nothing
    for (let growthDeg = 0; growthDeg <= MAX_SPLAY_DEG; growthDeg += GROWTH_STEP_DEG) {
      const gapsDeg = limitsDeg.map((_, k) => toStep(firstDeg + growthDeg * k));
      if (gapsDeg.some((gap, k) => gap > limitsDeg[k])) break;
      lists.set(gapsDeg.join(), gapsDeg);
    }
  }
  return [...lists.values()];
}

/**
 * In a mixed array, the spirals of its widest boxes, each gap cut to its own limit: the spirals that fit the
 * narrowest box leave the free search among small angles.
 */
function listCutSpirals(range: SettingRange): number[][] {
  const { limitsDeg } = range;
  if (new Set(limitsDeg).size < 2) return [];
  const widest = limitsDeg.map(() => Math.max(...limitsDeg));
  return listSpirals({ ...range, limitsDeg: widest }).map((gapsDeg) =>
    gapsDeg.map((gap, i) => Math.min(gap, limitsDeg[i])),
  );
}

/**
 * Angles that grow faster and faster, as a line array is mostly hung. From the best spiral alone, the free
 * search stops far from the best setting when the audience is deep.
 */
function listCurves({ limitsDeg }: SettingRange): number[][] {
  const lists = new Map<string, number[]>();
  for (const power of CURVE_POWERS) {
    for (let lastDeg = 1; lastDeg <= Math.max(...limitsDeg); lastDeg++) {
      const gapsDeg = limitsDeg.map((limit, k) =>
        Math.min(limit, toStep(lastDeg * ((k + 1) / limitsDeg.length) ** power)),
      );
      lists.set(gapsDeg.join(), gapsDeg);
    }
  }
  return [...lists.values()];
}
