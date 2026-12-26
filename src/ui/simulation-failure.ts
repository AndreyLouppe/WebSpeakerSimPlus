// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** The line above the maps while there is no result for the project: an empty map is not silence. */

import { html, nothing, type TemplateResult } from 'lit';
import type { SimulationSnapshot } from '../physics/sim-controller.js';
import type { SolverFailure } from '../physics/solver-pool.js';

const FAILURE_TEXTS: Record<SolverFailure, string> = {
  failed: 'The maps could not be calculated. An empty map does not mean silence.',
  'no-answer': 'No answer from the calculation for 10 seconds. An empty map does not mean silence.',
};

/** Nothing as long as the calculation answers. */
export function renderSimulationFailure(
  { failure, isRetrying = false }: Partial<SimulationSnapshot>,
  onRetry: () => void,
): TemplateResult | typeof nothing {
  if (!failure) return nothing;
  return html`
    <div class="sim-error" role="alert" data-testid="sim-error-banner">
      <span>${FAILURE_TEXTS[failure]}</span>
      <button
        type="button"
        class="sbus-btn"
        data-testid="sim-retry-btn"
        ?disabled=${isRetrying}
        @click=${onRetry}
      >
        ${isRetrying ? 'Starting again…' : 'Retry'}
      </button>
    </div>
  `;
}
