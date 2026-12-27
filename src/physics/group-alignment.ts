// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Delay and polarity that bring the sound of one DSP group in phase with that of another, at one point. */

import { computeSpeedOfSoundMpS } from 'stagebus/acoustics';
import { evaluateCompiledDspAtFrequency } from 'stagebus/dsp';
import type { SpeakerDefinition } from '../library/speaker-schema.js';
import { compileGroupChain } from '../model/filter-chain.js';
import type { DspGroup, ProjectScene } from '../model/project-types.js';
import {
  findCrossover,
  findLowestSharedOctave,
  formsCardioid,
  isSameBand,
  listActiveGroups,
  observeEvenMuted,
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
export type AlignmentObstacle = 'same-group' | 'silent' | 'turned-away' | 'aligned' | 'worse';

/** What is lost against a sum in perfect phase, over an octave, in dB, 0 or less. */
export interface AlignmentLoss {
  readonly aroundHz: number;
  readonly beforeDb: number;
  readonly afterDb: number;
}

/** A group that neither is aligned nor moves along, and that no longer is in phase afterwards. */
export interface DisturbedGroup extends AlignmentLoss {
  readonly group: DspGroup;
  /** The group that moves away from it. */
  readonly from: DspGroup;
  /** Not heard now: it is out of phase once it is on again. */
  readonly isMuted: boolean;
}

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
  /** Around the crossover, or in the lowest octave of a band in common. */
  readonly loss: AlignmentLoss | null;
  /** The backward half of a cardioid gets the same change as the half that it belongs to, muted or not. */
  readonly followers: readonly {
    readonly group: DspGroup;
    readonly after: GroupSetting;
    readonly isMuted: boolean;
  }[];
  readonly disturbed: readonly DisturbedGroup[];
  /** The one that is too quiet there for its phase to matter, with its distance in dB. */
  readonly inaudible: { readonly group: DspGroup; readonly belowDb: number } | null;
  readonly obstacle: AlignmentObstacle | null;
  /**
   * First arrivals together, with the polarity of the filters alone: not what the button applies, but
   * what the tests of F26 compare the method `arrival` of the MCP server with.
   */
  readonly recommendation: TimeAlignmentRecommendation | null;
}

/** Delays tried over one period of the crossover, before the refinement around the best one. */
const DELAY_STEPS = 96;
/** Two groups in line within the rounding of both delays are left alone. */
const SAME_DELAY_MS = 0.011;
/** Without a crossover the polarity stays; first arrivals together may then cancel the sound. */
const MAX_WORSENING_DB = 3;
/** A group that loses less than this against a moved one is not mentioned. */
const MIN_DISTURBANCE_DB = 0.5;
/** Groups further apart in frequency than this do not meet. */
const MAX_GAP_OCTAVES = 0.5;
/** At this distance in level, the phase changes the sum by 1.5 dB at most. */
const INAUDIBLE_DB = 15;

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
  const chosen = chooseGroups(scene, requestedRefGroupId, requestedTargetGroupId);
  const { refGroup, targetGroup } = chosen;
  const nothing = {
    frequencyHz: null,
    after: null,
    loss: null,
    followers: [],
    disturbed: [],
    inaudible: null,
    recommendation: null,
  };
  if (!refGroup || !targetGroup || refGroup === targetGroup) {
    return { ...chosen, ...nothing, obstacle: 'same-group' };
  }

  const refAlone = observeGroup(scene, speakerMap, refGroup, micPosition);
  const targetAlone = observeGroup(scene, speakerMap, targetGroup, micPosition);
  if (!refAlone || !targetAlone) return { ...chosen, ...nothing, obstacle: 'silent' };
  const others = scene.dspGroups
    .filter((group) => group !== refGroup && group !== targetGroup)
    .flatMap((group) => observeEvenMuted(scene, speakerMap, group, micPosition) ?? []);
  const heardIds = new Set(listActiveGroups(scene));
  const isHeard = ({ group }: GroupAtPoint): boolean => heardIds.has(group.id);
  const refTeam = others.filter((other) => formsCardioid(other, refAlone));
  const targetTeam = others.filter(
    (other) => !refTeam.includes(other) && formsCardioid(other, targetAlone),
  );
  // Those that are muted move along, but only what is heard is aligned
  const reference = joinTeam(refAlone, refTeam.filter(isHeard));
  const target = joinTeam(targetAlone, targetTeam.filter(isHeard));

  const [low, high] = [reference, target].sort(orderByBand);
  const frequencyHz = requestedFrequencyHz ?? findCrossover(low, high);
  const before = { reference: settingOf(refGroup), target: settingOf(targetGroup) };
  const matched =
    frequencyHz === null
      ? matchArrival(reference, before.reference, target, null)
      : matchPhase(reference, before.reference, target, frequencyHz);
  const isInLine =
    Math.abs(matched.delayMs - before.target.delayMs) <= SAME_DELAY_MS &&
    matched.invertPolarity === before.target.invertPolarity;

  const targetChangeMs = isInLine ? 0 : matched.delayMs - before.target.delayMs;
  const earliestMs = Math.min(
    ...[targetAlone, ...targetTeam].map(({ group }) => group.dsp.delayMs + targetChangeMs),
  );
  const waitMs = Math.max(0, -roundDelayMs(earliestMs)) > 0 ? -earliestMs : 0;
  const move = (setting: GroupSetting, changeMs: number, isFlipped: boolean): GroupSetting => ({
    // What does not move keeps its exact delay
    delayMs:
      changeMs === 0 ? setting.delayMs : Math.max(0, roundDelayMs(setting.delayMs + changeMs)),
    invertPolarity: setting.invertPolarity !== isFlipped,
  });
  const isFlipped = matched.invertPolarity !== before.target.invertPolarity;
  const after = {
    reference: move(before.reference, waitMs, false),
    target: move(before.target, targetChangeMs + waitMs, isFlipped),
  };
  const followers = [
    ...(waitMs > 0 ? refTeam : []).map((member) => ({
      group: member.group,
      after: move(settingOf(member.group), waitMs, false),
      isMuted: !isHeard(member),
    })),
    ...(isInLine ? [] : targetTeam).map((member) => ({
      group: member.group,
      after: move(settingOf(member.group), targetChangeMs + waitMs, isFlipped),
      isMuted: !isHeard(member),
    })),
  ];
  const lossHz = frequencyHz ?? (isSameBand(low, high) ? findLowestSharedOctave(low, high) : null);
  const loss =
    lossHz === null
      ? null
      : compareLoss(
          reference,
          before.reference,
          after.reference,
          target,
          before.target,
          after.target,
          lossHz,
        );
  const isWorse =
    frequencyHz === null && loss !== null && loss.afterDb < loss.beforeDb - MAX_WORSENING_DB;

  return {
    ...chosen,
    frequencyHz,
    after,
    loss,
    followers,
    disturbed: others
      .filter((other) => !refTeam.includes(other) && !targetTeam.includes(other))
      .flatMap((other) => {
        const disturbance =
          findDisturbance(other, target, before.target, after.target) ??
          findDisturbance(other, reference, before.reference, after.reference);
        return disturbance ? [{ ...disturbance, isMuted: !isHeard(other) }] : [];
      }),
    inaudible: frequencyHz === null ? null : findInaudible(reference, target, frequencyHz),
    obstacle: formsCardioid(refAlone, targetAlone)
      ? 'turned-away'
      : isInLine
        ? 'aligned'
        : isWorse
          ? 'worse'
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

/** The two groups to align: those asked for, or the first ones that differ. */
export function chooseGroups(
  { dspGroups: groups }: ProjectScene,
  requestedRefGroupId: string,
  requestedTargetGroupId: string,
): Pick<GroupAlignmentPreview, 'refGroup' | 'targetGroup' | 'refGroupId' | 'targetGroupId'> {
  const refGroup = groups.find((g) => g.id === requestedRefGroupId) ?? groups[0];
  const refGroupId = refGroup?.id ?? '';
  const targetGroup =
    groups.find((g) => g.id === requestedTargetGroupId && g.id !== refGroupId) ??
    groups.find((g) => g.id !== refGroupId) ??
    refGroup;
  return { refGroup, targetGroup, refGroupId, targetGroupId: targetGroup?.id ?? '' };
}

/** A group with the sound of those that move along, which keep their delay and polarity against it. */
function joinTeam(leader: GroupAtPoint, team: readonly GroupAtPoint[]): GroupAtPoint {
  if (team.length === 0) return leader;
  const own = settingOf(leader.group);
  return {
    ...leader,
    pressureAround(centerHz) {
      const sum = Float64Array.from(leader.pressureAround(centerHz));
      for (const member of team) {
        const setting = settingOf(member.group);
        applySetting(member.pressureAround(centerHz), octaveAround(centerHz), {
          delayMs: setting.delayMs - own.delayMs,
          invertPolarity: setting.invertPolarity !== own.invertPolarity,
        }).forEach((part, i) => {
          sum[i] += part;
        });
      }
      return sum;
    },
  };
}

function compareLoss(
  a: GroupAtPoint,
  aBefore: GroupSetting,
  aAfter: GroupSetting,
  b: GroupAtPoint,
  bBefore: GroupSetting,
  bAfter: GroupSetting,
  aroundHz: number,
): AlignmentLoss {
  return {
    aroundHz,
    beforeDb: Math.min(0, computeLoss(a, aBefore, b, bBefore, aroundHz)),
    afterDb: Math.min(0, computeLoss(a, aAfter, b, bAfter, aroundHz)),
  };
}

/** What `other`, which stays, loses with `moved`. Null when it is little, or when they do not meet. */
export function findDisturbance(
  other: GroupAtPoint,
  moved: GroupAtPoint,
  before: GroupSetting,
  after: GroupSetting,
): Omit<DisturbedGroup, 'isMuted'> | null {
  if (before.delayMs === after.delayMs && before.invertPolarity === after.invertPolarity) {
    return null;
  }
  const [low, high] = [other, moved].sort(orderByBand);
  if (Math.log2(high.lowEdgeHz / low.highEdgeHz) > MAX_GAP_OCTAVES) return null;
  const aroundHz = findCrossover(low, high) ?? findLowestSharedOctave(low, high);
  if (aroundHz === null) return null;
  const own = settingOf(other.group);
  const loss = compareLoss(other, own, own, moved, before, after, aroundHz);
  return loss.afterDb < loss.beforeDb - MIN_DISTURBANCE_DB
    ? { group: other.group, from: moved.group, ...loss }
    : null;
}

function findInaudible(
  a: GroupAtPoint,
  b: GroupAtPoint,
  aroundHz: number,
): GroupAlignmentPreview['inaudible'] {
  const [levelA, levelB] = [a, b].map(
    (group) =>
      10 *
      Math.log10(
        Math.max(
          1e-30,
          group.pressureAround(aroundHz).reduce((sum, part) => sum + part * part, 0),
        ),
      ),
  );
  const belowDb = Math.abs(levelA - levelB);
  return belowDb > INAUDIBLE_DB ? { group: (levelA < levelB ? a : b).group, belowDb } : null;
}

/** Hundredths of a millisecond, the step of most processors. */
export function roundDelayMs(delayMs: number): number {
  return Math.round(delayMs * 100) / 100;
}

function settingOf({ dsp }: DspGroup): GroupSetting {
  return { delayMs: dsp.delayMs, invertPolarity: dsp.invertPolarity };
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

/**
 * Phase in radians of the filters of a group, without its delay and polarity. The global filter is left
 * out: it turns the phase of both groups alike.
 */
function filterPhaseAt(group: DspGroup, frequencyHz: number): number {
  const chain = compileGroupChain(
    {},
    { ...group, dsp: { ...group.dsp, delayMs: 0, invertPolarity: false } },
  );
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
