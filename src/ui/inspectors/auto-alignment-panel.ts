// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * "Auto Time-Alignment" in the inspector of a microphone: choice of two groups, what would change, and
 * the button that applies it.
 */

import { css, html, type TemplateResult } from 'lit';
import type { ProjectStore } from '../../model/project-store.js';
import type { VirtualMicInstance } from '../../model/project-types.js';
import {
  computeGroupAlignmentPreview,
  type AlignmentObstacle,
  type GroupAlignmentPreview,
  type GroupSetting,
} from '../../physics/group-alignment.js';
import { formatFixed } from './sub-array-readouts.js';

/** What the user has chosen in the panel. */
export interface AlignmentChoice {
  readonly refGroupId: string;
  readonly targetGroupId: string;
  /** Null: the crossover of the two groups. */
  readonly frequencyHz: number | null;
}

/** Kept by the application: the panel goes away with each inspector (L06). */
export interface AlignmentUiState extends AlignmentChoice {
  readonly onChange: (patch: Partial<AlignmentChoice>) => void;
  readonly onNotify: (msg: string) => void;
}

/** The panel before the user has chosen anything. */
export const DEFAULT_ALIGNMENT_CHOICE: AlignmentChoice = {
  refGroupId: '',
  targetGroupId: '',
  frequencyHz: null,
};

/** Styles of the panel, for the application shell. */
export const autoAlignmentStyles = css`
  .align-readout {
    margin: 6px 0;
    font-size: 11px;
    line-height: 1.45;
    overflow-wrap: anywhere;
    color: var(--_sbus-text-secondary);
  }

  .align-readout .is-note {
    color: var(--_sbus-warning);
  }
`;

const MIN_FREQUENCY_HZ = 20;
const MAX_FREQUENCY_HZ = 20000;

const OBSTACLE_TEXTS: Readonly<Record<AlignmentObstacle, string>> = {
  'same-group': 'Two DSP groups are needed.',
  silent:
    'One of these groups makes no sound: it is muted, or has no loudspeaker that this project knows.',
  'turned-away':
    'These groups are turned away from each other. Aligning them here would undo a cardioid setting.',
  aligned: 'Already aligned',
};

/** Renders the panel for `mic`. */
export function renderAutoAlignmentPanel(
  store: ProjectStore,
  mic: VirtualMicInstance,
  ui: AlignmentUiState,
): TemplateResult {
  const preview = computeGroupAlignmentPreview(
    store.scene,
    store.getSpeakerMap(),
    ui.refGroupId,
    ui.targetGroupId,
    mic.position,
    ui.frequencyHz,
  );
  const { refGroupId, targetGroupId, obstacle } = preview;

  return html`
    <div class="sbus-form-section" data-testid="auto-time-align-panel">
      <div class="sbus-form-section-title">Auto Time-Alignment @ ${mic.name}</div>
      <div class="field-row">
        <label class="field-label" for="align-ref-select">Reference</label>
        <select
          id="align-ref-select"
          name="align-ref-group"
          data-testid="align-ref-select"
          .value=${refGroupId}
          @change=${(ev: Event) =>
            ui.onChange({
              refGroupId: (ev.target as HTMLSelectElement).value,
              frequencyHz: null,
            })}
        >
          ${renderGroupOptions(store, refGroupId)}
        </select>
      </div>

      <div class="field-row">
        <label class="field-label" for="align-target-select">Target</label>
        <select
          id="align-target-select"
          name="align-target-group"
          data-testid="align-target-select"
          .value=${targetGroupId}
          @change=${(ev: Event) =>
            ui.onChange({
              targetGroupId: (ev.target as HTMLSelectElement).value,
              frequencyHz: null,
            })}
        >
          ${renderGroupOptions(store, targetGroupId)}
        </select>
      </div>

      <div class="field-row">
        <label class="field-label" for="align-freq-hz">Align Freq (Hz)</label>
        <input
          type="number"
          id="align-freq-hz"
          name="align-freq-hz"
          data-testid="align-freq-hz"
          min=${MIN_FREQUENCY_HZ}
          max=${MAX_FREQUENCY_HZ}
          step="any"
          title="Empty: the crossover of the two groups. Type a frequency to align in phase around it."
          placeholder=${describeAutomaticFrequency(preview)}
          .value=${ui.frequencyHz === null ? '' : String(ui.frequencyHz)}
          @input=${(ev: Event) => readFrequency(ev, ui, false)}
          @change=${(ev: Event) => readFrequency(ev, ui, true)}
        />
      </div>

      ${renderResult(preview)}
      <button
        class="sbus-btn sbus-btn-primary"
        style="width:100%"
        data-testid="btn-apply-alignment"
        ?disabled=${obstacle !== null}
        @click=${() => applyAlignment(store, preview, mic.name, ui.onNotify)}
      >
        Apply Delay & Polarity
      </button>
    </div>
  `;
}

function renderGroupOptions(store: ProjectStore, selectedId: string): TemplateResult[] {
  return store.scene.dspGroups.map(
    ({ id, name }) => html`<option value=${id} ?selected=${id === selectedId}>${name}</option>`,
  );
}

function describeAutomaticFrequency({ after, frequencyHz }: GroupAlignmentPreview): string {
  if (!after) return '';
  return frequencyHz === null ? 'none: first arrivals' : String(Math.round(frequencyHz));
}

/** While typing, only frequencies within the limits count; at the end, the others go to the nearest one. */
function readFrequency(ev: Event, { onChange }: AlignmentUiState, isFinal: boolean): void {
  const input = ev.target as HTMLInputElement;
  if (input.validity.badInput) return;
  if (input.value === '') {
    onChange({ frequencyHz: null });
    return;
  }
  const typedHz = input.valueAsNumber;
  const frequencyHz = Math.min(MAX_FREQUENCY_HZ, Math.max(MIN_FREQUENCY_HZ, typedHz));
  if (frequencyHz !== typedHz && !isFinal) return;
  if (frequencyHz !== typedHz) input.value = String(frequencyHz);
  onChange({ frequencyHz });
}

function renderResult(preview: GroupAlignmentPreview): TemplateResult {
  const { refGroup, targetGroup, after, loss, frequencyHz, obstacle } = preview;
  // A setting that must not be applied is not shown.
  const isShown = after && refGroup && targetGroup && obstacle !== 'turned-away';
  const waitMs = isShown ? after.reference.delayMs - refGroup.dsp.delayMs : 0;

  return html`
    <div class="align-readout">
      ${
        isShown
          ? html`
              <div data-testid="align-before-after">
                <div>
                  Delay ${ms(targetGroup.dsp)} →
                  <strong>${ms(after.target)} ms</strong>
                </div>
                <div>
                  Polarity ${polarity(targetGroup.dsp)} →
                  <strong>${polarity(after.target)}</strong>
                </div>
                ${
                  waitMs > 0
                    ? html`
                        <div>
                          Delay of the reference ${ms(refGroup.dsp)} →
                          <strong>${ms(after.reference)} ms</strong>
                        </div>
                        <div class="is-note">
                          The reference waits ${formatFixed(waitMs, 2)} ms more. Delay the groups
                          already aligned with it by as much.
                        </div>
                      `
                    : ''
                }
              </div>
            `
          : ''
      }
      ${
        isShown && loss && frequencyHz !== null
          ? html`
              <div
                data-testid="align-loss"
                title="How far the sum of both groups is below a sum in perfect phase, over the octave around this frequency"
              >
                Loss around ${Math.round(frequencyHz)} Hz: ${formatFixed(-loss.beforeDb, 1)} →
                ${formatFixed(-loss.afterDb, 1)} dB
              </div>
            `
          : ''
      }
      ${
        obstacle
          ? html`
              <div class=${obstacle === 'aligned' ? '' : 'is-note'} data-testid="align-obstacle">
                ${OBSTACLE_TEXTS[obstacle]}
              </div>
            `
          : ''
      }
    </div>
  `;
}

/** One undo step, also when both groups change. */
function applyAlignment(
  store: ProjectStore,
  { refGroup, targetGroup, after }: GroupAlignmentPreview,
  micName: string,
  onNotify: AlignmentUiState['onNotify'],
): void {
  if (!refGroup || !targetGroup || !after) return;
  const settings = new Map([
    [refGroup.id, after.reference],
    [targetGroup.id, after.target],
  ]);
  store.updateScene((scene) => ({
    ...scene,
    dspGroups: scene.dspGroups.map((group) => {
      const setting = settings.get(group.id);
      return setting ? { ...group, dsp: { ...group.dsp, ...setting } } : group;
    }),
  }));
  const wait =
    after.reference.delayMs > refGroup.dsp.delayMs
      ? `. "${refGroup.name}" waits: ${ms(after.reference)} ms`
      : '';
  onNotify(
    `Aligned "${targetGroup.name}" to "${refGroup.name}" at ${micName}: ${ms(after.target)} ms, ${polarity(after.target)}${wait}`,
  );
}

function ms({ delayMs }: GroupSetting): string {
  return formatFixed(delayMs, 2);
}

function polarity({ invertPolarity }: GroupSetting): string {
  return invertPolarity ? 'Invert (Ø)' : 'Normal (+)';
}
