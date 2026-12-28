// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Form that opens when a response curve is dropped: what the curve cannot say about its box. */

import { html, nothing, type TemplateResult } from 'lit';
import 'stagebus/audio-ui';
import { buildAcousticProfileSummary } from 'stagebus/contracts';
import { isLevelEstimated } from '../../library/data-sources.js';
import { toWssSpeakerJson } from '../../library/importers/frd-importer.js';
import {
  buildSpeakerFromCurve,
  inspectCurve,
  nameAfterFile,
  type CurveOrigin,
  type CurveText,
} from '../../library/importers/index.js';
import type { SpeakerCategory, SpeakerDefinition } from '../../library/speaker-schema.js';
import {
  NO_FACTS,
  checkCoverage,
  checkFacts,
  checkRange,
  readLevel,
  readOptional,
  readSize,
  renderError,
  renderLevelFields,
  renderNumberField,
  renderPlaceField,
  renderSizeFields,
  type FactsErrors,
  type FactsParams,
  type SpeakerFactsDraft,
} from './speaker-facts.js';

/** A dropped curve with the answers about its box so far. */
export interface CurveDraft extends SpeakerFactsDraft {
  readonly fileName: string;
  readonly read: CurveText;
  readonly name: string;
  readonly category: SpeakerCategory;
  readonly origin: CurveOrigin | 'unknown';
  readonly lowHz: string;
  readonly highHz: string;
  readonly hDeg: string;
  readonly vDeg: string;
}

/** First answers, as far as the file gives them. */
export function startCurveDraft(fileName: string, read: CurveText): CurveDraft {
  const { category, origin, lowHz, highHz } = inspectCurve(read);
  return {
    ...NO_FACTS,
    fileName,
    read,
    name: nameAfterFile(fileName),
    category,
    origin: origin ?? 'unknown',
    lowHz: String(lowHz),
    highHz: String(highHz),
    hDeg: '',
    vDeg: '',
    // The usual setting of Hornresp, which few change
    place: read.isHornresp ? 'floor' : 'unknown',
  };
}

/** What is wrong in the form, by question. */
export interface CurveErrors extends FactsErrors {
  readonly range: string | null;
  readonly coverage: string | null;
}

/** What cannot be used of the answers. */
export function checkCurveDraft(draft: CurveDraft): CurveErrors {
  return {
    ...checkFacts(draft),
    range: checkRange(draft.lowHz, draft.highHz),
    coverage: draft.category === 'subwoofer' ? null : checkCoverage(draft.hDeg, draft.vDeg),
  };
}

/** Whether nothing stands in the way of adding it. */
export const isDraftReady = (draft: CurveDraft): boolean =>
  Object.values(checkCurveDraft(draft)).every((error) => error === null);

/** The loudspeaker that the answers give. */
export function buildFromDraft(draft: CurveDraft): SpeakerDefinition {
  const isSub = draft.category === 'subwoofer';
  return buildSpeakerFromCurve(draft.read, {
    name: draft.name.trim() || nameAfterFile(draft.fileName),
    category: draft.category,
    origin: draft.origin === 'unknown' ? undefined : draft.origin,
    place: draft.place === 'unknown' ? undefined : draft.place,
    lowHz: readOptional(draft.lowHz),
    highHz: readOptional(draft.highHz),
    dimensionsMeters: readSize(draft),
    horizontalDispersionDeg: isSub ? undefined : readOptional(draft.hDeg),
    verticalDispersionDeg: isSub ? undefined : readOptional(draft.vDeg),
    maxLevel: readLevel(draft),
  });
}

const PLACE_HINT_SUB =
  'The app adds the floor of your venue by itself. If the figures count it already, it takes 6 dB off. Hornresp does with “Ang 2.0 x Pi”, its usual setting; data sheets of subwoofers mostly do too.';
const PLACE_HINT_TOP =
  'The app adds the floor of your venue by itself, so it takes it out of the curve. Hornresp counts it with “Ang 2.0 x Pi”, its usual setting. On a stand or a pole means free in the air.';

const typed = (ev: Event): string => (ev.target as HTMLInputElement).value;

const NO_ERRORS: CurveErrors = { size: null, level: null, range: null, coverage: null };

/** `Plays about 118 dB at 1 m, from 38 to 125 Hz.` */
function describeResult(speaker: SpeakerDefinition): string {
  const { low3dB, high3dB } = speaker.passbandHz;
  const about = isLevelEstimated(speaker) ? 'about ' : '';
  return `Up to ${about}${speaker.maxContinuousSpl1mDb} dB at 1 m in free air, from ${low3dB} to ${high3dB} Hz.`;
}

/** Renders the form for one curve, with what the app makes of it. */
export function renderCurveForm(params: {
  readonly draft: CurveDraft;
  /** Curves that wait behind this one. */
  readonly waiting: number;
  /** Whether to name what is wrong: not while the first number is typed. */
  readonly isChecked: boolean;
  readonly onPatch: (patch: Partial<CurveDraft>) => void;
  readonly onCheck: () => void;
  readonly onAdd: () => void;
  readonly onSkip: () => void;
}): TemplateResult {
  const { draft, waiting, isChecked, onPatch, onCheck, onAdd, onSkip } = params;
  const errors = isChecked ? checkCurveDraft(draft) : NO_ERRORS;
  const isSub = draft.category === 'subwoofer';
  const facts: FactsParams = {
    prefix: 'curve',
    draft,
    category: draft.category,
    errors,
    onPatch,
    onCheck,
  };
  const number = (
    key: 'lowHz' | 'highHz' | 'hDeg' | 'vDeg',
    id: string,
    label: string,
    question: 'range' | 'coverage',
  ): TemplateResult =>
    renderNumberField({
      id,
      label,
      value: draft[key],
      placeholder: question === 'range' ? 'from the curve' : '?',
      hasError: errors[question] !== null,
      onInput: (value) => onPatch({ [key]: value }),
      onCheck,
    });
  const speaker = isDraftReady(draft) ? buildFromDraft(draft) : null;

  return html`
    <form
      class="curve-form"
      data-testid="curve-form"
      @submit=${(ev: Event) => {
        ev.preventDefault();
        onAdd();
      }}
    >
      <h3 class="form-title">A few questions about “${draft.fileName}”</h3>
      <p class="hint">
        The file holds a curve, and nothing about its box. Leave out what you don’t know: the app
        takes a typical value and says so.
      </p>

      <div class="form-grid">
        <div class="field">
          <label for="curve-name">Name</label>
          <input
            type="text"
            id="curve-name"
            name="curve-name"
            autocomplete="off"
            data-testid="curve-name"
            .value=${draft.name}
            @input=${(ev: Event) => onPatch({ name: typed(ev) })}
          />
        </div>
        <div class="field">
          <label for="curve-category">What is it?</label>
          <select
            id="curve-category"
            name="curve-category"
            data-testid="curve-category"
            .value=${draft.category}
            @change=${(ev: Event) => onPatch({ category: typed(ev) as SpeakerCategory })}
          >
            <option value="point-source" ?selected=${!isSub}>Top or fill</option>
            <option value="subwoofer" ?selected=${isSub}>Subwoofer or bass bin</option>
          </select>
        </div>
      </div>

      <fieldset class="question">
        <legend id="curve-origin-legend">Where does the curve come from?</legend>
        <select
          id="curve-origin"
          name="curve-origin"
          data-testid="curve-origin"
          aria-labelledby="curve-origin-legend"
          .value=${draft.origin}
          @change=${(ev: Event) => onPatch({ origin: typed(ev) as CurveDraft['origin'] })}
        >
          ${(
            [
              ['unknown', 'I don’t know'],
              ['simulated', 'A simulation, such as Hornresp or WinISD'],
              ['measured', 'A measurement, such as REW or Smaart'],
              ['datasheet', 'A data sheet'],
            ] as const
          ).map(
            ([value, label]) =>
              html`<option value=${value} ?selected=${value === draft.origin}>${label}</option>`,
          )}
        </select>
      </fieldset>

      ${renderPlaceField(
        facts,
        draft.origin === 'simulated'
          ? 'Where does the simulation put the box?'
          : 'Where did the box stand?',
        isSub ? PLACE_HINT_SUB : PLACE_HINT_TOP,
      )}
      ${renderSizeFields(facts)}
      ${
        isSub
          ? nothing
          : html`
              <fieldset class="question">
                <legend>How wide does it play?</legend>
                <div class="three">
                  ${number('hDeg', 'curve-h-deg', 'Horizontal (°)', 'coverage')}
                  ${number('vDeg', 'curve-v-deg', 'Vertical (°)', 'coverage')}
                </div>
                <p class="hint">
                  The angles on the data sheet of the box or of its horn, such as 90 × 60.
                </p>
                ${renderError('curve-coverage-error', errors.coverage)}
              </fieldset>
            `
      }
      ${renderLevelFields(facts, ['unknown', 'continuous', 'peak', 'power'])}

      <fieldset class="question">
        <legend>In which range do you use it?</legend>
        <div class="three">
          ${number('lowHz', 'curve-low-hz', 'From (Hz)', 'range')}
          ${number('highHz', 'curve-high-hz', 'To (Hz)', 'range')}
        </div>
        <p class="hint">Read off the curve. Your crossover sets the real limits later.</p>
        ${renderError('curve-range-error', errors.range)}
      </fieldset>

      ${
        speaker
          ? html`
              <div class="result" data-testid="curve-result">
                <p>${describeResult(speaker)}</p>
                <sbus-speaker-acoustics-card
                  .summary=${buildAcousticProfileSummary(toWssSpeakerJson(speaker))}
                ></sbus-speaker-acoustics-card>
              </div>
            `
          : nothing
      }

      <div class="form-actions">
        <button type="button" class="sbus-btn" data-testid="btn-skip-curve" @click=${onSkip}>
          ${waiting > 0 ? 'Skip this file' : 'Cancel'}
        </button>
        <button type="submit" class="sbus-btn sbus-btn-primary" data-testid="btn-add-curve">
          Add to my library${waiting > 0 ? ` (${waiting} more to go)` : ''}
        </button>
      </div>
    </form>
  `;
}
