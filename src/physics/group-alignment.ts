// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Delay and polarity that bring the sound of one DSP group in phase with that of another, at one point. */

import { computeSpeedOfSoundMpS } from 'stagebus/acoustics';
import { compileDspChain, evaluateCompiledDspAtFrequency } from 'stagebus/dsp';
import type { SpeakerDefinition } from '../library/speaker-schema.js';
import type { DspGroup, ProjectScene } from '../model/project-types.js';
import {
  findCrossover,
  isTurnedAway,
  observeGroup,
  octaveAround,
  orderByBand,
  type GroupAtPoint,
} from './group-sound.js';
import { expandSceneRadiators } from './radiator-expander.js';
import {
  computeTimeAlignmentAtPoint,
  type TimeAlignmentRecommendation,
} from './sub-array-designer.js';
import type { Vec3 } from './transform3d.js';

/** What an alignment changes in a group. */
export interface GroupSetting {
  readonly delayMs: number;
  readonly invertPolarity: boolean;
}

/** Why there is nothing to apply. */
export type AlignmentObstacle = 'same-group' | 'silent' | 'turned-away' | 'aligned';

/** Settings that align a target group with a reference group. */
export interface GroupAlignmentPreview {
  readonly refGroup: DspGroup | undefined;
  readonly targetGroup: DspGroup | undefined;
  readonly refGroupId: string;
  readonly targetGroupId: string;
  /** Null when first arrivals are brought together. */
  readonly frequencyHz: number | null;
  /**
   * Settings after, in hundredths of a millisecond; a reference that does not have to wait keeps its
   * own. Null when a group is missing or silent.
   */
  readonly after: { readonly reference: GroupSetting; readonly target: GroupSetting } | null;
  /** Below a sum in perfect phase, in dB, 0 or less. Null without a frequency. */
  readonly loss: { readonly beforeDb: number; readonly afterDb: number } | null;
  readonly obstacle: AlignmentObstacle | null;
  /**
   * First arrivals together, with the polarity of the filters alone: not what the button applies, but
   * what the tests of F26 compare the method `arrival` of the MCP server with.
   */
  readonly recommendation: TimeAlignmentRecommendation | null;
}

/** Delays tried over one period of the crossover, before the refinement around the best one. */
const DELAY_STEPS = 96;

/**
 * Aligns the target group with the reference group at `micPosition`. `requestedFrequencyHz` null: the
 * crossover of the two groups, if there is one. The target never gets a negative delay: the reference
 * waits instead.
 */
export function computeGroupAlignmentPreview(
  scene: ProjectScene,
  speakerMap: ReadonlyMap<string, SpeakerDefinition>,
  requestedRefGroupId: string,
  requestedTargetGroupId: string,
  micPosition: Vec3,
  requestedFrequencyHz: number | null,
): GroupAlignmentPreview {
  const groups = scene.dspGroups;
  const refGroup = groups.find((g) => g.id === requestedRefGroupId) ?? groups[0];
  const refGroupId = refGroup?.id ?? '';
  const targetGroup =
    groups.find((g) => g.id === requestedTargetGroupId && g.id !== refGroupId) ??
    groups.find((g) => g.id !== refGroupId) ??
    refGroup;
  const chosen = { refGroup, targetGroup, refGroupId, targetGroupId: targetGroup?.id ?? '' };
  const nothing = { frequencyHz: null, after: null, loss: null, recommendation: null };
  if (refGroup === targetGroup) return { ...chosen, ...nothing, obstacle: 'same-group' };

  const reference = observeGroup(scene, speakerMap, refGroup, micPosition);
  const target = observeGroup(scene, speakerMap, targetGroup, micPosition);
  if (!reference || !target) return { ...chosen, ...nothing, obstacle: 'silent' };

  const [low, high] = [reference, target].sort(orderByBand);
  const frequencyHz = requestedFrequencyHz ?? findCrossover(low, high);
  const before = { reference: settingOf(refGroup), target: settingOf(targetGroup) };
  const matched =
    frequencyHz === null
      ? matchArrival(reference, before.reference, target, null)
      : matchPhase(reference, before.reference, target, frequencyHz);
  const missingMs = Math.max(0, -roundDelayMs(matched.delayMs));
  const after = {
    reference:
      missingMs > 0
        ? {
            ...before.reference,
            delayMs: roundDelayMs(before.reference.delayMs - matched.delayMs),
          }
        : before.reference,
    target: { ...matched, delayMs: Math.max(0, roundDelayMs(matched.delayMs)) },
  };
  const lossOf = (setting: typeof before, atHz: number): number =>
    Math.min(0, computeLoss(reference, setting.reference, target, setting.target, atHz));

  return {
    ...chosen,
    frequencyHz,
    after,
    loss:
      frequencyHz === null
        ? null
        : { beforeDb: lossOf(before, frequencyHz), afterDb: lossOf(after, frequencyHz) },
    obstacle: isTurnedAway(low, high)
      ? 'turned-away'
      : missingMs === 0 && isSameSetting(before.target, after.target)
        ? 'aligned'
        : null,
    recommendation: recommendFirstArrival(
      scene,
      speakerMap,
      refGroup,
      targetGroup,
      micPosition,
      frequencyHz,
    ),
  };
}

/** Hundredths of a millisecond, the step of most processors. */
export function roundDelayMs(delayMs: number): number {
  return Math.round(delayMs * 100) / 100;
}

function settingOf({ dsp }: DspGroup): GroupSetting {
  return { delayMs: dsp.delayMs, invertPolarity: dsp.invertPolarity };
}

function isSameSetting(a: GroupSetting, b: GroupSetting): boolean {
  return (
    roundDelayMs(a.delayMs) === roundDelayMs(b.delayMs) && a.invertPolarity === b.invertPolarity
  );
}

/** First arrivals together, for `GroupAlignmentPreview.recommendation`. */
function recommendFirstArrival(
  scene: ProjectScene,
  speakerMap: ReadonlyMap<string, SpeakerDefinition>,
  refGroup: DspGroup,
  targetGroup: DspGroup,
  micPosition: Vec3,
  frequencyHz: number | null,
): TimeAlignmentRecommendation {
  const radiators = expandSceneRadiators(scene, speakerMap);
  // Without the own delay of the target, a second run gives the same delay again.
  const sourcesOf = (group: DspGroup, ownDelayMs: number) =>
    radiators
      .filter((r) => r.dspGroupId === group.id)
      .map((r) => ({
        position: r.position,
        electronicDelayMs: Math.max(0, r.dspChain.delaySeconds * 1000 - ownDelayMs),
      }));
  return computeTimeAlignmentAtPoint(
    sourcesOf(refGroup, 0),
    sourcesOf(targetGroup, targetGroup.dsp.delayMs),
    micPosition,
    computeSpeedOfSoundMpS(scene.atmosphere),
    frequencyHz === null
      ? 0
      : filterPhaseAt(refGroup, frequencyHz) - filterPhaseAt(targetGroup, frequencyHz),
  );
}

/** Phase in radians of the filters of a group, without its delay and polarity. */
function filterPhaseAt(group: DspGroup, frequencyHz: number): number {
  const chain = compileDspChain({ ...group.dsp, delayMs: 0, invertPolarity: false });
  const response = evaluateCompiledDspAtFrequency(chain, frequencyHz);
  return Math.atan2(response.im, response.re);
}

/**
 * First arrivals together. At a crossover, the polarity follows the phase of the filters; without
 * one, the target keeps its polarity against the reference.
 */
export function matchArrival(
  reference: GroupAtPoint,
  setting: GroupSetting,
  target: GroupAtPoint,
  frequencyHz: number | null,
): GroupSetting {
  const delayMs = reference.arrivalMs + setting.delayMs - target.arrivalMs;
  if (frequencyHz === null) {
    const isReferenceFlipped = setting.invertPolarity !== reference.group.dsp.invertPolarity;
    return { delayMs, invertPolarity: target.group.dsp.invertPolarity !== isReferenceFlipped };
  }
  const phaseGap =
    filterPhaseAt(reference.group, frequencyHz) - filterPhaseAt(target.group, frequencyHz);
  const isOpposed = Math.cos(phaseGap) < 0;
  return { delayMs, invertPolarity: setting.invertPolarity !== isOpposed };
}

/** The delay within half a period of the first arrival, and the polarity, that give the highest sum. */
export function matchPhase(
  reference: GroupAtPoint,
  setting: GroupSetting,
  target: GroupAtPoint,
  crossoverHz: number,
): GroupSetting {
  const frequenciesHz = octaveAround(crossoverHz);
  const a = applySetting(reference.pressureAround(crossoverHz), frequenciesHz, setting);
  const b = target.pressureAround(crossoverHz);
  const startMs = matchArrival(reference, setting, target, crossoverHz).delayMs;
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
export function computeLoss(
  low: GroupAtPoint,
  lowSetting: GroupSetting,
  high: GroupAtPoint,
  highSetting: GroupSetting,
  crossoverHz: number,
): number {
  const frequenciesHz = octaveAround(crossoverHz);
  const a = applySetting(low.pressureAround(crossoverHz), frequenciesHz, lowSetting);
  const b = applySetting(high.pressureAround(crossoverHz), frequenciesHz, highSetting);
  let real = 0;
  let ideal = 0;
  for (let k = 0; k < frequenciesHz.length; k++) {
    const [aRe, aIm, bRe, bIm] = [a[2 * k], a[2 * k + 1], b[2 * k], b[2 * k + 1]];
    real += (aRe + bRe) ** 2 + (aIm + bIm) ** 2;
    ideal += (Math.hypot(aRe, aIm) + Math.hypot(bRe, bIm)) ** 2;
  }
  return ideal > 0 ? 10 * Math.log10(Math.max(1e-12, real / ideal)) : 0;
}

/** The pressure of a group with its delay and polarity. */
function applySetting(
  pressure: Float64Array,
  frequenciesHz: Float32Array,
  setting: GroupSetting,
): Float64Array {
  const sign = setting.invertPolarity ? -1 : 1;
  const out = new Float64Array(pressure.length);
  for (let k = 0; k < frequenciesHz.length; k++) {
    const angle = (-2 * Math.PI * frequenciesHz[k] * setting.delayMs) / 1000;
    const [cos, sin] = [Math.cos(angle) * sign, Math.sin(angle) * sign];
    out[2 * k] = pressure[2 * k] * cos - pressure[2 * k + 1] * sin;
    out[2 * k + 1] = pressure[2 * k] * sin + pressure[2 * k + 1] * cos;
  }
  return out;
}
