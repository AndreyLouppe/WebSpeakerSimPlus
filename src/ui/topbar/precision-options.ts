// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Words for the precision of broadband maps: Analysis popover, captions, report and MCP server. */

import type { ParametricEqBand } from 'stagebus/dsp';
import { readActiveGlobalFilter, readGroupDsp } from '../../model/filter-chain.js';
import {
  DEFAULT_BROADBAND_PRECISION,
  resolveBroadbandPrecision,
  type BroadbandPrecision,
} from '../../physics/broadband-tones.js';
import type { ProjectScene } from '../../model/project-types.js';

/** Selectable precision, with its error on the maps of three demos in dBA against 700 tones. */
export interface PrecisionOption {
  readonly tones: BroadbandPrecision;
  readonly name: string;
  readonly label: string;
  /** Not exceeded at 999 of 1000 places. */
  readonly largestErrorDb: number;
  /** Root mean square. */
  readonly usualErrorDb: number;
  /** What the choice costs or is for, said where it matters. */
  readonly remark?: string;
}

/** From the fastest to the finest, then the calculation of older versions. */
export const PRECISION_OPTIONS: readonly PrecisionOption[] = [
  {
    tones: 4,
    name: 'Draft',
    label: 'Draft (4 tones per 1/3 octave)',
    largestErrorDb: 1.5,
    usualErrorDb: 0.3,
  },
  { tones: 8, name: 'Standard', label: 'Standard (8)', largestErrorDb: 0.6, usualErrorDb: 0.15 },
  {
    tones: 16,
    name: 'High',
    label: 'High (16)',
    largestErrorDb: 0.3,
    usualErrorDb: 0.06,
    remark: 'Takes about twice the time of Standard.',
  },
  {
    tones: 32,
    name: 'Very high',
    label: 'Very high (32)',
    largestErrorDb: 0.1,
    usualErrorDb: 0.02,
    remark: 'Takes about four times the time of Standard.',
  },
  {
    tones: 1,
    name: 'As before',
    label: 'As before (1)',
    largestErrorDb: 3.3,
    usualErrorDb: 0.8,
    remark: 'The figures of versions before December 2026, to compare with an old report.',
  },
];

/** Shown once for a project that an older version has written. */
export const FINER_BROADBAND_NOTE =
  'Broadband levels are finer than before December 2026: about the same on average, different at single ' +
  'places, by up to 4 dB in most cases and by more in subwoofer and other narrow ranges. The share within ' +
  '±3 dB of the mean moved by up to 5 points in the demos (club from 82 to 86 %). "As before" gives the ' +
  'old figures.';

/**
 * How the microphones, calculated from 241 frequencies, stand to a broadband map. Said wherever both
 * stand side by side; measured in dBA at `Standard`.
 */
export function describeMicrophoneGap(scene: Pick<ProjectScene, 'broadbandPrecision'>): string {
  return resolveBroadbandPrecision(scene) >= 8
    ? 'Microphones read about 0.3 dB lower than the map on average, and up to 1.5 dB off at single places.'
    : 'Microphones are calculated apart and can differ from the map by more than 1.5 dB at single places.';
}

/** The precision in force in `scene`. */
export function resolvePrecisionOption(
  scene: Pick<ProjectScene, 'broadbandPrecision'>,
): PrecisionOption {
  const tones = resolveBroadbandPrecision(scene);
  return PRECISION_OPTIONS.find((option) => option.tones === tones)!;
}

/** What the words for the error depend on; without a selection, the full range with A weighting. */
export type ErrorScene = Pick<ProjectScene, 'broadbandPrecision'> &
  Partial<
    Pick<
      ProjectScene,
      'bandSelection' | 'dspGroups' | 'pointSources' | 'subArrays' | 'lineArrays' | 'globalFilter'
    >
  >;

/** Largest and usual error in dB, as `PrecisionOption` has them for the full range in dBA. */
type ErrorFigures = Readonly<Record<BroadbandPrecision, readonly [number, number]>>;

/** dBC and dBZ, over a wide range. */
const UNWEIGHTED: ErrorFigures = {
  4: [0.3, 0.04],
  8: [0.1, 0.02],
  16: [0.1, 0.01],
  32: [0.1, 0.01],
  1: [2.4, 0.7],
};
/** Ranges that end at 400 Hz or below: subwoofers. */
const LOW: ErrorFigures = {
  4: [1.2, 0.2],
  8: [0.1, 0.01],
  16: [0.1, 0.01],
  32: [0.1, 0.01],
  1: [6.3, 0.8],
};
/** Ranges that start at 1 kHz or above. */
const HIGH: ErrorFigures = {
  4: [2, 0.5],
  8: [1.2, 0.3],
  16: [0.8, 0.2],
  32: [0.4, 0.08],
  1: [5.9, 1.3],
};
/** Less than an octave of them. */
const HIGH_AND_NARROW: ErrorFigures = {
  4: [8.2, 1.5],
  8: [4.4, 0.8],
  16: [2.6, 0.4],
  32: [1.1, 0.14],
  1: [27, 5],
};

/** The figures that hold for the selection of `scene`, and the unit of its levels. */
function findErrorFigures(scene: ErrorScene) {
  const { tones, largestErrorDb, usualErrorDb } = resolvePrecisionOption(scene);
  const selection = scene.bandSelection;
  let figures: ErrorFigures | null = null;
  if (selection?.kind === 'band-average') {
    const { minHz, maxHz, weighting } = selection;
    if (maxHz <= 400) figures = LOW;
    else if (minHz >= 1000) figures = maxHz < 2 * minHz ? HIGH_AND_NARROW : HIGH;
    else if (weighting !== 'A') figures = UNWEIGHTED;
  }
  const [largest, usual] = figures?.[tones] ?? [largestErrorDb, usualErrorDb];
  const weighting = selection?.kind === 'band-average' ? selection.weighting : 'A';
  return { largest, usual, unit: `dB${weighting}` };
}

/** A raising equaliser filter so narrow that it stands between the tones, in a group that is heard or on all of them. */
function hasNarrowRaisingFilter(scene: ErrorScene): boolean {
  const sources = [
    ...(scene.pointSources ?? []),
    ...(scene.subArrays ?? []),
    ...(scene.lineArrays ?? []),
  ];
  const heard = new Set(sources.filter(({ muted }) => !muted).map(({ dspGroupId }) => dspGroupId));
  const isNarrow = ({ enabled, gainDb, q }: ParametricEqBand): boolean =>
    enabled && gainDb > 6 && q > 10;
  if (heard.size > 0 && readActiveGlobalFilter(scene)?.eqBands.some(isNarrow)) return true;
  return (scene.dspGroups ?? []).some(
    (group) =>
      heard.has(group.id) && !group.dsp.muted && (readGroupDsp(group).eqBands ?? []).some(isNarrow),
  );
}

/** Added to the line of the error where a filter is too narrow for the tones. */
export const NARROW_FILTER_WARNING =
  'An equaliser filter raises more than 6 dB at a Q above 10: the error can be three times as large';

/** `Within 0.6 dB at 999 places of 1000, 0.15 dB as a rule (dBA)`, for what is shown. */
export function formatPrecisionError(scene: ErrorScene): string {
  const { largest, usual, unit } = findErrorFigures(scene);
  const line = `Within ${largest} dB at 999 places of 1000, ${usual} dB as a rule (${unit})`;
  return hasNarrowRaisingFilter(scene) ? `${line}. ${NARROW_FILTER_WARNING}` : line;
}

/** `Draft`, or `null` for a single band and for the default, which stays unsaid. */
export function nameUnusualPrecision(
  scene: Pick<ProjectScene, 'bandSelection' | 'broadbandPrecision'>,
): string | null {
  if (scene.bandSelection.kind === 'single') return null;
  const { tones, name } = resolvePrecisionOption(scene);
  return tones === DEFAULT_BROADBAND_PRECISION ? null : name;
}

/** `Standard, 8 tones per 1/3 octave. Within 0.6 dB at …` */
export function describePrecision(scene: ErrorScene): string {
  const option = resolvePrecisionOption(scene);
  const { tones, name } = option;
  return `${name}, ${tones} ${tones === 1 ? 'tone' : 'tones'} per 1/3 octave. ${formatPrecisionError(scene)}`;
}
