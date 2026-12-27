// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Application shell layout styles composing `stagebus/ui` design tokens, controls, and panels.
 */

import { sbusControlsCss, sbusPanelsCss, sbusTokensCss } from 'stagebus/ui';
import { css } from 'lit';
import { arrangeSectionStyles } from './inspectors/arrange-section.js';
import { autoAlignmentStyles } from './inspectors/auto-alignment-panel.js';
import { autoSplayStyles } from './inspectors/auto-splay-panel.js';
import { filterInspectorStyles } from './inspectors/global-filter-inspector.js';
import { layoutPictureStyles } from './inspectors/layout-picture-inspector.js';
import { lineArrayStyles } from './inspectors/line-array-inspector.js';
import { surfaceInspectorStyles } from './inspectors/surface-inspector.js';

/** Lit CSS stylesheet array for `<web-speaker-sim-app>` workspace and inspector layout. */
export const appShellStyles = [
  sbusTokensCss,
  sbusControlsCss,
  sbusPanelsCss,
  css`
    :host {
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100vh;
      height: 100dvh;
      overflow: hidden;
      background: var(--_sbus-bg-app);
      color: var(--_sbus-text-primary);
      font-family: var(--_sbus-font-sans);
      font-size: 12px;
      box-sizing: border-box;
      --sbus-toast-right: 356px;
    }

    *,
    *::before,
    *::after {
      box-sizing: border-box;
    }

    /* --- Main Workspace Split --- */
    .workspace {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 340px;
      flex: 1;
      min-height: 0;
      overflow: hidden;
    }

    @media (max-width: 980px) {
      .workspace {
        grid-template-columns: minmax(0, 1fr) 290px;
      }
    }

    .center-column {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 6px;
      min-width: 0;
      min-height: 0;
      overflow: hidden;
    }

    .viewports-grid {
      display: grid;
      gap: 6px;
      flex: 1;
      min-height: 0;
    }

    .sim-error {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 5px 10px;
      font-size: 12px;
      color: var(--_sbus-danger-text);
      background: var(--_sbus-danger-bg);
      border: 1px solid var(--_sbus-danger-border);
      border-radius: 5px;
    }

    .viewports-grid[data-layout='split'] {
      grid-template-columns: 1fr 1fr;
    }

    .viewports-grid[data-layout='plan'],
    .viewports-grid[data-layout='section'] {
      grid-template-columns: 1fr;
    }

    .chart-drawer {
      height: 225px;
      min-height: 170px;
      flex-shrink: 0;
    }

    /* --- Right Dock (Scene Tree + Inspector) --- */
    .right-dock {
      display: flex;
      flex-direction: column;
      background: var(--_sbus-bg-panel);
      border-left: 1px solid var(--_sbus-border-subtle);
      min-height: 0;
      overflow: hidden;
    }

    .scene-sidebar {
      flex: 0 0 42%;
      min-height: 180px;
      max-height: 46%;
      overflow-y: auto;
      border-bottom: 1px solid var(--_sbus-border-subtle);
      padding: 6px 8px;
    }

    .inspector-pane {
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      padding: 8px 10px 16px;
    }

    /* --- Compact 2-Column Horizontal Inspector Field Rows & Schedule Table --- */
    .field-row {
      display: grid;
      grid-template-columns: 96px minmax(0, 1fr);
      align-items: center;
      gap: 6px;
      margin-bottom: 5px;
    }

    .field-row:last-child {
      margin-bottom: 0;
    }

    .field-row input,
    .field-row select {
      min-width: 0;
      width: 100%;
    }

    [data-testid='section-plane'] input:disabled {
      opacity: 0.6;
    }

    .field-label {
      font-size: 11px;
      color: var(--_sbus-text-secondary);
    }

    .cabinet-table {
      width: 100%;
      border-collapse: collapse;
      font-family: var(--_sbus-font-mono);
      font-size: 10px;
      color: var(--_sbus-text-secondary);
    }

    .cabinet-table th,
    .cabinet-table td {
      padding: 2px;
      text-align: right;
      border-bottom: 1px solid #131c2e;
    }

    .cabinet-table :is(th, td):nth-child(5),
    .cabinet-table :is(th, td):nth-child(7) {
      text-align: center;
    }

    .cabinet-table th {
      color: var(--_sbus-text-muted);
      font-weight: 600;
      vertical-align: top;
    }

    .cabinet-table th small {
      display: block;
      font-size: inherit;
      font-weight: 400;
    }

    /* --- Inspector Fields That Follow Another One & Readouts That Turn Amber or Red --- */
    .sbus-mini-field input[data-derived='true'] {
      color: var(--_sbus-text-muted);
    }

    .readout-row {
      display: flex;
      align-items: flex-start;
      gap: 6px;
      margin: 6px 0 4px;
    }

    .readout {
      flex: 1;
      min-width: 0;
      font-size: 10.5px;
      line-height: 1.35;
      color: var(--_sbus-text-secondary);
    }

    .readout-red[data-state='warning'] {
      color: var(--_sbus-danger-text);
    }

    .readout-amber[data-state='warning'] {
      color: var(--_sbus-warning);
    }

    .readout-actions {
      display: flex;
      flex-direction: column;
      gap: 3px;
    }
  `,
  arrangeSectionStyles,
  autoAlignmentStyles,
  autoSplayStyles,
  filterInspectorStyles,
  layoutPictureStyles,
  lineArrayStyles,
  surfaceInspectorStyles,
];
