// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Inspector shown while several objects are selected. */

import { html, type TemplateResult } from 'lit';
import { copyObjects } from '../../model/group-edit.js';
import { readLineArrays } from '../../model/line-arrays.js';
import type { ProjectStore } from '../../model/project-store.js';
import { deleteSelection } from '../arrange-actions.js';
import { renderArrangeSection, type ArrangeUiState } from './arrange-section.js';

/** Renders the number of selected objects, their names, and what can be done with all of them. */
export function renderGroupInspector(store: ProjectStore, arrange: ArrangeUiState): TemplateResult {
  const selected = copyObjects(store.scene, store.selectedObjects);
  const names = [
    ...selected.pointSources,
    ...selected.subArrays,
    ...readLineArrays(selected),
    ...selected.surfaces,
    ...selected.virtualMics,
  ].map((o) => o.name);

  return html`
    <div data-testid="inspector-group">
      <div class="sbus-insp-header">
        <span class="sbus-insp-title">${names.length} objects</span>
        <button
          class="sbus-btn sbus-btn-xs sbus-btn-danger"
          data-testid="btn-delete-entity"
          @click=${() => deleteSelection(store)}
        >
          Delete
        </button>
      </div>
      <div class="sbus-insp-subtitle group-names">${names.join(', ')}</div>
      ${renderArrangeSection(store, arrange, true)}
    </div>
  `;
}
