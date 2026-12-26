// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * The Arrange section of the inspectors: move, turn, copy and flip the selected objects, and select
 * several of them without a keyboard.
 */

import { css, html, type TemplateResult } from 'lit';
import { copyObjects } from '../../model/group-edit.js';
import { readLineArrays } from '../../model/line-arrays.js';
import type { ProjectStore } from '../../model/project-store.js';
import { placementStyles, renderPlacementRows, type PlacementTarget } from './placement-rows.js';
import {
  duplicateSelection,
  FLIP_ACTION,
  moveAction,
  readStep,
  rotateAction,
  OTHER_SIDE_ACTION,
  runAction,
  SPREAD_ACTION,
  wouldChange,
  type ArrangeAction,
  type ArrangeSteps,
  type MoveAxis,
} from '../arrange-actions.js';

/** Kept by the application: the section goes away with each inspector (L06). */
export interface ArrangeUiState {
  readonly steps: ArrangeSteps;
  /** Whether the user has opened the section for a single object. */
  readonly isOpen: boolean;
  /** The object that boxes go next to, once the user has chosen or used one. */
  readonly target: PlacementTarget | null;
  readonly onChange: (patch: Partial<Omit<ArrangeUiState, 'onChange'>>) => void;
}

/** Styles of the section and of the list of names, for the application shell. */
export const arrangeSectionStyles = css`
  .arrange-section > summary {
    display: list-item;
    cursor: pointer;
  }

  .arrange-row {
    display: grid;
    grid-template-columns: 40px 34px minmax(0, 1fr) 34px 20px;
    align-items: center;
    gap: 6px;
    margin-bottom: 4px;
    font-size: 11px;
    color: var(--_sbus-text-secondary);
  }

  .arrange-buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 6px;
  }

  .group-names {
    overflow-wrap: anywhere;
  }

  ${placementStyles}
`;

interface MoveRow {
  readonly axis: MoveAxis;
  readonly stepId: string;
  /** Test ID and title of each button. */
  readonly minus: readonly [string, string];
  readonly plus: readonly [string, string];
}

const MOVE_ROWS: readonly MoveRow[] = [
  {
    axis: 'x',
    stepId: 'step-x',
    minus: ['move-x-minus', 'Move toward the stage (←)'],
    plus: ['move-x-plus', 'Move toward the audience (→)'],
  },
  {
    axis: 'y',
    stepId: 'step-y',
    minus: ['move-y-minus', 'Move to stage right (↓)'],
    plus: ['move-y-plus', 'Move to stage left (↑)'],
  },
  {
    axis: 'z',
    stepId: 'step-z',
    minus: ['move-z-minus', 'Move down (Page Down)'],
    plus: ['move-z-plus', 'Move up (Page Up)'],
  },
];

/** `forGroup`: several objects are selected, and the section is open at first. */
export function renderArrangeSection(
  store: ProjectStore,
  { steps, isOpen, target, onChange }: ArrangeUiState,
  forGroup = false,
): TemplateResult {
  const selected = copyObjects(store.scene, store.selectedObjects);
  const hasPair = [...selected.pointSources, ...readLineArrays(selected)].some(
    ({ mirrorLeftRight }) => mirrorLeftRight,
  );

  const actionButton = (
    testId: string,
    action: ArrangeAction,
    text: string,
    title: string,
    onDone?: () => void,
  ) => html`
    <button
      class="sbus-btn sbus-btn-xs"
      data-testid=${testId}
      title=${title}
      aria-label=${title}
      ?disabled=${!wouldChange(store, action)}
      @click=${() => {
        runAction(store, action);
        onDone?.();
      }}
    >
      ${text}
    </button>
  `;

  const stepInput = (testId: string, kind: keyof ArrangeSteps, label: string) => {
    const format = (step: number) => (kind === 'angle' ? String(step) : step.toFixed(2));
    return html`<input
      type="number"
      name="arrange-step-${kind}"
      aria-label=${label}
      data-testid=${testId}
      min=${kind === 'angle' ? 0.1 : 0.01}
      max=${kind === 'angle' ? 180 : 100}
      step="any"
      .value=${format(steps[kind])}
      @change=${(ev: Event) => {
        const input = ev.target as HTMLInputElement;
        const step = readStep(kind, input.value) ?? steps[kind];
        // Written here too: Lit leaves the text alone when the step stays the same
        input.value = format(step);
        onChange({ steps: { ...steps, [kind]: step } });
      }}
    />`;
  };

  return html`
    <details
      class="sbus-form-section arrange-section"
      data-testid="arrange-section"
      ?open=${forGroup || isOpen || store.selectSeveral}
      @toggle=${(ev: Event) => {
        if (!forGroup) onChange({ isOpen: (ev.target as HTMLDetailsElement).open });
      }}
    >
      <summary class="sbus-form-section-title">Arrange</summary>
      ${MOVE_ROWS.map(
        ({ axis, stepId, minus, plus }) => html`
          <div class="arrange-row sbus-mini-field">
            <span>${axis.toUpperCase()}</span>
            ${actionButton(minus[0], moveAction(steps, axis, -1), '−', minus[1])}
            ${stepInput(stepId, axis, `Step along ${axis.toUpperCase()} in metres`)}
            ${actionButton(plus[0], moveAction(steps, axis, 1), '+', plus[1])}
            <span>m</span>
          </div>
        `,
      )}
      <div class="arrange-row sbus-mini-field">
        <span>Turn</span>
        ${actionButton('rotate-left', rotateAction(steps, 1), '↺', 'Turn counter-clockwise (R)')}
        ${stepInput('step-angle', 'angle', 'Turn step in degrees')}
        ${actionButton('rotate-right', rotateAction(steps, -1), '↻', 'Turn clockwise (Shift+R)')}
        <span>°</span>
      </div>
      <div class="arrange-buttons">
        <button
          class="sbus-btn sbus-btn-xs"
          data-testid="btn-duplicate"
          title="Put a copy 1 m further along X (Ctrl+D)"
          @click=${() => duplicateSelection(store)}
        >
          Duplicate
        </button>
        <button
          class="sbus-btn sbus-btn-xs"
          data-testid="btn-copy"
          title="Copy (Ctrl+C)"
          @click=${() => store.copySelection()}
        >
          Copy
        </button>
        <button
          class="sbus-btn sbus-btn-xs"
          data-testid="btn-paste"
          title="Paste the copied objects, 1 m further each time (Ctrl+V)"
          ?disabled=${!store.canPaste}
          @click=${() => store.pasteCopies()}
        >
          Paste
        </button>
        ${actionButton('btn-flip', FLIP_ACTION, 'Flip', 'Flip: left and right change sides')}
        ${actionButton(
          'btn-spread',
          SPREAD_ACTION,
          'Spread evenly',
          'Spread evenly: equal distances between the first and the last of three objects or piles',
        )}
        ${actionButton(
          'btn-other-side',
          OTHER_SIDE_ACTION,
          'Copy to other side',
          'Copy to other side: a mirror image across the center line, Y = 0',
        )}
        <button
          class="sbus-btn sbus-btn-xs"
          data-testid="btn-select-several"
          title="Each click or tap adds an object to the selection or takes it away, as with Ctrl"
          aria-pressed=${String(store.selectSeveral)}
          @click=${() => store.setSelectSeveral(!store.selectSeveral)}
        >
          Select several
        </button>
      </div>
      ${renderPlacementRows(store, target, actionButton, (next) => onChange({ target: next }))}
      ${
        hasPair
          ? html`<div class="sbus-insp-subtitle" data-testid="arrange-pair-note">
              L/R pair: the twin stays the mirror image. A move along Y widens or narrows the pair,
              a turn toes it in or out.
            </div>`
          : ''
      }
    </details>
  `;
}
