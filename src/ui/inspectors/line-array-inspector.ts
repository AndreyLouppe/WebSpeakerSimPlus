// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Property inspector for line arrays: where the array hangs or stands, then one row for each box. */

import { computeSpeedOfSoundMpS } from 'stagebus/acoustics';
import { numVal } from 'stagebus/ui';
import { css, html, nothing, type TemplateResult } from 'lit';
import { keyed } from 'lit/directives/keyed.js';
import { GENERIC_MODEL_NOTE, isGenericModel } from '../../library/builtin-speakers.js';
import type { SpeakerDefinition } from '../../library/speaker-schema.js';
import { prepareAimEnd, type AimEnd } from '../../model/aim-distance.js';
import { formatFixed } from '../../model/format-number.js';
import {
  addLineArrayBox,
  choosePreset,
  findSplayPreset,
  keepChosenPreset,
  removeLineArrayBox,
  switchLineArraySetup,
  totalSplayDeg,
  typePresetAngle,
} from '../../model/line-array-edit.js';
import {
  MAX_LINE_ARRAY_BOXES,
  MAX_SPLAY_DEG,
  SPLAY_STEP_DEG,
  clampSplayDeg,
  countCutBoxes,
  readLineArrays,
} from '../../model/line-arrays.js';
import type { ProjectStore } from '../../model/project-store.js';
import type { LineArrayBox, LineArrayInstance, LineArraySetup } from '../../model/project-types.js';
import { placeLineArrayBoxes, type SplayPreset } from '../../physics/line-array.js';
import {
  NO_RIGGING_PLAN,
  computeLineArrayFigures,
  describeExactDistances,
  listUnknownSplayLimits,
} from '../../physics/line-array-figures.js';
import { resolveWaveguideHeightM } from '../../physics/waveguide.js';
import type { AutoSplaySession } from '../auto-splay-session.js';
import { renderAutoSplay } from './auto-splay-panel.js';

const SETUPS: readonly { readonly value: LineArraySetup; readonly label: string }[] = [
  { value: 'flown', label: 'Flown' },
  { value: 'stacked', label: 'Ground-stacked' },
];
const PRESETS: readonly { readonly value: SplayPreset; readonly label: string }[] = [
  { value: 'straight', label: 'Straight' },
  { value: 'curved', label: 'Curved' },
  { value: 'J', label: 'J' },
];

/** What the last column says about an aim that meets no ears. */
const MISSES = {
  over: 'Passes above the ears of the audience',
  below: 'Below the ears where the audience starts',
  beside: 'Crosses no audience zone',
} as const;

/** Styles of the list of boxes, inside those of the inspector. */
export const lineArrayStyles = css`
  .la-table {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
    font-family: var(--_sbus-font-mono);
    font-size: 10px;
    color: var(--_sbus-text-secondary);
  }

  .la-table :is(th, td) {
    padding: 1px 2px;
    text-align: right;
    white-space: nowrap;
  }

  .la-table th {
    color: var(--_sbus-text-muted);
    font-weight: 600;
    vertical-align: bottom;
  }

  .la-table :is(th, td):nth-child(2) {
    text-align: left;
  }

  .la-table :is(input, select) {
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
    height: 20px;
    padding: 0 2px;
    font-size: 10px;
  }

  .la-table input {
    text-align: right;
    appearance: textfield;
  }

  .la-table input::-webkit-inner-spin-button {
    display: none;
  }

  .la-table button {
    width: 100%;
    min-width: 0;
    height: 20px;
    padding: 0;
  }

  .la-table tr.la-all td {
    padding-bottom: 5px;
  }

  /* The angle whose part of the audience is pointed at in the section or in the graph */
  .la-table .la-lit input {
    outline: 2px solid #ffffff;
    background: var(--_sbus-accent-bg, #272b35);
    font-weight: 700;
  }

  .la-actions {
    display: flex;
    gap: 6px;
    margin-top: 6px;
  }
`;

/** Kept by the application. */
export interface LineArrayUiState {
  readonly autoSplay: AutoSplaySession;
  /** The angle that is highlighted here and in the views, 0 for that between the first two boxes. */
  readonly gap: number | null;
  readonly onPointAtGap: (gap: number | null) => void;
  readonly onFocusGap: (gap: number | null) => void;
}

/** Renders the property inspector of a line array. */
export function renderLineArrayInspector(
  store: ProjectStore,
  la: LineArrayInstance,
  arrangeSection: TemplateResult,
  ui: LineArrayUiState,
): TemplateResult {
  return html`
    <div data-testid="inspector-line-array">
      <div class="sbus-insp-header">
        <span class="sbus-insp-title">Line Array</span>
        <button
          class="sbus-btn sbus-btn-xs sbus-btn-danger"
          data-testid="btn-delete-entity"
          @click=${() => store.removeLineArray(la.id)}
        >
          Delete
        </button>
      </div>
      ${renderRouting(store, la)} ${arrangeSection} ${renderPlacement(store, la)}
      ${renderBoxes(store, la, ui)} ${renderFigures(store, la)}
      ${keyed(la.id, renderCopySetup(store, la))} ${renderTrim(store, la)}
    </div>
  `;
}

function renderRouting(store: ProjectStore, la: LineArrayInstance): TemplateResult {
  return html`
    <div class="sbus-form-section">
      <div class="field-row">
        <label class="field-label" for="la-name-input">Name</label>
        <input
          type="text"
          id="la-name-input"
          name="la-name"
          data-testid="la-name"
          .value=${la.name}
          @change=${(ev: Event) =>
            store.updateLineArray(la.id, { name: (ev.target as HTMLInputElement).value })}
        />
      </div>
      <div class="field-row">
        <label class="field-label" for="la-group-select">DSP Group</label>
        <select
          id="la-group-select"
          name="la-dsp-group"
          data-testid="la-group"
          .value=${la.dspGroupId}
          @change=${(ev: Event) =>
            store.updateLineArray(la.id, { dspGroupId: (ev.target as HTMLSelectElement).value })}
        >
          ${store.scene.dspGroups.map(
            (g) => html`
              <option value=${g.id} ?selected=${g.id === la.dspGroupId}>${g.name}</option>
            `,
          )}
        </select>
      </div>
      <div class="sbus-check-row">
        ${renderCheck('la-mirror', 'Symmetric L/R Pair', la.mirrorLeftRight, (mirrorLeftRight) =>
          store.updateLineArray(la.id, { mirrorLeftRight }),
        )}
        ${renderCheck('la-muted', 'Mute', la.muted, (muted) =>
          store.updateLineArray(la.id, { muted }),
        )}
      </div>
    </div>
  `;
}

function renderCheck(
  name: string,
  label: string,
  checked: boolean,
  onChange: (checked: boolean) => void,
): TemplateResult {
  return html`
    <label class="sbus-check-label">
      <input
        type="checkbox"
        name=${name}
        data-testid=${name}
        .checked=${checked}
        @change=${(ev: Event) => onChange((ev.target as HTMLInputElement).checked)}
      />
      ${label}
    </label>
  `;
}

function renderField(
  name: string,
  label: string,
  value: number,
  step: number,
  onInput: (value: number) => void,
  title?: string,
): TemplateResult {
  return html`
    <label class="sbus-mini-field" title=${title ?? nothing}>
      <span>${label}</span>
      <input
        type="number"
        name=${name}
        step=${step}
        data-testid=${name}
        .value=${String(value)}
        @input=${(ev: Event) => onInput(numVal(ev, value))}
      />
    </label>
  `;
}

function renderPlacement(store: ProjectStore, la: LineArrayInstance): TemplateResult {
  const isFlown = la.setup === 'flown';
  const place = (axis: 'x' | 'y' | 'z', label: string): TemplateResult =>
    renderField(`la-${axis}`, label, Number(la.position[axis].toFixed(2)), 0.1, (value) =>
      store.updateLineArray(
        la.id,
        { position: { ...la.position, [axis]: value } },
        `la-pos-${la.id}`,
      ),
    );

  return html`
    <div class="sbus-form-section">
      <div class="field-row">
        <label class="field-label" for="la-setup-select">Setup</label>
        <select
          id="la-setup-select"
          name="la-setup"
          data-testid="la-setup"
          .value=${la.setup}
          @change=${(ev: Event) => {
            const setup = (ev.target as HTMLSelectElement).value as LineArraySetup;
            const { position, tiltDeg } = switchLineArraySetup(la, setup, store.getSpeakerMap());
            store.updateLineArray(la.id, { setup, position, tiltDeg });
          }}
        >
          ${SETUPS.map(
            ({ value, label }) => html`
              <option value=${value} ?selected=${value === la.setup}>${label}</option>
            `,
          )}
        </select>
      </div>
      <div class="sbus-xyz-grid" style="margin-bottom:6px">
        ${place('x', 'X (m)')} ${place('y', 'Y (m)')} ${place('z', 'Z (m)')}
      </div>
      <div class="sbus-xy-grid">
        ${renderField(
          'la-azimuth',
          'Direction (°)',
          Number(la.azimuthDeg.toFixed(1)),
          1,
          (azimuthDeg) => store.updateLineArray(la.id, { azimuthDeg }, `la-aim-${la.id}`),
          '0 towards the audience, positive towards +Y',
        )}
        ${renderField(
          'la-tilt',
          isFlown ? 'Tilt, top box (°)' : 'Tilt, lowest box (°)',
          Number(la.tiltDeg.toFixed(1)),
          0.5,
          (tilt) =>
            store.updateLineArray(
              la.id,
              { tiltDeg: Math.max(-90, Math.min(90, tilt)) },
              `la-aim-${la.id}`,
            ),
          'Negative is down. The other boxes follow by their splay angles',
        )}
      </div>
      <div class="sbus-insp-subtitle">
        ${
          isFlown
            ? 'X, Y, Z: front top edge of the top box'
            : 'X, Y, Z: front bottom edge of the lowest box'
        }
      </div>
    </div>
  `;
}

function renderBoxes(
  store: ProjectStore,
  la: LineArrayInstance,
  { autoSplay, gap, onPointAtGap, onFocusGap }: LineArrayUiState,
): TemplateResult {
  const speakers = store.getSpeakerMap();
  const elements = [...speakers.values()].filter((speaker) => resolveWaveguideHeightM(speaker) > 0);
  const placed = placeLineArrayBoxes(la, speakers);
  const endOf = prepareAimEnd(store.scene);
  const { boxes } = la;
  const setBoxes = (next: readonly LineArrayBox[], txKey?: string): void =>
    store.updateLineArray(la.id, { boxes: next }, txKey && `${txKey}-${la.id}`);
  const setBox = (index: number, patch: Partial<LineArrayBox>, txKey?: string): void => {
    const next = boxes.map((box, i) => (i === index ? cleanBox({ ...box, ...patch }) : box));
    if (!('splayDeg' in patch)) keepChosenPreset(boxes, next);
    setBoxes(next, txKey && `${txKey}-${index}`);
  };
  const common = <T>(values: readonly T[]): T | null =>
    values.every((value) => value === values[0]) ? (values[0] ?? null) : null;
  const commonSplay = common(boxes.slice(1).map(({ splayDeg }) => splayDeg));
  const commonSpeaker = common(boxes.map(({ speakerId }) => speakerId));

  return html`
    <div class="sbus-form-section">
      <div class="sbus-form-section-title">Boxes, top to bottom (${boxes.length})</div>
      ${renderPresetRow(boxes, setBoxes)} ${renderAutoSplay(la, autoSplay)}
      <table class="la-table" data-testid="la-boxes">
        <colgroup>
          <col style="width:16px" />
          <col />
          <col style="width:40px" />
          <col style="width:36px" />
          <col style="width:36px" />
          <col style="width:40px" />
          <col style="width:20px" />
        </colgroup>
        <thead>
          <tr>
            <th>#</th>
            <th>Loudspeaker</th>
            <th title="Angle to the box above, 0 to ${MAX_SPLAY_DEG}°">Splay°</th>
            <th title="Gain of the box in dB, added to that of the array and of its group">dB</th>
            <th title="Tilt of the box; negative is down">Tilt°</th>
            <th
              title="Distance along the aim of the box to the ears of the audience, in meters. over: it passes above them"
            >
              Aim m
            </th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr class="la-all">
            <td></td>
            <td>
              <select
                name="la-all-speaker"
                aria-label="Loudspeaker of all boxes"
                data-testid="la-all-speaker"
                @change=${(ev: Event) => {
                  const speakerId = (ev.target as HTMLSelectElement).value;
                  if (speakerId) {
                    setBoxes(
                      keepChosenPreset(
                        boxes,
                        boxes.map((box) => ({ ...box, speakerId })),
                      ),
                    );
                  }
                }}
              >
                <option value="" ?selected=${commonSpeaker === null}>All boxes:</option>
                ${renderSpeakerOptions(elements, speakers, commonSpeaker, 'All: ')}
              </select>
            </td>
            <td>
              <input
                type="number"
                name="la-all-splay"
                aria-label="Splay angle of all boxes"
                title="Splay angle of all boxes"
                min="0"
                max=${MAX_SPLAY_DEG}
                step=${SPLAY_STEP_DEG}
                placeholder="all"
                data-testid="la-all-splay"
                ?disabled=${boxes.length < 2}
                .value=${commonSplay === null ? '' : String(commonSplay)}
                @input=${(ev: Event) => {
                  const typed = numVal(ev, Number.NaN);
                  if (Number.isNaN(typed)) return;
                  const splayDeg = clampSplayDeg(typed);
                  setBoxes(
                    boxes.map((box, i) => (i === 0 ? box : { ...box, splayDeg })),
                    'la-all-splay',
                  );
                }}
              />
            </td>
            <td colspan="4"></td>
          </tr>
          ${boxes.map((box, i) => {
            const number = i + 1;
            const { position, azimuthDeg, tiltDeg } = placed[i];
            const end = endOf(position, azimuthDeg, tiltDeg);
            return html`
              <tr data-testid="la-box-row">
                <td>${number}</td>
                <td>
                  <select
                    name="la-speaker-${number}"
                    aria-label="Loudspeaker of box ${number}"
                    title=${speakers.get(box.speakerId)?.name ?? 'Not in the library'}
                    data-testid="la-speaker-${number}"
                    .value=${box.speakerId}
                    @change=${(ev: Event) =>
                      setBox(i, { speakerId: (ev.target as HTMLSelectElement).value })}
                  >
                    ${renderSpeakerOptions(elements, speakers, box.speakerId)}
                  </select>
                </td>
                <td
                  class=${i > 0 && gap === i - 1 ? 'la-lit' : ''}
                  @pointerenter=${(ev: PointerEvent) => {
                    if (i > 0 && ev.pointerType !== 'touch') onPointAtGap(i - 1);
                  }}
                  @pointerleave=${(ev: PointerEvent) => {
                    if (ev.pointerType !== 'touch') onPointAtGap(null);
                  }}
                >
                  ${
                    i === 0
                      ? nothing
                      : html`<input
                          type="number"
                          name="la-splay-${number}"
                          aria-label="Splay angle of box ${number}"
                          min="0"
                          max=${MAX_SPLAY_DEG}
                          step=${SPLAY_STEP_DEG}
                          data-testid="la-splay-${number}"
                          .value=${String(box.splayDeg)}
                          @focus=${() => onFocusGap(i - 1)}
                          @blur=${() => onFocusGap(null)}
                          @input=${(ev: Event) =>
                            setBox(
                              i,
                              { splayDeg: clampSplayDeg(numVal(ev, box.splayDeg)) },
                              'la-splay',
                            )}
                        />`
                  }
                </td>
                <td>
                  <input
                    type="number"
                    name="la-gain-${number}"
                    aria-label="Gain of box ${number}"
                    step="0.5"
                    data-testid="la-gain-${number}"
                    .value=${String(box.gainDb ?? 0)}
                    @input=${(ev: Event) =>
                      setBox(i, { gainDb: numVal(ev, box.gainDb ?? 0) }, 'la-gain')}
                  />
                </td>
                <td data-testid="la-box-tilt-${number}">${formatFixed(tiltDeg, 1)}</td>
                <td data-testid="la-aim-${number}" title=${describeAimEnd(end)}>
                  ${end.kind === 'hit' ? formatFixed(end.distanceM, 1) : end.kind === 'beside' ? '–' : end.kind}
                </td>
                <td>
                  <button
                    class="sbus-btn sbus-btn-xs"
                    title="Remove box ${number}"
                    aria-label="Remove box ${number}"
                    data-testid="la-remove-${number}"
                    ?disabled=${boxes.length === 1}
                    @click=${() => setBoxes(removeLineArrayBox(boxes, i))}
                  >
                    ×
                  </button>
                </td>
              </tr>
            `;
          })}
        </tbody>
      </table>
      ${
        [...speakers.values()].some(
          (speaker) =>
            speaker.origin !== 'builtin' &&
            speaker.category === 'point-source' &&
            resolveWaveguideHeightM(speaker) === 0,
        )
          ? html`<div class="sbus-insp-subtitle" data-testid="la-not-offered">
              Loudspeakers without a waveguide height are not offered: it gives a box its vertical
              pattern.
            </div>`
          : nothing
      }
      <div class="la-actions">
        <button
          class="sbus-btn sbus-btn-xs"
          data-testid="btn-la-add-box"
          title=${
            la.setup === 'flown' ? 'One more box at the bottom' : 'One more box on top of the stack'
          }
          ?disabled=${boxes.length >= MAX_LINE_ARRAY_BOXES}
          @click=${() => setBoxes(addLineArrayBox(la))}
        >
          Add box
        </button>
      </div>
    </div>
  `;
}

/** The line array elements, and what is in use although it is none or not in the library. */
function renderSpeakerOptions(
  elements: readonly SpeakerDefinition[],
  speakers: ReadonlyMap<string, SpeakerDefinition>,
  current: string | null,
  prefix = '',
): TemplateResult {
  const isListed = current === null || elements.some(({ id }) => id === current);
  return html`
    ${
      isListed
        ? nothing
        : html`<option value=${current} selected>
            ${prefix}${speakers.get(current)?.name ?? `Not in the library (${current})`}
          </option>`
    }
    ${elements.map(
      ({ id, name }) => html`
        <option value=${id} ?selected=${id === current}>${prefix}${name}</option>
      `,
    )}
  `;
}

/** Without the field at 0 dB. */
function cleanBox({ gainDb, ...box }: LineArrayBox): LineArrayBox {
  return gainDb ? { ...box, gainDb } : box;
}

function describeAimEnd(end: AimEnd): string {
  return end.kind === 'hit'
    ? `${end.zoneName}: X ${formatFixed(end.point.x, 1)} m, Y ${formatFixed(end.point.y, 1)} m`
    : MISSES[end.kind];
}

function renderPresetRow(
  boxes: readonly LineArrayBox[],
  setBoxes: (boxes: readonly LineArrayBox[], txKey?: string) => void,
): TemplateResult {
  const preset = findSplayPreset(boxes);
  const isAngled = preset === 'curved' || preset === 'J';
  return html`
    <div class="sbus-xy-grid" style="margin-bottom:6px">
      <label class="sbus-mini-field">
        <span>Splay preset</span>
        <select
          name="la-preset"
          data-testid="la-preset"
          ?disabled=${boxes.length < 2}
          .value=${preset ?? ''}
          @change=${(ev: Event) =>
            setBoxes(choosePreset(boxes, (ev.target as HTMLSelectElement).value as SplayPreset))}
        >
          ${preset === null ? html`<option value="" selected disabled>By hand</option>` : nothing}
          ${PRESETS.map(
            ({ value, label }) => html`
              <option value=${value} ?selected=${value === preset}>${label}</option>
            `,
          )}
        </select>
      </label>
      <label
        class="sbus-mini-field"
        title="Angle between the first and the last box. Curved and J spread it over the boxes"
      >
        <span>First to last (°)</span>
        <input
          type="number"
          name="la-preset-angle"
          min=${SPLAY_STEP_DEG}
          max=${MAX_SPLAY_DEG * (boxes.length - 1)}
          step=${SPLAY_STEP_DEG}
          data-testid="la-preset-angle"
          ?disabled=${!isAngled}
          .value=${String(totalSplayDeg(boxes))}
          @input=${(ev: Event) => {
            const typed = numVal(ev, Number.NaN);
            // 0 may be the start of 0.5; the preset for 0 is Straight
            if (isAngled && typed >= SPLAY_STEP_DEG) {
              setBoxes(typePresetAngle(boxes, preset, typed), 'la-preset-angle');
            }
          }}
        />
      </label>
    </div>
  `;
}

function renderFigures(store: ProjectStore, la: LineArrayInstance): TemplateResult {
  const speakers = store.getSpeakerMap();
  const { clearanceM, side, heightM, totalDeg, warnings } = computeLineArrayFigures(
    la,
    speakers,
    store.scene,
  );
  const exact = describeExactDistances(
    la.boxes,
    speakers,
    computeSpeedOfSoundMpS(store.scene.atmosphere),
  );
  const inFile = countCutBoxes(store.scene, la.id);
  return html`
    <div class="sbus-form-section" data-testid="la-figures">
      <div class="readout" data-testid="la-size">
        Lowest edge ${formatFixed(clearanceM, 2)} m above the floor${side ? ` (${side} side)` : ''}
        · height ${formatFixed(heightM, 2)} m · ${formatFixed(totalDeg, 1)}° in all
      </div>
      ${
        inFile === null
          ? nothing
          : html`<div class="readout readout-amber" data-testid="la-cut" data-state="warning">
              The file holds ${inFile} boxes: only the first ${MAX_LINE_ARRAY_BOXES} are used.
            </div>`
      }
      ${warnings.map(
        (warning) => html`
          <div class="readout readout-amber" data-testid="la-warning" data-state="warning">
            ${warning}
          </div>
        `,
      )}
      ${listUnknownSplayLimits(la.boxes, speakers).map(
        (name) =>
          html`<div class="sbus-insp-subtitle" data-testid="la-no-splay-limit">
            No largest angle known for ${name}
          </div>`,
      )}
      ${
        exact === null
          ? nothing
          : html`<div class="sbus-insp-subtitle" data-testid="la-exact">${exact}</div>`
      }
      ${
        la.boxes.some(({ speakerId }) => {
          const speaker = speakers.get(speakerId);
          return speaker && isGenericModel(speaker);
        })
          ? html`<div class="sbus-insp-subtitle" data-testid="la-generic">
              ${GENERIC_MODEL_NOTE}
            </div>`
          : nothing
      }
      <div class="sbus-insp-subtitle">${NO_RIGGING_PLAN}</div>
    </div>
  `;
}

/** Keyed by the array: what was ticked for one array is not ticked for the next. */
function renderCopySetup(
  store: ProjectStore,
  la: LineArrayInstance,
): TemplateResult | typeof nothing {
  const others = readLineArrays(store.scene).filter(({ id }) => id !== la.id);
  if (others.length === 0) return nothing;
  return html`
    <details class="zone-copy" data-testid="la-copy-setup">
      <summary>Copy setup to…</summary>
      ${others.map(
        ({ id, name }) => html`
          <label>
            <input type="checkbox" value=${id} data-testid="copy-setup-${id}" />
            <span>${name}</span>
          </label>
        `,
      )}
      <button
        type="button"
        class="sbus-btn sbus-btn-xs"
        data-testid="btn-la-copy-setup"
        title="Boxes, angles, gains, setup, tilt and height Z. Place, direction, group and trim stay"
        @click=${(ev: Event) => {
          const list = (ev.currentTarget as HTMLElement).closest('details');
          const chosen = [...(list?.querySelectorAll<HTMLInputElement>('input:checked') ?? [])];
          if (chosen.length === 0) return;
          store.copyLineArraySetup(
            la.id,
            chosen.map(({ value }) => value),
          );
          chosen.forEach((box) => (box.checked = false));
          list?.removeAttribute('open');
        }}
      >
        Copy
      </button>
    </details>
  `;
}

function renderTrim(store: ProjectStore, la: LineArrayInstance): TemplateResult {
  return html`
    <div class="sbus-form-section">
      <div class="sbus-form-section-title">Array Trim</div>
      <div class="sbus-xy-grid">
        ${renderField('la-trim-gain', 'Trim Gain (dB)', la.trimGainDb, 0.5, (trimGainDb) =>
          store.updateLineArray(la.id, { trimGainDb }, `la-trim-${la.id}`),
        )}
        ${renderField('la-trim-delay', 'Trim Delay (ms)', la.trimDelayMs, 0.1, (delay) =>
          store.updateLineArray(
            la.id,
            { trimDelayMs: Math.max(0, delay) },
            `la-trim-delay-${la.id}`,
          ),
        )}
      </div>
      <div class="sbus-check-row">
        ${renderCheck('la-invert', 'Invert Polarity (Ø)', la.invertPolarity, (invertPolarity) =>
          store.updateLineArray(la.id, { invertPolarity }),
        )}
      </div>
    </div>
  `;
}
