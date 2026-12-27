// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * "Auto Time-Alignment" in the inspector of a microphone: choice of two groups, what would change, and
 * the button that applies it.
 */

import { css, html, nothing, type TemplateResult } from 'lit';
import { live } from 'lit/directives/live.js';
import { isGroupBypassed } from '../../model/filter-chain.js';
import type { ProjectStore } from '../../model/project-store.js';
import type { DspGroup, VirtualMicInstance } from '../../model/project-types.js';
import {
  chooseGroups,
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
  /** The two groups it was typed for: a deleted group must not hand it over to another pair. */
  readonly frequencyPair: string;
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
  frequencyPair: '',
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
/** Above this, a sum without a crossover is said to be low. */
const MAX_UNNOTICED_LOSS_DB = 3;

const OBSTACLE_TEXTS: Readonly<Record<AlignmentObstacle, string>> = {
  'same-group': 'Two DSP groups are needed.',
  silent:
    'One of these groups makes no sound: it is muted, or has no loudspeaker that this project knows.',
  'turned-away':
    'These groups are turned away from each other. Aligning them here would undo a cardioid setting.',
  aligned: 'Already aligned',
  worse:
    'Bringing the first arrivals together would lower the sum: one of the groups is inverted. Type a frequency to align in phase, or check the polarity.',
};

/** Renders the panel for `mic`. */
export function renderAutoAlignmentPanel(
  store: ProjectStore,
  mic: VirtualMicInstance,
  ui: AlignmentUiState,
): TemplateResult {
  const pair = pairOf(chooseGroups(store.scene, ui.refGroupId, ui.targetGroupId));
  const typedHz = ui.frequencyPair === pair ? ui.frequencyHz : null;
  const preview = computeGroupAlignmentPreview(
    store.scene,
    store.getSpeakerMap(),
    ui.refGroupId,
    ui.targetGroupId,
    mic.position,
    typedHz,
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
          .value=${live(refGroupId)}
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
          .value=${live(targetGroupId)}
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
          .value=${typedHz === null ? '' : String(typedHz)}
          @input=${(ev: Event) => readFrequency(ev, ui, pair, false)}
          @change=${(ev: Event) => readFrequency(ev, ui, pair, true)}
        />
      </div>

      ${renderResult(preview)} ${renderBypassNote(preview)}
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
function readFrequency(
  ev: Event,
  { onChange }: AlignmentUiState,
  frequencyPair: string,
  isFinal: boolean,
): void {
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
  onChange({ frequencyHz, frequencyPair });
}

function pairOf({
  refGroupId,
  targetGroupId,
}: Pick<GroupAlignmentPreview, 'refGroupId' | 'targetGroupId'>): string {
  return JSON.stringify([refGroupId, targetGroupId]);
}

function renderResult(preview: GroupAlignmentPreview): TemplateResult {
  const { refGroup, targetGroup, after, loss, followers, obstacle } = preview;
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
                        <div>The reference waits ${formatFixed(waitMs, 2)} ms more.</div>
                      `
                    : ''
                }
                ${followers.map(
                  ({ group, after: moved, isMuted }) => html`
                    <div>
                      ${quoteName(group, isMuted)} moves along, as the other half of a cardioid:
                      ${ms(group.dsp)} → <strong>${ms(moved)} ms</strong>, ${polarity(moved)}
                    </div>
                  `,
                )}
              </div>
            `
          : ''
      }
      ${
        isShown && loss
          ? html`
              <div
                data-testid="align-loss"
                title="How far the sum of both groups is below a sum in perfect phase, over the octave around this frequency"
              >
                Loss around ${Math.round(loss.aroundHz)} Hz: ${formatFixed(-loss.beforeDb, 1)} →
                ${formatFixed(-loss.afterDb, 1)} dB
              </div>
            `
          : ''
      }
      ${isShown ? renderNotes(preview) : ''}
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

/** What the two values alone would hide. */
function renderNotes({
  frequencyHz,
  loss,
  disturbed,
  inaudible,
  obstacle,
}: GroupAlignmentPreview): TemplateResult {
  const notes = [
    inaudible &&
      `“${inaudible.group.name}” is ${Math.round(inaudible.belowDb)} dB lower around this frequency: its phase hardly matters there.`,
    obstacle === 'aligned' &&
      frequencyHz === null &&
      loss &&
      loss.afterDb < -MAX_UNNOTICED_LOSS_DB &&
      'The first arrivals are together, but the sum is low: type a frequency to align in phase, or check the polarity.',
    ...disturbed.map(
      ({ group, from, aroundHz, beforeDb, afterDb, isMuted }) =>
        `${quoteName(group, isMuted)} will no longer be in phase with “${from.name}”: loss around ${Math.round(aroundHz)} Hz ${formatFixed(-beforeDb, 1)} → ${formatFixed(-afterDb, 1)} dB. Align it again afterwards.`,
    ),
  ].filter((note) => typeof note === 'string');
  return html`${
    notes.length > 0
      ? html`<div class="is-note" data-testid="align-notes">
          ${notes.map((note) => html`<div>${note}</div>`)}
        </div>`
      : ''
  }`;
}

/** Without its filters, a group has another phase: the setting is not that of the system with them. */
function renderBypassNote({
  refGroup,
  targetGroup,
}: GroupAlignmentPreview): TemplateResult | typeof nothing {
  const bypassed = [refGroup, targetGroup].filter((group) => group && isGroupBypassed(group));
  if (bypassed.length === 0) return nothing;
  const names = [...new Set(bypassed.map((group) => `“${group?.name}”`))].join(' and ');
  return html`
    <div class="align-readout" data-testid="align-bypass-note">
      <div class="is-note">
        Calculated without the filters of ${names}, which are bypassed. End the bypass before you
        align.
      </div>
    </div>
  `;
}

/** A group that is not heard now is named all the same: it is heard with the next set. */
function quoteName({ name }: DspGroup, isMuted: boolean): string {
  return `“${name}”${isMuted ? ' (muted)' : ''}`;
}

/** One undo step for all the groups that change. */
function applyAlignment(
  store: ProjectStore,
  { refGroup, targetGroup, after, followers }: GroupAlignmentPreview,
  micName: string,
  onNotify: AlignmentUiState['onNotify'],
): void {
  if (!refGroup || !targetGroup || !after) return;
  const settings = new Map<string, GroupSetting>([
    [refGroup.id, after.reference],
    [targetGroup.id, after.target],
    ...followers.map(({ group, after: moved }) => [group.id, moved] as const),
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
