// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Where the section lies: its fields in the venue inspector, and the button in those of the objects. */

import { numVal } from 'stagebus/ui';
import { html, nothing, type TemplateResult } from 'lit';
import type { SceneObjectRef } from '../../model/group-edit.js';
import { readLineArrays } from '../../model/line-arrays.js';
import type { ProjectStore } from '../../model/project-store.js';
import type { ProjectScene, SectionAttachment } from '../../model/project-types.js';
import {
  isSameAttachment,
  resolveSectionPlane,
  toSectionAttachment,
} from '../../model/section-plane.js';

interface Target {
  readonly ref: SectionAttachment;
  readonly name: string;
}

const FREE = 'free';

/** What the section can go through, by kind. A stage is listed only while the section follows it. */
function listTargets(
  scene: ProjectScene,
  current: SectionAttachment | null,
): { readonly label: string; readonly targets: readonly Target[] }[] {
  const of = (
    kind: SectionAttachment['kind'],
    items: readonly { readonly id: string; readonly name: string }[],
  ): Target[] => items.map(({ id, name }) => ({ ref: { kind, id }, name: name || id }));
  const zones = scene.surfaces.filter(
    ({ role, id }) => role === 'audience' || isSameAttachment(current, { kind: 'zone', id }),
  );
  return [
    { label: 'Point sources', targets: of('source', scene.pointSources) },
    { label: 'Sub arrays', targets: of('array', scene.subArrays) },
    { label: 'Line arrays', targets: of('line-array', readLineArrays(scene)) },
    { label: 'Microphones', targets: of('mic', scene.virtualMics) },
    { label: 'Audience zones', targets: of('zone', zones) },
  ].filter(({ targets }) => targets.length > 0);
}

/** `Section` of the venue inspector: what the section goes through, or its point and its angle. */
export function renderSectionPlaneRows(store: ProjectStore): TemplateResult {
  const { scene } = store;
  const { xM, yM, angleDeg, attachedTo } = resolveSectionPlane(scene);
  const groups = listTargets(scene, attachedTo);

  const choose = (list: HTMLSelectElement): void => {
    const all = groups.flatMap(({ targets }) => targets);
    // The first entry is the free position
    store.attachSection(all[list.selectedIndex - 1]?.ref ?? null);
    // A list that keeps the focus keeps the shortcuts too; the next arrow, though, is for the list
    if (list.dataset.pointer) list.blur();
    delete list.dataset.pointer;
  };
  const field = (
    testId: string,
    label: string,
    title: string,
    value: number,
    step: number,
    onInput: (value: number) => void,
  ): TemplateResult => html`
    <label
      class="sbus-mini-field"
      title=${title}
      data-testid=${testId === 'section-y' ? 'env-slice-y' : nothing}
    >
      <span>${label}</span>
      <input
        type="number"
        name=${testId}
        step=${step}
        data-testid=${testId}
        ?disabled=${attachedTo !== null}
        .value=${String(value)}
        @input=${(ev: Event) => onInput(numVal(ev, value))}
      />
    </label>
  `;

  return html`
    <div class="sbus-form-section" data-testid="section-plane">
      <div class="sbus-form-section-title">Section</div>
      <div class="field-row">
        <label class="field-label" for="section-through">Through</label>
        <select
          id="section-through"
          name="section-through"
          data-testid="section-through"
          @pointerdown=${(ev: Event) => {
            (ev.currentTarget as HTMLSelectElement).dataset.pointer = 'yes';
          }}
          @keydown=${(ev: Event) => {
            delete (ev.currentTarget as HTMLSelectElement).dataset.pointer;
          }}
          @change=${(ev: Event) => choose(ev.target as HTMLSelectElement)}
        >
          <option value=${FREE} .selected=${attachedTo === null}>Free position</option>
          ${groups.map(
            ({ label, targets }) => html`
              <optgroup label=${label}>
                ${targets.map(
                  ({ ref, name }) => html`
                    <option
                      value=${`${ref.kind}:${ref.id}`}
                      .selected=${isSameAttachment(attachedTo, ref)}
                    >
                      ${name}
                    </option>
                  `,
                )}
              </optgroup>
            `,
          )}
        </select>
      </div>
      <div class="sbus-xyz-grid" style="margin-top:6px">
        ${field(
          'section-x',
          'Point X (m)',
          'The section goes through this point and turns around it',
          Number(xM.toFixed(2)),
          0.5,
          (throughXM) => store.setSectionPlane({ throughXM }, 'env-slice'),
        )}
        ${field(
          'section-y',
          'Point Y (m)',
          'The section goes through this point and turns around it',
          Number(yM.toFixed(2)),
          0.5,
          (sliceYM) => store.setSectionPlane({ sliceYM }, 'env-slice'),
        )}
        ${field(
          'section-angle',
          'Angle (°)',
          'Seen from above: 0° towards the audience, positive towards stage left, like the azimuth of a source',
          Number(angleDeg.toFixed(2)),
          1,
          (angle) => store.setSectionPlane({ angleDeg: angle }, 'env-slice'),
        )}
      </div>
      ${
        attachedTo
          ? html`<div class="sbus-insp-subtitle" data-testid="section-hint">
              Follows ${attachedTo.name}
            </div>`
          : nothing
      }
    </div>
  `;
}

/** Lets the section follow the object of the inspector. */
export function renderSectionButton(store: ProjectStore, object: SceneObjectRef): TemplateResult {
  const ref = toSectionAttachment(object);
  const isThrough = isSameAttachment(resolveSectionPlane(store.scene).attachedTo, ref);
  const isAimed = object.kind !== 'virtual-mic' && object.kind !== 'surface';
  return html`
    <button
      type="button"
      class="sbus-btn sbus-btn-xs"
      style="margin-bottom:6px"
      data-testid="btn-section-through"
      title=${
        isAimed
          ? 'The section goes through it along its aim, and follows it when it moves or turns'
          : 'The section goes through it at 0°, and follows it when it moves'
      }
      ?disabled=${isThrough}
      @click=${() => store.attachSection(ref)}
    >
      ${isThrough ? 'Section passes through it' : 'Section through it'}
    </button>
  `;
}
