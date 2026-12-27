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
      <div class="sbus-popover-title">Project</div>
      <div class="sbus-popover-grid">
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

        <div class="menu">
          <button
            type="button"
            data-testid="btn-save-project-file"
            title="Save directly to .wss-project.json file (Cmd/Ctrl+S)"
            @click=${() => {
              closePopoverById(popoverRoot, 'wss-scene-popover');
              (onSaveProjectFile ?? onExportProjectJson)();
            }}
          >
            Save file <small>Ctrl+S</small>
          </button>
          <button
            type="button"
            data-testid="btn-export-project"
            title="Save a copy / export .wss-project.json bundle"
            @click=${() => {
              closePopoverById(popoverRoot, 'wss-scene-popover');
              onExportProjectJson();
            }}
          >
            Save a copy…
          </button>
          <button
            type="button"
            data-testid="btn-import-project"
            title="Open or import a .wss-project.json bundle"
            @click=${() => {
              closePopoverById(popoverRoot, 'wss-scene-popover');
              onTriggerImportProjectJson();
            }}
          >
            Open file…
          </button>
        </div>
        <div class="menu">
          <button
            type="button"
            data-testid="btn-save-snapshot"
            title="Save the project as it is now in this browser"
            @click=${() => {
              closePopoverById(popoverRoot, 'wss-scene-popover');
              onSaveSnapshot?.();
            }}
          >
            Save in this browser
          </button>
          <button
            type="button"
            data-testid="btn-projects"
            title="List, load and delete the projects saved in this browser"
            @click=${() => {
              closePopoverById(popoverRoot, 'wss-scene-popover');
              onOpenProjectsModal();
            }}
          >
            Saved in this browser…
          </button>
        </div>
        <div class="menu">
          <button
            type="button"
            data-testid="btn-open-report"
            title="Print or save the project as a document"
            @click=${() => {
              closePopoverById(popoverRoot, 'wss-scene-popover');
              onOpenReport();
            }}
          >
            Report… <small>print or PDF</small>
          </button>
        </div>

        <div class="sbus-popover-row menu-end">
          <label for="preset-select">Start from an example</label>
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
      </div>
    </div>
  `;
}
