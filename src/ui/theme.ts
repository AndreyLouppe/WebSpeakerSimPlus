// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Look of the application over the shared `stagebus/ui` styles: `themeTokens` for the application itself,
 * from where the values reach every element inside it, and `themeControls` for each element with controls.
 * The rules behind it are in `DESIGN.md`.
 */

import { css } from 'lit';

/** Colours, fonts and corners. Bronze is kept for what is selected and for the one main action. */
export const themeTokens = css`
  :host {
    --sbus-bg-app: #0c0d10;
    --sbus-bg-panel: #15171b;
    --sbus-bg-header: #15171b;
    --sbus-bg-elevated: #22252c;
    --sbus-bg-hover: #2b2f38;
    --sbus-bg-card: #1a1d22;
    --sbus-bg-input: #0e1013;
    --sbus-border-subtle: #262a31;
    --sbus-border-card: #30353e;
    --sbus-border-strong: #3d434e;
    --sbus-control-border: #59616f;
    --sbus-text-primary: #f1f2f4;
    --sbus-text-secondary: #c3c8d1;
    --sbus-text-muted: #979eab;
    --sbus-placeholder: #858d9b;
    --sbus-accent: #d99a62;
    --sbus-accent-hover: #e6ad79;
    --sbus-accent-bright: #d99a62;
    --sbus-accent-bg: #2d2620;
    --sbus-text-on-accent: #17120d;
    --sbus-bevel-top: transparent;
    --sbus-bevel-bottom: transparent;
    --sbus-inset-shadow: transparent;
    --sbus-shadow: 0 12px 32px rgb(0 0 0 / 0.5);
    --sbus-font-sans: system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif;
    --sbus-radius-sm: 5px;
    --sbus-radius-md: 6px;
    --sbus-radius-lg: 10px;
  }
`;

/** Type of 11 to 15 px, quiet buttons, and headings that are read as words. */
export const themeControls = css`
  :host {
    font-family: var(--_sbus-font-sans);
    font-variant-numeric: tabular-nums;
  }

  ::selection {
    background: rgb(217 154 98 / 0.35);
  }

  .scene-sidebar,
  .inspector-pane {
    scrollbar-width: thin;
    scrollbar-color: var(--_sbus-border-strong) transparent;
  }

  select,
  input[type='text'],
  input[type='number'] {
    min-block-size: 28px;
    border-color: var(--_sbus-border-card);
    font-size: 12px;
  }

  input[type='number'],
  .sbus-mini-field input[type='number'] {
    font-family: inherit;
    font-size: 12.5px;
  }

  @media (hover: hover) {
    :is(select, input[type='text'], input[type='number']):hover:not(:disabled) {
      border-color: var(--_sbus-control-border);
    }
  }

  .sbus-btn {
    min-block-size: 28px;
    padding-inline: 11px;
    border-color: transparent;
    font-size: 12px;
  }

  @media (hover: hover) {
    .sbus-btn:hover:not(:disabled) {
      border-color: transparent;
    }
  }

  .sbus-btn-xs {
    min-block-size: 24px;
    padding: 1px 8px;
    font-size: 12px;
  }

  .sbus-btn-primary {
    background: var(--_sbus-accent);
    color: var(--_sbus-text-on-accent);
    font-weight: 600;
  }

  .sbus-btn:is([aria-pressed='true'], [data-active='true']) {
    border-color: transparent;
    background: var(--_sbus-bg-hover);
    box-shadow: inset 0 -2px 0 var(--_sbus-accent);
  }

  .sbus-btn-danger {
    border-color: transparent;
  }

  .sbus-badge {
    padding: 0;
    border: 0;
    background: none;
    font-family: inherit;
    font-size: 11px;
    text-transform: none;
  }

  /* --- Property panels --- */
  .sbus-insp-header {
    align-items: center;
    margin-bottom: 12px;
    padding-bottom: 0;
    border-bottom: 0;
  }

  .sbus-insp-header + .sbus-form-section {
    padding-top: 0;
    border-top: 0;
  }

  .sbus-insp-title {
    font-size: 15px;
    font-weight: 600;
    line-height: 1.3;
  }

  .sbus-insp-subtitle,
  .sbus-eq-tip {
    font-size: 12px;
    line-height: 1.45;
  }

  .sbus-form-section {
    margin-bottom: 14px;
    padding: 14px 0 0;
  }

  .sbus-form-section-title {
    margin-bottom: 8px;
    color: var(--_sbus-text-primary);
    font-size: 12.5px;
    font-weight: 600;
    letter-spacing: 0;
    text-transform: none;
  }

  .sbus-mini-field > span,
  .sbus-mini-field > label {
    overflow: hidden;
    color: var(--_sbus-text-muted);
    font-family: inherit;
    font-size: 11px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sbus-mini-field {
    gap: 3px;
  }

  .sbus-mini-field :is(input, select) {
    border-color: var(--_sbus-border-card);
    font-size: 12px;
  }

  .sbus-xyz-grid,
  .sbus-xy-grid {
    gap: 8px 6px;
  }

  .sbus-field-label {
    font-size: 12px;
  }

  .sbus-eq-card {
    padding: 8px;
    border: 0;
  }

  /* --- Lists of objects --- */
  .sbus-tree-section {
    margin-bottom: 18px;
  }

  .sbus-tree-header {
    min-block-size: 28px;
    padding: 0 0 2px 8px;
    color: var(--_sbus-text-primary);
    font-size: 12.5px;
    font-weight: 600;
    letter-spacing: 0;
    text-transform: none;
  }

  .sbus-tree-actions {
    flex-wrap: nowrap;
    gap: 0;
  }

  .sbus-tree-actions .sbus-btn {
    padding-inline: 7px;
    background: transparent;
    color: var(--_sbus-text-muted);
  }

  @media (hover: hover) {
    .sbus-tree-actions .sbus-btn:hover:not(:disabled) {
      background: var(--_sbus-bg-hover);
      color: var(--_sbus-text-primary);
    }
  }

  .sbus-tree-list {
    gap: 1px;
  }

  .sbus-tree-row {
    min-block-size: 30px;
    padding: 2px 4px 2px 8px;
    border: 0;
    border-radius: var(--_sbus-radius-md);
    background: transparent;
    font-size: 12.5px;
  }

  .sbus-tree-row-select {
    align-self: stretch;
    gap: 8px;
  }

  .sbus-tree-row-title {
    font-weight: 400;
  }

  .sbus-tree-row[data-selected='true'] {
    background: var(--_sbus-accent-bg);
    box-shadow: inset 0 0 0 1px rgb(217 154 98 / 0.55);
  }

  .sbus-tree-row[data-selected='true'] .sbus-tree-row-title {
    font-weight: 600;
  }

  /* What is on is the usual case and stays quiet; what is off or muted must be seen */
  .sbus-btn.sbus-tree-toggle-btn,
  .sbus-btn.sbus-tree-toggle-btn:is([aria-pressed='true'], [data-active='true']) {
    box-shadow: none;
    min-inline-size: 38px;
    padding-inline: 6px;
    border-color: transparent;
    background: transparent;
    color: var(--_sbus-text-muted);
  }

  .sbus-btn.sbus-tree-toggle-btn::before,
  .sbus-btn.sbus-tree-toggle-btn:is([aria-pressed='true'], [data-active='true'])::before {
    display: none;
  }

  .sbus-btn.sbus-tree-toggle-btn[aria-pressed='false'] {
    background: var(--_sbus-bg-elevated);
    color: var(--_sbus-text-primary);
    font-weight: 600;
  }

  .sbus-btn.sbus-tree-toggle-btn.sbus-btn-danger[aria-pressed='false'] {
    background: var(--_sbus-danger-bg);
    color: var(--_sbus-danger-text);
  }

  .sbus-tree-row:has(.sbus-tree-toggle-btn[aria-pressed='false']) .sbus-tree-row-title {
    color: var(--_sbus-text-muted);
  }

  @media (hover: hover) {
    .sbus-btn.sbus-tree-toggle-btn:hover:not(:disabled) {
      background: var(--_sbus-bg-hover);
      color: var(--_sbus-text-primary);
    }
  }

  /* --- Fingers --- */
  @media (pointer: coarse) {
    .sbus-btn,
    .sbus-btn-xs,
    .sbus-tree-header,
    select,
    input[type='text'],
    input[type='number'] {
      min-block-size: 36px;
    }
  }

  /* Smaller type makes a phone zoom into the field */
  @media (pointer: coarse) and (max-width: 1024px) {
    select,
    input[type='text'],
    input[type='number'],
    .sbus-mini-field input[type='number'],
    .sbus-mini-field :is(input, select) {
      font-size: 16px;
    }
  }
`;
