// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Property inspector for Virtual Measurement Microphones and predicted `.frd` export.
 */

import { downloadTextFile, numVal, slugifyFilename } from 'stagebus/ui';
import { html, type TemplateResult } from 'lit';
import type { ProjectStore } from '../../model/project-store.js';
import type { VirtualMicInstance } from '../../model/project-types.js';
import type { SimulationSnapshot } from '../../physics/sim-controller.js';
import { exportVirtualMicToFrd } from '../../physics/virtual-mic-solver.js';
import { renderAutoAlignmentPanel, type AlignmentUiState } from './auto-alignment-panel.js';

/** Renders the property inspector for a virtual measurement microphone. */
export function renderVirtualMicInspector(
  store: ProjectStore,
  snapshot: SimulationSnapshot | null,
  mic: VirtualMicInstance,
  alignUi: AlignmentUiState,
  arrangeSection: TemplateResult,
): TemplateResult {
  const micRes = snapshot?.virtualMics.find((m) => m.micId === mic.id);

  return html`
    <div data-testid="inspector-virtual-mic">
      <div class="sbus-insp-header">
        <span class="sbus-insp-title">Virtual Measurement Mic</span>
        <button
          class="sbus-btn sbus-btn-xs sbus-btn-danger"
          data-testid="btn-delete-entity"
          @click=${() => store.removeVirtualMic(mic.id)}
        >
          Delete
        </button>
      </div>

      ${arrangeSection}

      <div class="sbus-form-section">
        <div class="sbus-form-section-title">Microphone Coordinates</div>
        <div class="field-row">
          <label class="field-label" for="mic-name-input">Name</label>
          <input
            type="text"
            id="mic-name-input"
            name="mic-name"
            .value=${mic.name}
            @change=${(ev: Event) =>
              store.updateVirtualMic(mic.id, { name: (ev.target as HTMLInputElement).value })}
          />
        </div>

        <div class="sbus-xyz-grid" style="margin-top:6px">
          <label class="sbus-mini-field">
            <span>X (m)</span>
            <input
              type="number"
              name="mic-pos-x"
              step="0.2"
              data-testid="mic-pos-x"
              .value=${String(Number(mic.position.x.toFixed(2)))}
              @input=${(ev: Event) =>
                store.updateVirtualMic(
                  mic.id,
                  { position: { ...mic.position, x: numVal(ev, mic.position.x) } },
                  `mic-pos-${mic.id}`,
                )}
            />
          </label>
          <label class="sbus-mini-field">
            <span>Y (m)</span>
            <input
              type="number"
              name="mic-pos-y"
              step="0.2"
              data-testid="mic-pos-y"
              .value=${String(Number(mic.position.y.toFixed(2)))}
              @input=${(ev: Event) =>
                store.updateVirtualMic(
                  mic.id,
                  { position: { ...mic.position, y: numVal(ev, mic.position.y) } },
                  `mic-pos-${mic.id}`,
                )}
            />
          </label>
          <label class="sbus-mini-field">
            <span>Z Ear (m)</span>
            <input
              type="number"
              name="mic-pos-z"
              step="0.05"
              data-testid="mic-pos-z"
              .value=${String(Number(mic.position.z.toFixed(2)))}
              @input=${(ev: Event) =>
                store.updateVirtualMic(
                  mic.id,
                  { position: { ...mic.position, z: Math.max(0.05, numVal(ev, mic.position.z)) } },
                  `mic-pos-${mic.id}`,
                )}
            />
          </label>
        </div>
      </div>

      ${
        micRes
          ? html`
              <div class="sbus-form-section" data-testid="mic-predicted-readout">
                <div class="sbus-form-section-title">Predicted Level & Arrival</div>
                <div
                  class="sbus-xyz-grid"
                  style="font-family:var(--_sbus-font-mono);font-size:11px"
                >
                  <div><strong>${micRes.broadbandSplADb.toFixed(1)}</strong> dBA</div>
                  <div><strong>${micRes.broadbandSplCDb.toFixed(1)}</strong> dBC</div>
                  <div><strong>${micRes.referenceDelayMs.toFixed(2)}</strong> ms</div>
                </div>
                <button
                  class="sbus-btn sbus-btn-xs"
                  style="width:100%;margin-top:8px"
                  data-testid="btn-export-mic-frd"
                  title="Export predicted Magnitude + Phase curve as .frd for WebSoundMeter comparison"
                  @click=${() => {
                    const frdText = exportVirtualMicToFrd(micRes);
                    const slug = slugifyFilename(mic.name, 'virtual-mic');
                    downloadTextFile(frdText, `${slug}-predicted.frd`, 'text/plain;charset=utf-8');
                    alignUi.onNotify(`Exported "${mic.name}" predicted response (.frd)`);
                  }}
                >
                  Export Predicted .FRD
                </button>
              </div>
            `
          : ''
      }
      ${renderAutoAlignmentPanel(store, mic, alignUi)}
    </div>
  `;
}
