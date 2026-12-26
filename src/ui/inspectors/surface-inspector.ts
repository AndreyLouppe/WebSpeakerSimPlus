// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Property inspector for Audience Listening Planes and Stage Rejection Surfaces.
 */

import { numVal } from 'stagebus/ui';
import { css, html, nothing, svg, type TemplateResult } from 'lit';
import { formatFixed, formatShort } from '../../model/format-number.js';
import type { ProjectStore } from '../../model/project-store.js';
import type { AudienceSurface, ZoneBreak } from '../../model/project-types.js';
import {
  addBreak,
  changeShape,
  isArcZone,
  listOverlaps,
  readBreaks,
  resolveZoneShape,
  withOrientation,
  type ZoneKind,
} from '../../model/zone-geometry.js';
import { describeFloor, describeVenueCut, nameZoneShape } from '../../model/zone-text.js';

/** Styles of the breaks, the drawing of the floor and the list of zones to copy to. */
export const surfaceInspectorStyles = css`
  .zone-fields {
    margin-bottom: 6px;
  }

  .zone-breaks {
    display: flex;
    flex-direction: column;
  }

  .zone-break {
    display: flex;
    align-items: flex-end;
    gap: 6px;
    margin-bottom: 6px;
  }

  .zone-break .sbus-mini-field {
    flex: 1;
    min-width: 0;
  }

  .zone-break[data-unused] {
    opacity: 0.5;
  }

  .zone-floor {
    display: block;
    width: 100%;
    margin: 6px 0 2px;
  }

  .zone-floor polygon {
    fill: var(--_sbus-text-muted);
    fill-opacity: 0.18;
  }

  .zone-floor polyline {
    fill: none;
    stroke: var(--_sbus-text-secondary);
    stroke-width: 1.5;
  }

  .zone-floor circle {
    fill: var(--_sbus-text-secondary);
  }

  .zone-copy {
    margin-top: 6px;
    font-size: 11px;
    color: var(--_sbus-text-secondary);
  }

  .zone-copy label {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 4px 0;
  }

  .zone-copy label span {
    min-width: 0;
    overflow-wrap: anywhere;
  }
`;

/** Renders the property inspector for an audience listening plane or stage zone. */
export function renderSurfaceInspector(
  store: ProjectStore,
  surf: AudienceSurface,
  arrangeSection: TemplateResult,
): TemplateResult {
  return html`
    <div data-testid="inspector-surface">
      <div class="sbus-insp-header">
        <span class="sbus-insp-title">Audience / Stage Surface</span>
        <button
          class="sbus-btn sbus-btn-xs sbus-btn-danger"
          data-testid="btn-delete-entity"
          @click=${() => store.removeSurface(surf.id)}
        >
          Delete
        </button>
      </div>

      ${arrangeSection}

      <div class="sbus-form-section">
        <div class="sbus-form-section-title">Classification</div>
        <div class="field-row">
          <label class="field-label" for="surf-name-input">Name</label>
          <input
            type="text"
            id="surf-name-input"
            name="surf-name"
            .value=${surf.name}
            @change=${(ev: Event) =>
              store.updateSurface(surf.id, { name: (ev.target as HTMLInputElement).value })}
          />
        </div>
        <div class="field-row">
          <label class="field-label" for="surf-role-select">Surface Role</label>
          <select
            id="surf-role-select"
            name="surf-role"
            .value=${surf.role}
            @change=${(ev: Event) =>
              store.updateSurface(surf.id, {
                role: (ev.target as HTMLSelectElement).value as AudienceSurface['role'],
              })}
          >
            <option value="audience" ?selected=${surf.role === 'audience'}>
              Audience Listening Plane
            </option>
            <option value="stage" ?selected=${surf.role === 'stage'}>Stage / Rejection Zone</option>
          </select>
        </div>
      </div>

      ${renderShapeSection(store, surf)} ${renderFloorSection(store, surf)}
    </div>
  `;
}

type ShapeChoice = readonly [kind: ZoneKind, side: 'left' | 'right'];

const SHAPE_CHOICES: readonly ShapeChoice[] = [
  ['trapezoid', 'left'],
  ['right-trapezoid', 'left'],
  ['right-trapezoid', 'right'],
  ['sector', 'left'],
  ['ring', 'left'],
];
const MIN_DEPTH_M = 0.1;

/** `Plan`: shape, direction and measures seen from above, and the zone behind. */
function renderShapeSection(store: ProjectStore, surf: AudienceSurface): TemplateResult {
  const shape = resolveZoneShape(surf);
  const { kind, orientationDeg, depthM, front, straightSide } = shape;
  // The fields from before the shapes stay for the zones that existed then
  const isAlongX = kind === 'trapezoid' && orientationDeg === 0;
  const set = (patch: Partial<AudienceSurface>, key: string): void =>
    store.updateSurface(surf.id, patch, `sf-${key}-${surf.id}`);
  const overlaps = listOverlaps(store.scene).filter(({ ids }) => ids.includes(surf.id));

  const venueCut = describeVenueCut(surf, store.scene.planBounds);

  const places = isAlongX
    ? [
        field('surf-x-start', 'X Start (m)', surf.xStart, 0.5, (xStart) => set({ xStart }, 'x')),
        field('surf-x-end', 'X End (m)', surf.xEnd, 0.5, (xEnd) => set({ xEnd }, 'x')),
        field('surf-y-center', 'Y Center', surf.yCenter, 0.5, (yCenter) => set({ yCenter }, 'w')),
      ]
    : [
        field('surf-front-x', 'Front X (m)', front.x, 0.5, (x) =>
          set({ xStart: x, xEnd: x + depthM }, 'x'),
        ),
        field('surf-front-y', 'Front Y (m)', front.y, 0.5, (yCenter) => set({ yCenter }, 'w')),
        field(
          'surf-depth',
          'Depth (m)',
          depthM,
          0.5,
          (depth) => set({ xEnd: surf.xStart + Math.max(MIN_DEPTH_M, depth) }, 'depth'),
          MIN_DEPTH_M,
        ),
      ];
  const sweep = field(
    'surf-sweep',
    'Sweep angle (°)',
    shape.sweepDeg,
    5,
    (sweepDeg) => set({ sweepDeg: Math.min(360, Math.max(1, sweepDeg)) }, 'sweep'),
    1,
    360,
  );
  const sizes = isArcZone(shape)
    ? kind === 'sector'
      ? [sweep]
      : [
          sweep,
          field(
            'surf-inner-radius',
            'Inner radius (m)',
            shape.innerRadiusM,
            0.5,
            (radius) => set({ innerRadiusM: Math.max(0.1, radius) }, 'radius'),
            0.1,
          ),
        ]
    : [
        field(
          'surf-width-start',
          'Front width (m)',
          surf.widthStart,
          0.5,
          (width) => set({ widthStart: Math.max(1, width) }, 'w'),
          1,
        ),
        field(
          'surf-width-end',
          'Back width (m)',
          surf.widthEnd,
          0.5,
          (width) => set({ widthEnd: Math.max(1, width) }, 'w'),
          1,
        ),
      ];

  return html`
    <div class="sbus-form-section">
      <div class="sbus-form-section-title">Plan</div>
      <div class="field-row">
        <label class="field-label" for="surf-shape">Shape</label>
        <select
          id="surf-shape"
          name="surf-shape"
          data-testid="surf-shape"
          @change=${(ev: Event) => {
            const [next, side] = SHAPE_CHOICES[(ev.target as HTMLSelectElement).selectedIndex];
            store.editSurface(surf.id, (zone) => changeShape(zone, next, side));
          }}
        >
          ${SHAPE_CHOICES.map(
            ([choice, side]) => html`
              <option
                value="${choice}-${side}"
                .selected=${
                  choice === kind && (kind !== 'right-trapezoid' || side === straightSide)
                }
              >
                ${nameZoneShape({ kind: choice, straightSide: side })}
              </option>
            `,
          )}
        </select>
      </div>
      <div class="sbus-xyz-grid zone-fields">${places}</div>
      <div class="sbus-xyz-grid zone-fields">
        ${field(
          'surf-direction',
          'Direction (°)',
          orientationDeg,
          5,
          (angle) =>
            store.editSurface(
              surf.id,
              (zone) => withOrientation(zone, angle),
              `sf-direction-${surf.id}`,
            ),
          undefined,
          undefined,
          'Seen from above: 0° away from the stage, positive towards stage left. Turns around the middle of the front',
        )}
        ${sizes}
      </div>
      ${
        venueCut
          ? html`<div class="sbus-insp-subtitle" data-testid="surf-venue-cut">${venueCut}</div>`
          : nothing
      }
      ${overlaps.map(({ ids, areaM2 }) => {
        const other = store.scene.surfaces.find(({ id }) => id !== surf.id && ids.includes(id));
        return html`<div class="sbus-insp-subtitle" data-testid="surf-overlap">
          Shares ${formatFixed(areaM2, 1)} m² with ${other?.name}. ${explainOverlap(surf, other)}
        </div>`;
      })}
      <button
        type="button"
        class="sbus-btn sbus-btn-xs"
        data-testid="btn-continue-zone"
        title="Adds a zone that begins at the back of this one, as wide and as high as that"
        @click=${() => store.continueSurface(surf.id)}
      >
        Continue behind
      </button>
      ${
        isArcZone(shape)
          ? html`<button
              type="button"
              class="sbus-btn sbus-btn-xs"
              data-testid="btn-continue-beside"
              title="Adds the same zone to the left, turned about the centre of the circle by the sweep angle"
              ?disabled=${shape.sweepDeg >= 360}
              @click=${() => store.besideSurface(surf.id)}
            >
              Continue beside
            </button>`
          : nothing
      }
    </div>
  `;
}

function explainOverlap(zone: AudienceSurface, other: AudienceSurface | undefined): string {
  if (zone.role === other?.role) {
    return zone.role === 'audience'
      ? 'There, the map counts the higher zone only.'
      : 'There, the map counts the first one only.';
  }
  return 'There, the map counts the audience, not the stage.';
}

/** `Floor`: heights at front and back, breaks between them, a drawing, and the copy to other zones. */
function renderFloorSection(store: ProjectStore, surf: AudienceSurface): TemplateResult {
  const { profile, depthM } = resolveZoneShape(surf);
  const set = (patch: Partial<AudienceSurface>): void =>
    store.updateSurface(surf.id, patch, `sf-z-${surf.id}`);
  const breaks = readBreaks(surf);
  const others = store.scene.surfaces.filter(({ id }) => id !== surf.id);

  const setBreak = (index: number, patch: Partial<ZoneBreak>, key: string): void =>
    store.setBreaks(
      surf.id,
      breaks.map((point, i) => (i === index ? { ...point, ...patch } : point)),
      `sf-break-${key}-${index}-${surf.id}`,
    );
  const removeBreak = (index: number): void =>
    store.editSurface(surf.id, ({ breaks: _old, ...rest }) => {
      const left = breaks.filter((_, i) => i !== index);
      return left.length > 0 ? { ...rest, breaks: left } : rest;
    });
  // The rows are moved by their style: a field that is typed into would lose the focus with its element
  const rank = (index: number): number =>
    breaks.filter(({ d }, i) => d < breaks[index].d || (d === breaks[index].d && i < index)).length;

  // Entered from the back to the front, the zone has one slope, whatever else it says
  const isBackwards = surf.xEnd < surf.xStart;
  const isIgnoring = isBackwards && (breaks.length > 0 || !!surf.shape || !!surf.orientationDeg);
  const isUnused = (d: number): boolean => isBackwards || d < 0 || d > depthM;
  // A press beside a number field takes the focus off it before it arrives anywhere: look a moment later
  const leaveList = (ev: FocusEvent): void => {
    const list = ev.currentTarget as HTMLElement;
    setTimeout(() => {
      const { activeElement } = list.getRootNode() as Document | ShadowRoot;
      if (!list.contains(activeElement)) store.settleBreaks(surf.id);
    });
  };

  return html`
    <div class="sbus-form-section">
      <div class="sbus-form-section-title">Floor</div>
      <div class="sbus-xyz-grid zone-fields">
        ${field('surf-z-start', 'Floor at front (m)', surf.zStart, 0.2, (zStart) =>
          set({ zStart }),
        )}
        ${field('surf-z-end', 'Floor at back (m)', surf.zEnd, 0.2, (zEnd) => set({ zEnd }))}
        ${field(
          'surf-ear-height',
          'Ear height (m)',
          surf.earHeightM,
          0.05,
          (earHeightM) => set({ earHeightM: Math.max(0, earHeightM) }),
          0,
        )}
      </div>
      ${
        isIgnoring
          ? html`<div class="sbus-insp-subtitle" data-testid="surf-backwards">
              X End lies before X Start: the zone is taken the other way round, as a trapezoid with
              one slope. Breaks, shape and direction do not count.
            </div>`
          : nothing
      }
      <div class="zone-breaks" @focusout=${leaveList}>
        ${breaks.map(
          ({ d, z }, i) => html`
            <div
              class="zone-break"
              style="order:${rank(i)}"
              data-testid="surf-break"
              ?data-unused=${isUnused(d)}
              title=${isUnused(d) ? 'Not used' : nothing}
            >
              ${field(`surf-break-d-${i}`, 'From front (m)', d, 0.5, (value) =>
                setBreak(i, { d: value }, 'd'),
              )}
              ${field(`surf-break-z-${i}`, 'Floor (m)', z, 0.1, (value) =>
                setBreak(i, { z: value }, 'z'),
              )}
              <button
                type="button"
                class="sbus-btn sbus-btn-xs"
                aria-label="Remove the break at ${formatShort(d)} m"
                title="Remove this break"
                @mousedown=${(ev: Event) => {
                  // Not every browser focuses a pressed button, and the list must not be left
                  ev.preventDefault();
                  (ev.currentTarget as HTMLElement).focus();
                }}
                data-testid="surf-break-remove-${i}"
                @click=${() => removeBreak(i)}
              >
                ✕
              </button>
            </div>
          `,
        )}
      </div>
      <button
        type="button"
        class="sbus-btn sbus-btn-xs"
        data-testid="btn-add-break"
        title="A place where the slope changes. Two breaks at the same distance make a step"
        @click=${() => store.editSurface(surf.id, addBreak)}
      >
        Add a break
      </button>
      ${renderFloorDrawing(profile)}
      <div class="sbus-insp-subtitle" data-testid="surf-floor-text">
        From the front: ${describeFloor(surf)}
      </div>
      ${
        others.length > 0
          ? html`<details class="zone-copy" data-testid="surf-copy-slope">
              <summary>Copy the slope to…</summary>
              ${others.map(
                ({ id, name }) => html`
                  <label>
                    <input type="checkbox" value=${id} data-testid="copy-slope-${id}" />
                    <span>${name}</span>
                  </label>
                `,
              )}
              <button
                type="button"
                class="sbus-btn sbus-btn-xs"
                data-testid="btn-copy-slope"
                title="Heights of front and back, breaks fitted to the depth, and ear height"
                @click=${(ev: Event) => {
                  const list = (ev.currentTarget as HTMLElement).closest('details');
                  const chosen = [
                    ...(list?.querySelectorAll<HTMLInputElement>('input:checked') ?? []),
                  ];
                  if (chosen.length === 0) return;
                  store.copySlopeTo(
                    surf.id,
                    chosen.map(({ value }) => value),
                  );
                  chosen.forEach((box) => (box.checked = false));
                  list?.removeAttribute('open');
                }}
              >
                Copy
              </button>
            </details>`
          : nothing
      }
    </div>
  `;
}

const DRAWING = { width: 240, height: 56, marginX: 4, top: 8, bottom: 48 } as const;

/** The floor from front to back, seen from the side. The heights are stretched, the text has the slopes. */
function renderFloorDrawing(profile: readonly ZoneBreak[]): TemplateResult {
  const depth = Math.max(profile[profile.length - 1].d, MIN_DEPTH_M);
  const heights = profile.map(({ z }) => z);
  const [low, high] = [Math.min(...heights), Math.max(...heights)];
  const { width, height, marginX, top, bottom } = DRAWING;
  const xOf = (d: number): number => marginX + ((width - 2 * marginX) * d) / depth;
  // A slope of a few centimeters must not look like a hill
  const yOf = (z: number): number =>
    bottom - ((bottom - top) * (z - low)) / Math.max(high - low, 1);
  const points = profile.map(({ d, z }) => `${xOf(d).toFixed(1)},${yOf(z).toFixed(1)}`);
  return html`
    <svg
      class="zone-floor"
      viewBox="0 0 ${width} ${height}"
      role="img"
      aria-label="Floor from front to back"
      data-testid="surf-floor-drawing"
    >
      <polygon
        points="${points.join(' ')} ${xOf(depth).toFixed(1)},${height} ${marginX},${height}"
      />
      <polyline points=${points.join(' ')} />
      ${profile
        .slice(1, -1)
        .map(({ d, z }) => svg`<circle cx=${xOf(d).toFixed(1)} cy=${yOf(z).toFixed(1)} r="2.5" />`)}
    </svg>
  `;
}

/** One number field. A value with a long tail, such as a turned coordinate, is cut to 0.1 mm. */
function field(
  name: string,
  label: string,
  value: number,
  step: number,
  onInput: (value: number) => void,
  min?: number,
  max?: number,
  title?: string,
): TemplateResult {
  return html`
    <label class="sbus-mini-field" title=${title ?? nothing}>
      <span>${label}</span>
      <input
        type="number"
        name=${name}
        data-testid=${name}
        step=${step}
        min=${min ?? nothing}
        max=${max ?? nothing}
        .value=${String(Number(value.toFixed(4)))}
        @input=${(ev: Event) => onInput(numVal(ev, value))}
      />
    </label>
  `;
}
