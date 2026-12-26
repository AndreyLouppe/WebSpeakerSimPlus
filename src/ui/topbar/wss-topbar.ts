// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * `<wss-topbar>` custom element encapsulating the single-row 3-zone toolbar,
 * `@container topbar` responsive geometry, and `#wss-scene-popover` / `#wss-analysis-popover` /
 * `#wss-heatmap-popover` native popovers within a dedicated Shadow Root.
 */

import {
  StoreSubscriptionController,
  type WcoSafeInsets,
  sbusControlsCss,
  sbusPanelsCss,
  sbusTokensCss,
  sbusTopbarCss,
  toggleAnchoredPopover,
} from 'stagebus/ui';
import { LitElement, css, nothing, type PropertyValues } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import type { ProjectStore } from '../../model/project-store.js';
import type { ViewportLayoutMode } from '../../model/url-state.js';
import type { SimulationSnapshot } from '../../physics/sim-controller.js';
import { renderTopbar } from './topbar-view.js';

@customElement('wss-topbar')
/** Top application toolbar custom element with responsive controls and anchored popovers. */
export class WssTopbar extends LitElement {
  static styles = [
    sbusTokensCss,
    sbusControlsCss,
    sbusPanelsCss,
    sbusTopbarCss,
    css`
      :host {
        display: block;
        width: 100%;
        min-width: 0;
        flex-shrink: 0;
      }

      *,
      *::before,
      *::after {
        box-sizing: border-box;
      }

      .wss-scene-pill {
        flex: 0 1 auto;
        min-inline-size: 76px;
        max-inline-size: 188px;
        overflow: hidden;
      }

      .wss-scene-pill svg {
        flex-shrink: 0;
      }

      /* With a wide system font, the band list gives way before the last button leaves the row */
      .sbus-topbar-zone:has(> .wss-band-select) {
        flex: 0 1 auto;
        min-inline-size: 0;
      }

      .sbus-topbar-zone > :not(.wss-scene-pill, .wss-band-select) {
        flex-shrink: 0;
      }

      .wss-band-select {
        flex: 0 1 auto;
        min-inline-size: 84px;
        inline-size: 164px;
      }

      .wss-analysis-btn {
        inline-size: max-content;
        min-inline-size: 70px;
      }

      .wss-analysis-btn {
        position: relative;
      }

      .wss-note-mark {
        position: absolute;
        top: 3px;
        right: 3px;
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: var(--_sbus-accent-bright, #38bdf8);
      }

      /* The width, then the summation between sources: the band selector gives up the room */
      .wss-analysis-btn[data-long] {
        padding: 0 6px;
      }

      .wss-analysis-btn[data-long] svg {
        display: none;
      }

      .wss-bounce-btn {
        inline-size: 68px;
      }

      .wss-heatmap-btn {
        inline-size: 112px;
      }

      .wss-palette-swatch {
        inline-size: 11px;
        block-size: 11px;
        border-radius: 2.5px;
        border: 1px solid rgba(255, 255, 255, 0.22);
        flex-shrink: 0;
      }

      .wss-popover-hint {
        font-size: 11px;
        line-height: 1.4;
        color: var(--_sbus-text-muted, #94a3b8);
      }

      .wss-popover-note {
        padding: 6px 8px;
        border-left: 2px solid var(--_sbus-accent-bright, #38bdf8);
        color: var(--_sbus-text, #e2e8f0);
      }

      #wss-heatmap-popover :disabled {
        opacity: 0.45;
      }

      .wss-popover-footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding-top: 6px;
        border-top: 1px solid var(--_sbus-border-subtle, #1e293b);
      }

      .wss-sim-time {
        font-family: var(--_sbus-font-mono, monospace);
        font-variant-numeric: tabular-nums;
        font-size: 10.5px;
        color: var(--_sbus-text-muted, #94a3b8);
      }

      /* The scene pill keeps its name and drops its "Scene" caption, so that the row still fits */
      @container topbar (max-width: 1499px) {
        .wss-scene-pill {
          max-inline-size: 132px;
        }
        .wss-scene-pill .sbus-pill-k {
          display: none;
        }
        .wss-band-select {
          inline-size: 150px;
        }
      }

      @container topbar (max-width: 1419px) {
        .wss-scene-pill {
          max-inline-size: 106px;
        }
        .wss-band-select {
          inline-size: 142px;
        }
      }

      @container topbar (max-width: 1259px) {
        .wss-scene-pill {
          max-inline-size: 90px;
        }
        .wss-band-select {
          inline-size: 128px;
        }
      }

      /* The app name is hidden from here on */
      @container topbar (max-width: 1219px) {
        .wss-scene-pill {
          max-inline-size: 104px;
        }
      }

      @container topbar (max-width: 1059px) {
        .wss-band-select {
          inline-size: 108px;
        }
        .wss-analysis-btn:not([data-long]) {
          min-inline-size: 54px;
          padding: 0 4px;
        }
        .wss-analysis-btn svg {
          display: none;
        }
      }

      @container topbar (max-width: 1019px) {
        .wss-band-select {
          inline-size: 98px;
        }
        .wss-bounce-btn {
          inline-size: 30px;
        }
        .wss-heatmap-btn {
          inline-size: 40px;
        }
      }

      /* No room left for a long text on one line: it takes two inside the button */
      @container topbar (max-width: 819px) {
        .wss-analysis-btn[data-long] {
          inline-size: 58px;
          min-inline-size: 0;
          padding: 0 2px;
        }
        .wss-analysis-btn[data-long] .sbus-pill-val {
          font-size: 9.5px;
          line-height: 10px;
          text-align: center;
          white-space: normal;
        }
      }

      @container topbar (max-width: 779px) {
        .wss-scene-pill {
          max-inline-size: 80px;
        }
        .wss-band-select {
          inline-size: 90px;
        }
      }
    `,
  ];

  @property({ attribute: false }) public store!: ProjectStore;
  @property({ attribute: false }) public snapshot: SimulationSnapshot | null = null;
  @property({ type: String }) public activePresetId = 'club-cardioid-pa';
  @property({ type: String }) public layoutMode: ViewportLayoutMode = 'split';
  @property({ type: Boolean }) public chartDrawerExpanded = true;
  @property({ type: Boolean }) public wcoVisible = false;
  @property({ attribute: false }) public wcoInsets?: WcoSafeInsets;
  @property({ type: Boolean }) public updateReady = false;
  @property({ type: Boolean }) public isSceneModified = false;
  @property({ type: String }) public activeFileName = '';
  @property({ type: Boolean }) public hasUnsavedFileChanges = false;

  @property({ attribute: false }) public onSelectPreset: (presetId: string) => void = () => {};
  @property({ attribute: false }) public onOpenProjectsModal: () => void = () => {};
  @property({ attribute: false }) public onOpenReport: () => void = () => {};
  @property({ attribute: false }) public onSaveSnapshot?: () => void;
  @property({ attribute: false }) public onSaveProjectFile?: () => void;
  @property({ attribute: false }) public onExportProjectJson: () => void = () => {};
  @property({ attribute: false }) public onTriggerImportProjectJson: () => void = () => {};
  @property({ attribute: false }) public onOpenSpeakerLibrary: () => void = () => {};
  @property({ attribute: false }) public onSetLayoutMode: (mode: ViewportLayoutMode) => void =
    () => {};
  @property({ attribute: false }) public onToggleChartDrawer: () => void = () => {};
  @property({ attribute: false }) public onOpenHelp: () => void = () => {};

  protected readonly storeSub = new StoreSubscriptionController(this, null);

  protected willUpdate(changed: PropertyValues<this>): void {
    if (changed.has('store')) {
      this.storeSub.setSource(this.store ?? null);
    }
  }

  /**
   * Programmatically opens `#wss-heatmap-popover` anchored to its trigger button
   * (invoked when the user clicks the SPL legend bar on `<wss-viewport-panel>`).
   */
  public openHeatmapPopover(): void {
    const trigger = this.renderRoot.querySelector(
      '[data-popover-trigger="wss-heatmap-popover"]',
    ) as HTMLElement | null;
    const pop = this.renderRoot.querySelector('#wss-heatmap-popover') as HTMLElement | null;
    toggleAnchoredPopover(trigger, pop, true);
  }

  protected render() {
    if (!this.store) return nothing;
    return renderTopbar(
      this.store,
      this.snapshot,
      this.activePresetId,
      this.layoutMode,
      this.chartDrawerExpanded,
      {
        wcoVisible: this.wcoVisible,
        wcoInsets: this.wcoInsets,
        updateReady: this.updateReady,
        isSceneModified: this.isSceneModified,
        activeFileName: this.activeFileName || undefined,
        hasUnsavedFileChanges: this.hasUnsavedFileChanges,
        popoverRoot: this.renderRoot,
        onSelectPreset: this.onSelectPreset,
        onOpenProjectsModal: this.onOpenProjectsModal,
        onOpenReport: this.onOpenReport,
        onSaveSnapshot: this.onSaveSnapshot,
        onSaveProjectFile: this.onSaveProjectFile,
        onExportProjectJson: this.onExportProjectJson,
        onTriggerImportProjectJson: this.onTriggerImportProjectJson,
        onOpenSpeakerLibrary: this.onOpenSpeakerLibrary,
        onSetLayoutMode: this.onSetLayoutMode,
        onToggleChartDrawer: this.onToggleChartDrawer,
        onOpenHelp: this.onOpenHelp,
      },
    );
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'wss-topbar': WssTopbar;
  }
}
