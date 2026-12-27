// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** The line above the maps while a group is in solo or a filter is bypassed: the levels are those of a part. */

import { html, nothing, type TemplateResult } from 'lit';
import { listFilterStateTexts } from '../model/group-solo.js';
import type { ProjectScene } from '../model/project-types.js';

/** Nothing when every group plays with all its filters. */
export function renderFilterStateLine(scene: ProjectScene): TemplateResult | typeof nothing {
  const text = listFilterStateTexts(scene).join(' · ');
  if (text === '') return nothing;
  return html`
    <div class="filter-state" role="status" data-testid="filter-state-line" title=${text}>
      ${text}
    </div>
  `;
}
