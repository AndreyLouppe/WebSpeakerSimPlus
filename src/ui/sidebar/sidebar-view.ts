// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Scene hierarchy sidebar rendering the sets of sources and areas, Point Sources, Subwoofer Arrays, Line Arrays,
 * DSP Groups,
 * Audience/Stage Surfaces, Virtual Microphones, Layout Pictures, and Venue Environment.
 */

import { renderEntityTreeSection } from 'stagebus/ui';
import { html, nothing, type TemplateResult } from 'lit';
import type { SceneObjectRef } from '../../model/group-edit.js';
import {
  LAYOUT_PICTURE_VIEWS,
  canShowLayoutPicture,
  resolveLayoutPicture,
  type LayoutPictureView,
} from '../../model/layout-pictures.js';
import { readLineArrays } from '../../model/line-arrays.js';
import { isSameEntity } from '../../model/object-selection.js';
import { GLOBAL_FILTER_NAME, isGroupBypassed, readGlobalFilter } from '../../model/filter-chain.js';
import { readSolo, toggleSolo } from '../../model/group-solo.js';
import type { ProjectStore, SelectedEntity } from '../../model/project-store.js';
import type { ProjectScene } from '../../model/project-types.js';
import { formatSubArrayBoxCount } from '../../physics/sub-array-designer.js';
import './wss-object-sets.js';

/** What the section of the layout pictures needs from the application. */
export interface LayoutPictureImportUi {
  /** The view whose picture is being read. */
  readonly importingView: LayoutPictureView | null;
  readonly onAdd: (view: LayoutPictureView) => void;
}

/** Name of each view, and test ID of its button. */
const PICTURE_VIEWS = {
  plan: { name: 'Plan', testId: 'btn-add-layout-plan' },
  section: { name: 'Section', testId: 'btn-add-layout-section' },
} as const satisfies Record<LayoutPictureView, unknown>;

/** Renders the right-hand scene hierarchy tree for all venue entities. */
export function renderSceneSidebar(
  store: ProjectStore,
  { importingView, onAdd }: LayoutPictureImportUi,
): TemplateResult {
  const scene = store.scene;
  const selection: readonly SelectedEntity[] =
    store.selectedObjects.length > 0
      ? store.selectedObjects
      : [store.selectedEntity].filter((entity) => entity !== null);
  const isSel = (entity: SelectedEntity): boolean =>
    selection.some((other) => isSameEntity(other, entity));

  // The shared tree calls `onSelect` without the event, so a capturing listener reads the key before
  let isAdding = false;
  const readModifier = {
    handleEvent: (ev: MouseEvent) => {
      isAdding = ev.ctrlKey || ev.metaKey;
    },
    capture: true,
  };
  const pick = (ref: SceneObjectRef): void => {
    if (isAdding || store.selectSeveral) store.toggleSelectedObject(ref);
    else store.setSelection(ref);
  };
  const groupColor = (groupId: string): string =>
    scene.dspGroups.find((g) => g.id === groupId)?.color ?? '#38bdf8';

  const lineArrays = readLineArrays(scene);
  const pictures = LAYOUT_PICTURE_VIEWS.flatMap((view) => {
    const picture = resolveLayoutPicture(scene, view);
    return picture ? [{ view, picture }] : [];
  });

  return html`
    <div
      class="scene-sidebar"
      data-testid="scene-sidebar"
      data-doc-region="scene-sidebar"
      @click=${readModifier}
    >
      <wss-object-sets .store=${store}></wss-object-sets>
      ${renderEntityTreeSection({
        title: `Layout Pictures (${pictures.length})`,
        headerActions: html`${LAYOUT_PICTURE_VIEWS.map((view) => {
          const hasPicture = pictures.some((other) => other.view === view);
          return html`
            <button
              class="sbus-btn sbus-btn-xs"
              data-testid=${PICTURE_VIEWS[view].testId}
              title=${
                hasPicture
                  ? 'This view has a picture. Delete it to add another one.'
                  : `Put a drawing or a photo behind the ${PICTURE_VIEWS[view].name} view`
              }
              ?disabled=${hasPicture || importingView !== null}
              @click=${() => onAdd(view)}
            >
              ${importingView === view ? 'Reading…' : `+ ${PICTURE_VIEWS[view].name}`}
            </button>
          `;
        })}`,
        items: pictures.map(({ view, picture }) => ({
          id: `layout-${view}`,
          title: picture.name,
          selected: isSel({ kind: 'layout-picture', id: view }),
          color: '#94a3b8',
          badge: PICTURE_VIEWS[view].name,
          testId: `tree-layout-${view}`,
          toggle: {
            kind: 'button',
            active: picture.visible,
            activeLabel: 'On',
            inactiveLabel: 'Off',
            onToggle: (nextActive) => store.updateLayoutPicture(view, { visible: nextActive }),
          },
          onSelect: () => store.setSelection({ kind: 'layout-picture', id: view }),
        })),
      })}
      ${
        pictures.every(({ view }) => canShowLayoutPicture(scene, view))
          ? ''
          : html`<div class="sbus-insp-subtitle" data-testid="lp-angle-hint">
              Section picture: 0° only
            </div>`
      }
      ${renderEntityTreeSection({
        title: `Point Sources (${scene.pointSources.length})`,
        headerActions: html`
          <button
            class="sbus-btn sbus-btn-xs"
            data-testid="btn-add-point-source"
            title="Add Point Source (P)"
            @click=${() => store.addPointSource()}
          >
            + Top
          </button>
        `,
        items: scene.pointSources.map((ps) => ({
          id: ps.id,
          title: ps.name,
          selected: isSel({ kind: 'point-source', id: ps.id }),
          color: groupColor(ps.dspGroupId),
          badge: ps.mirrorLeftRight ? 'L/R' : undefined,
          testId: `tree-ps-${ps.id}`,
          toggle: {
            kind: 'button',
            active: !ps.muted,
            activeLabel: 'On',
            inactiveLabel: 'Muted',
            dangerWhenInactive: true,
            onToggle: (nextActive) => store.updatePointSource(ps.id, { muted: !nextActive }),
          },
          onSelect: () => pick({ kind: 'point-source', id: ps.id }),
        })),
      })}
      ${renderEntityTreeSection({
        title: `Subwoofer Arrays (${scene.subArrays.length})`,
        headerActions: html`
          <button
            class="sbus-btn sbus-btn-xs"
            data-testid="btn-add-sub-array"
            title="Add Subwoofer Array (S)"
            @click=${() => store.addSubArray()}
          >
            + Sub
          </button>
        `,
        items: scene.subArrays.map((sa) => ({
          id: sa.id,
          title: sa.name,
          selected: isSel({ kind: 'sub-array', id: sa.id }),
          color: groupColor(sa.dspGroupId),
          badge: `${formatSubArrayBoxCount(sa)} ${sa.mode}`,
          testId: `tree-sa-${sa.id}`,
          toggle: {
            kind: 'button',
            active: !sa.muted,
            activeLabel: 'On',
            inactiveLabel: 'Muted',
            dangerWhenInactive: true,
            onToggle: (nextActive) => store.updateSubArray(sa.id, { muted: !nextActive }),
          },
          onSelect: () => pick({ kind: 'sub-array', id: sa.id }),
        })),
      })}
      ${renderEntityTreeSection({
        title: `Line Arrays (${lineArrays.length})`,
        headerActions: html`
          <button
            class="sbus-btn sbus-btn-xs"
            data-testid="btn-add-line-array"
            title="Add a flown line array of six boxes"
            @click=${() => store.addLineArray()}
          >
            + Line
          </button>
        `,
        items: lineArrays.map((la) => ({
          id: la.id,
          title: la.name,
          selected: isSel({ kind: 'line-array', id: la.id }),
          color: groupColor(la.dspGroupId),
          badge: `${la.boxes.length}${la.mirrorLeftRight ? ' L/R' : ''}`,
          testId: `tree-la-${la.id}`,
          toggle: {
            kind: 'button',
            active: !la.muted,
            activeLabel: 'On',
            inactiveLabel: 'Muted',
            dangerWhenInactive: true,
            onToggle: (nextActive) => store.updateLineArray(la.id, { muted: !nextActive }),
          },
          onSelect: () => pick({ kind: 'line-array', id: la.id }),
        })),
      })}
      ${renderGroupSection(store, isSel)}
      ${renderEntityTreeSection({
        title: `Audience & Stage Zones (${scene.surfaces.length})`,
        headerActions: html`
          <button
            class="sbus-btn sbus-btn-xs"
            data-testid="btn-add-surface"
            @click=${() => store.addSurface()}
          >
            + Zone
          </button>
        `,
        items: scene.surfaces.map((sf) => ({
          id: sf.id,
          title: sf.name,
          selected: isSel({ kind: 'surface', id: sf.id }),
          color: sf.role === 'stage' ? '#f59e0b' : '#22c55e',
          badge: sf.role,
          testId: `tree-surf-${sf.id}`,
          toggle: {
            kind: 'button',
            active: sf.enabled,
            activeLabel: 'On',
            inactiveLabel: 'Off',
            onToggle: (nextActive) => store.updateSurface(sf.id, { enabled: nextActive }),
          },
          onSelect: () => pick({ kind: 'surface', id: sf.id }),
        })),
      })}
      ${renderEntityTreeSection({
        title: `Virtual Mics (${scene.virtualMics.length})`,
        headerActions: html`
          <button
            class="sbus-btn sbus-btn-xs"
            data-testid="btn-add-virtual-mic"
            title="Add Virtual Measurement Mic (M)"
            @click=${() => store.addVirtualMic()}
          >
            + Mic
          </button>
        `,
        items: scene.virtualMics.map((mic) => ({
          id: mic.id,
          title: mic.name,
          selected: isSel({ kind: 'virtual-mic', id: mic.id }),
          color: mic.color,
          testId: `tree-mic-${mic.id}`,
          toggle: {
            kind: 'button',
            active: mic.enabled,
            activeLabel: 'On',
            inactiveLabel: 'Off',
            onToggle: (nextActive) => store.updateVirtualMic(mic.id, { enabled: nextActive }),
          },
          onSelect: () => pick({ kind: 'virtual-mic', id: mic.id }),
        })),
      })}
      ${renderEntityTreeSection({
        items: [
          {
            id: 'environment',
            title: 'Atmosphere, Colormap & Venue Bounds',
            selected: isSel({ kind: 'environment' }),
            color: '#94a3b8',
            badge: `${scene.atmosphere.temperatureCelsius}°C`,
            testId: 'tree-environment',
            onSelect: () => store.setSelection({ kind: 'environment' }),
          },
        ],
      })}
    </div>
  `;
}

/** The global filter, then the DSP groups. The shared tree has room for one switch in a row, a group has two. */
function renderGroupSection(
  store: ProjectStore,
  isSelected: (entity: SelectedEntity) => boolean,
): TemplateResult {
  const { scene } = store;
  const inSolo = readSolo(scene)?.groupIds ?? [];
  return html`
    <div class="sbus-tree-section">
      <div class="sbus-tree-header">
        <span>DSP Groups (${scene.dspGroups.length})</span>
        <div class="sbus-tree-actions">
          <button
            class="sbus-btn sbus-btn-xs"
            data-testid="btn-add-dsp-group"
            @click=${() => store.addDspGroup()}
          >
            + Group
          </button>
        </div>
      </div>
      <div class="sbus-tree-list">
        ${renderFilterRow({
          testId: 'sidebar-global-filter',
          title: GLOBAL_FILTER_NAME,
          color: null,
          badges: [describeGlobalFilter(scene)],
          isSelected: isSelected({ kind: 'global-filter' }),
          onSelect: () => store.setSelection({ kind: 'global-filter' }),
        })}
        ${scene.dspGroups.map((group) => {
          const { id, name, color, dsp } = group;
          const isInSolo = inSolo.includes(id);
          return renderFilterRow({
            testId: `tree-grp-${id}`,
            title: name,
            color,
            badges: [
              `${dsp.delayMs.toFixed(1)} ms`,
              ...(isGroupBypassed(group) ? ['Bypassed'] : []),
            ],
            isSelected: isSelected({ kind: 'dsp-group', id }),
            onSelect: () => store.setSelection({ kind: 'dsp-group', id }),
            switches: html`
              <button
                type="button"
                class="sbus-btn sbus-btn-xs"
                data-testid=${`grp-solo-${id}`}
                data-on=${String(isInSolo)}
                aria-pressed=${String(isInSolo)}
                aria-label=${`Solo ${name}`}
                title=${
                  isInSolo
                    ? 'End the solo of this group. The last one gives every group its switch back.'
                    : 'Solo: mute the groups that are not in solo'
                }
                @click=${() => store.updateScene((s) => toggleSolo(s, id))}
              >
                S
              </button>
              <button
                type="button"
                class="sbus-btn sbus-btn-xs sbus-tree-toggle-btn ${dsp.muted ? 'sbus-btn-danger' : ''}"
                aria-pressed=${String(!dsp.muted)}
                @click=${() => store.updateDspGroup(id, { dsp: { muted: !dsp.muted } })}
              >
                ${dsp.muted ? 'Muted' : 'On'}<span class="sbus-sr-only"> (${name})</span>
              </button>
            `,
          });
        })}
      </div>
    </div>
  `;
}

/** A row as the shared tree draws it, with any switches after it. */
function renderFilterRow(row: {
  readonly testId: string;
  readonly title: string;
  readonly color: string | null;
  readonly badges: readonly string[];
  readonly isSelected: boolean;
  readonly onSelect: () => void;
  readonly switches?: TemplateResult;
}): TemplateResult {
  const { testId, title, color, badges, isSelected, onSelect, switches } = row;
  return html`
    <div
      class="sbus-tree-row"
      data-testid=${testId}
      data-selected=${String(isSelected)}
      @click=${(ev: Event) => {
        if (ev.target === ev.currentTarget) onSelect();
      }}
    >
      <button
        type="button"
        class="sbus-tree-row-select"
        aria-pressed=${String(isSelected)}
        @click=${onSelect}
      >
        ${
          color === null
            ? nothing
            : html`<span class="sbus-swatch" aria-hidden="true" style="background:${color}"></span>`
        }
        <span class="sbus-tree-row-title" title=${title}>${title}</span>
        ${badges.map((badge) => html`<span class="sbus-badge">${badge}</span>`)}
      </button>
      ${switches ?? nothing}
    </div>
  `;
}

/** `Flat`, `Bypassed`, or the number of its filters with its gain. */
function describeGlobalFilter(scene: ProjectScene): string {
  const { gainDb, highPass, lowPass, eqBands, bypassed } = readGlobalFilter(scene);
  if (bypassed) return 'Bypassed';
  const count =
    eqBands.filter(({ enabled }) => enabled).length +
    [highPass, lowPass].filter(({ topology }) => topology !== 'off').length;
  const parts = [
    ...(gainDb === 0 ? [] : [`${gainDb > 0 ? '+' : ''}${Number(gainDb.toFixed(1))} dB`]),
    ...(count === 0 ? [] : [`${count} filter${count === 1 ? '' : 's'}`]),
  ];
  return parts.join(' · ') || 'Flat';
}
