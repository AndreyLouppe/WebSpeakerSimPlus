// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Top of a property panel: the name of the object, what it is, and what can be done with all of it. */

import { css, html, nothing, type TemplateResult } from 'lit';

/** Styles of `renderInspectorHeader`. */
export const inspectorHeaderStyles = css`
  .insp-names {
    min-width: 0;
  }

  .insp-names .sbus-insp-title {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .insp-kind {
    color: var(--_sbus-text-muted);
    font-size: 12px;
  }

  .insp-delete {
    background: transparent;
    color: var(--_sbus-text-muted);
  }

  @media (hover: hover) {
    .sbus-btn.insp-delete:hover:not(:disabled) {
      background: var(--_sbus-danger-bg);
      color: var(--_sbus-danger-text);
    }
  }
`;

/** Without `onDelete`, the object can only be changed. */
export function renderInspectorHeader({
  name,
  kind,
  onDelete,
  canDelete = true,
}: {
  readonly name: string;
  readonly kind: string;
  readonly onDelete?: () => void;
  readonly canDelete?: boolean;
}): TemplateResult {
  return html`
    <div class="sbus-insp-header">
      <div class="insp-names">
        <span class="sbus-insp-title" title=${name}>${name}</span>
        <span class="insp-kind">${kind}</span>
      </div>
      ${
        onDelete
          ? html`<button
              type="button"
              class="sbus-btn sbus-btn-xs insp-delete"
              data-testid="btn-delete-entity"
              ?disabled=${!canDelete}
              @click=${onDelete}
            >
              Delete
            </button>`
          : nothing
      }
    </div>
  `;
}
