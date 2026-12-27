// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Property inspector for DSP Processor Groups using `stagebus/audio-ui` `renderDspChainEditor`.
 */

import { renderDspChainEditor } from 'stagebus/audio-ui';
import type { ParametricEqBand } from 'stagebus/dsp';
import { html, type TemplateResult } from 'lit';
import { MAX_EQ_BANDS, isGroupBypassed } from '../../model/filter-chain.js';
import type { ProjectStore } from '../../model/project-store.js';
import type { DspGroup } from '../../model/project-types.js';
import { createEqBand, renderFilterBar } from './global-filter-inspector.js';

/** Renders the property inspector for a DSP processor group. */
export function renderDspGroupInspector(store: ProjectStore, grp: DspGroup): TemplateResult {
  const dsp = grp.dsp;
  const canDelete = store.scene.dspGroups.length > 1;

  const addEqBand = () => {
    if (dsp.eqBands.length >= MAX_EQ_BANDS) return;
    store.updateDspGroup(grp.id, {
      dsp: { eqBands: [...dsp.eqBands, createEqBand(dsp.eqBands)] },
    });
  };

  const patchEqBand = (
    _bandIndex: number,
    bandId: string,
    patch: Partial<ParametricEqBand>,
    txKey?: string,
  ) => {
    store.updateDspGroup(
      grp.id,
      {
        dsp: {
          eqBands: dsp.eqBands.map((b) => (b.id === bandId ? { ...b, ...patch } : b)),
        },
      },
      txKey,
    );
  };

  return html`
    <div data-testid="inspector-dsp-group">
      <div class="sbus-insp-header">
        <span class="sbus-insp-title">DSP Processor Group</span>
        <button
          class="sbus-btn sbus-btn-xs sbus-btn-danger"
          ?disabled=${!canDelete}
          @click=${() => store.removeDspGroup(grp.id)}
        >
          Delete
        </button>
      </div>

      <div class="sbus-form-section">
        <div class="sbus-form-section-title">Group Identity</div>
        <div class="field-row">
          <label class="field-label" for="dsp-group-name-input">Group Name</label>
          <input
            type="text"
            id="dsp-group-name-input"
            name="dsp-group-name"
            .value=${grp.name}
            @change=${(ev: Event) =>
              store.updateDspGroup(grp.id, { name: (ev.target as HTMLInputElement).value })}
          />
        </div>
        ${renderFilterBar(store, grp.id, {
          testId: 'grp-bypass',
          isBypassed: isGroupBypassed(grp),
          note: 'High-pass, low-pass and EQ of this group are off. Gain, delay, polarity and mute stay.',
          onBypass: (isBypassed) => store.setGroupBypassed(grp.id, isBypassed),
        })}
      </div>

      ${renderDspChainEditor({
        entityId: grp.id,
        dsp,
        maxEqBands: MAX_EQ_BANDS,
        muteLabel: 'Mute Group',
        tipText: 'Tip: Drag EQ handles on Magnitude chart; Shift + Drag or Wheel for Q.',
        testIds: {
          gainDb: 'grp-gain-db',
          delayMs: 'grp-delay-ms',
          invertPolarity: 'grp-polarity-checkbox',
          hpfTopology: 'grp-hpf-topology',
          lpfTopology: 'grp-lpf-topology',
          addEqBand: 'btn-add-eq-band',
          eqBandCardPrefix: 'eq-band-',
        },
        onPatchDsp: (patch, txKey) => store.updateDspGroup(grp.id, { dsp: patch }, txKey),
        onPatchEqBand: patchEqBand,
        onAddEqBand: addEqBand,
        onRemoveEqBand: (_idx, bandId) =>
          store.updateDspGroup(grp.id, {
            dsp: { eqBands: dsp.eqBands.filter((b) => b.id !== bandId) },
          }),
      })}
    </div>
  `;
}
