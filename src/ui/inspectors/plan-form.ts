// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Form for a bass box from its plan and the data sheet of its driver, with the result under it. */

import { html, nothing, type TemplateResult } from 'lit';
import 'stagebus/audio-ui';
import { buildAcousticProfileSummary } from 'stagebus/contracts';
import { isLevelEstimated } from '../../library/data-sources.js';
import { toWssSpeakerJson } from '../../library/importers/frd-importer.js';
import type { DuctShape } from '../../library/recipe/box-model.js';
import { calculateRecipe, type RecipeResult } from '../../library/recipe/recipe-speaker.js';
import {
  MAX_SECTIONS,
  RecipeError,
  type RecipeBox,
  type SpeakerRecipe,
} from '../../library/recipe/recipe.js';
import {
  BOX_LABELS,
  DRIVER_LABELS,
  RARE_FIGURES,
  addSection,
  readArea,
  readPlanDraft,
  removeSection,
  type BoxField,
  type DriverField,
  type PlanDraft,
  type PlanQuestion,
  type SectionDraft,
} from './plan-draft.js';
import { renderError, renderNumberField } from './speaker-facts.js';

/** Types of box in the words of the form, and how to tell them apart. */
const BOX_CHOICES: readonly (readonly [RecipeBox['type'], string, string])[] = [
  ['reflex', 'Bass reflex', 'A box with one or more ports. Most subwoofers are built like this.'],
  ['closed', 'Closed box', 'No opening besides the driver.'],
  [
    'front-horn',
    'Horn in front of the driver',
    'The cone plays into a horn, folded or straight. Behind it is a chamber, closed or with a port. Kick bins and W-bins are of this kind.',
  ],
  [
    'tapped-horn',
    'Tapped horn',
    'Both sides of the cone play into the same horn, one near its start and one near its mouth.',
  ],
  [
    'back-horn',
    'Horn behind the driver (scoop)',
    'You see the cone from outside, and its back plays into a horn.',
  ],
];

const SHAPES: readonly (readonly [DuctShape, string])[] = [
  ['parabolic', 'Between parallel walls (most plywood boxes)'],
  ['conical', 'Wider on all sides'],
  ['exponential', 'Exponential'],
];

const typed = (ev: Event): string => (ev.target as HTMLInputElement).value;

/** The result of a complete plan, or why there is none. */
export function calculatePlan(
  recipe: SpeakerRecipe,
): { readonly result: RecipeResult } | { readonly error: string } {
  try {
    return { result: calculateRecipe(recipe) };
  } catch (error) {
    if (error instanceof RecipeError) return { error: error.message };
    throw error;
  }
}

/** `Up to 121 dB at 1 m in free air, from 38 to 110 Hz.` and what sets that level. */
function describeResult({ speaker, limitedBy, travelPowerW }: RecipeResult): string {
  const { low3dB, high3dB } = speaker.passbandHz;
  const about = isLevelEstimated(speaker) ? 'about ' : '';
  const level = `Up to ${about}${speaker.maxContinuousSpl1mDb} dB at 1 m in free air, from ${low3dB} to ${high3dB} Hz.`;
  if (limitedBy === null) {
    return `${level} That is a cautious guess: with the power and the impedance of the driver the app works it out.`;
  }
  if (limitedBy === 'travel') {
    return `${level} The cone sets the limit: with continuous music it reaches its Xmax at about ${travelPowerW} W.`;
  }
  return `${level} The power of the driver sets the limit.${travelPowerW === null ? ' With Xmax the app also checks how far the cone moves.' : ''}`;
}

/** What the form needs from the window around it. */
export interface PlanFormParams {
  readonly draft: PlanDraft;
  /** Plans that wait behind this one. */
  readonly waiting: number;
  /** Whether to name what is wrong: not while the first number is typed. */
  readonly isChecked: boolean;
  readonly isEmpty: boolean;
  /** Text in the field for a recipe, and why it could not be read. */
  readonly pasted: string;
  readonly pasteError: string | null;
  readonly onChange: (draft: PlanDraft) => void;
  readonly onCheck: () => void;
  readonly onPasteInput: (text: string) => void;
  readonly onPasteRead: () => void;
  readonly onAdd: () => void;
  readonly onLeave: () => void;
}

/** Renders the form. */
export function renderPlanForm(params: PlanFormParams): TemplateResult {
  const { draft, waiting, isChecked, isEmpty, onChange, onCheck } = params;
  const reading = readPlanDraft(draft);
  const errors = isChecked ? reading.errors : [];
  const errorOf = (question: PlanQuestion): string | null =>
    errors.find((error) => error.question === question)?.text ?? null;
  const isWrong = (id: string): boolean => errors.some(({ fields }) => fields.includes(id));
  const patch = (part: Partial<PlanDraft>): void => onChange({ ...draft, ...part });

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
  const figure = (key: DriverField): TemplateResult =>
    number(`plan-${key}`, DRIVER_LABELS[key], draft.driver[key], (value) =>
      patch({ driver: { ...draft.driver, [key]: value } }),
    );
  const boxField = (key: BoxField, placeholder = ''): TemplateResult =>
    number(
      `plan-${key}`,
      BOX_LABELS[key],
      draft.box[key],
      (value) => patch({ box: { ...draft.box, [key]: value } }),
      placeholder,
      BOX_LABELS[key].includes('cm²'),
    );
  const text = (
    id: string,
    label: string,
    key: 'name' | 'maker' | 'model',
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
        .value=${draft[key]}
        @input=${(ev: Event) => patch({ [key]: typed(ev) })}
      />
    </div>
  `;

  const patchSection = (index: number, part: Partial<SectionDraft>): void =>
    patch({
      sections: draft.sections.map((section, i) =>
        i === index ? { ...section, ...part } : section,
      ),
    });
  const joints = draft.sections.length;
  const renderJoint = (
    id: string,
    label: string,
    value: number,
    from: number,
    to: number,
    onPick: (joint: number) => void,
  ): TemplateResult => html`
    <div class="field">
      <label for=${id}>${label}</label>
      <select
        id=${id}
        name=${id}
        data-testid=${id}
        aria-invalid=${String(isWrong(id))}
        @change=${(ev: Event) => onPick(Number(typed(ev)))}
      >
        ${Array.from({ length: Math.max(1, to - from + 1) }, (_, i) => i + from).map(
          (joint) =>
            html`<option value=${joint} .selected=${joint === value}>
              ${joint === 0 ? 'At the start of the horn' : joint === joints ? 'At the mouth' : `After piece ${joint}`}
            </option>`,
        )}
      </select>
    </div>
  `;

  const renderHorn = (): TemplateResult => html`
    <p class="hint">
      Cut the horn into straight pieces, from its narrow start to the mouth. An area in cm², or
      width × height in cm, such as 15 x 40.
    </p>
    <div class="horn-pieces">
      ${draft.sections.map(({ from, to, length }, i) => {
        const before = i > 0 ? draft.sections[i - 1].to : '';
        return html`
          <div class="horn-piece" role="group" aria-label="Piece ${i + 1} of the horn">
            ${number(`plan-from-${i}`, i === 0 ? 'Area at the start' : 'Goes on from', from, (value) => patchSection(i, { from: value }), before, true)}
            ${number(`plan-to-${i}`, i === joints - 1 ? 'Area of the mouth' : 'Area at its end', to, (value) => patchSection(i, { to: value }), '', true)}
            ${number(`plan-length-${i}`, 'Length (cm)', length, (value) => patchSection(i, { length: value }))}
            <button
              type="button"
              class="sbus-btn"
              aria-label="Remove piece ${i + 1}"
              title="Remove this piece"
              ?disabled=${joints === 1}
              @click=${() => onChange(removeSection(draft, i))}
            >
              ×
            </button>
          </div>
        `;
      })}
    </div>
    <div>
      <button
        type="button"
        class="sbus-btn"
        data-testid="btn-add-horn-piece"
        ?disabled=${joints >= MAX_SECTIONS}
        @click=${() => onChange(addSection(draft))}
      >
        + Piece
      </button>
    </div>
    <div class="form-grid">
      <div class="field">
        <label for="plan-shape">How does it widen?</label>
        <select
          id="plan-shape"
          name="plan-shape"
          data-testid="plan-shape"
          @change=${(ev: Event) => {
            const shape = typed(ev) as DuctShape;
            patch({ sections: draft.sections.map((section) => ({ ...section, shape })) });
          }}
        >
          ${
            draft.sections.some(({ shape }) => shape !== draft.sections[0].shape)
              ? html`<option value="" .selected=${true} disabled>
                  Different from piece to piece
                </option>`
              : nothing
          }
          ${SHAPES.map(
            ([value, label]) =>
              html`<option
                value=${value}
                .selected=${draft.sections.every(({ shape }) => shape === value)}
              >
                ${label}
              </option>`,
          )}
        </select>
      </div>
      ${
        draft.type === 'tapped-horn'
          ? html`
              ${renderJoint('plan-cone-at', 'First side of the cone', draft.coneAt, 0, joints - 1, (coneAt) => patch({ coneAt }))}
              ${renderJoint('plan-cone-rear-at', 'Other side of the cone', draft.coneRearAt, 1, joints, (coneRearAt) => patch({ coneRearAt }))}
            `
          : renderJoint(
              'plan-cone-at',
              'The cone plays into the horn',
              draft.coneAt,
              0,
              joints - 1,
              (coneAt) => patch({ coneAt }),
            )
      }
    </div>
  `;

  const renderBox = (): TemplateResult => {
    if (draft.type === 'closed') return html`<div class="three">${boxField('volume')}</div>`;
    if (draft.type === 'reflex') {
      const portCm2 = readArea(draft.box.portArea);
      return html`
        <div class="three">
          ${boxField('volume')} ${boxField('portArea')} ${boxField('portLength')}
        </div>
        <p class="hint">
          Volume of the air inside. For the ports, sizes in cm do as well: 12 x 40 for a slot, 2 x
          ø15 for two round
          ones.${portCm2 > 0 && !/^[\d.,\s]*$/.test(draft.box.portArea) ? ` The ports have ${portCm2} cm² together.` : ''}
        </p>
      `;
    }
    const unknown = 'none';
    return html`
      ${renderHorn()}
      ${
        draft.type === 'front-horn'
          ? html`
              <div class="three">
                ${boxField('rearVolume')} ${boxField('rearPortArea', unknown)}
                ${boxField('rearPortLength', unknown)}
              </div>
              <p class="hint">Leave the port empty when the chamber behind the cone is closed.</p>
            `
          : nothing
      }
      ${
        draft.type === 'back-horn'
          ? html`<div class="three">${boxField('rearVolume', unknown)}</div>`
          : html`
              <div class="three">
                ${boxField('frontVolume', unknown)}
                ${draft.type === 'tapped-horn' ? boxField('frontArea', 'as the cone') : nothing}
              </div>
            `
      }
    `;
  };

  const calculated = reading.recipe ? calculatePlan(reading.recipe) : null;
  const rare = RARE_FIGURES.filter((key) => draft.driver[key] !== '');
  const isChange = draft.replacesId !== null;

  return html`
    <form
      class="plan-form"
      data-testid="plan-form"
      @submit=${(ev: Event) => {
        ev.preventDefault();
        params.onAdd();
      }}
    >
      <h3 class="form-title">
        ${isChange ? `Change “${draft.name}”` : 'A subwoofer or bass bin from its plan'}
      </h3>
      <p class="hint">
        Type what the plan and the data sheet of the driver say. The app calculates the curve and
        the level. The result is as good as the plan, and is labelled “Simulated”.
      </p>
      ${
        isChange
          ? nothing
          : html`
              <details class="paste">
                <summary data-testid="plan-paste-open">
                  I have a recipe or a Hornresp design
                </summary>
                <label for="plan-paste"
                  >Paste its text here, or drop the file under “Import a file”.</label
                >
                <textarea
                  id="plan-paste"
                  name="plan-paste"
                  rows="5"
                  spellcheck="false"
                  data-testid="plan-paste"
                  .value=${params.pasted}
                  @input=${(ev: Event) => params.onPasteInput(typed(ev))}
                ></textarea>
                ${renderError('plan-paste-error', params.pasteError)}
                <div>
                  <button
                    type="button"
                    class="sbus-btn"
                    data-testid="btn-read-plan"
                    ?disabled=${params.pasted.trim() === ''}
                    @click=${params.onPasteRead}
                  >
                    Fill in the form
                  </button>
                </div>
              </details>
            `
      }

      <div class="form-grid">
        ${text('plan-name', 'Name', 'name', 'My box')}
        ${text('plan-maker', 'Who designed it?', 'maker', 'I don’t know')}
      </div>

      <fieldset class="question">
        <legend>Which driver?</legend>
        <div class="form-grid">
          ${text('plan-model', 'Maker and model', 'model')} ${figure('count')}
          ${
            Number(draft.driver.count) > 1
              ? html`
                  <div class="field">
                    <label for="plan-wiring">They are wired</label>
                    <select
                      id="plan-wiring"
                      name="plan-wiring"
                      data-testid="plan-wiring"
                      @change=${(ev: Event) => patch({ wiring: typed(ev) as PlanDraft['wiring'] })}
                    >
                      <option value="parallel" .selected=${draft.wiring === 'parallel'}>
                        In parallel (the usual way)
                      </option>
                      <option value="series" .selected=${draft.wiring === 'series'}>
                        In series
                      </option>
                    </select>
                  </div>
                `
              : nothing
          }
        </div>
        <p class="hint">
          These are on its data sheet, under “Thiele-Small”. All figures of one driver.
        </p>
        <div class="three">
          ${figure('fsHz')} ${figure('reOhm')} ${figure('sdCm2')} ${figure('blTm')}
          ${figure('mmsG')} ${figure('leMh')} ${rare.map(figure)}
        </div>
        <p class="hint">
          No Sd? About 530 for 12 inches, 855 for 15, 1220 for 18 and 1680 for 21. No Bl or Mms?
          Then Qes and Vas:
        </p>
        <div class="three">${figure('qes')} ${figure('vasL')} ${figure('qms')}</div>
        <p class="hint">For the loudest level. Power: the continuous one, called AES or RMS.</p>
        <div class="three">${figure('powerW')} ${figure('ohm')} ${figure('xmaxMm')}</div>
        ${renderError('plan-driver-error', errorOf('driver'))}
      </fieldset>

      <fieldset class="question">
        <legend id="plan-type-legend">Which kind of box?</legend>
        <select
          id="plan-type"
          name="plan-type"
          data-testid="plan-type"
          aria-labelledby="plan-type-legend"
          @change=${(ev: Event) => patch({ type: typed(ev) as RecipeBox['type'] })}
        >
          ${BOX_CHOICES.map(
            ([value, label]) =>
              html`<option value=${value} .selected=${value === draft.type}>${label}</option>`,
          )}
        </select>
        <p class="hint">${BOX_CHOICES.find(([value]) => value === draft.type)?.[2]}</p>
        ${renderBox()} ${renderError('plan-box-error', errorOf('box'))}
      </fieldset>

      <fieldset class="question">
        <legend>How big is it outside?</legend>
        <div class="three">
          ${number('plan-width', 'Width (cm)', draft.widthCm, (widthCm) => patch({ widthCm }), '?')}
          ${number('plan-height', 'Height (cm)', draft.heightCm, (heightCm) => patch({ heightCm }), '?')}
          ${number('plan-depth', 'Depth (cm)', draft.depthCm, (depthCm) => patch({ depthCm }), '?')}
        </div>
        ${renderError('plan-size-error', errorOf('size'))}
      </fieldset>

      <fieldset class="question">
        <legend>In which range do you use it?</legend>
        <div class="three">
          ${number('plan-low-hz', 'From (Hz)', draft.lowHz, (lowHz) => patch({ lowHz }), 'from the curve')}
          ${number('plan-high-hz', 'To (Hz)', draft.highHz, (highHz) => patch({ highHz }), 'from the curve')}
        </div>
        ${renderError('plan-range-error', errorOf('range'))}
      </fieldset>

      <div class="result" data-testid="plan-result" aria-live="polite" tabindex="-1">
        ${
          calculated === null
            ? html`<p class="hint">
                ${
                  reading.missing.length > 0
                    ? `The result comes here. Still needed: ${reading.missing.slice(0, 4).join(', ')}${reading.missing.length > 4 ? ' …' : ''}`
                    : 'The result comes here once the marked fields are right.'
                }
              </p>`
            : 'error' in calculated
              ? renderError('plan-result-error', calculated.error)
              : html`
                  <p>${describeResult(calculated.result)}</p>
                  ${
                    calculated.result.warnings.length > 0
                      ? html`<ul class="plan-warnings" data-testid="plan-warnings">
                          ${calculated.result.warnings.map((line) => html`<li>${line}</li>`)}
                        </ul>`
                      : nothing
                  }
                  ${
                    draft.assumed?.length
                      ? html`<p class="hint">
                            Taken by the recipe because the plan does not say it:
                          </p>
                          <ul class="data-notes" data-testid="plan-assumed">
                            ${draft.assumed.map((line) => html`<li>${line}</li>`)}
                          </ul>`
                      : nothing
                  }
                  <sbus-speaker-acoustics-card
                    .summary=${buildAcousticProfileSummary(
                      toWssSpeakerJson(calculated.result.speaker),
                    )}
                  ></sbus-speaker-acoustics-card>
                `
        }
      </div>

      <div class="form-actions">
        <button
          type="button"
          class="sbus-btn"
          data-testid="btn-leave-plan"
          ?disabled=${isEmpty && waiting === 0}
          @click=${params.onLeave}
        >
          ${waiting > 0 ? 'Skip this one' : isChange ? 'Cancel' : 'Clear the form'}
        </button>
        <button type="submit" class="sbus-btn sbus-btn-primary" data-testid="btn-add-plan">
          ${isChange ? 'Save the change' : 'Add to my library'}${waiting > 0 ? ` (${waiting} more to go)` : ''}
        </button>
      </div>
    </form>
  `;
}
