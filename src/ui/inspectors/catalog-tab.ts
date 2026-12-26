// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Built-in and custom loudspeaker catalog list tab for `<wss-speaker-library-modal>`,
 * featuring an inline `<sbus-speaker-acoustics-card>` FR & H/V polar preview.
 */

import { html, nothing, type TemplateResult } from 'lit';
import 'stagebus/audio-ui';
import { buildAcousticProfileSummary } from 'stagebus/contracts';
import { GENERIC_MODEL_NOTE, isGenericModel } from '../../library/builtin-speakers.js';
import { toWssSpeakerJson } from '../../library/importers/frd-importer.js';
import type { SpeakerDefinition } from '../../library/speaker-schema.js';

/** Renders the built-in and custom loudspeaker catalog tab inside the library modal. */
export function renderCatalogTab(params: {
  readonly allSpeakers: readonly SpeakerDefinition[];
  readonly expandedSpeakerId?: string | null;
  readonly onTogglePreview?: (speakerId: string) => void;
  readonly onExportJson: (spk: SpeakerDefinition) => void;
  readonly onDeleteCustom: (speakerId: string) => void;
}): TemplateResult {
  const { allSpeakers, expandedSpeakerId, onTogglePreview, onExportJson, onDeleteCustom } = params;
  return html`
    <div class="spk-list" data-testid="catalog-speaker-list">
      ${allSpeakers.map((spk) => {
        const isExpanded = expandedSpeakerId === spk.id;
        return html`
          <div class="spk-card-wrap" data-testid="catalog-item-${spk.id}">
            <div class="spk-card">
              <div>
                <div>
                  <strong>${spk.name}</strong>
                  <span style="color:#94a3b8"> — ${spk.manufacturer}</span>
                  <span class="badge">${spk.origin}</span>
                  <span class="badge">${spk.category}</span>
                </div>
                <div class="spk-meta">
                  ${spk.nominalDispersionDeg.horizontal}°×${spk.nominalDispersionDeg.vertical}° ·
                  ${spk.passbandHz.low3dB}–${spk.passbandHz.high3dB} Hz · Max 1m:
                  ${spk.maxContinuousSpl1mDb} dB SPL
                </div>
                ${
                  isGenericModel(spk)
                    ? html`<div class="spk-meta">${GENERIC_MODEL_NOTE}</div>`
                    : nothing
                }
              </div>
              <div style="display:flex;gap:6px">
                ${
                  onTogglePreview
                    ? html`
                        <button
                          type="button"
                          class="sbus-btn"
                          aria-expanded=${String(isExpanded)}
                          @click=${() => onTogglePreview(spk.id)}
                        >
                          ${isExpanded ? 'Hide' : 'Acoustics'}
                        </button>
                      `
                    : nothing
                }
                <button type="button" class="sbus-btn" @click=${() => onExportJson(spk)}>
                  JSON
                </button>
                ${
                  spk.origin !== 'builtin'
                    ? html`
                        <button
                          type="button"
                          class="sbus-btn sbus-btn-danger"
                          data-testid="btn-delete-speaker-${spk.id}"
                          @click=${() => onDeleteCustom(spk.id)}
                        >
                          Delete
                        </button>
                      `
                    : nothing
                }
              </div>
            </div>
            ${
              isExpanded
                ? html`
                    <div class="spk-acoustics-preview">
                      <sbus-speaker-acoustics-card
                        .summary=${buildAcousticProfileSummary(toWssSpeakerJson(spk))}
                      ></sbus-speaker-acoustics-card>
                    </div>
                  `
                : nothing
            }
          </div>
        `;
      })}
    </div>
  `;
}
