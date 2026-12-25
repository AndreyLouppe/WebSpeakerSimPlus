// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Venue preset selector & `.wss-project.json` direct file Save / Open / Snapshot popover
 * (`#wss-scene-popover`) rendered inside `<wss-topbar>` so `popovertarget` stays in the same Shadow Root.
 */

import {
  closePopoverById,
  syncAnchoredPopoverToggle,
  type PopoverParentRootLike,
} from 'stagebus/ui';
import { html, nothing, type TemplateResult } from 'lit';
import { DEMO_VENUE_PRESETS } from '../../library/demo-presets.js';

/** Props passed to `renderScenePopover` for venue preset and project file actions. */
export interface ScenePopoverProps {
  readonly activePresetId: string;
  readonly activeFileName?: string;
  readonly hasUnsavedFileChanges?: boolean;
  readonly popoverRoot?: PopoverParentRootLike;
  readonly onSelectPreset: (presetId: string) => void;
  readonly onOpenProjectsModal: () => void;
  readonly onOpenReport: () => void;
  readonly onSaveSnapshot?: () => void;
  readonly onSaveProjectFile?: () => void;
  readonly onTriggerImportProjectJson: () => void;
  readonly onExportProjectJson: () => void;
}

/** Renders the anchored venue preset and `.wss-project.json` file menu popover. */
export function renderScenePopover(props: ScenePopoverProps): TemplateResult {
  const {
    activePresetId,
    activeFileName,
    hasUnsavedFileChanges,
    popoverRoot,
    onSelectPreset,
    onOpenProjectsModal,
    onOpenReport,
    onSaveSnapshot,
    onSaveProjectFile,
    onTriggerImportProjectJson,
    onExportProjectJson,
  } = props;

  return html`
    <div
      id="wss-scene-popover"
      popover="auto"
      class="sbus-popover"
      data-doc-region="scene-popover"
      @toggle=${(ev: Event) => {
        if (popoverRoot) syncAnchoredPopoverToggle(ev, popoverRoot);
      }}
    >
      <div class="sbus-popover-title">Venue Scene &amp; Project File</div>
      <div class="sbus-popover-grid">
        <div class="sbus-popover-row">
          <label for="preset-select">Load Demo Venue Preset</label>
          <select
            id="preset-select"
            name="venue-preset"
            data-testid="preset-select"
            .value=${activePresetId}
            @change=${(ev: Event) => {
              onSelectPreset((ev.target as HTMLSelectElement).value);
              closePopoverById(popoverRoot, 'wss-scene-popover');
            }}
          >
            ${DEMO_VENUE_PRESETS.map(
              (p) =>
                html`<option value=${p.id} ?selected=${p.id === activePresetId}>${p.name}</option>`,
            )}
          </select>
        </div>

        ${
          activeFileName
            ? html`
                <div class="wss-sim-time">
                  File: <strong>${activeFileName}</strong>${
                    hasUnsavedFileChanges ? ' (unsaved edits)' : ' (saved)'
                  }
                </div>
              `
            : nothing
        }

        <div class="sbus-popover-actions">
          <button
            type="button"
            class="sbus-tb-pill ${activeFileName && hasUnsavedFileChanges ? 'sbus-tb-primary' : ''}"
            data-testid="btn-save-project-file"
            title="Save directly to .wss-project.json file (Cmd/Ctrl+S)"
            @click=${() => {
              closePopoverById(popoverRoot, 'wss-scene-popover');
              if (onSaveProjectFile) {
                onSaveProjectFile();
              } else {
                onExportProjectJson();
              }
            }}
          >
            Save .json
          </button>
          <button
            type="button"
            class="sbus-tb-pill"
            data-testid="btn-import-project"
            title="Open or import a .wss-project.json bundle"
            @click=${() => {
              closePopoverById(popoverRoot, 'wss-scene-popover');
              onTriggerImportProjectJson();
            }}
          >
            Open .json
          </button>
          <button
            type="button"
            class="sbus-tb-pill"
            data-testid="btn-export-project"
            title="Save a copy / export .wss-project.json bundle"
            @click=${() => {
              closePopoverById(popoverRoot, 'wss-scene-popover');
              onExportProjectJson();
            }}
          >
            ${activeFileName ? 'Save As…' : 'Export .json'}
          </button>
          <button
            type="button"
            class="sbus-tb-pill"
            data-testid="btn-projects"
            @click=${() => {
              closePopoverById(popoverRoot, 'wss-scene-popover');
              onOpenProjectsModal();
            }}
          >
            Saved Projects
          </button>
          <button
            type="button"
            class="sbus-tb-pill"
            data-testid="btn-save-snapshot"
            @click=${() => {
              closePopoverById(popoverRoot, 'wss-scene-popover');
              onSaveSnapshot?.();
            }}
          >
            Save Snapshot
          </button>
          <button
            type="button"
            class="sbus-tb-pill"
            data-testid="btn-open-report"
            title="Print or save the project as a document"
            @click=${() => {
              closePopoverById(popoverRoot, 'wss-scene-popover');
              onOpenReport();
            }}
          >
            Report…
          </button>
        </div>
      </div>
    </div>
  `;
}
