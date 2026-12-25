// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Delays and polarities that bring groups in phase at one point, around their crossovers. */

import { computeSpeedOfSoundMpS } from 'stagebus/acoustics';
import { compileDspChain, evaluateCompiledDspAtFrequency } from 'stagebus/dsp';
import type { DspGroup, ProjectScene } from '../../src/model/project-types.js';
import { expandSceneRadiators } from '../../src/physics/radiator-expander.js';
import { distanceVec3 } from '../../src/physics/transform3d.js';
import { evaluateVirtualMicFromRadiators } from '../../src/physics/virtual-mic-solver.js';
import { ToolError, listForMessage } from './errors.js';
import { formatHertz } from './bands.js';
import { listActiveGroups, onlyGroup, type PlacedPoint } from './points.js';
import type { Project } from './project-file.js';

/** `arrival`: same first arrival, as the app does. `phase`: highest sum around the crossover. */
export type AlignmentMethod = 'phase' | 'arrival';

/** Setting of a group before and after. */
export interface GroupTiming {
  readonly id: string;
  readonly delayMs: number;
  readonly invertPolarity: boolean;
  readonly previousDelayMs: number;
  readonly previousInvertPolarity: boolean;
}

/** Two groups that share a crossover, and how far their sum is below a sum in perfect phase. */
export interface AlignedPair {
  readonly low: string;
  readonly high: string;
  readonly crossoverHz: number;
  /** Level of `low` minus that of `high`, around the crossover. */
  readonly levelGapDb: number;
  readonly lossBeforeDb: number;
  readonly lossAfterDb: number;
}

/** Result of an alignment. */
export interface Alignment {
  readonly groups: readonly GroupTiming[];
  readonly pairs: readonly AlignedPair[];
  /** Groups not aligned, because a louder one plays the same band: they move with it. */
  readonly leftOut: readonly { readonly id: string; readonly sameBandAs: string }[];
  /** Neighbours of the same band turned away from each other, as in a cardioid pair. */
  readonly facingAway: readonly { readonly id: string; readonly from: string }[];
}

/** One group seen from the point, without its own delay and polarity. */
interface GroupAtPoint {
  readonly group: DspGroup;
  readonly lowEdgeHz: number;
  readonly highEdgeHz: number;
  /** First direct sound. */
  readonly arrivalMs: number;
  /** Where the group aims on average, in the plan; short when its boxes aim in all directions. */
  readonly aim: { readonly x: number; readonly y: number };
  /** Complex pressure `[re, im, re, im…]` at the given frequencies. */
  readonly pressure: (frequenciesHz: Float32Array) => Float64Array;
}

interface Timing {
  delayMs: number;
  invertPolarity: boolean;
}

/** Frequencies computed in a band. */
const FREQUENCY_COUNT = 49;
/** Delays tried over one period of the crossover, before the refinement around the best one. */
const DELAY_STEPS = 96;
/** Two bands with more than this in common are the same band, not two sides of a crossover. */
const MAX_OVERLAP_OCTAVES = 2;
/** The same limit for narrow bands, as a share of the wider one. */
const MAX_OVERLAP_SHARE = 0.5;

/** What to do instead of an alignment with a subwoofer turned backwards. */
export const CARDIOID_ADVICE =
  'a subwoofer turned backwards needs the delay of a cardioid pair, not the one that brings both ' +
  'sounds together: sweep its delay with "rankBy": "stage" or "quiet"';

/** Computes the settings that align `groupIds`, or every group that has a source, at `point`. */
export function alignGroups(
  project: Project,
  point: PlacedPoint,
  options: {
    readonly groupIds?: readonly string[];
    readonly method?: AlignmentMethod;
    readonly crossoverHz?: number;
  } = {},
): Alignment {
  const { groupIds, method = 'phase', crossoverHz } = options;
  const selected = selectGroups(project.scene, groupIds)
    .map((group) => observeGroup(project, group, point))
    .sort((a, b) => a.lowEdgeHz * a.highEdgeHz - b.lowEdgeHz * b.highEdgeHz);
  if (crossoverHz !== undefined && selected.length !== 2) {
    throw new ToolError('crossoverHz is for two groups: list them with "groups".');
  }
  const { groups, leftOut } = groupIds
    ? { groups: selected, leftOut: [] }
    : setAsideSameBand(selected);
  const crossovers = groups
    .slice(1)
    .map((high, i) => crossoverHz ?? findCrossover(groups[i], high));
  const gap = crossovers.indexOf(null);
  if (method === 'phase' && gap >= 0) throw noCrossover(groups[gap], groups[gap + 1]);

  const before = groups.map(({ group }) => timingOf(group));
  const after = before.map((timing) => ({ ...timing }));
  const totals = groups.map(({ arrivalMs }, i) => arrivalMs + before[i].delayMs);
  const anchor = totals.indexOf(Math.max(...totals));
  const alignTo = (reference: number, target: number): void => {
    const frequencyHz = crossovers[Math.min(reference, target)];
    after[target] =
      method === 'arrival' || frequencyHz === null
        ? matchArrival(groups[reference], after[reference], groups[target], frequencyHz)
        : matchPhase(groups[reference], after[reference], groups[target], frequencyHz);
  };
  for (let i = anchor - 1; i >= 0; i--) alignTo(i + 1, i);
  for (let i = anchor + 1; i < groups.length; i++) alignTo(i - 1, i);

  const timings = new Map(groups.map(({ group }, i) => [group.id, after[i]]));
  moveAlong(timings, leftOut, project.scene);
  // A delay cannot be negative: the whole system waits instead.
  const shiftMs = Math.max(0, -Math.min(...[...timings.values()].map(({ delayMs }) => delayMs)));
  for (const timing of timings.values()) timing.delayMs = round(timing.delayMs + shiftMs);

  return {
    groups: [...timings].map(([id, timing]) => {
      const previous = timingOf(findGroup(project.scene, id));
      return {
        id,
        ...timing,
        previousDelayMs: previous.delayMs,
        previousInvertPolarity: previous.invertPolarity,
      };
    }),
    pairs: crossovers.flatMap((frequencyHz, i) => {
      if (frequencyHz === null) return [];
      const [low, high] = [groups[i], groups[i + 1]];
      return {
        low: low.group.id,
        high: high.group.id,
        crossoverHz: frequencyHz,
        levelGapDb: computeLevelGap(low, high, octaveAround(frequencyHz)),
        lossBeforeDb: computeLoss(low, before[i], high, before[i + 1], frequencyHz),
        lossAfterDb: computeLoss(low, after[i], high, after[i + 1], frequencyHz),
      };
    }),
    leftOut,
    facingAway: [
      ...leftOut.map(({ id, sameBandAs }) => ({ id, from: sameBandAs })),
      ...groups.slice(1).map(({ group }, i) => ({ id: group.id, from: groups[i].group.id })),
    ].filter(({ id, from }) => {
      const [a, b] = [id, from].map((wanted) => selected.find(({ group }) => group.id === wanted));
      return a !== undefined && b !== undefined && isTurnedAway(a, b);
    }),
  };
}

function timingOf({ dsp }: DspGroup): Timing {
  return { delayMs: dsp.delayMs, invertPolarity: dsp.invertPolarity };
}

function findGroup(scene: ProjectScene, id: string): DspGroup {
  const group = scene.dspGroups.find((candidate) => candidate.id === id);
  if (!group) throw new ToolError(`No group "${id}".`);
  return group;
}

/** Gives each group that was set aside the same change as the one it goes with. */
function moveAlong(
  timings: Map<string, Timing>,
  leftOut: Alignment['leftOut'],
  scene: ProjectScene,
): void {
  // The last one set aside goes with an aligned group; those before it may go with the last one.
  for (const { id, sameBandAs } of [...leftOut].reverse()) {
    const own = timingOf(findGroup(scene, id));
    const previous = timingOf(findGroup(scene, sameBandAs));
    const next = timings.get(sameBandAs) ?? previous;
    timings.set(id, {
      delayMs: own.delayMs + next.delayMs - previous.delayMs,
      invertPolarity: own.invertPolarity !== (next.invertPolarity !== previous.invertPolarity),
    });
  }
}

function selectGroups(scene: ProjectScene, ids: readonly string[] | undefined): DspGroup[] {
  const active = listActiveGroups(scene);
  const wanted = [...new Set(ids ?? active)];
  for (const id of wanted) {
    if (!active.includes(id)) {
      throw new ToolError(
        `No active group "${id}". Groups with a source: ${listForMessage(active)}.`,
      );
    }
  }
  if (wanted.length < 2) {
    throw new ToolError(
      `At least two groups are needed. With a source: ${listForMessage(active)}.`,
    );
  }
  return scene.dspGroups.filter(({ id }) => wanted.includes(id));
}

function observeGroup(project: Project, group: DspGroup, point: PlacedPoint): GroupAtPoint {
  const { scene, speakers } = project;
  const neutral = { ...group, dsp: { ...group.dsp, delayMs: 0, invertPolarity: false } };
  const alone = onlyGroup({ ...scene, dspGroups: [neutral] }, group.id);
  const radiators = expandSceneRadiators(alone, speakers);
  if (radiators.length === 0) {
    const missing = [...alone.pointSources, ...alone.subArrays].map(({ speakerId }) => speakerId);
    throw new ToolError(
      `The group ${group.id} makes no sound: ${listForMessage(new Set(missing))} is neither built in nor stored in the file.`,
    );
  }
  const speedMpS = computeSpeedOfSoundMpS(scene.atmosphere);
  const passbands = radiators.map(({ speaker }) => speaker.passbandHz);
  const { highPass, lowPass } = group.dsp;

  return {
    group,
    lowEdgeHz:
      highPass.topology === 'off'
        ? Math.min(...passbands.map(({ low3dB }) => low3dB))
        : highPass.frequencyHz,
    highEdgeHz:
      lowPass.topology === 'off'
        ? Math.max(...passbands.map(({ high3dB }) => high3dB))
        : lowPass.frequencyHz,
    arrivalMs: Math.min(
      ...radiators.map(
        ({ position, dspChain }) =>
          (distanceVec3(position, point) / speedMpS + dspChain.delaySeconds) * 1000,
      ),
    ),
    aim: {
      x: average(radiators.map(({ basis }) => basis[0])),
      y: average(radiators.map(({ basis }) => basis[3])),
    },
    pressure(frequenciesHz) {
      const mic = { id: 'at', name: 'at', color: '#ffffff', position: point, enabled: true };
      const response = evaluateVirtualMicFromRadiators(mic, alone, radiators, frequenciesHz);
      const pressure = new Float64Array(frequenciesHz.length * 2);
      frequenciesHz.forEach((frequencyHz, k) => {
        const amplitude = 10 ** (response.complexMagnitudeDbSpl[k] / 20);
        // The microphone counts its phase from the first arrival; here every group needs the same origin.
        const phase =
          (response.phaseDeg[k] / 180 - (2 * frequencyHz * response.referenceDelayMs) / 1000) *
          Math.PI;
        pressure[2 * k] = amplitude * Math.cos(phase);
        pressure[2 * k + 1] = amplitude * Math.sin(phase);
      });
      return pressure;
    },
  };
}

/**
 * Keeps the louder of two neighbours that play the same band: the mains and not a front fill, the
 * subwoofers that face the audience and not those turned backwards.
 */
function setAsideSameBand(all: readonly GroupAtPoint[]): {
  readonly groups: readonly GroupAtPoint[];
  readonly leftOut: Alignment['leftOut'];
} {
  const groups = [...all];
  const leftOut: { id: string; sameBandAs: string }[] = [];
  while (groups.length > 2) {
    const i = groups.findIndex(
      (low, at) => at + 1 < groups.length && isSameBand(low, groups[at + 1]),
    );
    if (i < 0) break;
    const [low, high] = [groups[i], groups[i + 1]];
    const common = spread(
      Math.max(low.lowEdgeHz, high.lowEdgeHz),
      Math.min(low.highEdgeHz, high.highEdgeHz),
    );
    const isLowQuieter = computeLevelGap(low, high, common) < 0;
    const [quiet, loud] = isLowQuieter ? [low, high] : [high, low];
    leftOut.push({ id: quiet.group.id, sameBandAs: loud.group.id });
    groups.splice(groups.indexOf(quiet), 1);
  }
  return { groups, leftOut };
}

function isSameBand(a: GroupAtPoint, b: GroupAtPoint): boolean {
  const widest = Math.max(...[a, b].map((g) => Math.log2(g.highEdgeHz / g.lowEdgeHz)));
  const common = Math.log2(
    Math.min(a.highEdgeHz, b.highEdgeHz) / Math.max(a.lowEdgeHz, b.lowEdgeHz),
  );
  return common > MAX_OVERLAP_OCTAVES || common > widest * MAX_OVERLAP_SHARE;
}

/** True for two groups of the same band that aim in opposite directions, more or less. */
function isTurnedAway(a: GroupAtPoint, b: GroupAtPoint): boolean {
  return isSameBand(a, b) && a.aim.x * b.aim.x + a.aim.y * b.aim.y < -0.5;
}

function findCrossover(low: GroupAtPoint, high: GroupAtPoint): number | null {
  const filters = [low.group.dsp.lowPass, high.group.dsp.highPass].filter(
    (filter) => filter.topology !== 'off',
  );
  if (filters.length === 0 || isSameBand(low, high)) return null;
  return Math.sqrt(filters[0].frequencyHz * filters[filters.length - 1].frequencyHz);
}

function noCrossover(low: GroupAtPoint, high: GroupAtPoint): ToolError {
  const [a, b] = [low.group.id, high.group.id];
  const advice = isTurnedAway(low, high)
    ? `They are turned away from each other: ${CARDIOID_ADVICE}. `
    : `If they play the same band, align their first sounds: "groups": ["${a}", "${b}"], "method": "arrival". `;
  return new ToolError(
    `${a} and ${b} have no crossover in common: ${a} goes up to ${formatHertz(low.highEdgeHz)}, ${b} starts at ${formatHertz(high.lowEdgeHz)}. ${advice}` +
      'If they follow each other in frequency, give "crossoverHz" with these two "groups".',
  );
}

/**
 * First arrivals together. At a crossover, the polarity follows the phase of the filters, the rule of
 * the "Auto-Align" button of the app; without one, the target keeps its polarity against the reference.
 */
function matchArrival(
  reference: GroupAtPoint,
  timing: Timing,
  target: GroupAtPoint,
  frequencyHz: number | null,
): Timing {
  const delayMs = reference.arrivalMs + timing.delayMs - target.arrivalMs;
  if (frequencyHz === null) {
    const isReferenceFlipped = timing.invertPolarity !== reference.group.dsp.invertPolarity;
    return { delayMs, invertPolarity: target.group.dsp.invertPolarity !== isReferenceFlipped };
  }
  const phaseOf = ({ group }: GroupAtPoint): number => {
    const chain = compileDspChain({ ...group.dsp, delayMs: 0, invertPolarity: false });
    const response = evaluateCompiledDspAtFrequency(chain, frequencyHz);
    return Math.atan2(response.im, response.re);
  };
  const isOpposed = Math.cos(phaseOf(reference) - phaseOf(target)) < 0;
  return { delayMs, invertPolarity: timing.invertPolarity !== isOpposed };
}

/** The delay within half a period of the first arrival, and the polarity, that give the highest sum. */
function matchPhase(
  reference: GroupAtPoint,
  timing: Timing,
  target: GroupAtPoint,
  crossoverHz: number,
): Timing {
  const frequenciesHz = octaveAround(crossoverHz);
  const a = applyTiming(reference.pressure(frequenciesHz), frequenciesHz, timing);
  const b = target.pressure(frequenciesHz);
  const startMs = matchArrival(reference, timing, target, crossoverHz).delayMs;
  const periodMs = 1000 / crossoverHz;

  // The polarity only changes the sign of the common term of |a + b|².
  const commonTerm = (delayMs: number): number => {
    let sum = 0;
    for (let k = 0; k < frequenciesHz.length; k++) {
      const angle = (-2 * Math.PI * frequenciesHz[k] * delayMs) / 1000;
      const re = b[2 * k] * Math.cos(angle) - b[2 * k + 1] * Math.sin(angle);
      const im = b[2 * k] * Math.sin(angle) + b[2 * k + 1] * Math.cos(angle);
      sum += a[2 * k] * re + a[2 * k + 1] * im;
    }
    return sum;
  };

  let best = startMs;
  let bestTerm = commonTerm(startMs);
  const stepMs = periodMs / DELAY_STEPS;
  for (let i = -DELAY_STEPS / 2; i <= DELAY_STEPS / 2; i++) {
    const term = commonTerm(startMs + i * stepMs);
    if (Math.abs(term) > Math.abs(bestTerm) * (1 + 1e-9)) {
      best = startMs + i * stepMs;
      bestTerm = term;
    }
  }
  for (let half = stepMs / 2; half > 0.002; half /= 2) {
    for (const candidate of [best - half, best + half]) {
      const term = commonTerm(candidate);
      if (Math.abs(term) > Math.abs(bestTerm)) {
        best = candidate;
        bestTerm = term;
      }
    }
  }
  return { delayMs: best, invertPolarity: bestTerm < 0 };
}

/** `10·log10(Σ|A+B|² / Σ(|A|+|B|)²)` over the octave around the crossover. */
function computeLoss(
  low: GroupAtPoint,
  lowTiming: Timing,
  high: GroupAtPoint,
  highTiming: Timing,
  crossoverHz: number,
): number {
  const frequenciesHz = octaveAround(crossoverHz);
  const a = applyTiming(low.pressure(frequenciesHz), frequenciesHz, lowTiming);
  const b = applyTiming(high.pressure(frequenciesHz), frequenciesHz, highTiming);
  let real = 0;
  let ideal = 0;
  for (let k = 0; k < frequenciesHz.length; k++) {
    const [aRe, aIm, bRe, bIm] = [a[2 * k], a[2 * k + 1], b[2 * k], b[2 * k + 1]];
    real += (aRe + bRe) ** 2 + (aIm + bIm) ** 2;
    ideal += (Math.hypot(aRe, aIm) + Math.hypot(bRe, bIm)) ** 2;
  }
  return ideal > 0 ? 10 * Math.log10(Math.max(1e-12, real / ideal)) : 0;
}

/** Level of `low` minus that of `high`, each alone, over `frequenciesHz`. */
function computeLevelGap(
  low: GroupAtPoint,
  high: GroupAtPoint,
  frequenciesHz: Float32Array,
): number {
  const energyOf = (group: GroupAtPoint): number =>
    group.pressure(frequenciesHz).reduce((sum, part) => sum + part * part, 0);
  return 10 * Math.log10(energyOf(low) / energyOf(high));
}

function applyTiming(
  pressure: Float64Array,
  frequenciesHz: Float32Array,
  timing: Timing,
): Float64Array {
  const sign = timing.invertPolarity ? -1 : 1;
  const out = new Float64Array(pressure.length);
  for (let k = 0; k < frequenciesHz.length; k++) {
    const angle = (-2 * Math.PI * frequenciesHz[k] * timing.delayMs) / 1000;
    const [cos, sin] = [Math.cos(angle) * sign, Math.sin(angle) * sign];
    out[2 * k] = pressure[2 * k] * cos - pressure[2 * k + 1] * sin;
    out[2 * k + 1] = pressure[2 * k] * sin + pressure[2 * k + 1] * cos;
  }
  return out;
}

function octaveAround(centerHz: number): Float32Array {
  return spread(centerHz * Math.SQRT1_2, centerHz * Math.SQRT2);
}

/** Frequencies spread evenly on a logarithmic scale. */
function spread(lowHz: number, highHz: number): Float32Array {
  return Float32Array.from(
    { length: FREQUENCY_COUNT },
    (_, i) => lowHz * (highHz / lowHz) ** (i / (FREQUENCY_COUNT - 1)),
  );
}

function average(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** Hundredths of a millisecond, the step of most processors. */
function round(delayMs: number): number {
  return Math.round(delayMs * 100) / 100;
}
