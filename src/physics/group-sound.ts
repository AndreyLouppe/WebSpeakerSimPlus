// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** What one DSP group sounds like at one point, and how two groups share the frequency range. */

import { computeSpeedOfSoundMpS } from 'stagebus/acoustics';
import type { SpeakerDefinition } from '../library/speaker-schema.js';
import { readActiveGlobalFilter, readGroupDsp } from '../model/filter-chain.js';
import { mapLineArrays, readLineArrays, withLineArrays } from '../model/line-arrays.js';
import { listSources } from '../model/object-sets.js';
import type { DspGroup, ProjectScene } from '../model/project-types.js';
import { expandSceneRadiators } from './radiator-expander.js';
import { distanceVec3, type Vec3 } from './transform3d.js';
import { evaluateVirtualMicFromRadiators } from './virtual-mic-solver.js';

/** One group seen from the point, without its own delay and polarity. */
export interface GroupAtPoint {
  readonly group: DspGroup;
  readonly lowEdgeHz: number;
  readonly highEdgeHz: number;
  /** First direct sound. */
  readonly arrivalMs: number;
  /** Where the group aims on average, in the plan; short when its boxes aim in all directions. */
  readonly aim: { readonly x: number; readonly y: number };
  /** Complex pressure `[re, im, re, im…]` at the given frequencies. */
  readonly pressure: (frequenciesHz: Float32Array) => Float64Array;
  /** The same over the octave around `centerHz`, computed once for each. */
  readonly pressureAround: (centerHz: number) => Float64Array;
}

/** Frequencies computed in a band. */
const FREQUENCY_COUNT = 49;
/** Two bands with more than this in common are the same band, not two sides of a crossover. */
const MAX_OVERLAP_OCTAVES = 2;
/** The same limit for narrow bands, as a share of the wider one. */
const MAX_OVERLAP_SHARE = 0.5;
/** Unless one band starts and ends this much higher: a kick that overlaps the subwoofer below it. */
const MIN_STAGGER_OCTAVES = 1 / 3;
/** Subwoofers and kicks end below this. Tops that face each other are no cardioid. */
const MAX_CARDIOID_EDGE_HZ = 500;

/** Listens to one group alone at `point`. Null when it makes no sound. */
export function observeGroup(
  scene: ProjectScene,
  speakers: ReadonlyMap<string, SpeakerDefinition>,
  group: DspGroup,
  point: Vec3,
): GroupAtPoint | null {
  const neutral = { ...group, dsp: { ...group.dsp, delayMs: 0, invertPolarity: false } };
  const alone = onlyGroup({ ...scene, dspGroups: [neutral] }, group.id);
  const radiators = expandSceneRadiators(alone, speakers);
  if (radiators.length === 0) return null;
  const speedMpS = computeSpeedOfSoundMpS(scene.atmosphere);
  const passbands = radiators.map(({ speaker }) => speaker.passbandHz);
  const { highPass, lowPass } = readGroupDsp(group);

  const pressure = (frequenciesHz: Float32Array): Float64Array => {
    const mic = { id: 'at', name: 'at', color: '#ffffff', position: point, enabled: true };
    const response = evaluateVirtualMicFromRadiators(mic, alone, radiators, frequenciesHz);
    const out = new Float64Array(frequenciesHz.length * 2);
    frequenciesHz.forEach((frequencyHz, k) => {
      const amplitude = 10 ** (response.complexMagnitudeDbSpl[k] / 20);
      // The microphone counts its phase from the first arrival; here every group needs the same origin.
      const phase =
        (response.phaseDeg[k] / 180 - (2 * frequencyHz * response.referenceDelayMs) / 1000) *
        Math.PI;
      out[2 * k] = amplitude * Math.cos(phase);
      out[2 * k + 1] = amplitude * Math.sin(phase);
    });
    return out;
  };
  const octaves = new Map<number, Float64Array>();

  return {
    group,
    ...narrowByGlobalFilter(
      scene,
      highPass.topology === 'off'
        ? Math.min(...passbands.map(({ low3dB }) => low3dB))
        : highPass.frequencyHz,
      lowPass.topology === 'off'
        ? Math.max(...passbands.map(({ high3dB }) => high3dB))
        : lowPass.frequencyHz,
    ),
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
    pressure,
    pressureAround(centerHz) {
      let known = octaves.get(centerHz);
      if (!known) {
        known = pressure(octaveAround(centerHz));
        octaves.set(centerHz, known);
      }
      return known;
    },
  };
}

/** The band that the global filter leaves of one; the whole of it when it would leave nothing. */
function narrowByGlobalFilter(
  scene: ProjectScene,
  lowEdgeHz: number,
  highEdgeHz: number,
): Pick<GroupAtPoint, 'lowEdgeHz' | 'highEdgeHz'> {
  const global = readActiveGlobalFilter(scene);
  const from = global && global.highPass.topology !== 'off' ? global.highPass.frequencyHz : 0;
  const to = global && global.lowPass.topology !== 'off' ? global.lowPass.frequencyHz : Infinity;
  const low = Math.max(lowEdgeHz, from);
  const high = Math.min(highEdgeHz, to);
  return low < high ? { lowEdgeHz: low, highEdgeHz: high } : { lowEdgeHz, highEdgeHz };
}

/** A group as `observeGroup` hears it; one that is not heard, as if it and all its sources were on. */
export function observeEvenMuted(
  scene: ProjectScene,
  speakers: ReadonlyMap<string, SpeakerDefinition>,
  group: DspGroup,
  point: Vec3,
): GroupAtPoint | null {
  if (listActiveGroups(scene).includes(group.id)) {
    return observeGroup(scene, speakers, group, point);
  }
  const unmute = <T extends { readonly muted: boolean }>(source: T): T => ({
    ...source,
    muted: false,
  });
  const own = onlyGroup(scene, group.id);
  const sound = observeGroup(
    {
      ...mapLineArrays(own, unmute),
      pointSources: own.pointSources.map(unmute),
      subArrays: own.subArrays.map(unmute),
    },
    speakers,
    { ...group, dsp: { ...group.dsp, muted: false } },
    point,
  );
  return sound && { ...sound, group };
}

/** The scene with the sources of one group alone. */
export function onlyGroup(scene: ProjectScene, groupId: string): ProjectScene {
  const lineArrays = readLineArrays(scene).filter((source) => source.dspGroupId === groupId);
  return {
    ...withLineArrays(scene, lineArrays),
    pointSources: scene.pointSources.filter((source) => source.dspGroupId === groupId),
    subArrays: scene.subArrays.filter((source) => source.dspGroupId === groupId),
  };
}

/** Groups that have a source that is not muted. */
export function listActiveGroups(scene: ProjectScene): string[] {
  const used = new Set(
    listSources(scene)
      .filter((source) => !source.muted)
      .map((source) => source.dspGroupId),
  );
  return scene.dspGroups.filter(({ id, dsp }) => used.has(id) && !dsp.muted).map(({ id }) => id);
}

/** True when two groups cover much of the same frequencies. */
export function isSameBand(a: GroupAtPoint, b: GroupAtPoint): boolean {
  const widest = Math.max(...[a, b].map((g) => Math.log2(g.highEdgeHz / g.lowEdgeHz)));
  const common = Math.log2(
    Math.min(a.highEdgeHz, b.highEdgeHz) / Math.max(a.lowEdgeHz, b.lowEdgeHz),
  );
  if (common > MAX_OVERLAP_OCTAVES) return true;
  const startGap = Math.log2(b.lowEdgeHz / a.lowEdgeHz);
  const endGap = Math.log2(b.highEdgeHz / a.highEdgeHz);
  const isStaggered =
    startGap * endGap > 0 && Math.min(Math.abs(startGap), Math.abs(endGap)) >= MIN_STAGGER_OCTAVES;
  return common > widest * MAX_OVERLAP_SHARE && !isStaggered;
}

/** True for two groups of the same band that aim in opposite directions, more or less. */
export function isTurnedAway(a: GroupAtPoint, b: GroupAtPoint): boolean {
  return isSameBand(a, b) && a.aim.x * b.aim.x + a.aim.y * b.aim.y < -0.5;
}

/** True for two groups of low boxes, of the same band, that aim in opposite directions. */
export function formsCardioid(a: GroupAtPoint, b: GroupAtPoint): boolean {
  return Math.max(a.highEdgeHz, b.highEdgeHz) <= MAX_CARDIOID_EDGE_HZ && isTurnedAway(a, b);
}

/** Centre of the lowest octave that both groups play. Null when they have nothing in common. */
export function findLowestSharedOctave(a: GroupAtPoint, b: GroupAtPoint): number | null {
  const lowHz = Math.max(a.lowEdgeHz, b.lowEdgeHz);
  const highHz = Math.min(a.highEdgeHz, b.highEdgeHz);
  return highHz > lowHz ? Math.min(lowHz * Math.SQRT2, Math.sqrt(lowHz * highHz)) : null;
}

/** Frequency where the filters hand over from `low` to `high`. Null without filters, or for the same band. */
export function findCrossover(low: GroupAtPoint, high: GroupAtPoint): number | null {
  const filters = [readGroupDsp(low.group).lowPass, readGroupDsp(high.group).highPass].filter(
    (filter) => filter.topology !== 'off',
  );
  if (filters.length === 0 || isSameBand(low, high)) return null;
  return Math.sqrt(filters[0].frequencyHz * filters[filters.length - 1].frequencyHz);
}

/** Order of two groups, from low to high frequency. */
export function orderByBand(a: GroupAtPoint, b: GroupAtPoint): number {
  return a.lowEdgeHz * a.highEdgeHz - b.lowEdgeHz * b.highEdgeHz;
}

/** Frequencies of the octave around `centerHz`. */
export function octaveAround(centerHz: number): Float32Array {
  return spread(centerHz * Math.SQRT1_2, centerHz * Math.SQRT2);
}

/** Frequencies spread evenly on a logarithmic scale. */
export function spread(lowHz: number, highHz: number): Float32Array {
  return Float32Array.from(
    { length: FREQUENCY_COUNT },
    (_, i) => lowHz * (highHz / lowHz) ** (i / (FREQUENCY_COUNT - 1)),
  );
}

function average(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
