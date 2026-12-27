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
import { inspectorHeaderStyles } from './inspectors/inspector-header.js';
import { surfaceInspectorStyles } from './inspectors/surface-inspector.js';
import { themeControls, themeTokens } from './theme.js';

/** Lit CSS stylesheet array for `<web-speaker-sim-app>` workspace and inspector layout. */
export const appShellStyles = [
  sbusTokensCss,
  sbusControlsCss,
  sbusPanelsCss,
  themeTokens,
  themeControls,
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

    /* --- Work areas: maps, then the objects and the properties of the selected one --- */
    .workspace {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 340px;
      flex: 1;
      min-height: 0;
      overflow: hidden;
    }

    @media (max-width: 980px) {
      .workspace {
        grid-template-columns: minmax(0, 1fr) 300px;
      }
    }

    .center-column {
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 8px;
      min-width: 0;
      min-height: 0;
      overflow: hidden;
    }

    .viewports {
      container: viewports / size;
      flex: 1;
      min-height: 0;
    }

    .viewports-grid {
      display: grid;
      gap: 8px;
      height: 100%;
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

    /* A venue is longer than it is high: where the maps have the height, one above the other shows it larger */
    @container viewports (max-aspect-ratio: 3 / 2) and (min-height: 480px) {
      .viewports-grid[data-layout='split'] {
        grid-template: repeat(2, minmax(0, 1fr)) / minmax(0, 1fr);
      }
    }

    .viewports-grid[data-layout='plan'],
    .viewports-grid[data-layout='section'] {
      grid-template-columns: 1fr;
    }

    .chart-drawer {
      height: 232px;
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
      padding: 10px 8px;
    }

    .inspector-pane {
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      padding: 14px 16px 24px;
    }

    /* With the room, the objects stand on the left and the properties keep the whole height on the right */
    @media (min-width: 1360px) {
      .workspace {
        grid-template-columns: 272px minmax(0, 1fr) 328px;
      }

      .right-dock {
        display: contents;
      }

      .scene-sidebar {
        grid-area: 1 / 1;
        max-height: none;
        border-right: 1px solid var(--_sbus-border-subtle);
        border-bottom: 0;
        background: var(--_sbus-bg-panel);
      }

      .center-column {
        grid-area: 1 / 2;
      }

      .inspector-pane {
        grid-area: 1 / 3;
        border-left: 1px solid var(--_sbus-border-subtle);
        background: var(--_sbus-bg-panel);
      }
    }

    /* On a phone the maps stay in view, and the rest scrolls under them */
    @media (max-width: 720px) {
      :host {
        --sbus-toast-right: 12px;
      }

      .workspace {
        display: block;
        overflow-y: auto;
      }

      /* One map under the other, each as wide as the phone; the page scrolls */
      .viewports {
        container-type: normal;
        flex: none;
      }

      .viewports-grid[data-layout] {
        grid-template: none / minmax(0, 1fr);
        grid-auto-rows: 240px;
      }

      .chart-drawer {
        height: 220px;
      }

      .right-dock {
        display: block;
        overflow: visible;
        border-top: 1px solid var(--_sbus-border-subtle);
        border-left: 0;
      }

      .scene-sidebar {
        max-height: none;
      }
    }

    /* --- Compact 2-Column Horizontal Inspector Field Rows & Schedule Table --- */
    .field-row {
      display: grid;
      grid-template-columns: 96px minmax(0, 1fr);
      align-items: center;
      gap: 8px;
      margin-bottom: 7px;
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
      font-size: 12px;
      color: var(--_sbus-text-secondary);
    }

    .cabinet-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 11px;
      color: var(--_sbus-text-secondary);
    }

    .cabinet-table th,
    .cabinet-table td {
      padding: 2px;
      text-align: right;
      border-bottom: 1px solid var(--_sbus-border-subtle);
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

    .mic-figures {
      display: grid;
      grid-template-columns: repeat(3, auto);
      justify-content: space-between;
      margin-bottom: 10px;
      color: var(--_sbus-text-muted);
      font-size: 12px;
    }

    .mic-figures strong {
      color: var(--_sbus-text-primary);
      font-size: 17px;
      font-weight: 600;
    }

    .list-note {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 4px;
      padding: 4px 0 0 8px;
      color: var(--_sbus-text-muted);
      font-size: 12px;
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
      font-size: 12px;
      line-height: 1.45;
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
  inspectorHeaderStyles,
];
