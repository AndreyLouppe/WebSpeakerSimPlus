// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Property inspector for Point Source loudspeaker enclosures.
 */

import { numVal } from 'stagebus/ui';
import { html, type TemplateResult } from 'lit';
import type { ProjectStore } from '../../model/project-store.js';
import type { PointSourceInstance } from '../../model/project-types.js';
import { renderEstimates } from './estimates-line.js';
import { renderInspectorHeader } from './inspector-header.js';

/** Renders the property inspector for a point-source loudspeaker enclosure. */
export function renderPointSourceInspector(
  store: ProjectStore,
  ps: PointSourceInstance,
  arrangeSection: TemplateResult,
): TemplateResult {
  const scene = store.scene;
  const speakers = store.getAllSpeakers();
  const activeSpk = store.getSpeakerById(ps.speakerId);

  return html`
    <div data-testid="inspector-point-source">
      ${renderInspectorHeader({ name: ps.name, kind: ps.mirrorLeftRight ? 'Loudspeaker, left and right' : 'Loudspeaker', onDelete: () => store.removePointSource(ps.id) })}

      <div class="sbus-form-section">
        <div class="sbus-form-section-title">Loudspeaker</div>
        <div class="field-row">
          <label class="field-label" for="ps-name-input">Name</label>
          <input
            type="text"
            id="ps-name-input"
            name="ps-name"
            data-testid="ps-name-input"
            .value=${ps.name}
            @change=${(ev: Event) =>
              store.updatePointSource(ps.id, { name: (ev.target as HTMLInputElement).value })}
          />
        </div>

        <div class="field-row">
          <label class="field-label" for="ps-speaker-select">Loudspeaker</label>
          <select
            id="ps-speaker-select"
            name="ps-speaker"
            data-testid="ps-speaker-select"
            .value=${ps.speakerId}
            @change=${(ev: Event) =>
              store.updatePointSource(ps.id, {
                speakerId: (ev.target as HTMLSelectElement).value,
              })}
          >
            ${speakers.map(
              (spk) => html`
                <option value=${spk.id} ?selected=${spk.id === ps.speakerId}>
                  ${spk.name}
                  (${spk.nominalDispersionDeg.horizontal}°×${spk.nominalDispersionDeg.vertical}°)
                </option>
              `,
            )}
          </select>
        </div>

        ${
          activeSpk
            ? html`
                <div class="sbus-insp-subtitle">
                  Max SPL @ 1m: ${activeSpk.maxContinuousSpl1mDb} dB · Passband:
                  ${activeSpk.passbandHz.low3dB}–${activeSpk.passbandHz.high3dB} Hz
                  ${renderEstimates(activeSpk)}
                </div>
              `
            : ''
        }

        <div class="field-row">
          <label class="field-label" for="ps-group-select">DSP Group</label>
          <select
            id="ps-group-select"
            name="ps-dsp-group"
            data-testid="ps-group-select"
            .value=${ps.dspGroupId}
            @change=${(ev: Event) =>
              store.updatePointSource(ps.id, {
                dspGroupId: (ev.target as HTMLSelectElement).value,
              })}
          >
            ${scene.dspGroups.map(
              (g) => html`
                <option value=${g.id} ?selected=${g.id === ps.dspGroupId}>${g.name}</option>
              `,
            )}
          </select>
        </div>

        <div class="sbus-check-row">
          <label class="sbus-check-label">
            <input
              type="checkbox"
              name="ps-mirror-lr"
              data-testid="ps-mirror-checkbox"
              .checked=${ps.mirrorLeftRight}
              @change=${(ev: Event) =>
                store.updatePointSource(ps.id, {
                  mirrorLeftRight: (ev.target as HTMLInputElement).checked,
                })}
            />
            Symmetric L/R Pair
          </label>
          <label class="sbus-check-label">
            <input
              type="checkbox"
              name="ps-muted"
              .checked=${ps.muted}
              @change=${(ev: Event) =>
                store.updatePointSource(ps.id, {
                  muted: (ev.target as HTMLInputElement).checked,
                })}
            />
            Mute
          </label>
        </div>
      </div>

      <div class="sbus-form-section">
        <div class="sbus-form-section-title">Position and aim</div>
        <div class="sbus-xyz-grid" style="margin-bottom:6px">
          <label class="sbus-mini-field">
            <span>X, throw (m)</span>
            <input
              type="number"
              name="ps-pos-x"
              step="0.1"
              data-testid="ps-pos-x"
              .value=${String(Number(ps.position.x.toFixed(2)))}
              @input=${(ev: Event) =>
                store.updatePointSource(
                  ps.id,
                  { position: { ...ps.position, x: numVal(ev, ps.position.x) } },
                  `ps-pos-${ps.id}`,
                )}
            />
          </label>
          <label class="sbus-mini-field">
            <span>Y, side (m)</span>
            <input
              type="number"
              name="ps-pos-y"
              step="0.1"
              data-testid="ps-pos-y"
              .value=${String(Number(ps.position.y.toFixed(2)))}
              @input=${(ev: Event) =>
                store.updatePointSource(
                  ps.id,
                  { position: { ...ps.position, y: numVal(ev, ps.position.y) } },
                  `ps-pos-${ps.id}`,
                )}
            />
          </label>
          <label class="sbus-mini-field">
            <span>Z, height (m)</span>
            <input
              type="number"
              name="ps-pos-z"
              step="0.1"
              data-testid="ps-pos-z"
              .value=${String(Number(ps.position.z.toFixed(2)))}
              @input=${(ev: Event) =>
                store.updatePointSource(
                  ps.id,
                  { position: { ...ps.position, z: Math.max(0.05, numVal(ev, ps.position.z)) } },
                  `ps-pos-${ps.id}`,
                )}
            />
          </label>
        </div>

        <div class="sbus-xyz-grid">
          <label class="sbus-mini-field">
            <span>Azimuth (°)</span>
            <input
              type="number"
              name="ps-azimuth"
              step="1"
              data-testid="ps-azimuth"
              .value=${String(Number(ps.orientation.azimuthDeg.toFixed(1)))}
              @input=${(ev: Event) =>
                store.updatePointSource(
                  ps.id,
                  {
                    orientation: {
                      ...ps.orientation,
                      azimuthDeg: numVal(ev, ps.orientation.azimuthDeg),
                    },
                  },
                  `ps-aim-${ps.id}`,
                )}
            />
          </label>
          <label class="sbus-mini-field">
            <span>Tilt (°)</span>
            <input
              type="number"
              name="ps-tilt"
              step="1"
              data-testid="ps-tilt"
              .value=${String(Number(ps.orientation.tiltDeg.toFixed(1)))}
              @input=${(ev: Event) =>
                store.updatePointSource(
                  ps.id,
                  {
                    orientation: {
                      ...ps.orientation,
                      tiltDeg: Math.max(-85, Math.min(85, numVal(ev, ps.orientation.tiltDeg))),
                    },
                  },
                  `ps-aim-${ps.id}`,
                )}
            />
          </label>
          <label class="sbus-mini-field">
            <span>Roll (°)</span>
            <input
              type="number"
              name="ps-roll"
              step="5"
              .value=${String(Number(ps.orientation.rollDeg.toFixed(1)))}
              @input=${(ev: Event) =>
                store.updatePointSource(
                  ps.id,
                  {
                    orientation: {
                      ...ps.orientation,
                      rollDeg: numVal(ev, ps.orientation.rollDeg),
                    },
                  },
                  `ps-aim-${ps.id}`,
                )}
            />
          </label>
        </div>
      </div>

      <div class="sbus-form-section">
        <div class="sbus-form-section-title">Level and delay</div>
        <div class="sbus-xy-grid">
          <label class="sbus-mini-field">
            <span>Trim Gain (dB)</span>
            <input
              type="number"
              name="ps-trim-gain"
              step="0.5"
              .value=${String(ps.trimGainDb)}
              @input=${(ev: Event) =>
                store.updatePointSource(
                  ps.id,
                  { trimGainDb: numVal(ev, ps.trimGainDb) },
                  `ps-trim-${ps.id}`,
                )}
            />
          </label>
          <label class="sbus-mini-field">
            <span>Trim Delay (ms)</span>
            <input
              type="number"
              name="ps-trim-delay"
              step="0.1"
              min="0"
              .value=${String(ps.trimDelayMs)}
              @input=${(ev: Event) =>
                store.updatePointSource(
                  ps.id,
                  { trimDelayMs: Math.max(0, numVal(ev, ps.trimDelayMs)) },
                  `ps-trim-${ps.id}`,
                )}
            />
          </label>
        </div>
        <div class="sbus-check-row">
          <label class="sbus-check-label">
            <input
              type="checkbox"
              name="ps-invert-polarity"
              .checked=${ps.invertPolarity}
              @change=${(ev: Event) =>
                store.updatePointSource(ps.id, {
                  invertPolarity: (ev.target as HTMLInputElement).checked,
                })}
            />
            Invert Cabinet Polarity (Ø)
          </label>
        </div>
      </div>
      ${arrangeSection}
    </div>
  `;
}
