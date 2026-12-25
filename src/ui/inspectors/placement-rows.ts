// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** The end of the Arrange section: put boxes on top of, below or beside others, or on the ground. */

import { css, html, nothing, type TemplateResult } from 'lit';
import { nearestTarget, type BoxPlacement } from '../../model/box-placement.js';
import type { SceneObjectRef } from '../../model/group-edit.js';
import type { ProjectStore } from '../../model/project-store.js';
import { placeAction, type ArrangeAction } from '../arrange-actions.js';

/** A target, and the selection it was chosen for: another selection starts with its nearest object. */
export interface PlacementTarget {
  readonly value: string;
  readonly selection: string;
}

/** Styles of the rows, inside those of the section. */
export const placementStyles = css`
  .placement-target {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 6px;
    margin-top: 8px;
  }
`;

type ActionButton = (
  testId: string,
  action: ArrangeAction,
  text: string,
  title: string,
  onDone?: () => void,
) => TemplateResult;

/** Test ID, placement, text and title of each button that needs a target. */
const BUTTONS: readonly (readonly [string, BoxPlacement, string, string])[] = [
  ['place-on-top', 'on-top', 'On top', 'Put on top, centered'],
  ['place-below', 'below', 'Below', 'Put below, centered, when there is enough room'],
  ['place-left', 'left', 'Left', 'Put against its left side, seen from behind'],
  ['place-right', 'right', 'Right', 'Put against its right side, seen from behind'],
];

const valueOf = ({ kind, id }: SceneObjectRef): string => `${kind}:${id}`;

function isBox({ kind }: SceneObjectRef): boolean {
  return kind === 'point-source' || kind === 'sub-array';
}

/** Nothing without a selected source or array: zones and microphones only follow boxes. */
export function renderPlacementRows(
  store: ProjectStore,
  chosen: PlacementTarget | null,
  actionButton: ActionButton,
  onTarget: (target: PlacementTarget) => void,
): TemplateResult | typeof nothing {
  const { scene, selectedObjects } = store;
  if (!selectedObjects.some(isBox)) return nothing;

  const selection = selectedObjects.map(valueOf).join();
  const isSelected = new Set(selectedObjects.map(valueOf));
  const candidates = [
    ...scene.pointSources.map(({ id, name }) => ({ kind: 'point-source' as const, id, name })),
    ...scene.subArrays.map(({ id, name }) => ({ kind: 'sub-array' as const, id, name })),
  ].filter((candidate) => !isSelected.has(valueOf(candidate)));
  const target =
    candidates.find(
      (candidate) => chosen?.selection === selection && valueOf(candidate) === chosen.value,
    ) ?? nearestTarget(scene, selectedObjects);
  const value = target ? valueOf(target) : '';
  // Kept once used: the nearest object can change with the place of the boxes
  const keepTarget = (): void => onTarget({ value, selection });

  return html`
    ${
      target
        ? html`
            <label class="placement-target sbus-mini-field">
              <span>Next to</span>
              <select
                name="arrange-place-target"
                data-testid="place-target"
                @change=${(ev: Event) =>
                  onTarget({ value: (ev.target as HTMLSelectElement).value, selection })}
              >
                ${candidates.map(
                  (candidate) =>
                    html`<option
                      value=${valueOf(candidate)}
                      .selected=${valueOf(candidate) === value}
                    >
                      ${candidate.name}
                    </option>`,
                )}
              </select>
            </label>
          `
        : nothing
    }
    <div class="arrange-buttons">
      ${
        target
          ? BUTTONS.map(([testId, placement, text, title]) =>
              actionButton(testId, placeAction(store, placement, target), text, title, keepTarget),
            )
          : nothing
      }
      ${actionButton(
        'place-ground',
        placeAction(store, 'ground', null),
        'On ground',
        'Put the lowest underside on the ground, Z = 0',
      )}
    </div>
  `;
}
