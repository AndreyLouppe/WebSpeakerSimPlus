// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Where the figures of a loudspeaker come from, and what that means for who reads them. */

import type {
  SpeakerDataPart,
  SpeakerDataSource,
  SpeakerDataSources,
  SpeakerDefinition,
} from './speaker-schema.js';

/** Note of an import whose file holds no pattern. */
export const NOTE_NO_PATTERN = 'No measured pattern in the file: a simple one was made up.';
/** Note of an import whose file holds no maximum level. */
export const NOTE_NO_MAX_LEVEL = 'No maximum level in the file: estimated.';

const SOURCES: ReadonlySet<unknown> = new Set<SpeakerDataSource>([
  'measured',
  'simulated',
  'datasheet',
  'estimated',
  'maker-file',
]);

const PARTS: readonly SpeakerDataPart[] = ['response', 'coverage', 'maxLevel'];

/** What a loudspeaker without labels tells by the way it came in. */
function deduceSources({
  origin,
  importNotes,
}: Pick<SpeakerDefinition, 'origin' | 'importNotes'>): SpeakerDataSources {
  if (origin === 'gll' || origin === 'clf') {
    return {
      response: 'maker-file',
      coverage: importNotes?.includes(NOTE_NO_PATTERN) ? 'estimated' : 'maker-file',
      maxLevel: importNotes?.includes(NOTE_NO_MAX_LEVEL) ? 'estimated' : 'maker-file',
    };
  }
  if (origin === 'spec-builder') {
    return { response: 'estimated', coverage: 'datasheet', maxLevel: 'datasheet' };
  }
  // The import of curves asked for nothing then, and made up the rest
  if (origin === 'frd') return { coverage: 'estimated', maxLevel: 'estimated' };
  if (origin === 'builtin') {
    return { response: 'estimated', coverage: 'estimated', maxLevel: 'estimated' };
  }
  return {};
}

/** Origin of each part. A part that is left out is not known. */
export function resolveDataSources(
  speaker: Pick<SpeakerDefinition, 'origin' | 'importNotes' | 'dataSources'>,
): SpeakerDataSources {
  return speaker.dataSources ?? deduceSources(speaker);
}

/** Labels out of a file, without those that are none. */
export function readDataSources(raw: unknown): SpeakerDataSources | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const known = PARTS.flatMap((part) => {
    const source = (raw as Record<string, unknown>)[part];
    return SOURCES.has(source) ? [[part, source]] : [];
  });
  return Object.fromEntries(known) as SpeakerDataSources;
}

const SOURCE_LABELS: Readonly<Record<SpeakerDataSource, string>> = {
  measured: 'Measured',
  simulated: 'Simulated',
  datasheet: 'Data sheet',
  estimated: 'Estimated',
  'maker-file': 'Maker’s file',
};

const PART_LABELS: Readonly<Record<SpeakerDataPart, string>> = {
  response: 'Response',
  coverage: 'Coverage',
  maxLevel: 'Loudest level',
};

const ADVICE: Readonly<Record<SpeakerDataPart, string>> = {
  response: 'The balance of lows, mids and highs is only typical for this kind of box.',
  coverage: 'How wide it plays is a guess. Do not judge the sides of the audience with it.',
  maxLevel:
    'How loud it gets is a guess. Use it to compare places and set delays, not to read decibels.',
};

/** One line of the table that explains a loudspeaker. */
export interface DataSourceLine {
  readonly part: SpeakerDataPart;
  readonly label: string;
  readonly source: string;
  /** What the reader should not do with it. */
  readonly advice?: string;
}

/** The pattern of a subwoofer hardly depends on the box: nobody has to be warned of it. */
const isWeak = (
  part: SpeakerDataPart,
  source: SpeakerDataSource | undefined,
  { category }: Pick<SpeakerDefinition, 'category'>,
): boolean => source === 'estimated' && !(part === 'coverage' && category === 'subwoofer');

/** Response, coverage and loudest level with their origin, in words. */
export function listDataSources(speaker: SpeakerDefinition): DataSourceLine[] {
  const sources = resolveDataSources(speaker);
  return PARTS.map((part) => {
    const source = sources[part];
    return {
      part,
      label: PART_LABELS[part],
      source: source ? SOURCE_LABELS[source] : 'Not said',
      ...(isWeak(part, source, speaker) && { advice: ADVICE[part] }),
    };
  });
}

/** `Estimated: coverage, loudest level`, null when nothing is. A built-in model says itself what it is. */
export function describeEstimates(speaker: SpeakerDefinition): string | null {
  if (speaker.origin === 'builtin') return null;
  const weak = listDataSources(speaker).filter(({ advice }) => advice !== undefined);
  return weak.length > 0
    ? `Estimated: ${weak.map(({ label }) => label.toLowerCase()).join(', ')}`
    : null;
}

/** Whether the loudest level of a loudspeaker that somebody added is a guess. */
export function isLevelEstimated(speaker: SpeakerDefinition): boolean {
  return speaker.origin !== 'builtin' && resolveDataSources(speaker).maxLevel === 'estimated';
}
