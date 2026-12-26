// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** The end of the Arrange section: put boxes on top of, below or beside others, or on the ground. */

import { css, html, nothing, type TemplateResult } from 'lit';
import { listTargets, nearestTarget, type BoxPlacement } from '../../model/box-placement.js';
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
  ['place-on-top', 'on-top', 'On top', 'Put on top of the pile, centered'],
  ['place-below', 'below', 'Below', 'Put below the pile, centered, when there is enough room'],
  ['place-left', 'left', 'Left', 'Put against its left side, seen from behind'],
  ['place-right', 'right', 'Right', 'Put against its right side, seen from behind'],
];

const valueOf = ({ kind, id }: SceneObjectRef): string => `${kind}:${id}`;

function isBox({ kind }: SceneObjectRef): boolean {
  return kind === 'point-source' || kind === 'sub-array' || kind === 'line-array';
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
  const candidates = listTargets(scene, selectedObjects);
  const find = (wanted: string): SceneObjectRef | undefined =>
    candidates.find(({ ref }) => valueOf(ref) === wanted)?.ref;
  // A fresh copy goes next to what it was copied from, not to a front fill that stands nearer
  const origin = store.copyOrigins
    .map(valueOf)
    .filter((value) => find(value))
    .at(-1);
  const wanted = chosen?.selection === selection ? chosen.value : origin;
  const target = (wanted && find(wanted)) || nearestTarget(scene, selectedObjects);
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
                  ({ ref, name }) =>
                    html`<option value=${valueOf(ref)} .selected=${valueOf(ref) === value}>
                      ${name}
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
