// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Analysis popover (`#wss-analysis-popover`) rendered inside `<wss-topbar>`: how the maps compute
 * the band selected in the frequency list, and how separate sources add up.
 */

import { syncAnchoredPopoverToggle, type PopoverParentRootLike } from 'stagebus/ui';
import { html, nothing, type TemplateResult } from 'lit';
import type { ProjectStore } from '../../model/project-store.js';
import type { SummationMode } from '../../model/project-types.js';
import {
  MAX_TRANSITION_HZ,
  MIN_TRANSITION_HZ,
  resolveSummationSettings,
} from '../../physics/summation-mode.js';
import { BANDWIDTH_OPTIONS, resolveBandwidthOption } from './analysis-band-options.js';
import { SUMMATION_OPTIONS, nameUnusualSummation } from './summation-options.js';

/** Props passed to `renderAnalysisPopover`. */
export interface AnalysisPopoverProps {
  readonly store: ProjectStore;
  readonly popoverRoot?: PopoverParentRootLike;
}

/**
 * Returns the text of the Analysis button: the width in force, or `Wide` for a broadband selection,
 * then the summation between sources when it is not the default.
 */
export function formatAnalysisButtonLabel(store: ProjectStore): string {
  const width =
    store.scene.bandSelection.kind === 'single'
      ? resolveBandwidthOption(store.analysisBandwidthOctaves).shortLabel
      : 'Wide';
  const summation = nameUnusualSummation(resolveSummationSettings(store.scene).mode);
  return summation ? `${width} · ${summation}` : width;
}

/** Renders the anchored popover: width of a single band, summation between sources. */
export function renderAnalysisPopover(props: AnalysisPopoverProps): TemplateResult {
  const { store, popoverRoot } = props;
  const isBroadband = store.scene.bandSelection.kind !== 'single';
  const active = resolveBandwidthOption(store.analysisBandwidthOctaves);
  const options = active.key === 'other' ? [...BANDWIDTH_OPTIONS, active] : BANDWIDTH_OPTIONS;
  const summation = resolveSummationSettings(store.scene);

  return html`
    <div
      id="wss-analysis-popover"
      popover="auto"
      class="sbus-popover"
      data-doc-region="analysis-popover"
      @toggle=${(ev: Event) => {
        if (popoverRoot) syncAnchoredPopoverToggle(ev, popoverRoot);
      }}
    >
      <div class="sbus-popover-title">Analysis</div>
      <div class="sbus-popover-grid">
        <div class="sbus-popover-row">
          <label for="analysis-bandwidth-select">Bandwidth</label>
          <select
            id="analysis-bandwidth-select"
            name="analysis-bandwidth"
            data-testid="analysis-bandwidth-select"
            title="Width of the band of pink noise around the single band's center frequency"
            ?disabled=${isBroadband}
            .value=${active.key}
            @change=${(ev: Event) => {
              const key = (ev.target as HTMLSelectElement).value;
              const found = options.find((o) => o.key === key);
              if (found) store.setAnalysisBandwidth(found.octaves);
            }}
          >
            ${options.map(
              (opt) =>
                html`<option value=${opt.key} ?selected=${opt.key === active.key}>
                  ${opt.label}
                </option>`,
            )}
          </select>
        </div>
        ${
          isBroadband
            ? html`<div class="wss-popover-hint">
                Broadband covers the whole range. Choose a single band to set its width.
              </div>`
            : nothing
        }
        <div class="sbus-popover-row">
          <label for="analysis-summation-select">Between sources</label>
          <select
            id="analysis-summation-select"
            name="analysis-summation"
            data-testid="analysis-summation-select"
            title="How separate sources add up on the maps and at the microphones"
            .value=${summation.mode}
            @change=${(ev: Event) => {
              store.setSummation({ mode: (ev.target as HTMLSelectElement).value as SummationMode });
            }}
          >
            ${SUMMATION_OPTIONS.map(
              ({ mode, label }) =>
                html`<option value=${mode} ?selected=${mode === summation.mode}>${label}</option>`,
            )}
          </select>
        </div>
        <div class="sbus-popover-row">
          <label for="analysis-transition-hz">Phase up to (Hz)</label>
          <input
            type="number"
            id="analysis-transition-hz"
            name="analysis-transition-hz"
            data-testid="analysis-transition-hz"
            title="Hybrid only: sources add with phase below this frequency and as power above it, with a change over one octave"
            min=${MIN_TRANSITION_HZ}
            max=${MAX_TRANSITION_HZ}
            step="any"
            ?disabled=${summation.mode !== 'hybrid'}
            .value=${String(summation.transitionHz)}
            @change=${(ev: Event) => {
              const input = ev.target as HTMLInputElement;
              if (input.value !== '') {
                store.setSummation({ transitionHz: Number(input.value) });
              }
              // The store limits the value, and may keep the one it had: show what it holds
              input.value = String(resolveSummationSettings(store.scene).transitionHz);
            }}
          />
        </div>
        <div class="wss-popover-hint">
          Boxes of the same array, and the ground reflection of a source, always add with their
          phase.
        </div>
      </div>
    </div>
  `;
}
