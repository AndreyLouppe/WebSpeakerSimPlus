// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Questions about a top with several ways: each way, the crossovers, the settings and the angles. */

import { html, nothing, type TemplateResult } from 'lit';
import { FILTER_TYPES, MAX_WAYS, type RecipeFilter } from '../../library/recipe/top-recipe.js';
import type { PlanQuestion } from './plan-draft.js';
import { focusNext, renderPlanFields } from './plan-fields.js';
import { renderError, renderNumberField } from './speaker-facts.js';
import {
  addWay,
  isWallAsked,
  nameWay,
  removeWay,
  type CrossoverDraft,
  type TopDraft,
  type WayDraft,
  type WaySource,
} from './top-draft.js';

const SOURCES: readonly (readonly [WaySource, string, string])[] = [
  [
    'level',
    'One line of the data sheet',
    'The sensitivity, and from where to where it plays. For a horn, take the figures of the driver on that horn.',
  ],
  [
    'curve',
    'A curve as a file',
    'Best of the three. A text file with frequency and level at 2.83 V and 1 m (.frd, .txt, .csv), from a maker, a tracing tool or a measurement. Its phase is not used.',
  ],
  [
    'box',
    'Calculate it from driver and box',
    'For the lowest way, such as a cone in a horn or a reflex box. The calculation is sure up to about 400 Hz.',
  ],
];

const MEASURED: readonly (readonly [WayDraft['measuredIn'], string])[] = [
  ['unknown', 'I don’t know'],
  ['wall', 'In a large wall (data sheets of drivers)'],
  ['free', 'In this box, free in the air'],
];

const POLARITIES: readonly (readonly [WayDraft['polarity'], string])[] = [
  ['unknown', 'I don’t know'],
  ['normal', 'Normal'],
  ['inverted', 'Inverted'],
];

const SET_BY_APP = 'I don’t know';

const typed = (ev: Event): string => (ev.target as HTMLInputElement).value;

/** What the questions need from the form around them. */
export interface TopFieldsParams {
  readonly draft: TopDraft;
  readonly isWrong: (id: string) => boolean;
  readonly errorOf: (question: PlanQuestion) => string | null;
  readonly onChange: (draft: TopDraft) => void;
  readonly onCheck: () => void;
  readonly onCurveFile: (way: number, file: File) => void;
}

/** Renders all questions that only a top has. */
export function renderTopFields(params: TopFieldsParams): TemplateResult {
  const { draft, isWrong, errorOf, onChange, onCheck } = params;
  const patch = (part: Partial<TopDraft>): void => onChange({ ...draft, ...part });
  const patchWay = (index: number, part: Partial<WayDraft>): void =>
    patch({ ways: draft.ways.map((way, i) => (i === index ? { ...way, ...part } : way)) });
  const patchCrossover = (index: number, part: Partial<CrossoverDraft>): void =>
    patch({
      crossovers: draft.crossovers.map((one, i) => (i === index ? { ...one, ...part } : one)),
    });

  const number = (
    id: string,
    label: string,
    value: string,
    onInput: (value: string) => void,
    placeholder = '',
    takesText = false,
  ): TemplateResult =>
    renderNumberField({
      id,
      label,
      value,
      placeholder,
      takesText,
      hasError: isWrong(id),
      onInput,
      onCheck,
    });
  const choice = <T extends string>(
    id: string,
    label: string,
    value: T,
    options: readonly (readonly [T, string, ...string[]])[],
    onPick: (value: T) => void,
  ): TemplateResult => html`
    <div class="field">
      <label for=${id}>${label}</label>
      <select
        id=${id}
        name=${id}
        data-testid=${id}
        @change=${(ev: Event) => onPick(typed(ev) as T)}
      >
        ${options.map(
          ([option, words]) =>
            html`<option value=${option} .selected=${option === value}>${words}</option>`,
        )}
      </select>
    </div>
  `;
  const slope = (
    id: string,
    value: RecipeFilter['type'],
    onPick: (type: RecipeFilter['type']) => void,
  ): TemplateResult => choice(id, 'Slope', value, FILTER_TYPES, onPick);
  const text = (
    id: string,
    label: string,
    value: string,
    onInput: (value: string) => void,
    placeholder = '',
  ): TemplateResult => html`
    <div class="field">
      <label for=${id}>${label}</label>
      <input
        type="text"
        id=${id}
        name=${id}
        autocomplete="off"
        maxlength="100"
        data-testid=${id}
        placeholder=${placeholder}
        .value=${value}
        @input=${(ev: Event) => onInput(typed(ev))}
      />
    </div>
  `;

  const renderSource = (way: WayDraft, i: number): TemplateResult => {
    const at = `way${i}`;
    if (way.source === 'box') {
      const fields = renderPlanFields({
        prefix: at,
        draft: way.plan,
        isWrong,
        onChange: (plan) => patchWay(i, { plan }),
        onCheck,
      });
      return html`
        <h4 class="way-part">Its driver</h4>
        ${fields.driver}
        <h4 class="way-part" id="${at}-type-legend">Its kind of box</h4>
        ${fields.box}
      `;
    }
    return html`
      ${
        way.source === 'level'
          ? html`
              <div class="three">
                ${number(`${at}-db`, 'Level (dB, 2.83 V, 1 m)', way.db, (db) => patchWay(i, { db }))}
                ${number(`${at}-from`, 'Plays from (Hz)', way.fromHz, (fromHz) => patchWay(i, { fromHz }))}
                ${number(`${at}-to`, 'to (Hz)', way.toHz, (toHz) => patchWay(i, { toHz }))}
              </div>
              <p class="hint">
                Is the level given for 1 W? Then it is right for 8 ohm. Add 3 dB for 4 ohm, take off
                3 dB for 16 ohm. Two such drivers side by side in this way? Add 6 dB when they are
                connected in parallel, nothing in series.
              </p>
            `
          : html`
              <div class="field">
                <label for="${at}-curve">File with its curve</label>
                <input
                  type="file"
                  id="${at}-curve"
                  name="${at}-curve"
                  accept=".frd,.txt,.csv,.zma,.dat"
                  data-testid="${at}-curve"
                  aria-invalid=${String(isWrong(`${at}-curve`) || way.curveError !== null)}
                  @change=${(ev: Event) => {
                    const input = ev.target as HTMLInputElement;
                    const file = input.files?.[0];
                    if (file) params.onCurveFile(i, file);
                    // The same file again, once it is corrected
                    input.value = '';
                  }}
                />
              </div>
              ${renderError(`${at}-curve-error`, way.curveError)}
              ${
                way.curve
                  ? html`<p class="hint" data-testid="${at}-curve-name">
                      ${way.curveName}: ${way.curve.length} points from
                      ${Math.round(way.curve[0][0])} to
                      ${Math.round(way.curve[way.curve.length - 1][0])} Hz.
                    </p>`
                  : nothing
              }
            `
      }
      <div class="three">
        ${number(`${at}-powerW`, 'Power (W, AES or RMS)', way.powerW, (powerW) => patchWay(i, { powerW }), 'I don’t know')}
        ${number(`${at}-ohm`, 'Impedance (ohm)', way.ohm, (ohm) => patchWay(i, { ohm }), 'I don’t know')}
      </div>
      ${
        isWallAsked(draft, i)
          ? choice(
              `${at}-measured`,
              'Where was that measured?',
              way.measuredIn,
              MEASURED,
              (measuredIn) => patchWay(i, { measuredIn }),
            )
          : nothing
      }
    `;
  };

  const renderWay = (way: WayDraft, i: number): TemplateResult => {
    const at = `way${i}`;
    const name = nameWay(draft, i);
    const { eq, anglesByHz } = way.kept;
    return html`
      <fieldset class="question way" data-testid=${at}>
        <legend>${name}</legend>
        <div class="form-grid">
          ${text(`${at}-name`, 'Name of this way', way.name, (value) => patchWay(i, { name: value }), name)}
          ${
            way.source === 'box'
              ? nothing
              : text(`${at}-model`, 'Driver and horn', way.model, (model) => patchWay(i, { model }))
          }
        </div>
        ${choice(`${at}-source`, 'What do you have?', way.source, SOURCES, (source) => patchWay(i, { source }))}
        <p class="hint">${SOURCES.find(([value]) => value === way.source)?.[2]}</p>
        ${renderSource(way, i)}
        <h4 class="way-part">
          ${draft.anglesOf === 'ways' ? 'Where it sits in the box, and its angles' : 'Where it sits in the box'}
        </h4>
        <div class="three">
          ${
            draft.anglesOf === 'ways'
              ? html`
                  ${number(`${at}-across`, 'Angle across (°)', way.across, (across) => patchWay(i, { across }), 'I don’t know')}
                  ${number(`${at}-up-down`, 'Angle up and down (°)', way.upDown, (upDown) => patchWay(i, { upDown }), 'I don’t know')}
                `
              : nothing
          }
          ${number(`${at}-opening`, 'Opening (cm)', way.opening, (opening) => patchWay(i, { opening }), '30 x 20 or ø30', true)}
          ${number(`${at}-height`, 'Its middle above the bottom (cm)', way.height, (height) => patchWay(i, { height }), 'I don’t know')}
          ${number(`${at}-depth`, 'Driver behind the front (cm)', way.depth, (depth) => patchWay(i, { depth }), '0')}
          ${
            way.left === ''
              ? nothing
              : number(
                  `${at}-left`,
                  'To the left of the middle (cm)',
                  way.left,
                  (left) => patchWay(i, { left }),
                  '0',
                )
          }
        </div>
        ${
          eq || anglesByHz
            ? html`<p class="hint" data-testid="${at}-kept">
                From the recipe, kept as it is:
                ${[
                  eq &&
                    (eq.length === 1 ? 'one equaliser filter' : `${eq.length} equaliser filters`),
                  anglesByHz && 'angles by frequency',
                ]
                  .filter(Boolean)
                  .join(', ')}.
              </p>`
            : nothing
        }
        ${renderError(`${at}-error`, errorOf(`way${i}`))}
        ${
          draft.ways.length > 2
            ? html`<div>
                <button
                  type="button"
                  class="sbus-btn"
                  data-testid="btn-remove-${at}"
                  @click=${(ev: Event) => {
                    onChange(removeWay(draft, i));
                    focusNext(ev, `way${Math.min(i, draft.ways.length - 2)}-name`);
                  }}
                >
                  Remove “${name}”
                </button>
              </div>`
            : nothing
        }
      </fieldset>
    `;
  };

  return html`
    <fieldset class="question">
      <legend id="plan-angles-legend">Whose angles do you know?</legend>
      <select
        id="plan-angles-of"
        name="plan-angles-of"
        data-testid="plan-angles-of"
        aria-labelledby="plan-angles-legend"
        @change=${(ev: Event) => patch({ anglesOf: typed(ev) as TopDraft['anglesOf'] })}
      >
        <option value="ways" .selected=${draft.anglesOf === 'ways'}>
          Those of each horn, or none
        </option>
        <option value="box" .selected=${draft.anglesOf === 'box'}>
          Those of the whole box, from its own data sheet
        </option>
      </select>
      <p class="hint">
        ${
          draft.anglesOf === 'box'
            ? 'They hold the crossovers already, so the app gives them to all ways alike.'
            : 'You type them below, such as 60 and 40 for a 60° x 40° horn. Without them, the size of the opening decides.'
        }
      </p>
      ${
        draft.anglesOf === 'box'
          ? html`<div class="three">
              ${number('plan-across', 'Angle across (°)', draft.across, (across) => patch({ across }))}
              ${number('plan-up-down', 'Angle up and down (°)', draft.upDown, (upDown) => patch({ upDown }))}
            </div>`
          : nothing
      }
      ${renderError('plan-ways-error', errorOf('ways'))}
    </fieldset>

    ${draft.ways.map(renderWay)}
    <div>
      <button
        type="button"
        class="sbus-btn"
        data-testid="btn-add-way"
        ?disabled=${draft.ways.length >= MAX_WAYS}
        @click=${() => onChange(addWay(draft))}
      >
        + One more way in the middle
      </button>
    </div>

    <fieldset class="question">
      <legend>Where are the crossovers?</legend>
      ${draft.crossovers.map(
        ({ hz, type, upper }, i) => html`
          <div
            class="three"
            role="group"
            aria-label="${nameWay(draft, i)} to ${nameWay(draft, i + 1)}"
          >
            ${number(`plan-crossover-${i}`, `${nameWay(draft, i)} / ${nameWay(draft, i + 1)} (Hz)`, hz, (value) => patchCrossover(i, { hz: value }))}
            ${slope(`plan-slope-${i}`, type, (value) => patchCrossover(i, { type: value }))}
            ${
              upper
                ? html`
                    ${number(`plan-upper-${i}`, `${nameWay(draft, i + 1)} starts at (Hz)`, upper.hz, (value) => patchCrossover(i, { upper: { ...upper, hz: value } }))}
                    ${slope(`plan-upper-slope-${i}`, upper.type, (value) => patchCrossover(i, { upper: { ...upper, type: value } }))}
                  `
                : nothing
            }
          </div>
        `,
      )}
      <div class="three">
        ${number('plan-low-cut', 'Low cut of the box (Hz)', draft.lowCutHz, (lowCutHz) => patch({ lowCutHz }), 'none')}
        ${
          draft.lowCutHz.trim() === ''
            ? nothing
            : slope('plan-low-cut-slope', draft.lowCutType, (lowCutType) => patch({ lowCutType }))
        }
      </div>
      <div class="three">
        ${number('plan-high-cut', 'High cut of the box (Hz)', draft.highCutHz, (highCutHz) => patch({ highCutHz }), 'none')}
        ${
          draft.highCutHz.trim() === ''
            ? nothing
            : slope('plan-high-cut-slope', draft.highCutType, (highCutType) =>
                patch({ highCutType }),
              )
        }
      </div>
      <p class="hint">
        As in the processor or the passive filter. LR 24 dB is the usual slope of a processor, BW 12
        dB or BW 18 dB that of a passive filter.
      </p>
      ${renderError('plan-crossovers-error', errorOf('crossovers'))}
    </fieldset>

    <fieldset class="question">
      <legend id="plan-settings-legend">Delays and levels between the ways?</legend>
      <select
        id="plan-settings"
        name="plan-settings"
        data-testid="plan-settings"
        aria-labelledby="plan-settings-legend"
        @change=${(ev: Event) => patch({ settings: typed(ev) as TopDraft['settings'] })}
      >
        <option value="unknown" .selected=${draft.settings === 'unknown'}>
          I don’t know: line them up for me
        </option>
        <option value="known" .selected=${draft.settings === 'known'}>
          I know the settings of the processor or filter
        </option>
      </select>
      ${
        draft.settings === 'unknown'
          ? html`<p class="hint">
              The app lines the ways up and shows what it took. Most makers do the same, but around
              a crossover the real box can differ by up to 6 dB.
            </p>`
          : html`
              ${draft.ways.map((way, i) => {
                const at = `way${i}`;
                return html`
                  <div class="three" role="group" aria-label="Settings of ${nameWay(draft, i)}">
                    ${number(`${at}-delay`, `${nameWay(draft, i)}: delay (ms)`, way.delay, (delay) => patchWay(i, { delay }), SET_BY_APP)}
                    ${number(`${at}-gain`, 'Level (dB)', way.gain, (gain) => patchWay(i, { gain }), SET_BY_APP)}
                    ${choice(`${at}-polarity`, 'Polarity', way.polarity, POLARITIES, (polarity) => patchWay(i, { polarity }))}
                  </div>
                `;
              })}
              <p class="hint">
                Leave empty what you don’t know: the app sets it, and says what it took. No delays,
                as with a passive filter? Type 0 for each way.
              </p>
            `
      }
    </fieldset>
  `;
}
