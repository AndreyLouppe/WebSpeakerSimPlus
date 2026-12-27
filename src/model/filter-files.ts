// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Filters of a DSP group or of the global filter as files: our own `.wss-filter.json`, and the lines of
 * text that measurement programs and processors write, `Filter 1: ON PK Fc 63.0 Hz Gain -5.0 dB Q 4.00`.
 * No DOM. The format of EASE Focus (`.xgfb`) is not public: it is neither read nor written.
 */

import { serializeFrdText } from 'stagebus/acoustics';
import {
  DEFAULT_SOURCE_DSP_CONFIG,
  compileDspChain,
  evaluateCompiledDspAtFrequency,
  type BiquadFilterType,
  type CrossoverFilterConfig,
  type CrossoverTopology,
  type ParametricEqBand,
  type SourceDspConfig,
} from 'stagebus/dsp';
import { slugify } from 'stagebus/utils';
import {
  FILTER_LIMITS,
  GLOBAL_FILTER_NAME,
  MAX_EQ_BANDS,
  isWithin,
  readCrossover,
  readEqBand,
  readGlobalFilter,
  withGlobalFilter,
} from './filter-chain.js';
import type { ProjectScene } from './project-types.js';

const FILE_FORMAT = 'wss-filter-v1';
/** Longer than any filter file; the 500 lines of a large one have 40 000 characters. */
export const MAX_FILTER_FILE_BYTES = 1_000_000;
const MAX_QUOTE_LENGTH = 48;
const MAX_QUOTES = 2;

/** Said where a user would look for it. */
export const XGFB_NOTE = 'EASE Focus filters (.xgfb) cannot be read: their format is not public.';

/** Everything of a group but its mute switch. The global filter has no delay and no polarity. */
export interface FilterSettings {
  readonly gainDb: number;
  readonly delayMs: number;
  readonly invertPolarity: boolean;
  readonly highPass: CrossoverFilterConfig;
  readonly lowPass: CrossoverFilterConfig;
  readonly eqBands: readonly ParametricEqBand[];
  readonly bypassed: boolean;
}

/** Whose filters a file comes from or goes to: a group by its ID, or `null` for the global filter. */
export type FilterOwner = string | null;

/** The filters of `owner`, null when there is no such group. */
export function readFilterSettings(
  scene: ProjectScene,
  owner: FilterOwner,
): { readonly name: string; readonly settings: FilterSettings } | null {
  if (owner === null) {
    const settings = { ...readGlobalFilter(scene), delayMs: 0, invertPolarity: false };
    return { name: GLOBAL_FILTER_NAME, settings };
  }
  const group = scene.dspGroups.find(({ id }) => id === owner);
  if (!group) return null;
  const { muted: _muted, ...settings } = group.dsp;
  return { name: group.name, settings: { ...settings, bypassed: group.bypassed === true } };
}

/** The scene with `patch` in the filters of `owner`. */
export function withFilterSettings(
  scene: ProjectScene,
  owner: FilterOwner,
  patch: Partial<FilterSettings>,
): ProjectScene {
  if (owner === null) {
    const { delayMs: _delay, invertPolarity: _polarity, ...filter } = patch;
    return withGlobalFilter(scene, { ...readGlobalFilter(scene), ...filter });
  }
  return {
    ...scene,
    dspGroups: scene.dspGroups.map((group) => {
      if (group.id !== owner) return group;
      const { bypassed: before, ...rest } = group;
      const { bypassed = before === true, ...dsp } = patch;
      return { ...rest, dsp: { ...group.dsp, ...dsp }, ...(bypassed && { bypassed: true }) };
    }),
  };
}

/** Name of a file for the filters called `name`, without its ending. */
export function filterFileStem(name: string): string {
  return slugify(name) || 'filters';
}

/** The content of a `.wss-filter.json`. */
export function exportFilter(name: string, settings: FilterSettings): string {
  const { gainDb, delayMs, invertPolarity, highPass, lowPass, eqBands, bypassed } = settings;
  const file = {
    format: FILE_FORMAT,
    name,
    ...{ gainDb, delayMs, invertPolarity, highPass, lowPass, eqBands },
    ...(bypassed && { bypassed }),
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** Q of the second-order parts of each slope; `null` is one of first order. */
const SLOPE_PARTS: Readonly<Record<Exclude<CrossoverTopology, 'off'>, readonly (number | null)[]>> =
  {
    'butterworth-12': [Math.SQRT1_2],
    'butterworth-18': [null, 1],
    'butterworth-24': [0.5412, 1.3066],
    'butterworth-48': [0.5098, 0.6013, 0.9, 2.5629],
    // Twice first order is a second order with a Q of one half
    'linkwitz-riley-12': [0.5],
    'linkwitz-riley-24': [Math.SQRT1_2, Math.SQRT1_2],
    'linkwitz-riley-48': [0.5412, 0.5412, 1.3066, 1.3066],
  };
const SAME_Q = 0.006;

const WORDS: Readonly<Record<BiquadFilterType, string>> = {
  peaking: 'PK',
  lowshelf: 'LSC',
  highshelf: 'HSC',
  highpass: 'HPQ',
  lowpass: 'LPQ',
  notch: 'NO',
  bandpass: 'BP',
  allpass: 'AP',
};
const TYPES_WITH_GAIN: ReadonlySet<string> = new Set(['peaking', 'lowshelf', 'highshelf']);

/** `value` with all its digits that count, and at least `min` after the point. */
function digits(value: number, min: number, max: number): string {
  const text = value.toFixed(max).replace(/0+$/, '');
  const decimals = text.length - text.indexOf('.') - 1;
  return decimals < Math.max(1, min) ? value.toFixed(min) : text;
}

/**
 * One line per filter, as measurement programs write and read them. A slope is written as the second-order
 * filters that it is made of, which every program computes alike. Gain is a line `Preamp`.
 */
export function formatFilterText(settings: FilterSettings): string {
  const { gainDb, highPass, lowPass, eqBands } = settings;
  const lines: string[] = [];
  const add = (isOn: boolean, words: string): void => {
    lines.push(`Filter ${lines.length + 1}: ${isOn ? 'ON' : 'OFF'} ${words}`);
  };
  const addSlope = (letter: 'HP' | 'LP', { topology, frequencyHz }: CrossoverFilterConfig) => {
    if (topology === 'off') return;
    for (const q of SLOPE_PARTS[topology]) {
      const fc = `Fc ${digits(frequencyHz, 1, 3)} Hz`;
      add(true, q === null ? `${letter}1 ${fc}` : `${letter}Q ${fc} Q ${digits(q, 2, 4)}`);
    }
  };
  addSlope('HP', highPass);
  addSlope('LP', lowPass);
  for (const { enabled, type, frequencyHz, gainDb: bandGainDb, q } of eqBands) {
    const gain = TYPES_WITH_GAIN.has(type) ? ` Gain ${digits(bandGainDb, 1, 3)} dB` : '';
    add(enabled, `${WORDS[type]} Fc ${digits(frequencyHz, 1, 3)} Hz${gain} Q ${digits(q, 2, 4)}`);
  }
  const preamp = gainDb === 0 ? [] : [`Preamp: ${digits(gainDb, 1, 3)} dB`];
  return [...preamp, ...lines].map((line) => `${line}\n`).join('');
}

/** What the text of `formatFilterText` cannot hold, or not every program knows; empty without any. */
export function listTextLimits(settings: FilterSettings, owner: FilterOwner): string[] {
  const { delayMs, invertPolarity, highPass, lowPass } = settings;
  const left = [...(delayMs !== 0 ? ['delay'] : []), ...(invertPolarity ? ['polarity'] : [])];
  const isOdd = [highPass, lowPass].some(({ topology }) => topology === 'butterworth-18');
  return [
    ...(owner !== null && left.length > 0 ? [`Not in the text: ${left.join(' and ')}.`] : []),
    ...(isOdd ? ['Not every program knows the lines of first order (HP1, LP1).'] : []),
  ];
}

/** 20 Hz to 20 kHz, 48 per octave. */
function responseFrequencies(): number[] {
  const steps = Math.floor(48 * Math.log2(1000));
  return [...Array.from({ length: steps + 1 }, (_, i) => 20 * 2 ** (i / 48)), 20000];
}

/**
 * Level and phase of the filters alone, as `.frd`: what the bypass switches off, so without the gain of a
 * group, and without delay and polarity. A bypass counts for nothing here.
 */
export function exportFilterResponse(
  name: string,
  settings: FilterSettings,
  owner: FilterOwner,
): string {
  const { gainDb, highPass, lowPass, eqBands } = settings;
  const gain = owner === null ? gainDb : 0;
  const dsp: SourceDspConfig = {
    ...DEFAULT_SOURCE_DSP_CONFIG,
    ...{ gainDb: gain, highPass, lowPass, eqBands },
  };
  const chain = compileDspChain(dsp);
  const frequencies = responseFrequencies();
  const values = frequencies.map((hz) => evaluateCompiledDspAtFrequency(chain, hz));
  return serializeFrdText(
    frequencies,
    // A notch has no level at its own frequency
    values.map(({ re, im }) => 20 * Math.log10(Math.max(1e-10, Math.hypot(re, im)))),
    values.map(({ re, im }) => (Math.atan2(im, re) * 180) / Math.PI),
    `Filters of ${quote(name)}, WebSpeakerSim`,
  );
}

/** What a filter file holds, or why it cannot be read. */
export type FilterFile =
  | { readonly isRead: false; readonly reason: string }
  | {
      readonly isRead: true;
      /** What the file sets; what it does not hold is absent. */
      readonly patch: Partial<FilterSettings>;
      readonly filterCount: number;
      /** Lines that change the sound and could not be read, as they stand in the file. */
      readonly leftOut: readonly string[];
      /** Filters after the last one that has a place. */
      readonly surplus: readonly string[];
      readonly notes: readonly string[];
    };

const refuse = (reason: string): FilterFile => ({ isRead: false, reason });

/** Reads a `.wss-filter.json` or a text with one filter per line. Never throws. */
export function parseFilterFile(text: string, fileName = ''): FilterFile {
  if (/\.xgfb$/i.test(fileName)) return refuse(XGFB_NOTE);
  if (text.length > MAX_FILTER_FILE_BYTES)
    return refuse('This file is too large for a filter file.');
  const content = text.replace(/^\uFEFF/, '');
  if (content.trim() === '') return refuse('This file is empty.');
  return content.trimStart().startsWith('{') ? parseJson(content) : parseText(content);
}

function parseJson(content: string): FilterFile {
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch {
    return refuse('This filter file is damaged.');
  }
  const file = raw as Readonly<Record<string, unknown>>;
  if (file.format === 'wss-project-v1') {
    return refuse('This is a whole project, not a filter file. Open it with "Open".');
  }
  if (file.format !== FILE_FORMAT) return refuse('This is not a filter file of WebSpeakerSim.');
  const { gainDb, delayMs, invertPolarity, eqBands, bypassed = false } = file;
  const highPass = readCrossover(file.highPass);
  const lowPass = readCrossover(file.lowPass);
  const bands = Array.isArray(eqBands) ? (eqBands as unknown[]).map(readEqBand) : [null];
  // All or nothing: a file of ours with one wrong value is not the filter that was saved
  if (
    !isWithin(gainDb, FILTER_LIMITS.gainDb) ||
    !isWithin(delayMs, [0, 2000]) ||
    typeof invertPolarity !== 'boolean' ||
    typeof bypassed !== 'boolean' ||
    !highPass ||
    !lowPass ||
    !bands.every((band) => band !== null)
  ) {
    return refuse('This filter file is damaged.');
  }
  const slopes = [highPass, lowPass].filter(({ topology }) => topology !== 'off').length;
  return {
    isRead: true,
    patch: {
      ...{ gainDb, delayMs, invertPolarity, highPass, lowPass, bypassed },
      eqBands: bands.slice(0, MAX_EQ_BANDS).map(numberBand),
    },
    filterCount: Math.min(bands.length, MAX_EQ_BANDS) + slopes,
    leftOut: [],
    surplus: bands
      .slice(MAX_EQ_BANDS)
      .map(({ type, frequencyHz }) => `${WORDS[type]} Fc ${digits(frequencyHz, 1, 3)} Hz`),
    notes: [],
  };
}

const numberBand = (band: ParametricEqBand, i: number): ParametricEqBand => ({
  ...band,
  id: `eq-${i + 1}`,
});

/** A line that was read: a filter, or half of a slope. */
interface ReadLine {
  readonly line: string;
  readonly isOn: boolean;
  /** `first` is a high-pass or low-pass of first order, which only stands within a slope. */
  readonly type: BiquadFilterType;
  readonly isFirstOrder: boolean;
  readonly frequencyHz: number;
  readonly gainDb: number;
  readonly q: number;
  /** The Q that was taken because the line has none. */
  readonly assumedQ: number | null;
  /** The corner that the line gives instead of the middle of its slope. */
  readonly cornerHz: number | null;
}

const FILTER_LINE = /^filter\s*\d*\s*:\s*(.*)$/i;
/** The same without its number, as some processors print it. */
const BARE_LINE =
  /^(?:\d+\s*[:.)]?\s*)?((?:(?:on|off)\s+)?(?:PK|PEQ|LSC?|LSQ|HSC?|HSQ|LP[Q1]?|HP[Q1]?|NO|AP|BP)\s.*\bFc\b.*)$/i;
/** Commands beside the filters that change the sound. */
const OTHER_COMMAND = /^(?:delay|graphiceq|convolution|copy|include|if)\s*:/i;

const TYPES: Readonly<Record<string, BiquadFilterType>> = {
  PK: 'peaking',
  PEQ: 'peaking',
  LS: 'lowshelf',
  LSC: 'lowshelf',
  LSQ: 'lowshelf',
  HS: 'highshelf',
  HSC: 'highshelf',
  HSQ: 'highshelf',
  LP: 'lowpass',
  LPQ: 'lowpass',
  LP1: 'lowpass',
  HP: 'highpass',
  HPQ: 'highpass',
  HP1: 'highpass',
  NO: 'notch',
  BP: 'bandpass',
  AP: 'allpass',
};
/** Q of a filter whose line has none. */
const USUAL_Q: Partial<Record<BiquadFilterType, number>> = {
  lowshelf: Math.SQRT1_2,
  highshelf: Math.SQRT1_2,
  lowpass: Math.SQRT1_2,
  highpass: Math.SQRT1_2,
  notch: 30,
};
const NUMBER = String.raw`([-+]?\d[\d.,]*)`;

function parseText(content: string): FilterFile {
  const lines = content.split(/\r\n|\r|\n/).map((line) => line.replace(/\u2212/g, '-').trim());
  const usesComma = /\b(?:Gain|Q)\s+[-+]?\d+,\d/i.test(lines.join('\n'));
  const read: ReadLine[] = [];
  const leftOut: string[] = [];
  // The part of the text that a line stands in: those of all channels or devices act on each
  const places = new Map<string, Place>();
  const preamps: { readonly line: string; readonly place: Place; readonly gainDb: number }[] = [];
  let place: Place = { device: '', channel: '' };

  for (const line of lines) {
    const command = /^channel\s*:\s*(.*)$/i.exec(line);
    if (command) {
      place = { ...place, channel: toPlaceName(command[1]) };
      continue;
    }
    const device = /^device\s*:\s*(.*)$/i.exec(line);
    if (device) {
      place = { device: toPlaceName(device[1]), channel: '' };
      continue;
    }
    const preamp = new RegExp(`^preamp\\s*:\\s*${NUMBER}\\s*dB`, 'i').exec(line);
    if (preamp) {
      preamps.push({ line, place, gainDb: parseDecimal(preamp[1], usesComma) });
      continue;
    }
    const body = (FILTER_LINE.exec(line) ?? BARE_LINE.exec(line))?.[1];
    if (body === undefined) {
      if (OTHER_COMMAND.test(line) || /^preamp\s*:/i.test(line)) leftOut.push(line);
      continue;
    }
    // A place without a filter, as measurement programs print them
    if (/^(?:(?:on|off)\b)?\s*(?:none\b.*)?$/i.test(body)) continue;
    const filter = readFilterLine(line, body, usesComma);
    if (filter) {
      read.push(filter);
      places.set(`${place.device}|${place.channel}`, place);
    } else {
      leftOut.push(line);
    }
  }

  if (places.size > 1) {
    return refuse(
      'This text has filters for several channels or devices, which would all act at once. Keep those of one.',
    );
  }
  if (read.length === 0) {
    return refuse(
      leftOut.length === 0
        ? 'No filter found in this file.'
        : `No filter of this file can be read, for example ${quote(leftOut[0])}.`,
    );
  }
  const [own] = places.values();
  let gainDb: number | null = null;
  for (const preamp of preamps) {
    const acts =
      (preamp.place.device === '' || preamp.place.device === own.device) &&
      (preamp.place.channel === '' || preamp.place.channel === own.channel);
    // Several of them add up
    const sum: number = (gainDb ?? 0) + preamp.gainDb;
    if (acts && isWithin(sum, FILTER_LIMITS.gainDb)) gainDb = sum;
    else leftOut.push(preamp.line);
  }
  return gatherLines(read, leftOut, gainDb);
}

interface Place {
  readonly device: string;
  readonly channel: string;
}

const toPlaceName = (text: string): string => {
  const name = text.trim().toLowerCase();
  return name === 'all' ? '' : name;
};

/** `1.234,5`, `1,234.5`, `63,0` and `63.0`. A mark that the file uses for thousands is dropped. */
function parseDecimal(token: string, usesComma: boolean): number {
  const text = token.replace(/[.,]+$/, '');
  const [decimal, thousands] = usesComma ? [',', '.'] : ['.', ','];
  const isGrouped = new RegExp(`^[-+]?\\d{1,3}(?:\\${thousands}\\d{3})+(?:\\${decimal}\\d+)?$`);
  const plain = isGrouped.test(text) ? text.replaceAll(thousands, '') : text;
  return Number(plain.replace(',', '.'));
}

function readFilterLine(line: string, body: string, usesComma: boolean): ReadLine | null {
  const [, state, word, rest] = /^(?:(on|off)\s+)?(\S+)(.*)$/i.exec(body) ?? [];
  const name = (word ?? '').toUpperCase();
  if (!Object.hasOwn(TYPES, name)) return null;
  const type = TYPES[name];
  const find = (pattern: string): RegExpExecArray | null => new RegExp(pattern, 'i').exec(rest);
  const fc = find(`\\bFc\\s*${NUMBER}\\s*(k?)Hz\\b`);
  if (!fc) return null;
  const namedHz = parseDecimal(fc[1], usesComma) * (fc[2] === '' ? 1 : 1000);
  const gain = find(`\\bGain\\s*${NUMBER}\\s*dB\\b`);
  const width = find(`\\bBW\\s+Oct\\s+${NUMBER}`);
  const quality = find(`\\bQ\\s*${NUMBER}`);
  const slope = find(`^\\s*(\\d+)\\s*dB\\b`);
  const isFirstOrder = name.endsWith('1');
  // Only the shelf of 12 dB per octave is the one that we have, and a width of another unit is unknown
  if ((slope && slope[1] !== '12') || (/\bBW\b/i.test(rest) && !width && !quality)) return null;
  if (!gain && (TYPES_WITH_GAIN.has(type) || /\bGain\b/i.test(rest))) return null;
  if (!quality && /\bQ\b/i.test(rest)) return null;

  const given = quality
    ? parseDecimal(quality[1], usesComma)
    : width
      ? 1 / (2 * Math.sinh((Math.LN2 / 2) * parseDecimal(width[1], usesComma)))
      : null;
  const q = given ?? USUAL_Q[type];
  const gainDb = gain && TYPES_WITH_GAIN.has(type) ? parseDecimal(gain[1], usesComma) : 0;
  // `LS 12dB` and `HS 12dB` name the corner, `LSC` and `HSC` the middle of the slope
  const isCorner = slope !== null && (name === 'LS' || name === 'HS');
  const shift = isCorner ? 10 ** (Math.abs(gainDb) / 80) : 1;
  const frequencyHz = type === 'highshelf' ? namedHz / shift : namedHz * shift;
  if (
    !isWithin(q, FILTER_LIMITS.q) ||
    !isWithin(frequencyHz, FILTER_LIMITS.frequencyHz) ||
    !isWithin(gainDb, FILTER_LIMITS.bandGainDb)
  ) {
    return null;
  }
  const isPass = type === 'highpass' || type === 'lowpass';
  return {
    ...{ line, type, isFirstOrder, frequencyHz, gainDb, q },
    isOn: state?.toLowerCase() !== 'off',
    assumedQ: given === null && !slope && !isPass ? q : null,
    cornerHz: isCorner ? namedHz : null,
  };
}

/** Finds the slopes among the lines; the others are equaliser bands. */
function gatherLines(
  read: readonly ReadLine[],
  leftOut: readonly string[],
  gainDb: number | null,
): FilterFile {
  const highPass = findSlope(read, 'highpass');
  const lowPass = findSlope(read, 'lowpass');
  const inSlopes = new Set([...(highPass?.lines ?? []), ...(lowPass?.lines ?? [])]);
  const others = read.filter((line) => !inSlopes.has(line));
  const single = others.filter(({ isFirstOrder }) => isFirstOrder).map(({ line }) => line);
  const bands = others.filter(({ isFirstOrder }) => !isFirstOrder);
  const kept = bands.slice(0, MAX_EQ_BANDS);
  const assumed = kept.filter(({ assumedQ }) => assumedQ !== null);
  const corners = kept.filter(({ cornerHz }) => cornerHz !== null);
  if (kept.length + inSlopes.size === 0) {
    return refuse(`No filter of this file can be read, for example ${quote(single[0])}.`);
  }
  return {
    isRead: true,
    patch: {
      ...(gainDb !== null && { gainDb }),
      ...(highPass && { highPass: highPass.config }),
      ...(lowPass && { lowPass: lowPass.config }),
      eqBands: kept.map(({ isOn, type, frequencyHz, gainDb: bandGainDb, q }, i) => ({
        id: `eq-${i + 1}`,
        enabled: isOn,
        ...{ type, frequencyHz, gainDb: bandGainDb, q },
      })),
    },
    filterCount: kept.length + inSlopes.size,
    leftOut: [...leftOut, ...single],
    surplus: bands.slice(MAX_EQ_BANDS).map(({ line }) => line),
    notes: [
      ...(corners.length === 0
        ? []
        : [
            `The file gives the corner of a shelf, here is the middle of its slope: ${corners
              .slice(0, MAX_QUOTES)
              .map(
                (line) =>
                  `${digits(line.cornerHz ?? 0, 0, 1)} → ${digits(line.frequencyHz, 0, 1)} Hz`,
              )
              .join(', ')}${corners.length > MAX_QUOTES ? ', and so on' : ''}.`,
          ]),
      ...(assumed.length === 0
        ? []
        : [
            `Without a Q in the file: ${assumed
              .slice(0, MAX_QUOTES)
              .map(({ line, assumedQ }) => `${quote(line)} gets ${digits(assumedQ ?? 0, 0, 2)}`)
              .join(', ')}${assumed.length > MAX_QUOTES ? ', and so on' : ''}. Check the curve.`,
          ]),
    ],
  };
}

/** The first lines of one frequency that make up a slope of ours. */
function findSlope(
  read: readonly ReadLine[],
  type: 'highpass' | 'lowpass',
): { readonly config: CrossoverFilterConfig; readonly lines: readonly ReadLine[] } | null {
  const parts = read.filter((line) => line.type === type && line.isOn);
  for (const frequencyHz of new Set(parts.map((part) => part.frequencyHz))) {
    const lines = parts.filter((part) => part.frequencyHz === frequencyHz);
    const qualities = lines.map(({ q, isFirstOrder }) => (isFirstOrder ? 0 : q)).sort(ascending);
    const topology = (Object.keys(SLOPE_PARTS) as (keyof typeof SLOPE_PARTS)[]).find((name) => {
      const wanted = SLOPE_PARTS[name].map((q) => q ?? 0).sort(ascending);
      return (
        wanted.length === qualities.length &&
        wanted.every((q, i) => Math.abs(q - qualities[i]) <= SAME_Q)
      );
    });
    if (topology) return { config: { topology, frequencyHz }, lines };
  }
  return null;
}

const ascending = (a: number, b: number): number => a - b;

/** A line of a file in quotation marks, cut, without what would not print. */
function quote(line: string): string {
  // eslint-disable-next-line no-control-regex
  const text = line.replace(/[\u0000-\u001F\u007F\u200B-\u200F\u2028-\u202E]+|\s+/g, ' ').trim();
  return `"${text.length > MAX_QUOTE_LENGTH ? `${text.slice(0, MAX_QUOTE_LENGTH - 1)}…` : text}"`;
}

function quoteSome(lines: readonly string[]): string {
  const more = lines.length - MAX_QUOTES;
  const quoted = lines.slice(0, MAX_QUOTES).map(quote).join(', ');
  return more > 0 ? `${quoted} and ${more} more` : quoted;
}

const count = (number: number, word: string): string =>
  `${number} ${word}${number === 1 ? '' : 's'}`;

function describeSlope({ topology, frequencyHz }: CrossoverFilterConfig): string {
  if (topology === 'off') return 'off';
  const [family, order] = [
    topology.slice(0, topology.lastIndexOf('-')),
    topology.split('-').at(-1),
  ];
  const initials = family === 'butterworth' ? 'BW' : 'LR';
  return `${initials} ${order} dB/oct, ${digits(frequencyHz, 0, 2).replace(/\.$/, '')} Hz`;
}

/** What `Replace` does to the filters of `owner`: said before, done after. */
export interface FilterImport {
  readonly patch: Partial<FilterSettings>;
  readonly lines: readonly string[];
}

/** Says what a file would do to the filters of `owner`, and what stays. */
export function planFilterImport(
  scene: ProjectScene,
  owner: FilterOwner,
  file: Extract<FilterFile, { isRead: true }>,
): FilterImport | null {
  const target = readFilterSettings(scene, owner);
  if (!target) return null;
  const { patch, filterCount, leftOut, surplus, notes } = file;
  const { gainDb, delayMs, invertPolarity, highPass, lowPass, bypassed, eqBands = [] } = patch;
  const isGlobal = owner === null;
  const name = quote(target.name);
  const sets = [
    ...(gainDb === undefined ? [] : [`gain ${digits(gainDb, 1, 2)} dB`]),
    ...(delayMs === undefined || isGlobal ? [] : [`delay ${digits(delayMs, 1, 2)} ms`]),
    ...(invertPolarity === undefined || isGlobal
      ? []
      : [`polarity ${invertPolarity ? 'inverted' : 'normal'}`]),
    ...(highPass ? [`high-pass ${describeSlope(highPass)}`] : []),
    ...(lowPass ? [`low-pass ${describeSlope(lowPass)}`] : []),
    count(eqBands.length, 'EQ band'),
    ...(bypassed
      ? ['bypassed']
      : bypassed === false && target.settings.bypassed
        ? ['bypass off']
        : []),
  ];
  const stays = [
    ...(gainDb === undefined ? ['gain'] : []),
    ...(delayMs === undefined && !isGlobal ? ['delay', 'polarity'] : []),
    ...(highPass ? [] : ['high-pass']),
    ...(lowPass ? [] : ['low-pass']),
  ];
  const unusable = isGlobal && (Boolean(delayMs) || invertPolarity === true);
  return {
    patch,
    lines: [
      [
        `${count(filterCount, 'filter')}.`,
        ...(leftOut.length > 0
          ? [`${count(leftOut.length, 'line')} left out: ${quoteSome(leftOut)}.`]
          : []),
        ...(surplus.length > 0
          ? [
              `No room for ${surplus.length} more, after ${MAX_EQ_BANDS} EQ bands: ${quoteSome(surplus)}.`,
            ]
          : []),
      ].join(' '),
      `${name} gets: ${sets.join(' · ')}.${stays.length > 0 ? ` As they are: ${stays.join(', ')}.` : ''}`,
      ...(unusable
        ? ['Its delay and polarity are left out: here they would change no level.']
        : []),
      ...notes,
      ...warnOfTwins(scene, owner, eqBands),
    ],
  };
}

/** The same correction in a group and in the global filter acts twice. */
function warnOfTwins(
  scene: ProjectScene,
  owner: FilterOwner,
  bands: readonly ParametricEqBand[],
): string[] {
  const keyOf = ({ type, frequencyHz, gainDb, q }: ParametricEqBand): string =>
    [type, frequencyHz, gainDb, q].join();
  const known = new Set(bands.filter(({ enabled }) => enabled).map(keyOf));
  const others =
    owner === null
      ? scene.dspGroups.map(({ name, dsp }) => ({ name, eqBands: dsp.eqBands }))
      : [{ name: GLOBAL_FILTER_NAME, eqBands: readGlobalFilter(scene).eqBands }];
  return others.flatMap(({ name, eqBands }) => {
    const twins = eqBands.filter((band) => band.enabled && known.has(keyOf(band))).length;
    return twins === 0
      ? []
      : [`${quote(name)} already has ${twins} of them: they would act twice.`];
  });
}
