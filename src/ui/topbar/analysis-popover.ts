// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Analysis popover (`#wss-analysis-popover`) rendered inside `<wss-topbar>`: how the maps compute
 * the band selected in the frequency list.
 */

import { syncAnchoredPopoverToggle, type PopoverParentRootLike } from 'stagebus/ui';
import { html, nothing, type TemplateResult } from 'lit';
import type { ProjectStore } from '../../model/project-store.js';
import { BANDWIDTH_OPTIONS, resolveBandwidthOption } from './analysis-band-options.js';

/** Props passed to `renderAnalysisPopover`. */
export interface AnalysisPopoverProps {
  readonly store: ProjectStore;
  readonly popoverRoot?: PopoverParentRootLike;
}

/** Returns the text of the Analysis button: the width in force, or `Wide` for a broadband selection. */
export function formatAnalysisButtonLabel(store: ProjectStore): string {
  return store.scene.bandSelection.kind === 'single'
    ? resolveBandwidthOption(store.analysisBandwidthOctaves).shortLabel
    : 'Wide';
}

/** Renders the anchored popover with the width of a single band. */
export function renderAnalysisPopover(props: AnalysisPopoverProps): TemplateResult {
  const { store, popoverRoot } = props;
  const isBroadband = store.scene.bandSelection.kind !== 'single';
  const active = resolveBandwidthOption(store.analysisBandwidthOctaves);
  const options = active.key === 'other' ? [...BANDWIDTH_OPTIONS, active] : BANDWIDTH_OPTIONS;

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
      </div>
    </div>
  `;
}
