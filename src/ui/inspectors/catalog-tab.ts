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
import {
  describeEstimates,
  isLevelEstimated,
  listDataSources,
} from '../../library/data-sources.js';
import { toWssSpeakerJson } from '../../library/importers/frd-importer.js';
import type { SpeakerDefinition } from '../../library/speaker-schema.js';

/** Renders the built-in and custom loudspeaker catalog tab inside the library modal. */
export function renderCatalogTab(params: {
  readonly allSpeakers: readonly SpeakerDefinition[];
  readonly expandedSpeakerId?: string | null;
  readonly onTogglePreview?: (speakerId: string) => void;
  readonly onExportJson: (spk: SpeakerDefinition) => void;
  readonly onDeleteCustom: (speakerId: string) => void;
  /** Opens the plan of a calculated loudspeaker. */
  readonly onChangePlan: (spk: SpeakerDefinition) => void;
}): TemplateResult {
  const { allSpeakers, expandedSpeakerId, onTogglePreview, onExportJson, onDeleteCustom } = params;
  const isSub = ({ category }: SpeakerDefinition): boolean => category === 'subwoofer';
  const sorted = [...allSpeakers.filter((spk) => !isSub(spk)), ...allSpeakers.filter(isSub)];
  const firstSub = sorted.findIndex(isSub);
  return html`
    <div class="spk-list" data-testid="catalog-speaker-list">
      ${sorted.map((spk, i) => {
        const isExpanded = expandedSpeakerId === spk.id;
        const estimates = describeEstimates(spk);
        return html`
          ${i === 0 && firstSub !== 0 ? html`<h3 class="spk-group">Tops and line arrays</h3>` : nothing}
          ${i === firstSub ? html`<h3 class="spk-group">Subwoofers</h3>` : nothing}
          <div class="spk-card-wrap" data-testid="catalog-item-${spk.id}">
            <div class="spk-card">
              <div>
                <div class="spk-name">${spk.name}</div>
                <div class="spk-meta">
                  ${spk.origin === 'builtin' ? 'Built in' : spk.manufacturer}${
                    isGenericModel(spk) ? ` · ${GENERIC_MODEL_NOTE}` : nothing
                  }
                </div>
                ${estimates ? html`<div class="spk-estimate">${estimates}</div>` : nothing}
              </div>
              <span title="Coverage, horizontal by vertical">${describeCoverage(spk)}</span>
              <span title="Band">${spk.passbandHz.low3dB}–${spk.passbandHz.high3dB} Hz</span>
              <span title="Loudest level at 1 m, in free air"
                >${isLevelEstimated(spk) ? '≈ ' : nothing}${spk.maxContinuousSpl1mDb} dB at 1
                m</span
              >
              <div class="spk-actions">
                ${
                  onTogglePreview
                    ? html`
                        <button
                          type="button"
                          class="sbus-btn"
                          aria-expanded=${String(isExpanded)}
                          @click=${() => onTogglePreview(spk.id)}
                        >
                          ${isExpanded ? 'Hide' : 'About'}
                        </button>
                      `
                    : nothing
                }
                ${
                  spk.recipe
                    ? html`
                        <button
                          type="button"
                          class="sbus-btn"
                          data-testid="btn-change-plan-${spk.id}"
                          title="Open its plan and change it"
                          @click=${() => params.onChangePlan(spk)}
                        >
                          Change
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
                      ${renderDataSources(spk)}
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

/** Where each part comes from, what the reader should not do with it, and what the import made up. */
function renderDataSources(spk: SpeakerDefinition): TemplateResult {
  if (spk.origin === 'builtin') {
    return html`<p class="spk-meta">
      A model with typical figures for its size, not a product. Good for trying out a layout.
    </p>`;
  }
  return html`
    ${spk.recipe && spk.description ? html`<p class="data-about">${spk.description}</p>` : nothing}
    <dl class="data-lines" data-testid="data-sources-${spk.id}">
      ${listDataSources(spk).map(
        ({ label, source, advice }) => html`
          <dt>${label}</dt>
          <dd>${source}</dd>
          <dd class="advice">${advice ?? ''}</dd>
        `,
      )}
    </dl>
    ${
      spk.importNotes?.length
        ? html`<ul class="data-notes">
            ${spk.importNotes.map((note) => html`<li>${note}</li>`)}
          </ul>`
        : nothing
    }
  `;
}

function describeCoverage({ nominalDispersionDeg }: SpeakerDefinition): string {
  const { horizontal, vertical } = nominalDispersionDeg;
  return horizontal >= 360 && vertical >= 360 ? 'All around' : `${horizontal}° × ${vertical}°`;
}
