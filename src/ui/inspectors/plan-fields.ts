// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Questions about a driver and its box: those of a bass box, and those of a way of a top that is calculated. */

import { html, nothing, type TemplateResult } from 'lit';
import type { DuctShape } from '../../library/recipe/box-model.js';
import { MAX_SECTIONS, type RecipeBox } from '../../library/recipe/recipe.js';
import {
  BOX_LABELS,
  DRIVER_LABELS,
  RARE_FIGURES,
  addSection,
  readArea,
  removeSection,
  type BoxField,
  type DriverField,
  type PlanDraft,
  type SectionDraft,
} from './plan-draft.js';
import { renderNumberField } from './speaker-facts.js';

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

/** What the questions need from the form around them. */
export interface PlanFieldsParams {
  /** Start of the ids of the fields. */
  readonly prefix: string;
  readonly draft: PlanDraft;
  /** Whether a field is to be marked, by its id. */
  readonly isWrong: (id: string) => boolean;
  readonly onChange: (draft: PlanDraft) => void;
  readonly onCheck: () => void;
}

/** After the button that was pressed has gone: the keyboard goes on at the field `id` of the same form. */
export function focusNext(ev: Event, id: string): void {
  const form = (ev.currentTarget as HTMLElement).closest('.plan-form');
  requestAnimationFrame(() => form?.querySelector<HTMLElement>(`#${id}`)?.focus());
}

/** The questions in two groups, for the form to put its own frame around. */
export function renderPlanFields({ prefix, draft, isWrong, onChange, onCheck }: PlanFieldsParams): {
  readonly driver: TemplateResult;
  readonly box: TemplateResult;
} {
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
    number(`${prefix}-${key}`, DRIVER_LABELS[key], draft.driver[key], (value) =>
      patch({ driver: { ...draft.driver, [key]: value } }),
    );
  const boxField = (key: BoxField, placeholder = ''): TemplateResult =>
    number(
      `${prefix}-${key}`,
      BOX_LABELS[key],
      draft.box[key],
      (value) => patch({ box: { ...draft.box, [key]: value } }),
      placeholder,
      BOX_LABELS[key].includes('cm²'),
    );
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
            ${number(`${prefix}-from-${i}`, i === 0 ? 'Area at the start' : 'Goes on from', from, (value) => patchSection(i, { from: value }), before, true)}
            ${number(`${prefix}-to-${i}`, i === joints - 1 ? 'Area of the mouth' : 'Area at its end', to, (value) => patchSection(i, { to: value }), '', true)}
            ${number(`${prefix}-length-${i}`, 'Length (cm)', length, (value) => patchSection(i, { length: value }))}
            <button
              type="button"
              class="sbus-btn"
              aria-label="Remove piece ${i + 1}"
              title="Remove this piece"
              ?disabled=${joints === 1}
              @click=${(ev: Event) => {
                onChange(removeSection(draft, i));
                focusNext(ev, `${prefix}-to-${Math.min(i, joints - 2)}`);
              }}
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
        <label for="${prefix}-shape">How does it widen?</label>
        <select
          id="${prefix}-shape"
          name="${prefix}-shape"
          data-testid="${prefix}-shape"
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
              ${renderJoint(`${prefix}-cone-at`, 'First side of the cone', draft.coneAt, 0, joints - 1, (coneAt) => patch({ coneAt }))}
              ${renderJoint(`${prefix}-cone-rear-at`, 'Other side of the cone', draft.coneRearAt, 1, joints, (coneRearAt) => patch({ coneRearAt }))}
            `
          : renderJoint(
              `${prefix}-cone-at`,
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

  const rare = RARE_FIGURES.filter((key) => draft.driver[key] !== '');
  return {
    driver: html`
      <div class="form-grid">
        <div class="field">
          <label for="${prefix}-model">Maker and model</label>
          <input
            type="text"
            id="${prefix}-model"
            name="${prefix}-model"
            autocomplete="off"
            maxlength="100"
            data-testid="${prefix}-model"
            .value=${draft.model}
            @input=${(ev: Event) => patch({ model: typed(ev) })}
          />
        </div>
        ${figure('count')}
        ${
          Number(draft.driver.count) > 1
            ? html`
                <div class="field">
                  <label for="${prefix}-wiring">They are wired</label>
                  <select
                    id="${prefix}-wiring"
                    name="${prefix}-wiring"
                    data-testid="${prefix}-wiring"
                    @change=${(ev: Event) => patch({ wiring: typed(ev) as PlanDraft['wiring'] })}
                  >
                    <option value="parallel" .selected=${draft.wiring === 'parallel'}>
                      In parallel (the usual way)
                    </option>
                    <option value="series" .selected=${draft.wiring === 'series'}>In series</option>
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
        ${figure('fsHz')} ${figure('reOhm')} ${figure('sdCm2')} ${figure('blTm')} ${figure('mmsG')}
        ${figure('leMh')} ${rare.map(figure)}
      </div>
      <p class="hint">
        No Sd? About 530 for 12 inches, 855 for 15, 1220 for 18 and 1680 for 21. No Bl or Mms? Then
        Qes and Vas:
      </p>
      <div class="three">${figure('qes')} ${figure('vasL')} ${figure('qms')}</div>
      <p class="hint">For the loudest level. Power: the continuous one, called AES or RMS.</p>
      <div class="three">${figure('powerW')} ${figure('ohm')} ${figure('xmaxMm')}</div>
    `,
    box: html`
      <select
        id="${prefix}-type"
        name="${prefix}-type"
        data-testid="${prefix}-type"
        aria-labelledby="${prefix}-type-legend"
        @change=${(ev: Event) => patch({ type: typed(ev) as RecipeBox['type'] })}
      >
        ${BOX_CHOICES.map(
          ([value, label]) =>
            html`<option value=${value} .selected=${value === draft.type}>${label}</option>`,
        )}
      </select>
      <p class="hint">${BOX_CHOICES.find(([value]) => value === draft.type)?.[2]}</p>
      ${renderBox()}
    `,
  };
}
