// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Property inspector and enclosure schedule for Subwoofer Arrays.
 */

import { computeSpeedOfSoundMpS } from 'stagebus/acoustics';
import { DEFAULT_SOURCE_DSP_CONFIG, type SourceDspConfig } from 'stagebus/dsp';
import { numVal } from 'stagebus/ui';
import { html, nothing, type TemplateResult } from 'lit';
import type { CabinetDimensionsMeters } from '../../library/speaker-schema.js';
import type { ProjectStore } from '../../model/project-store.js';
import type {
  SubArrayInstance,
  SubArrayMode,
  SubArrayRowPlacement,
} from '../../model/project-types.js';
import {
  buildSubArrayPlacementTable,
  checkSubArrayFit,
  computeQuarterWaveSpacingM,
  isOverlap,
  MAX_BOXES_PER_COLUMN,
  resolveSubArrayLayout,
  SUB_ARRAY_FALLBACK_BOX,
  type SubArrayLayout,
} from '../../physics/sub-array-designer.js';
import {
  describeSubArrayCount,
  describeSubArrayFit,
  describeSubArrayGrilles,
  describeSubArrayLimit,
  describeSubArrayReference,
  formatFixed,
  formatPolarity,
} from './sub-array-readouts.js';

const SUB_ARRAY_MODES: readonly { readonly value: SubArrayMode; readonly label: string }[] = [
  { value: 'broadside', label: 'Broadside Line' },
  { value: 'cardioid-csa', label: 'Cardioid Stack (CSA)' },
  { value: 'end-fire', label: 'End-Fire Gradient' },
  { value: 'delay-arc', label: 'Electronic Delay Arc' },
];

const ROW_PLACEMENTS: readonly { readonly value: SubArrayRowPlacement; readonly label: string }[] =
  [
    { value: 'centered', label: 'Centred' },
    { value: 'left', label: 'To the left' },
    { value: 'right', label: 'To the right' },
  ];

const SCHEDULE_COLUMNS = [
  { label: '#', unit: '', title: 'Number of the box, column after column from the bottom up' },
  { label: 'Fwd', unit: 'm', title: 'Forward of the reference point, along the azimuth' },
  { label: 'Left', unit: 'm', title: 'Left of the reference point, seen from behind the array' },
  { label: 'Base', unit: 'm', title: 'Height of the underside above Z = 0' },
  { label: 'Faces', unit: '', title: 'Front: towards the audience. Rear: turned by 180°' },
  { label: 'Delay', unit: 'ms', title: 'Delay of the box, without the one of the DSP group' },
  { label: 'Pol', unit: '', title: 'Polarity of the box: + normal, Ø inverted' },
  { label: 'Gain', unit: 'dB', title: 'Gain of the box, without the one of the DSP group' },
] as const;

/** Renders the property inspector and enclosure schedule for a subwoofer array. */
export function renderSubArrayInspector(
  store: ProjectStore,
  sa: SubArrayInstance,
  arrangeSection: TemplateResult,
): TemplateResult {
  const scene = store.scene;
  const speedOfSound = computeSpeedOfSoundMpS(scene.atmosphere);
  const subSpeakers = store.getAllSpeakers().filter((s) => s.category === 'subwoofer');
  const allSpeakers = subSpeakers.length > 0 ? subSpeakers : store.getAllSpeakers();
  const box = store.getSpeakerById(sa.speakerId)?.dimensionsMeters ?? SUB_ARRAY_FALLBACK_BOX;
  const groupDsp =
    scene.dspGroups.find((g) => g.id === sa.dspGroupId)?.dsp ?? DEFAULT_SOURCE_DSP_CONFIG;
  const layout = resolveSubArrayLayout(sa, box);

  return html`
    <div data-testid="inspector-sub-array">
      <div class="sbus-insp-header">
        <span class="sbus-insp-title">Subwoofer Array Designer</span>
        <button
          class="sbus-btn sbus-btn-xs sbus-btn-danger"
          data-testid="btn-delete-entity"
          @click=${() => store.removeSubArray(sa.id)}
        >
          Delete
        </button>
      </div>

      ${arrangeSection}

      <div class="sbus-form-section">
        <div class="sbus-form-section-title">Topology & Model</div>
        <div class="field-row">
          <label class="field-label" for="sa-name-input">Name</label>
          <input
            type="text"
            id="sa-name-input"
            name="sa-name"
            .value=${sa.name}
            @change=${(ev: Event) =>
              store.updateSubArray(sa.id, { name: (ev.target as HTMLInputElement).value })}
          />
        </div>

        <div class="field-row">
          <label class="field-label" for="sa-mode-select">Array Mode</label>
          <select
            id="sa-mode-select"
            name="sa-mode"
            data-testid="sa-mode-select"
            .value=${sa.mode}
            @change=${(ev: Event) =>
              store.updateSubArray(sa.id, {
                mode: (ev.target as HTMLSelectElement).value as SubArrayMode,
              })}
          >
            ${SUB_ARRAY_MODES.map(
              (m) =>
                html`<option value=${m.value} ?selected=${m.value === sa.mode}>${m.label}</option>`,
            )}
          </select>
        </div>

        <div class="field-row">
          <label class="field-label" for="sa-speaker-select">Sub Model</label>
          <select
            id="sa-speaker-select"
            name="sa-speaker"
            data-testid="sa-speaker-select"
            .value=${sa.speakerId}
            @change=${(ev: Event) =>
              store.updateSubArray(sa.id, {
                speakerId: (ev.target as HTMLSelectElement).value,
              })}
          >
            ${allSpeakers.map(
              (spk) => html`
                <option value=${spk.id} ?selected=${spk.id === sa.speakerId}>${spk.name}</option>
              `,
            )}
          </select>
        </div>

        <div class="field-row">
          <label class="field-label" for="sa-group-select">DSP Group</label>
          <select
            id="sa-group-select"
            name="sa-dsp-group"
            .value=${sa.dspGroupId}
            @change=${(ev: Event) =>
              store.updateSubArray(sa.id, {
                dspGroupId: (ev.target as HTMLSelectElement).value,
              })}
          >
            ${scene.dspGroups.map(
              (g) => html`
                <option value=${g.id} ?selected=${g.id === sa.dspGroupId}>${g.name}</option>
              `,
            )}
          </select>
        </div>

        <div class="sbus-xy-grid" style="margin-top:6px">
          ${renderNumberField({
            name: 'sa-box-count',
            label: 'Per layer (1–24)',
            text: String(sa.boxCount),
            step: 1,
            min: 1,
            max: 24,
            onInput: (boxCount) =>
              store.updateSubArray(sa.id, { boxCount: Math.round(boxCount) }, `sa-cnt-${sa.id}`),
          })}
          ${renderNumberField({
            name: 'sa-layer-count',
            label: `Layers (1–${MAX_BOXES_PER_COLUMN})`,
            text: String(layout.boxesPerColumn),
            step: 1,
            min: 1,
            max: MAX_BOXES_PER_COLUMN,
            onInput: (layers) =>
              store.updateSubArray(
                sa.id,
                { boxesPerColumn: Math.round(layers) },
                `sa-lay-${sa.id}`,
              ),
          })}
        </div>
        <div class="sbus-insp-subtitle" data-testid="sa-layout-summary">
          ${describeSubArrayCount(sa)}
        </div>
      </div>

      ${renderGeometry(store, sa, layout, box, speedOfSound, groupDsp)}
      ${renderSchedule(sa, layout, box, speedOfSound, groupDsp)}
    </div>
  `;
}

function renderGeometry(
  store: ProjectStore,
  sa: SubArrayInstance,
  layout: SubArrayLayout,
  box: CabinetDimensionsMeters,
  speedOfSound: number,
  groupDsp: SourceDspConfig,
): TemplateResult {
  const quarterWaveM = computeQuarterWaveSpacingM(sa.tuningFrequencyHz, speedOfSound);
  const setOrigin = (patch: Partial<SubArrayInstance['origin']>) =>
    store.updateSubArray(sa.id, { origin: { ...sa.origin, ...patch } }, `sa-pos-${sa.id}`);

  return html`
    <div class="sbus-form-section">
      <div class="sbus-form-section-title">
        <span>Geometry & Spacing</span>
        <button
          class="sbus-btn sbus-btn-xs"
          data-testid="btn-sa-quarter-wave"
          title="Set spacing to quarter-wavelength at Tune Freq (${quarterWaveM.toFixed(2)} m)"
          @click=${() =>
            store.updateSubArray(sa.id, {
              spacingM: Number(quarterWaveM.toFixed(2)),
              arrayWidthM: undefined,
              cardioidDepthOffsetM:
                sa.mode === 'cardioid-csa'
                  ? Number(quarterWaveM.toFixed(2))
                  : sa.cardioidDepthOffsetM,
            })}
        >
          Set λ/4 (${quarterWaveM.toFixed(2)}m)
        </button>
      </div>

      <div class="sbus-xyz-grid" style="margin-bottom:6px">
        ${renderNumberField({
          name: 'sa-origin-x',
          label: 'Origin X (m)',
          text: String(Number(sa.origin.x.toFixed(2))),
          step: 0.1,
          onInput: (x) => setOrigin({ x }),
        })}
        ${renderNumberField({
          name: 'sa-origin-y',
          label: 'Origin Y (m)',
          text: String(Number(sa.origin.y.toFixed(2))),
          step: 0.1,
          onInput: (y) => setOrigin({ y }),
        })}
        ${renderNumberField({
          name: 'sa-origin-z',
          label: 'Origin Z (m)',
          text: String(Number(sa.origin.z.toFixed(3))), // Half the height of a box needs 3 decimals
          step: 0.05,
          min: 0.05,
          onInput: (z) => setOrigin({ z }),
        })}
      </div>

      ${sa.mode === 'end-fire' ? nothing : renderRowSelect(store, sa, layout)}

      <div class="sbus-xyz-grid" style="margin-bottom:6px">
        ${renderNumberField({
          name: 'sa-azimuth-deg',
          label: 'Azimuth (°)',
          text: String(sa.azimuthDeg),
          step: 1,
          onInput: (azimuthDeg) => store.updateSubArray(sa.id, { azimuthDeg }, `sa-az-${sa.id}`),
        })}
        ${renderNumberField({
          name: 'sa-tuning-hz',
          label: 'Tune Freq (Hz)',
          text: String(sa.tuningFrequencyHz),
          step: 1,
          min: 25,
          max: 160,
          onInput: (tuningFrequencyHz) =>
            store.updateSubArray(sa.id, { tuningFrequencyHz }, `sa-tune-${sa.id}`),
        })}
        ${
          sa.mode === 'cardioid-csa'
            ? renderNumberField({
                name: 'sa-csa-depth-m',
                label: 'CSA Depth (m)',
                text: String(sa.cardioidDepthOffsetM),
                step: 0.05,
                min: 0.25,
                onInput: (cardioidDepthOffsetM) =>
                  store.updateSubArray(sa.id, { cardioidDepthOffsetM }, `sa-csa-${sa.id}`),
              })
            : sa.mode === 'delay-arc'
              ? renderNumberField({
                  name: 'sa-arc-angle-deg',
                  label: 'Arc Angle (°)',
                  text: String(sa.arcAngleDeg),
                  step: 5,
                  min: 0,
                  max: 160,
                  onInput: (arcAngleDeg) =>
                    store.updateSubArray(sa.id, { arcAngleDeg }, `sa-arc-${sa.id}`),
                })
              : nothing
        }
      </div>

      <div class="sbus-xy-grid">
        ${renderNumberField({
          name: 'sa-spacing-m',
          label: 'Spacing (m)',
          title:
            'From the middle of a box, pair or stack to the middle of the next one. In grey: follows from the width.',
          text: layout.widthIsSet
            ? formatDerivedDistance(layout.spacingM)
            : String(layout.spacingM),
          step: 0.05,
          min: 0.3,
          derived: layout.widthIsSet,
          onInput: (spacingM) =>
            store.updateSubArray(sa.id, { spacingM, arrayWidthM: undefined }, `sa-spc-${sa.id}`),
        })}
        ${renderWidthField(store, sa, layout)}
      </div>

      ${renderReadouts(store, sa, box, speedOfSound, groupDsp)}
    </div>
  `;
}

function renderRowSelect(
  store: ProjectStore,
  sa: SubArrayInstance,
  layout: SubArrayLayout,
): TemplateResult {
  return html`
    <div
      class="field-row"
      title="Seen from behind the array, facing the audience. To one side: the first box, pair or stack is on the origin."
    >
      <label class="field-label" for="sa-row-select">Row</label>
      <select
        id="sa-row-select"
        name="sa-row"
        data-testid="sa-row-select"
        .value=${layout.rowPlacement}
        @change=${(ev: Event) =>
          store.updateSubArray(sa.id, {
            rowPlacement: (ev.target as HTMLSelectElement).value as SubArrayRowPlacement,
          })}
      >
        ${ROW_PLACEMENTS.map(
          (r) => html`
            <option value=${r.value} ?selected=${r.value === layout.rowPlacement}>
              ${r.label}
            </option>
          `,
        )}
      </select>
    </div>
  `;
}

/** Clearance and usable frequency, with the buttons that put the boxes right. */
function renderReadouts(
  store: ProjectStore,
  sa: SubArrayInstance,
  box: CabinetDimensionsMeters,
  speedOfSound: number,
  groupDsp: SourceDspConfig,
): TemplateResult {
  const fit = checkSubArrayFit(sa, box);
  const fitReadout = describeSubArrayFit(fit);
  const limitReadout = describeSubArrayLimit(sa, speedOfSound, groupDsp.lowPass);

  return html`
    <div class="readout-row">
      <div
        class="readout readout-red"
        data-testid="sa-fit-readout"
        data-state=${fitReadout.warning ? 'warning' : 'ok'}
      >
        ${fitReadout.text}
      </div>
      <div class="readout-actions">
        <button
          class="sbus-btn sbus-btn-xs"
          data-testid="sa-ground-btn"
          title="Put the underside of the lowest box at Z = 0"
          ?disabled=${Math.abs(fit.undersideM) < 0.0005}
          @click=${() =>
            store.updateSubArray(sa.id, { origin: { ...sa.origin, z: box.height / 2 } })}
        >
          On ground
        </button>
        ${
          isOverlap(fit.layerGapM)
            ? html`
                <button
                  class="sbus-btn sbus-btn-xs"
                  data-testid="sa-box-height-btn"
                  title="Stack the boxes ${box.height.toFixed(2)} m apart, not ${(
                    box.height + fit.layerGapM
                  ).toFixed(2)} m as in earlier versions"
                  @click=${() => store.updateSubArray(sa.id, { boxesPerColumn: 1 })}
                >
                  Use box height
                </button>
              `
            : nothing
        }
      </div>
    </div>
    ${
      limitReadout
        ? html`
            <div
              class="readout readout-amber"
              data-testid="sa-limit-readout"
              data-state=${limitReadout.warning ? 'warning' : 'ok'}
              title=${limitReadout.tooltip}
            >
              ${limitReadout.text}
            </div>
          `
        : nothing
    }
  `;
}

/** Lists every box for the person who places and sets them. */
function renderSchedule(
  sa: SubArrayInstance,
  layout: SubArrayLayout,
  box: CabinetDimensionsMeters,
  speedOfSound: number,
  groupDsp: SourceDspConfig,
): TemplateResult {
  const rows = buildSubArrayPlacementTable(sa, speedOfSound, box);

  return html`
    <div class="sbus-form-section">
      <div class="sbus-form-section-title">Generated Enclosure Schedule (${rows.length})</div>
      <div class="sbus-insp-subtitle">${describeSubArrayReference(sa, groupDsp)}</div>
      ${
        sa.mode === 'cardioid-csa' && layout.boxesPerLayer > 1
          ? html`<div class="sbus-insp-subtitle">${describeSubArrayGrilles(box)}</div>`
          : nothing
      }
      <table class="cabinet-table" data-testid="sa-schedule">
        <thead>
          <tr>
            ${SCHEDULE_COLUMNS.map(
              (col) => html`<th title=${col.title}>${col.label}<small>${col.unit}</small></th>`,
            )}
          </tr>
        </thead>
        <tbody>
          ${rows.map(
            (row) => html`
              <tr data-testid="sa-schedule-row">
                <td>${row.number}</td>
                <td>${formatFixed(row.forwardM, 2)}</td>
                <td>${formatFixed(row.leftM, 2)}</td>
                <td>${formatFixed(row.baseM, 2)}</td>
                <td>${row.faces === 'rear' ? 'Rear' : 'Front'}</td>
                <td>${formatFixed(row.delayMs, 2)}</td>
                <td>${formatPolarity(row.invertPolarity)}</td>
                <td>${formatFixed(row.gainDb, 1)}</td>
              </tr>
            `,
          )}
        </tbody>
      </table>
    </div>
  `;
}

/** A labeled number field that counts at every key. */
interface NumberField {
  /** Also the test ID. */
  readonly name: string;
  readonly label: string;
  readonly title?: string;
  /** The value in force, as the field shows it. */
  readonly text: string;
  readonly step: number;
  readonly min?: number;
  readonly max?: number;
  /** The value follows from another field. */
  readonly derived?: boolean;
  readonly onInput: (value: number) => void;
}

function renderNumberField(field: NumberField): TemplateResult {
  const { text, min = -Infinity, max = Infinity } = field;

  const readKey = (ev: Event) => {
    const typed = numVal(ev, Number.NaN);
    // Too small, it may be the start of a longer number: the 0 of 0.9, the 6 of 63
    if (typed >= min) field.onInput(Math.min(max, typed));
  };
  const leave = (ev: Event) => {
    const typed = numVal(ev, Number.NaN);
    (ev.target as HTMLInputElement).value = text;
    if (typed < min && text !== String(min)) field.onInput(min);
  };

  return html`
    <label class="sbus-mini-field" title=${field.title ?? nothing}>
      <span>${field.label}</span>
      <input
        type="number"
        name=${field.name}
        step=${field.step}
        min=${field.min ?? nothing}
        max=${field.max ?? nothing}
        data-testid=${field.name}
        data-derived=${field.derived ? 'true' : nothing}
        .value=${text}
        @input=${readKey}
        @change=${leave}
      />
    </label>
  `;
}

/** The width is read once confirmed: the 1 of 12 m would push all boxes together for a moment. */
function renderWidthField(
  store: ProjectStore,
  sa: SubArrayInstance,
  layout: SubArrayLayout,
): TemplateResult {
  const text = formatDerivedDistance(layout.widthM);

  const confirm = (ev: Event) => {
    const input = ev.target as HTMLInputElement;
    if (!input.dataset.typed) return;
    delete input.dataset.typed;
    const widthM = Number(input.value);
    input.value = text;
    if (widthM > 0 && widthM !== sa.arrayWidthM) {
      store.updateSubArray(sa.id, { arrayWidthM: widthM }, `sa-wid-${sa.id}`);
    }
  };

  return html`
    <label
      class="sbus-mini-field"
      title="From the middle of the first box, pair or stack to the middle of the last one. In grey: follows from the spacing."
    >
      <span>Width (m)</span>
      <input
        type="number"
        name="sa-array-width"
        step="0.1"
        min="0"
        data-testid="sa-array-width"
        data-derived=${layout.widthIsSet ? nothing : 'true'}
        ?disabled=${layout.places === 1}
        .value=${text}
        @input=${(ev: Event) => {
          // Browsers report no change when the same number is typed again, but it counts as typed
          (ev.target as HTMLInputElement).dataset.typed = 'true';
        }}
        @change=${confirm}
        @blur=${confirm}
        @keydown=${(ev: KeyboardEvent) => {
          if (ev.key === 'Enter') confirm(ev);
          if (ev.key === 'Escape') {
            const input = ev.target as HTMLInputElement;
            delete input.dataset.typed;
            input.value = text;
          }
        }}
      />
    </label>
  `;
}

/** To the millimeter, without trailing zeros. */
function formatDerivedDistance(distanceM: number): string {
  return String(Number(distanceM.toFixed(3)));
}
