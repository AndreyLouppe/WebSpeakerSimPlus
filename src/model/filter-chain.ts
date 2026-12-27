// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** The filter of the whole system, the bypass, and the chain that a loudspeaker of a group gets. No DOM. */

import {
  DEFAULT_SOURCE_DSP_CONFIG,
  compileDspChain,
  type BiquadFilterType,
  type CompiledDspChain,
  type CrossoverFilterConfig,
  type CrossoverTopology,
  type ParametricEqBand,
  type SourceDspConfig,
} from 'stagebus/dsp';
import type { DspGroup, ProjectScene } from './project-types.js';

/** One filter for every loudspeaker, on top of that of its group. Read it with `readGlobalFilter`. */
export interface GlobalFilter {
  readonly gainDb: number;
  readonly highPass: CrossoverFilterConfig;
  readonly lowPass: CrossoverFilterConfig;
  readonly eqBands: readonly ParametricEqBand[];
  /** All of it off, the gain too. */
  readonly bypassed: boolean;
}

/** As a project holds it: without what has its default. */
export type StoredGlobalFilter = Partial<Omit<GlobalFilter, 'bypassed'>> & {
  readonly bypassed?: true;
};

/** Equaliser bands of a group or of the global filter that the app offers. */
export const MAX_EQ_BANDS = 8;

/** How the global filter is called, in the app, in captions, in the report and in answers. */
export const GLOBAL_FILTER_NAME = 'Global Filter';

const { highPass: NO_HIGH_PASS, lowPass: NO_LOW_PASS } = DEFAULT_SOURCE_DSP_CONFIG;

/** What an absent global filter counts as. */
export const NEUTRAL_GLOBAL_FILTER: GlobalFilter = {
  gainDb: 0,
  highPass: NO_HIGH_PASS,
  lowPass: NO_LOW_PASS,
  eqBands: [],
  bypassed: false,
};

const TOPOLOGIES = {
  off: true,
  'butterworth-12': true,
  'butterworth-18': true,
  'butterworth-24': true,
  'butterworth-48': true,
  'linkwitz-riley-12': true,
  'linkwitz-riley-24': true,
  'linkwitz-riley-48': true,
} satisfies Record<CrossoverTopology, true>;

const EQ_TYPES = {
  peaking: true,
  lowshelf: true,
  highshelf: true,
  highpass: true,
  lowpass: true,
  notch: true,
  bandpass: true,
  allpass: true,
} satisfies Record<BiquadFilterType, true>;

/** Limits of what a filter can hold; the same as those of the MCP server. */
export const FILTER_LIMITS = {
  gainDb: [-100, 40],
  bandGainDb: [-40, 40],
  frequencyHz: [10, 24000],
  q: [0.05, 50],
} as const satisfies Record<string, readonly [number, number]>;

/** Whether `value` is a number within `limits`. */
export function isWithin(value: unknown, [min, max]: readonly [number, number]): value is number {
  return typeof value === 'number' && value >= min && value <= max;
}

/** A high-pass or low-pass that can be computed, null for anything else. */
export function readCrossover(raw: unknown): CrossoverFilterConfig | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { topology, frequencyHz } = raw as Readonly<Record<string, unknown>>;
  if (typeof topology !== 'string' || !Object.hasOwn(TOPOLOGIES, topology)) return null;
  if (!isWithin(frequencyHz, FILTER_LIMITS.frequencyHz)) return null;
  return { topology: topology as CrossoverTopology, frequencyHz };
}

/** An equaliser band that can be computed, null for anything else. Its ID is a text, maybe empty. */
export function readEqBand(raw: unknown): ParametricEqBand | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { id, enabled, type, frequencyHz, gainDb, q } = raw as Readonly<Record<string, unknown>>;
  if (typeof type !== 'string' || !Object.hasOwn(EQ_TYPES, type)) return null;
  if (typeof enabled !== 'boolean' || !isWithin(frequencyHz, FILTER_LIMITS.frequencyHz))
    return null;
  if (!isWithin(gainDb, FILTER_LIMITS.bandGainDb) || !isWithin(q, FILTER_LIMITS.q)) return null;
  const name = typeof id === 'string' ? id : '';
  return { id: name, enabled, type: type as BiquadFilterType, frequencyHz, gainDb, q };
}

/** The global filter of a project that may come from a stranger: what cannot be computed counts as absent. */
export function readGlobalFilter(scene: Pick<ProjectScene, 'globalFilter'>): GlobalFilter {
  const raw: unknown = scene.globalFilter;
  if (typeof raw !== 'object' || raw === null) return NEUTRAL_GLOBAL_FILTER;
  const { gainDb, highPass, lowPass, eqBands, bypassed } = raw as Readonly<Record<string, unknown>>;
  const taken = new Set<string>();
  return {
    // `+ 0`: a file can hold -0, which would count as neutral and yet differ from the neutral filter
    gainDb: isWithin(gainDb, FILTER_LIMITS.gainDb) ? gainDb + 0 : 0,
    highPass: readCrossover(highPass) ?? NO_HIGH_PASS,
    lowPass: readCrossover(lowPass) ?? NO_LOW_PASS,
    eqBands: (Array.isArray(eqBands) ? (eqBands as unknown[]) : [])
      .flatMap((entry) => readEqBand(entry) ?? [])
      .slice(0, MAX_EQ_BANDS)
      .map((band, i) => {
        // A band is edited by its ID: two of the same would move together
        const id = band.id === '' || taken.has(band.id) ? `global-${i}-${taken.size}` : band.id;
        taken.add(id);
        return id === band.id ? band : { ...band, id };
      }),
    bypassed: bypassed === true,
  };
}

/** The scene with this global filter. What has its default is not saved; without anything else, no field. */
export function withGlobalFilter(scene: ProjectScene, filter: GlobalFilter): ProjectScene {
  const { globalFilter: _previous, ...rest } = scene;
  const { gainDb, highPass, lowPass, eqBands, bypassed } = filter;
  const stored: StoredGlobalFilter = {
    ...(gainDb !== 0 && { gainDb }),
    ...(!isSameCrossover(highPass, NO_HIGH_PASS) && { highPass }),
    ...(!isSameCrossover(lowPass, NO_LOW_PASS) && { lowPass }),
    ...(eqBands.length > 0 && { eqBands }),
    ...(bypassed && { bypassed: true as const }),
  };
  return Object.keys(stored).length === 0 ? rest : { ...rest, globalFilter: stored };
}

/** The scene with a global filter that can be read as it is. The same object when it already can. */
export function repairGlobalFilter(scene: ProjectScene): ProjectScene {
  if (scene.globalFilter === undefined) return scene;
  const repaired = withGlobalFilter(scene, readGlobalFilter(scene));
  return JSON.stringify(repaired.globalFilter) === JSON.stringify(scene.globalFilter)
    ? scene
    : repaired;
}

function isSameCrossover(a: CrossoverFilterConfig, b: CrossoverFilterConfig): boolean {
  return a.topology === b.topology && a.frequencyHz === b.frequencyHz;
}

/** The global filter as the loudspeakers get it, null when it changes nothing or is bypassed. */
export function readActiveGlobalFilter(
  scene: Pick<ProjectScene, 'globalFilter'>,
): GlobalFilter | null {
  if (scene.globalFilter === undefined) return null;
  const filter = readGlobalFilter(scene);
  const { gainDb, highPass, lowPass, eqBands, bypassed } = filter;
  const isFlat =
    gainDb === 0 &&
    highPass.topology === 'off' &&
    lowPass.topology === 'off' &&
    !eqBands.some(({ enabled }) => enabled);
  return bypassed || isFlat ? null : filter;
}

/** Whether the high-pass, low-pass and equaliser of the group are off. */
export function isGroupBypassed(group: Pick<DspGroup, 'bypassed'>): boolean {
  return group.bypassed === true;
}

/** The settings of a group as its loudspeakers get them: without its filters when they are bypassed. */
export function readGroupDsp(group: Pick<DspGroup, 'dsp' | 'bypassed'>): SourceDspConfig {
  return isGroupBypassed(group)
    ? { ...group.dsp, highPass: NO_HIGH_PASS, lowPass: NO_LOW_PASS, eqBands: [] }
    : group.dsp;
}

/**
 * The chain of a loudspeaker: its group, the global filter, and `extra` of its own. Every calculation
 * takes it from here. A loudspeaker without a group still passes the global filter.
 */
export function compileGroupChain(
  scene: Pick<ProjectScene, 'globalFilter'>,
  group: Pick<DspGroup, 'dsp' | 'bypassed'> | undefined,
  extra?: Parameters<typeof compileDspChain>[1],
): CompiledDspChain {
  const dsp = group ? readGroupDsp(group) : DEFAULT_SOURCE_DSP_CONFIG;
  const global = readActiveGlobalFilter(scene);
  if (!global) return compileDspChain(dsp, extra);
  const { gainDb, highPass, lowPass, eqBands } = global;
  const chain = compileDspChain(dsp, { ...extra, gainDb: (extra?.gainDb ?? 0) + gainDb });
  const { sections } = compileDspChain({
    ...DEFAULT_SOURCE_DSP_CONFIG,
    highPass,
    lowPass,
    eqBands,
  });
  return { ...chain, sections: [...chain.sections, ...sections] };
}
