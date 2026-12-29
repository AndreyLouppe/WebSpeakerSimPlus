// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Questions about a box that both ways to add one share: size, loudest level, and whether its figures
 * count the floor. All fields hold what is typed: empty means "I don't know".
 */

import { html, nothing, type TemplateResult } from 'lit';
import type { MaxLevelFacts, SpeakerPlace } from '../../library/max-level.js';
import type { CabinetDimensionsMeters, SpeakerCategory } from '../../library/speaker-schema.js';

/** What the owner can say about the loudest level. */
export type LevelAnswer = 'unknown' | 'continuous' | 'peak' | 'power';

/** The shared questions, as answered so far. */
export interface SpeakerFactsDraft {
  readonly widthCm: string;
  readonly heightCm: string;
  readonly depthCm: string;
  readonly levelFrom: LevelAnswer;
  readonly levelDb: string;
  readonly watts: string;
  readonly ohms: string;
  readonly place: SpeakerPlace | 'unknown';
}

/** All questions open. */
export const NO_FACTS: SpeakerFactsDraft = {
  widthCm: '',
  heightCm: '',
  depthCm: '',
  levelFrom: 'unknown',
  levelDb: '',
  watts: '',
  ohms: '8',
  place: 'unknown',
};

/** The number typed in a field that may be empty: undefined when empty, NaN when it is no number. */
export function readOptional(typed: string): number | undefined {
  return typed.trim() === '' ? undefined : Number(typed.replace(',', '.'));
}

/** Three digits after a point or comma: `1,800` is 1800 for some readers and 1.8 for others. */
export const hasThousands = (typed: string): boolean =>
  /^[1-9]\d{0,2}([.,]\d{3})+$/.test(typed.trim());

/** The question to whoever typed a large number with a separator. */
export const askWithoutSeparator = (typed: string): string =>
  `is this ${typed.trim().replace(/[.,]/g, '')}? Type it without a point or comma`;

/** Why what is typed cannot be used, null when it can. An empty field is fine. */
export function checkNumber(typed: string, low: number, high: number, unit: string): string | null {
  if (high >= 1000 && hasThousands(typed)) {
    const question = askWithoutSeparator(typed);
    return question[0].toUpperCase() + question.slice(1);
  }
  const value = readOptional(typed);
  return value === undefined || (value >= low && value <= high)
    ? null
    : `A number from ${low} to ${high} ${unit}`;
}

/** What is wrong, by question. */
export interface FactsErrors {
  readonly size: string | null;
  readonly level: string | null;
}

/** What cannot be used of the shared questions. */
export function checkFacts(draft: SpeakerFactsDraft): FactsErrors {
  const sizes = [draft.widthCm, draft.heightCm, draft.depthCm];
  const filled = sizes.filter((typed) => typed.trim() !== '').length;
  const { levelFrom, levelDb, watts, ohms } = draft;
  const isMissing = (typed: string): boolean => typed.trim() === '';
  const checkLevel = (): string | null => {
    if (levelFrom === 'unknown') return null;
    if (levelFrom === 'power') {
      if (isMissing(watts) || isMissing(ohms)) return 'Type both, or choose “I don’t know”';
      return checkNumber(watts, 1, 20000, 'W') ?? checkNumber(ohms, 0.5, 64, 'ohm');
    }
    return isMissing(levelDb)
      ? 'Type the figure, or choose “I don’t know”'
      : checkNumber(levelDb, 80, 160, 'dB');
  };
  return {
    size:
      filled > 0 && filled < 3
        ? 'All three, or none'
        : (sizes.map((typed) => checkNumber(typed, 5, 300, 'cm')).find((error) => error) ?? null),
    level: checkLevel(),
  };
}

/** What cannot be used of a range, null when it is fine or empty. */
export function checkRange(lowHz: string, highHz: string): string | null {
  const [low, high] = [readOptional(lowHz), readOptional(highHz)];
  return (
    checkNumber(lowHz, 10, 20000, 'Hz') ??
    checkNumber(highHz, 10, 20000, 'Hz') ??
    (low !== undefined && high !== undefined && low * 1.25 > high
      ? 'The second has to be well above the first'
      : null)
  );
}

/** What cannot be used of the angles, null when they are fine or both empty. */
export function checkCoverage(hDeg: string, vDeg: string): string | null {
  return (hDeg.trim() === '') !== (vDeg.trim() === '')
    ? 'Both, or none'
    : (checkNumber(hDeg, 10, 180, '°') ?? checkNumber(vDeg, 10, 180, '°'));
}

/** Size of the box, undefined when it is not known. */
export function readSize(draft: SpeakerFactsDraft): CabinetDimensionsMeters | undefined {
  const [width, height, depth] = [draft.widthCm, draft.heightCm, draft.depthCm].map(readOptional);
  if (width === undefined || height === undefined || depth === undefined) return undefined;
  return { width: width / 100, height: height / 100, depth: depth / 100 };
}

/** What is known of the loudest level, undefined for nothing. */
export function readLevel(draft: SpeakerFactsDraft): MaxLevelFacts | undefined {
  const [db, watts, ohms] = [draft.levelDb, draft.watts, draft.ohms].map(readOptional);
  if (draft.levelFrom === 'power' && watts !== undefined && ohms !== undefined) {
    return { from: 'power', watts, ohms };
  }
  if ((draft.levelFrom === 'continuous' || draft.levelFrom === 'peak') && db !== undefined) {
    return { from: 'datasheet', db, isPeak: draft.levelFrom === 'peak' };
  }
  return undefined;
}

/** Error under a field. */
export const renderError = (
  testId: string,
  message: string | null,
): TemplateResult | typeof nothing =>
  message === null
    ? nothing
    : html`<span role="alert" class="field-error" data-testid=${testId}>${message}</span>`;

const typed = (ev: Event): string => (ev.target as HTMLInputElement).value;

/** A field for a number that may stay empty. */
export function renderNumberField(params: {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly placeholder?: string;
  readonly hasError?: boolean;
  /** Set for a field that takes more than digits, so that a phone shows its letters. */
  readonly takesText?: boolean;
  readonly onInput: (value: string) => void;
  readonly onCheck: () => void;
}): TemplateResult {
  const { id, label, value, placeholder = 'I don’t know', hasError = false } = params;
  return html`
    <div class="field">
      <label for=${id}>${label}</label>
      <input
        type="text"
        inputmode=${params.takesText ? 'text' : 'decimal'}
        autocomplete="off"
        id=${id}
        name=${id}
        data-testid=${id}
        placeholder=${placeholder}
        aria-invalid=${String(hasError)}
        .value=${value}
        @input=${(ev: Event) => params.onInput(typed(ev))}
        @change=${params.onCheck}
      />
    </div>
  `;
}

/** What the shared questions need from the tab around them. */
export interface FactsParams {
  /** Start of the ids of the fields. */
  readonly prefix: 'curve' | 'spec';
  readonly draft: SpeakerFactsDraft;
  readonly category: SpeakerCategory;
  readonly errors: FactsErrors;
  readonly onPatch: (patch: Partial<SpeakerFactsDraft>) => void;
  readonly onCheck: () => void;
}

/** Width, height and depth in one row. */
export function renderSizeFields({
  prefix,
  draft,
  errors,
  onPatch,
  onCheck,
}: FactsParams): TemplateResult {
  const field = (
    key: 'widthCm' | 'heightCm' | 'depthCm',
    name: string,
    label: string,
  ): TemplateResult =>
    renderNumberField({
      id: `${prefix}-${name}`,
      label,
      value: draft[key],
      placeholder: '?',
      hasError: errors.size !== null,
      onInput: (value) => onPatch({ [key]: value }),
      onCheck,
    });
  return html`
    <fieldset class="question">
      <legend>Size of the box</legend>
      <div class="three">
        ${field('widthCm', 'width', 'Width (cm)')} ${field('heightCm', 'height', 'Height (cm)')}
        ${field('depthCm', 'depth', 'Depth (cm)')}
      </div>
      ${renderError(`${prefix}-size-error`, errors.size)}
    </fieldset>
  `;
}

const LEVEL_OPTIONS: readonly (readonly [LevelAnswer, string])[] = [
  ['unknown', 'I don’t know'],
  ['continuous', 'Continuous level, from the data sheet'],
  ['peak', 'Peak level, from the data sheet'],
  ['power', 'Work it out from the power of the drivers'],
];

const LEVEL_HINTS: Readonly<Record<LevelAnswer, string>> = {
  unknown: 'The app takes a cautious figure and marks it as estimated.',
  continuous: 'At 1 m. Data sheets also call it RMS, AES or “max SPL continuous”.',
  peak: 'Peaks are at least 6 dB above what a box holds. The app takes 6 dB off.',
  power:
    'Continuous power (RMS or AES) of all drivers of the box. The curve has to be made at 2.83 V and 1 m, as in Hornresp.',
};

/** How loud the box gets, and from what. */
export function renderLevelFields(
  { prefix, draft, errors, onPatch, onCheck }: FactsParams,
  answers: readonly LevelAnswer[],
): TemplateResult {
  const number = (key: 'levelDb' | 'watts' | 'ohms', name: string, label: string): TemplateResult =>
    renderNumberField({
      id: `${prefix}-${name}`,
      label,
      value: draft[key],
      placeholder: '',
      hasError: errors.level !== null,
      onInput: (value) => onPatch({ [key]: value }),
      onCheck,
    });
  return html`
    <fieldset class="question">
      <legend id="${prefix}-level-legend">How loud does it get?</legend>
      <select
        id="${prefix}-level-from"
        name="${prefix}-level-from"
        data-testid="${prefix}-level-from"
        aria-labelledby="${prefix}-level-legend"
        .value=${draft.levelFrom}
        @change=${(ev: Event) => onPatch({ levelFrom: typed(ev) as LevelAnswer })}
      >
        ${LEVEL_OPTIONS.filter(([value]) => answers.includes(value)).map(
          ([value, label]) =>
            html`<option value=${value} ?selected=${value === draft.levelFrom}>${label}</option>`,
        )}
      </select>
      <p class="hint">${LEVEL_HINTS[draft.levelFrom]}</p>
      ${
        draft.levelFrom === 'power'
          ? html`<div class="three">
              ${number('watts', 'watts', 'Power (W)')}
              ${number('ohms', 'ohms', 'Impedance of the box (ohm)')}
            </div>`
          : draft.levelFrom === 'unknown'
            ? nothing
            : html`<div class="three">${number('levelDb', 'level-db', 'Level at 1 m (dB)')}</div>`
      }
      ${renderError(`${prefix}-level-error`, errors.level)}
    </fieldset>
  `;
}

const PLACE_OPTIONS: readonly (readonly [SpeakerFactsDraft['place'], string])[] = [
  ['unknown', 'I don’t know'],
  ['floor', 'On the floor (half space, 2π)'],
  ['free', 'Free in the air (4π)'],
];

/** Whether the figures count the floor. */
export function renderPlaceField(
  { prefix, draft, onPatch }: FactsParams,
  legend: string,
  hint: string,
): TemplateResult {
  return html`
    <fieldset class="question">
      <legend id="${prefix}-place-legend">${legend}</legend>
      <select
        id="${prefix}-place"
        name="${prefix}-place"
        data-testid="${prefix}-place"
        aria-labelledby="${prefix}-place-legend"
        .value=${draft.place}
        @change=${(ev: Event) => onPatch({ place: typed(ev) as SpeakerFactsDraft['place'] })}
      >
        ${PLACE_OPTIONS.map(
          ([value, label]) =>
            html`<option value=${value} ?selected=${value === draft.place}>${label}</option>`,
        )}
      </select>
      <p class="hint">${hint}</p>
    </fieldset>
  `;
}
