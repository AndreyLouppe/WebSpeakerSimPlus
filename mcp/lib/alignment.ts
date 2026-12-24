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
  readonly lossBeforeDb: number;
  readonly lossAfterDb: number;
}

/** Result of an alignment. */
export interface Alignment {
  readonly groups: readonly GroupTiming[];
  readonly pairs: readonly AlignedPair[];
}

/** One group seen from the point, without its own delay and polarity. */
interface GroupAtPoint {
  readonly group: DspGroup;
  readonly lowEdgeHz: number;
  readonly highEdgeHz: number;
  /** First direct sound. */
  readonly arrivalMs: number;
  /** Complex pressure `[re, im, re, im…]` at the given frequencies. */
  readonly pressure: (frequenciesHz: Float32Array) => Float64Array;
}

interface Timing {
  delayMs: number;
  invertPolarity: boolean;
}

/** Frequencies computed in the octave around a crossover. */
const FREQUENCY_COUNT = 49;
/** Delays tried over one period of the crossover, before the refinement around the best one. */
const DELAY_STEPS = 96;
/** Two bands that overlap by more than this ratio are the same band, not a crossover. */
const MAX_OVERLAP_RATIO = 4;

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
  const groups = selectGroups(project.scene, groupIds)
    .map((group) => observeGroup(project, group, point))
    .sort((a, b) => a.lowEdgeHz * a.highEdgeHz - b.lowEdgeHz * b.highEdgeHz);
  if (crossoverHz !== undefined && groups.length !== 2) {
    throw new ToolError('crossoverHz is for two groups: list them with "groups".');
  }
  const crossovers = groups
    .slice(1)
    .map((high, i) => crossoverHz ?? findCrossover(groups[i], high));

  const before = groups.map(({ group }): Timing => ({
    delayMs: group.dsp.delayMs,
    invertPolarity: group.dsp.invertPolarity,
  }));
  const after = before.map((timing) => ({ ...timing }));
  const totals = groups.map(({ arrivalMs }, i) => arrivalMs + before[i].delayMs);
  const anchor = totals.indexOf(Math.max(...totals));
  const alignTo = (reference: number, target: number): void => {
    const frequencyHz = crossovers[Math.min(reference, target)];
    after[target] =
      method === 'arrival'
        ? matchArrival(groups[reference], after[reference], groups[target], frequencyHz)
        : matchPhase(groups[reference], after[reference], groups[target], frequencyHz);
  };
  for (let i = anchor - 1; i >= 0; i--) alignTo(i + 1, i);
  for (let i = anchor + 1; i < groups.length; i++) alignTo(i - 1, i);

  // A delay cannot be negative: the whole system waits instead.
  const shiftMs = Math.max(0, -Math.min(...after.map(({ delayMs }) => delayMs)));
  for (const timing of after) timing.delayMs = round(timing.delayMs + shiftMs);

  return {
    groups: groups.map(({ group }, i) => ({
      id: group.id,
      ...after[i],
      previousDelayMs: before[i].delayMs,
      previousInvertPolarity: before[i].invertPolarity,
    })),
    pairs: crossovers.map((frequencyHz, i) => ({
      low: groups[i].group.id,
      high: groups[i + 1].group.id,
      crossoverHz: frequencyHz,
      lossBeforeDb: computeLoss(groups[i], before[i], groups[i + 1], before[i + 1], frequencyHz),
      lossAfterDb: computeLoss(groups[i], after[i], groups[i + 1], after[i + 1], frequencyHz),
    })),
  };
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
    pressure(frequenciesHz) {
      const mic = { id: 'at', name: 'at', color: '#ffffff', position: point, enabled: true };
      const response = evaluateVirtualMicFromRadiators(mic, alone, radiators, frequenciesHz);
      const pressure = new Float64Array(frequenciesHz.length * 2);
      frequenciesHz.forEach((frequencyHz, k) => {
        const amplitude = 10 ** (response.magnitudeDbSpl[k] / 20);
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

function findCrossover(low: GroupAtPoint, high: GroupAtPoint): number {
  const { lowPass } = low.group.dsp;
  const { highPass } = high.group.dsp;
  const filters = [lowPass, highPass].filter((filter) => filter.topology !== 'off');
  const isSameBand = low.highEdgeHz / high.lowEdgeHz > MAX_OVERLAP_RATIO;
  if (filters.length === 0 || isSameBand) {
    const [a, b] = [low.group.id, high.group.id];
    throw new ToolError(
      `${a} and ${b} have no crossover in common: ${a} goes up to ${formatHertz(low.highEdgeHz)}, ${b} starts at ${formatHertz(high.lowEdgeHz)}. ` +
        `Align them alone, with "groups": ["${a}", "${b}"] and "crossoverHz", or list only groups that follow each other in frequency.`,
    );
  }
  return Math.sqrt(filters[0].frequencyHz * filters[filters.length - 1].frequencyHz);
}

/** Same rule as the "Auto-Align" button of the app: first arrivals together, polarity from the filters. */
function matchArrival(
  reference: GroupAtPoint,
  timing: Timing,
  target: GroupAtPoint,
  frequencyHz: number,
): Timing {
  const phaseOf = ({ group }: GroupAtPoint): number => {
    const chain = compileDspChain({ ...group.dsp, delayMs: 0, invertPolarity: false });
    const response = evaluateCompiledDspAtFrequency(chain, frequencyHz);
    return Math.atan2(response.im, response.re);
  };
  const isOpposed = Math.cos(phaseOf(reference) - phaseOf(target)) < 0;
  return {
    delayMs: reference.arrivalMs + timing.delayMs - target.arrivalMs,
    invertPolarity: timing.invertPolarity !== isOpposed,
  };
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
  return Float32Array.from(
    { length: FREQUENCY_COUNT },
    (_, i) => centerHz * 2 ** (i / (FREQUENCY_COUNT - 1) - 0.5),
  );
}

/** Hundredths of a millisecond, the step of most processors. */
function round(delayMs: number): number {
  return Math.round(delayMs * 100) / 100;
}
