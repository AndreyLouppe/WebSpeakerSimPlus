// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Line in the properties of a placed loudspeaker that names what of it is a guess. */

import { html, nothing, type TemplateResult } from 'lit';
import { describeEstimates, listDataSources } from '../../library/data-sources.js';
import type { SpeakerDefinition } from '../../library/speaker-schema.js';

/** `Estimated: loudest level`, with the advice as a tooltip; nothing when all is known. */
export function renderEstimates(
  speaker: SpeakerDefinition | undefined,
): TemplateResult | typeof nothing {
  const estimates = speaker && describeEstimates(speaker);
  if (!estimates) return nothing;
  const advice = listDataSources(speaker).flatMap((line) => line.advice ?? []);
  return html`<div
    data-testid="speaker-estimates"
    title=${advice.join(' ')}
    style="margin:2px 0 6px;color:#fbbf24"
  >
    ${estimates}
  </div>`;
}
