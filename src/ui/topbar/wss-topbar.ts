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
import { themeControls } from '../theme.js';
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
    themeControls,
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

      .sbus-topbar:not([data-wco-visible='true']) {
        min-block-size: calc(48px + env(safe-area-inset-top, 0px));
        block-size: calc(48px + env(safe-area-inset-top, 0px));
      }

      .sbus-tb-pill,
      .sbus-tb-select,
      .sbus-split-pill,
      .sbus-segmented {
        block-size: 28px;
        min-block-size: 28px;
        border-color: transparent;
        font-size: 12px;
      }

      .sbus-tb-pill,
      .sbus-split-pill > button,
      .sbus-seg-btn {
        font-size: 12px;
      }

      .sbus-tb-select {
        font-weight: 500;
      }

      .sbus-pill-val {
        font-weight: 500;
      }

      @media (hover: hover) {
        .sbus-tb-pill:hover:not(:disabled),
        .sbus-tb-select:hover {
          border-color: transparent;
          background-color: var(--_sbus-bg-hover);
        }
      }

      .sbus-tb-pill:is([aria-pressed='true'], [aria-expanded='true']) {
        border-color: transparent;
        background: var(--_sbus-bg-hover);
      }

      .sbus-tb-pill[aria-pressed='true'] {
        box-shadow: inset 0 -2px 0 var(--_sbus-accent);
      }

      .sbus-segmented {
        border: 0;
      }

      .sbus-seg-btn {
        min-block-size: 24px;
        font-weight: 500;
      }

      .sbus-seg-btn[aria-pressed='true'],
      .sbus-split-pill > button[aria-pressed='true'] {
        border-color: transparent;
        background: var(--_sbus-bg-hover);
        box-shadow: inset 0 -2px 0 var(--_sbus-accent);
        font-weight: 500;
      }

      .sbus-split-pill > button[aria-pressed='false'] {
        color: var(--_sbus-text-muted);
      }

      /* The answer that the settings beside it lead to: the largest figures of the window */
      .wss-results {
        display: flex;
        align-items: center;
        gap: 18px;
        margin-inline: 12px 4px;
      }

      .result {
        display: flex;
        flex-direction: column-reverse;
        white-space: nowrap;
      }

      .result-value {
        color: var(--_sbus-text-primary);
        font-size: 16px;
        font-weight: 600;
        line-height: 19px;
      }

      .result-value.good {
        color: var(--_sbus-success);
      }

      .result-name {
        color: var(--_sbus-text-muted);
        font-size: 11px;
        line-height: 14px;
      }

      /* --- Menus --- */
      .sbus-popover {
        padding: 14px;
        border-color: var(--_sbus-border-card);
        border-radius: var(--_sbus-radius-lg);
      }

      .sbus-popover-title {
        color: var(--_sbus-text-primary);
        font-size: 13px;
        font-weight: 600;
        letter-spacing: 0;
        text-transform: none;
      }

      .sbus-popover-row > label {
        color: var(--_sbus-text-secondary);
        font-size: 12px;
      }

      .menu {
        display: grid;
        margin: 0 -6px;
      }

      .menu + .menu {
        margin-top: 8px;
        padding-top: 8px;
        border-top: 1px solid var(--_sbus-border-subtle);
      }

      .menu-end {
        margin-top: 8px;
        padding-top: 12px;
        border-top: 1px solid var(--_sbus-border-subtle);
      }

      .menu button {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: 24px;
        min-block-size: 30px;
        padding: 6px 8px;
        border: 0;
        border-radius: var(--_sbus-radius-sm);
        background: transparent;
        color: var(--_sbus-text-primary);
        font-size: 12.5px;
        text-align: start;
        cursor: pointer;
      }

      .menu button small {
        color: var(--_sbus-text-muted);
        font-size: 12px;
      }

      @media (hover: hover) {
        .menu button:hover {
          background: var(--_sbus-bg-hover);
        }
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
        padding: 8px 10px;
        border-radius: var(--_sbus-radius-sm);
        background: var(--_sbus-accent-bg);
        color: var(--_sbus-text-primary);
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
        font-size: 12px;
        color: var(--_sbus-text-muted, #94a3b8);
      }

      /* The scene pill keeps its name and drops its "Scene" caption, so that the row still fits */
      @container topbar (max-width: 1499px) {
        .sbus-brand-name {
          display: none;
        }
        .wss-scene-pill {
          max-inline-size: 176px;
        }
        .wss-scene-pill .sbus-pill-k {
          display: none;
        }
        .wss-band-select {
          inline-size: 176px;
        }
      }

      @container topbar (max-width: 1419px) {
        .wss-scene-pill {
          max-inline-size: 106px;
        }
        .wss-band-select {
          inline-size: 172px;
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

      /* The figures come before the words of the buttons */
      @container topbar (max-width: 1379px) {
        .wss-library-label {
          display: none;
        }
        .wss-results {
          gap: 14px;
          margin-inline: 8px 0;
        }
      }

      @media (pointer: coarse) {
        .sbus-tb-pill,
        .sbus-tb-select,
        .sbus-split-pill,
        .sbus-segmented {
          block-size: 36px;
          min-block-size: 36px;
        }

        .sbus-seg-btn {
          min-block-size: 32px;
        }
      }

      /* A phone shows the settings in a row that scrolls sideways, and the result in full under it */
      @media (max-width: 720px) {
        :host {
          position: relative;
        }

        .sbus-topbar:not([data-wco-visible='true']) {
          block-size: calc(96px + env(safe-area-inset-top, 0px));
          padding-block-end: 48px;
        }

        /* Not a container, which would keep the results inside the row */
        .sbus-topbar-track {
          container-type: normal;
        }

        .sbus-topbar-zone,
        .sbus-topbar-zone:has(> .wss-band-select) {
          flex: 0 0 auto;
          min-inline-size: max-content;
        }

        .sbus-brand,
        .wss-scene-pill .sbus-pill-k,
        .wss-library-label {
          display: none;
        }

        .wss-scene-pill {
          max-inline-size: 110px;
        }

        .wss-band-select {
          flex-shrink: 0;
          inline-size: 150px;
        }

        .wss-results {
          position: absolute;
          inset: auto 0 0;
          justify-content: space-between;
          block-size: 48px;
          margin: 0;
          padding-inline: 14px;
          border-top: 1px solid var(--_sbus-border-subtle);
          background: var(--_sbus-bg-panel);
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
