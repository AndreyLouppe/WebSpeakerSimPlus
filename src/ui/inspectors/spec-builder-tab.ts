// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Datasheet Spec Builder tab for synthesizing 3D directivity balloons from manufacturer specs.
 */

import { html, nothing, type TemplateResult } from 'lit';
import { MAX_SPLAY_DEG } from '../../model/line-arrays.js';
import { WAVEGUIDE_HEIGHT_HINT, resolveWaveguideHeightM } from '../../physics/waveguide.js';
import type { SpeakerCategory } from '../../library/speaker-schema.js';
import {
  checkCoverage,
  checkRange,
  readOptional,
  renderError,
  renderLevelFields,
  renderNumberField,
  renderPlaceField,
  renderSizeFields,
  type FactsErrors,
  type FactsParams,
  type SpeakerFactsDraft,
} from './speaker-facts.js';

/** Draft form state for synthesizing a loudspeaker from datasheet specifications. */
export interface SpecBuilderDraft extends SpeakerFactsDraft {
  readonly name: string;
  readonly manufacturer: string;
  readonly category: SpeakerCategory;
  /** Angles and range as typed; empty: not on the data sheet. */
  readonly hDeg: string;
  readonly vDeg: string;
  readonly lowHz: string;
  readonly highHz: string;
  readonly lfPattern: 'omni' | 'cardioid';
  /** As typed; empty: no line array box. */
  readonly waveguideHeight: string;
  /** As typed; empty: unknown. */
  readonly maxSplay: string;
}

/** Range of a usual box, for a data sheet that does not say. */
export const USUAL_RANGE_HZ: Readonly<Record<SpeakerCategory, readonly [number, number]>> = {
  'point-source': [55, 19000],
  subwoofer: [34, 110],
};

/** What cannot be used of angles and range. The waveguide of a line array box stands for the vertical angle. */
export function checkSheetFields({
  category,
  hDeg,
  vDeg,
  lowHz,
  highHz,
  waveguideHeight,
}: SpecBuilderDraft): { readonly coverage: string | null; readonly range: string | null } {
  const vertical = waveguideHeight.trim() !== '' && vDeg.trim() === '' ? hDeg : vDeg;
  return {
    coverage: category === 'subwoofer' ? null : checkCoverage(hDeg, vertical),
    range: checkRange(lowHz, highHz),
  };
}

/** Why the two fields of a line array box cannot be used, null when they can. */
export function checkLineBoxFields({ waveguideHeight, maxSplay }: SpecBuilderDraft): {
  readonly waveguide: string | null;
  readonly splay: string | null;
} {
  const height = readOptional(waveguideHeight);
  const splay = readOptional(maxSplay);
  return {
    waveguide:
      height === undefined || resolveWaveguideHeightM({ waveguideHeightM: height }) > 0
        ? null
        : WAVEGUIDE_HEIGHT_HINT,
    splay:
      splay === undefined || (splay > 0 && splay <= MAX_SPLAY_DEG)
        ? null
        : `Largest angle between two boxes in degrees, above 0 to ${MAX_SPLAY_DEG}`,
  };
}

/** Renders the Datasheet Spec Builder tab inside the loudspeaker library modal. */
export function renderSpecBuilderTab(params: {
  readonly draft: SpecBuilderDraft;
  readonly onPatchDraft: (patch: Partial<SpecBuilderDraft>) => void;
  readonly onCreate: () => void;
  /** Whether a field left with a value out of its limits is named. */
  readonly errors: FactsErrors & {
    readonly waveguide: string | null;
    readonly splay: string | null;
    readonly coverage: string | null;
    readonly range: string | null;
  };
  readonly onCheck: () => void;
}): TemplateResult {
  const { draft, onPatchDraft, onCreate, errors, onCheck } = params;
  const isSub = draft.category === 'subwoofer';
  const [usualLow, usualHigh] = USUAL_RANGE_HZ[draft.category];
  const facts: FactsParams = {
    prefix: 'spec',
    draft,
    category: draft.category,
    errors,
    onPatch: onPatchDraft,
    onCheck,
  };
  return html`
    <p class="hint">
      Type what the data sheet says. Leave out what it doesn’t: the app takes a typical value and
      says so.
    </p>
    <div class="form-grid" data-testid="spec-builder-form">
      <div class="field">
        <label for="spec-name-input">Name</label>
        <input
          type="text"
          id="spec-name-input"
          name="spec-model-name"
          data-testid="spec-name-input"
          .value=${draft.name}
          @input=${(ev: Event) => onPatchDraft({ name: (ev.target as HTMLInputElement).value })}
        />
      </div>
      <div class="field">
        <label for="spec-manufacturer-input">Maker</label>
        <input
          type="text"
          id="spec-manufacturer-input"
          name="spec-manufacturer"
          .value=${draft.manufacturer}
          @input=${(ev: Event) =>
            onPatchDraft({ manufacturer: (ev.target as HTMLInputElement).value })}
        />
      </div>
      <div class="field">
        <label for="spec-category-select">What is it?</label>
        <select
          id="spec-category-select"
          name="spec-category"
          data-testid="spec-category-select"
          .value=${draft.category}
          @change=${(ev: Event) => {
            onPatchDraft({ category: (ev.target as HTMLSelectElement).value as SpeakerCategory });
          }}
        >
          <option value="point-source">Top or fill</option>
          <option value="subwoofer">Subwoofer or bass bin</option>
        </select>
      </div>
      <div class="field">
        <label for="spec-lf-pattern-select">Bass goes</label>
        <select
          id="spec-lf-pattern-select"
          name="spec-lf-pattern"
          .value=${draft.lfPattern}
          @change=${(ev: Event) =>
            onPatchDraft({
              lfPattern: (ev.target as HTMLSelectElement).value as 'omni' | 'cardioid',
            })}
        >
          <option value="omni">All around, as from most boxes</option>
          <option value="cardioid">Mostly to the front (cardioid box)</option>
        </select>
      </div>

      ${
        draft.category === 'point-source'
          ? html`
              ${renderNumberField({
                id: 'spec-h-deg',
                label: 'Horizontal angle (°)',
                value: draft.hDeg,
                placeholder: 'I don’t know',
                hasError: errors.coverage !== null,
                onInput: (hDeg) => onPatchDraft({ hDeg }),
                onCheck,
              })}
              ${renderNumberField({
                id: 'spec-v-deg',
                label: 'Vertical angle (°)',
                value: draft.vDeg,
                placeholder: 'I don’t know',
                hasError: errors.coverage !== null,
                onInput: (vDeg) => onPatchDraft({ vDeg }),
                onCheck,
              })}
              <div
                class="field"
                title="For a line array box: the height of its flat front, driven evenly. It sets the vertical pattern, and the box is as high. Only loudspeakers with it are offered in line arrays. Empty for any other loudspeaker."
              >
                <label for="spec-waveguide">Waveguide height (m)</label>
                <input
                  type="text"
                  inputmode="decimal"
                  id="spec-waveguide"
                  name="spec-waveguide"
                  placeholder="none"
                  data-testid="spec-waveguide"
                  aria-invalid=${errors.waveguide !== null}
                  .value=${draft.waveguideHeight}
                  @input=${(ev: Event) =>
                    onPatchDraft({ waveguideHeight: (ev.target as HTMLInputElement).value })}
                  @change=${onCheck}
                />
                ${renderError('spec-waveguide-error', errors.waveguide)}
              </div>
              <div
                class="field"
                title="Of a line array box: the widest angle to its neighbour, in degrees. Empty when unknown."
              >
                <label for="spec-max-splay">Largest splay (°)</label>
                <input
                  type="text"
                  inputmode="decimal"
                  id="spec-max-splay"
                  name="spec-max-splay"
                  placeholder="unknown"
                  data-testid="spec-max-splay"
                  aria-invalid=${errors.splay !== null}
                  .value=${draft.maxSplay}
                  @input=${(ev: Event) =>
                    onPatchDraft({ maxSplay: (ev.target as HTMLInputElement).value })}
                  @change=${onCheck}
                />
                ${renderError('spec-max-splay-error', errors.splay)}
              </div>
            `
          : ''
      }
      ${renderNumberField({
        id: 'spec-low-hz',
        label: 'Lowest frequency (Hz)',
        value: draft.lowHz,
        placeholder: `about ${usualLow}`,
        hasError: errors.range !== null,
        onInput: (lowHz) => onPatchDraft({ lowHz }),
        onCheck,
      })}
      ${renderNumberField({
        id: 'spec-high-hz',
        label: 'Highest frequency (Hz)',
        value: draft.highHz,
        placeholder: `about ${usualHigh}`,
        hasError: errors.range !== null,
        onInput: (highHz) => onPatchDraft({ highHz }),
        onCheck,
      })}
    </div>
    ${renderError('spec-coverage-error', errors.coverage)}
    ${renderError('spec-range-error', errors.range)} ${renderSizeFields(facts)}
    ${renderLevelFields(facts, ['unknown', 'continuous', 'peak'])}
    ${
      isSub && draft.levelFrom !== 'unknown'
        ? renderPlaceField(
            facts,
            'Where was this level measured?',
            'The app adds the floor of your venue by itself. Data sheets of subwoofers mostly count it, as “half space” or “2π”: the app then takes 6 dB off.',
          )
        : nothing
    }

    <div style="margin-top:14px;display:flex;justify-content:flex-end">
      <button
        type="button"
        class="sbus-btn sbus-btn-primary"
        data-testid="btn-create-spec-speaker"
        @click=${onCreate}
      >
        Add to my library
      </button>
    </div>
  `;
}
