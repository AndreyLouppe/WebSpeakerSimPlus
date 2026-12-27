// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Property inspector of the global filter, and what it shares with that of a DSP group. */

import { renderDspChainEditor } from 'stagebus/audio-ui';
import { DEFAULT_SOURCE_DSP_CONFIG, type ParametricEqBand } from 'stagebus/dsp';
import { numVal } from 'stagebus/ui';
import { createId } from 'stagebus/utils';
import { css, html, nothing, type TemplateResult } from 'lit';
import {
  FILTER_LIMITS,
  GLOBAL_FILTER_NAME,
  MAX_EQ_BANDS,
  readGlobalFilter,
  withGlobalFilter,
  NEUTRAL_GLOBAL_FILTER,
} from '../../model/filter-chain.js';
import type { FilterOwner } from '../../model/filter-files.js';
import type { ProjectStore } from '../../model/project-store.js';
import './wss-filter-files.js';

/** Styles of the filter inspectors, of the solo button and of the line over the maps. */
export const filterInspectorStyles = css`
  /* The shared editor starts with gain, delay, polarity and mute, which the global filter has not */
  .global-filter-chain > .sbus-form-section:first-child {
    display: none;
  }

  .bypass-note {
    margin: 6px 0 0;
    font-size: 11px;
    line-height: 1.4;
    color: var(--_sbus-warning);
  }

  .sbus-btn[data-on='true'] {
    color: #111;
    background: var(--_sbus-warning);
    border-color: var(--_sbus-warning);
  }

  .filter-state {
    padding: 3px 10px;
    font-size: 12px;
    font-weight: 600;
    color: var(--_sbus-warning);
    border: 1px solid var(--_sbus-warning);
    border-radius: 5px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
`;

/** A new band for a list of them. */
export function createEqBand(bands: readonly ParametricEqBand[]): ParametricEqBand {
  return {
    id: createId('eq'),
    enabled: true,
    type: 'peaking',
    frequencyHz: 250 * Math.pow(2, bands.length % 4),
    gainDb: -3,
    q: 2.0,
  };
}

/** `Bypass` with the menu of the filter files, and what the bypass does while it is on. */
export function renderFilterBar(
  store: ProjectStore,
  owner: FilterOwner,
  {
    testId,
    isBypassed,
    note,
    onBypass,
  }: {
    readonly testId: string;
    readonly isBypassed: boolean;
    readonly note: string;
    readonly onBypass: (isBypassed: boolean) => void;
  },
): TemplateResult {
  return html`
    <wss-filter-files .store=${store} .owner=${owner}>
      <button
        type="button"
        class="sbus-btn sbus-btn-xs"
        data-testid=${testId}
        data-on=${String(isBypassed)}
        aria-pressed=${isBypassed ? 'true' : 'false'}
        title=${note}
        @click=${() => onBypass(!isBypassed)}
      >
        Bypass
      </button>
    </wss-filter-files>
    ${isBypassed ? html`<p class="bypass-note">${note}</p>` : nothing}
  `;
}

/** Renders the property inspector of the filter that every loudspeaker passes. */
export function renderGlobalFilterInspector(store: ProjectStore): TemplateResult {
  const filter = readGlobalFilter(store.scene);
  const { gainDb, highPass, lowPass, eqBands, bypassed } = filter;
  const [minGainDb, maxGainDb] = FILTER_LIMITS.gainDb;
  return html`
    <div data-testid="inspector-global-filter">
      <div class="sbus-insp-header">
        <span class="sbus-insp-title">${GLOBAL_FILTER_NAME}</span>
        <button
          class="sbus-btn sbus-btn-xs"
          data-testid="global-reset"
          title="Take the global filter away"
          ?disabled=${store.scene.globalFilter === undefined}
          @click=${() => store.updateScene((s) => withGlobalFilter(s, NEUTRAL_GLOBAL_FILTER))}
        >
          Reset
        </button>
      </div>

      <div class="sbus-form-section">
        <div class="sbus-eq-tip">
          Acts on every loudspeaker, on top of the filter of its DSP group.
        </div>
        ${renderFilterBar(store, null, {
          testId: 'global-bypass',
          isBypassed: bypassed,
          note: 'Gain, high-pass, low-pass and EQ of the global filter are off.',
          onBypass: (isBypassed) => store.updateGlobalFilter({ bypassed: isBypassed }),
        })}
        <label class="sbus-mini-field" style="margin-top:8px">
          <span>Gain (dB)</span>
          <input
            type="number"
            name="global-gain"
            step="0.5"
            min=${minGainDb}
            max=${maxGainDb}
            aria-label="Gain (dB)"
            data-testid="global-gain-db"
            .value=${String(gainDb)}
            @input=${(ev: Event) =>
              store.updateGlobalFilter(
                { gainDb: Math.min(maxGainDb, Math.max(minGainDb, numVal(ev, gainDb))) },
                'global-gain',
              )}
          />
        </label>
      </div>

      <div class="global-filter-chain">
        ${renderDspChainEditor({
          entityId: 'global-filter',
          dsp: { ...DEFAULT_SOURCE_DSP_CONFIG, gainDb, highPass, lowPass, eqBands: [...eqBands] },
          maxEqBands: MAX_EQ_BANDS,
          tipText: 'Tip: Drag the EQ handles in the Response graph; Shift + Drag or Wheel for Q.',
          testIds: {
            // The hidden part keeps its fields: none of them may pass for a visible one
            gainDb: 'global-hidden-gain',
            delayMs: 'global-hidden-delay',
            invertPolarity: 'global-hidden-polarity',
            muted: 'global-hidden-mute',
            hpfTopology: 'global-hpf-topology',
            hpfFrequency: 'global-hpf-freq',
            lpfTopology: 'global-lpf-topology',
            lpfFrequency: 'global-lpf-freq',
            addEqBand: 'global-add-eq-band',
            eqBandCardPrefix: 'global-eq-band-',
          },
          onPatchDsp: (patch, txKey) =>
            store.updateGlobalFilter(
              {
                ...(patch.highPass && {
                  highPass: withinLimits({ ...highPass, ...patch.highPass }),
                }),
                ...(patch.lowPass && { lowPass: withinLimits({ ...lowPass, ...patch.lowPass }) }),
              },
              txKey,
            ),
          onPatchEqBand: (_index, bandId, patch, txKey) =>
            store.updateGlobalFilter(
              {
                eqBands: eqBands.map((band) =>
                  band.id === bandId ? limitBand({ ...band, ...patch }) : band,
                ),
              },
              txKey,
            ),
          onAddEqBand: () => {
            if (eqBands.length >= MAX_EQ_BANDS) return;
            store.updateGlobalFilter({ eqBands: [...eqBands, createEqBand(eqBands)] });
          },
          onRemoveEqBand: (_index, bandId) =>
            store.updateGlobalFilter({ eqBands: eqBands.filter(({ id }) => id !== bandId) }),
        })}
      </div>
    </div>
  `;
}

const clamp = (value: number, [min, max]: readonly [number, number]): number =>
  Math.min(max, Math.max(min, value));

/** A frequency beyond what a project can hold would be read as no filter at all. */
function withinLimits<T extends { readonly frequencyHz: number }>(filter: T): T {
  return { ...filter, frequencyHz: clamp(filter.frequencyHz, FILTER_LIMITS.frequencyHz) };
}

function limitBand(band: ParametricEqBand): ParametricEqBand {
  return {
    ...withinLimits(band),
    gainDb: clamp(band.gainDb, FILTER_LIMITS.bandGainDb),
    q: clamp(band.q, FILTER_LIMITS.q),
  };
}
