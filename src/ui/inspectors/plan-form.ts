// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Form for a loudspeaker from its plan and the data sheets of its parts, with the result under it. */

import { html, nothing, type TemplateResult } from 'lit';
import 'stagebus/audio-ui';
import { buildAcousticProfileSummary } from 'stagebus/contracts';
import { toWssSpeakerJson } from '../../library/importers/frd-importer.js';
import { calculateDraft, readDraft, type AnyDraft } from './any-draft.js';
import type { PlanDraft, PlanQuestion } from './plan-draft.js';
import { renderPlanFields } from './plan-fields.js';
import { renderError, renderNumberField } from './speaker-facts.js';
import { renderTopFields } from './top-form.js';

const typed = (ev: Event): string => (ev.target as HTMLInputElement).value;

/** Fields that both kinds of plan have. */
type SharedFields = Pick<
  PlanDraft,
  'name' | 'maker' | 'widthCm' | 'heightCm' | 'depthCm' | 'lowHz' | 'highHz'
>;

/** What the form needs from the window around it. */
export interface PlanFormParams {
  readonly draft: AnyDraft;
  /** Plans that wait behind this one. */
  readonly waiting: number;
  /** Whether to name what is wrong: not while the first number is typed. */
  readonly isChecked: boolean;
  readonly isEmpty: boolean;
  /** Text in the field for a recipe, and why it could not be read. */
  readonly pasted: string;
  readonly pasteError: string | null;
  readonly onChange: (draft: AnyDraft) => void;
  /** Changes to the other kind of plan; what is typed is kept for the way back. */
  readonly onKind: (kind: AnyDraft['kind']) => void;
  readonly onCurveFile: (way: number, file: File) => void;
  readonly onCheck: () => void;
  readonly onPasteInput: (text: string) => void;
  readonly onPasteRead: () => void;
  readonly onAdd: () => void;
  readonly onLeave: () => void;
}

/** Renders the form. */
export function renderPlanForm(params: PlanFormParams): TemplateResult {
  const { draft, waiting, isChecked, isEmpty, onChange, onCheck } = params;
  const reading = readDraft(draft);
  const errors = isChecked ? reading.errors : [];
  const errorOf = (question: PlanQuestion): string | null =>
    errors.find((error) => error.question === question)?.text ?? null;
  const isWrong = (id: string): boolean => errors.some(({ fields }) => fields.includes(id));
  const patch = (part: Partial<SharedFields>): void => onChange({ ...draft, ...part });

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
  const text = (
    id: string,
    label: string,
    key: 'name' | 'maker',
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

  const renderBoxQuestions = (box: PlanDraft): TemplateResult => {
    const fields = renderPlanFields({ prefix: 'plan', draft: box, isWrong, onChange, onCheck });
    return html`
      <fieldset class="question">
        <legend>Which driver?</legend>
        ${fields.driver} ${renderError('plan-driver-error', errorOf('driver'))}
      </fieldset>

      <fieldset class="question">
        <legend id="plan-type-legend">Which kind of box?</legend>
        ${fields.box} ${renderError('plan-box-error', errorOf('box'))}
      </fieldset>
    `;
  };

  const calculated = reading.recipe ? calculateDraft(reading.recipe) : null;
  const isTop = draft.kind === 'top';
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
        ${isChange ? `Change “${draft.name}”` : 'A loudspeaker from its plan'}
      </h3>
      <p class="hint">
        Type what the plan and the data sheets of the drivers say. The app calculates the curve and
        the level. The result is as good as these figures.
      </p>
      ${
        isChange
          ? nothing
          : html`
              <div class="field">
                <label for="plan-kind">What do you want to build?</label>
                <select
                  id="plan-kind"
                  name="plan-kind"
                  data-testid="plan-kind"
                  @change=${(ev: Event) => params.onKind(typed(ev) as AnyDraft['kind'])}
                >
                  <option value="box" .selected=${!isTop}>
                    A subwoofer or bass bin (one kind of driver)
                  </option>
                  <option value="top" .selected=${isTop}>
                    A top with several ways (such as low, mid and high)
                  </option>
                </select>
              </div>
            `
      }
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
        ${text('plan-name', 'Name', 'name', isTop ? 'My top' : 'My box')}
        ${text('plan-maker', 'Who designed it?', 'maker', 'I don’t know')}
      </div>

      ${
        draft.kind === 'top'
          ? renderTopFields({
              draft,
              isWrong,
              errorOf,
              onChange,
              onCheck,
              onCurveFile: params.onCurveFile,
            })
          : renderBoxQuestions(draft)
      }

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
                  <p>${calculated.headline}</p>
                  ${
                    calculated.warnings.length > 0
                      ? html`<ul class="plan-warnings" data-testid="plan-warnings">
                          ${calculated.warnings.map((line) => html`<li>${line}</li>`)}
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
                  ${
                    calculated.notes.length > 0
                      ? html`<p class="hint">What the app took by itself:</p>
                          <ul class="data-notes" data-testid="plan-notes">
                            ${calculated.notes.map((line) => html`<li>${line}</li>`)}
                          </ul>`
                      : nothing
                  }
                  <sbus-speaker-acoustics-card
                    .summary=${buildAcousticProfileSummary(toWssSpeakerJson(calculated.speaker))}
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
