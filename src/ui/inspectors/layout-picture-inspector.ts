// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Property inspector of a layout picture: its scale, place, rotation and opacities. */

import { css, html, nothing, type TemplateResult } from 'lit';
import {
  turnLayoutPicture,
  canShowLayoutPicture,
  wrapDegrees,
  type LayoutPicture,
  type LayoutPictureView,
} from '../../model/layout-pictures.js';
import type { ProjectStore } from '../../model/project-store.js';
import { describeScaleObstacle, scaledPicture, type ScaleSetting } from '../scale-setting.js';

/** Kept by the application, with what `Set scale` needs from it. */
export interface LayoutPictureUiState {
  /** Null while no scale is being set. */
  readonly scaleSetting: ScaleSetting | null;
  readonly onStartScale: (view: LayoutPictureView) => void;
  /** Null when the field holds no number. */
  readonly onDistance: (distanceM: number | null) => void;
  readonly onApplyScale: () => void;
  readonly onCancelScale: () => void;
}

/** Styles of the inspector, for the application shell. */
export const layoutPictureStyles = css`
  .lp-name {
    margin-bottom: 8px;
    font-size: 11px;
    overflow-wrap: anywhere;
    color: var(--_sbus-text-secondary);
  }

  .lp-text {
    margin: 6px 0 0;
    font-size: 11px;
    line-height: 1.45;
    color: var(--_sbus-text-secondary);
  }

  .lp-text.is-note {
    color: var(--_sbus-warning);
  }

  .lp-actions {
    display: flex;
    gap: 6px;
    margin-top: 8px;
  }

  .lp-actions > .sbus-btn-primary {
    flex: 1;
  }

  .lp-slider {
    display: grid;
    grid-template-columns: 96px minmax(0, 1fr) 38px;
    align-items: center;
    gap: 6px;
    min-height: 26px;
  }

  .lp-slider input {
    width: 100%;
    min-width: 0;
  }

  .lp-slider output {
    text-align: right;
    font-family: var(--_sbus-font-mono);
    font-size: 11px;
  }
`;

/** Farther than any venue. Beyond a million metres, the picture would be unusable. */
const MAX_POSITION_M = 10_000;

/** Renders the inspector for the picture of `view`. */
export function renderLayoutPictureInspector(
  store: ProjectStore,
  view: LayoutPictureView,
  picture: LayoutPicture,
  ui: LayoutPictureUiState,
): TemplateResult {
  const { scaleSetting } = ui;
  return html`
    <div data-testid="inspector-layout-picture">
      <div class="sbus-insp-header">
        <span class="sbus-insp-title">${view === 'plan' ? 'Plan' : 'Section'} Picture</span>
        ${
          scaleSetting
            ? nothing
            : html`
                <button
                  class="sbus-btn sbus-btn-xs sbus-btn-danger"
                  data-testid="btn-delete-entity"
                  @click=${() => store.setLayoutPicture(view, null)}
                >
                  Delete
                </button>
              `
        }
      </div>
      <div class="lp-name">${picture.name}</div>
      ${
        scaleSetting
          ? renderScaleSetting(store, scaleSetting, ui)
          : renderProperties(store, view, picture, ui)
      }
    </div>
  `;
}

function renderScaleSetting(
  store: ProjectStore,
  setting: ScaleSetting,
  ui: LayoutPictureUiState,
): TemplateResult {
  const canApply = scaledPicture(store.scene, setting) !== null;
  const obstacle = describeScaleObstacle(setting);
  return html`
    <form
      class="sbus-form-section"
      novalidate
      @submit=${(ev: Event) => {
        ev.preventDefault();
        if (canApply) ui.onApplyScale();
      }}
    >
      <div class="sbus-form-section-title">Set Scale</div>
      <p class="lp-text">
        Click A and B on the picture, at both ends of a distance that you know, then type it. A long
        one is more precise.
      </p>
      <div class="field-row" style="margin-top:8px">
        <label class="field-label" for="lp-distance-m">A to B (m)</label>
        <input
          type="text"
          inputmode="decimal"
          autocomplete="off"
          id="lp-distance-m"
          name="lp-distance-m"
          data-testid="lp-distance-m"
          @input=${(ev: Event) => ui.onDistance(readDecimal((ev.target as HTMLInputElement).value))}
        />
      </div>
      ${
        obstacle
          ? html`<p class="lp-text is-note" data-testid="lp-scale-obstacle">${obstacle}</p>`
          : nothing
      }
      <div class="lp-actions">
        <button
          type="submit"
          class="sbus-btn sbus-btn-primary"
          data-testid="btn-lp-apply-scale"
          ?disabled=${!canApply}
        >
          Apply
        </button>
        <button
          type="button"
          class="sbus-btn"
          data-testid="btn-lp-cancel-scale"
          title="Cancel (Escape)"
          @click=${ui.onCancelScale}
        >
          Cancel
        </button>
      </div>
    </form>
  `;
}

function renderProperties(
  store: ProjectStore,
  view: LayoutPictureView,
  picture: LayoutPicture,
  ui: LayoutPictureUiState,
): TemplateResult {
  const { anchorWorldM, locked, metersPerPixel, widthPx, heightPx } = picture;
  const isMissing = !store.getLayoutImage(picture.imageId);
  const update = (patch: Partial<LayoutPicture>, field?: string): void =>
    store.updateLayoutPicture(view, patch, field && `lp-${view}-${field}`);

  // In the plan, the stage edge once it lies there: it stays in place while the audience turns
  const pivot = view === 'plan' ? { u: 0, v: 0 } : anchorWorldM;
  const turnTo = (rotationDeg: number, field: string): void => {
    const turned = turnLayoutPicture(picture, rotationDeg, pivot);
    update({ rotationDeg, anchorWorldM: turned.anchorWorldM }, field);
  };

  const numberField = (
    testId: string,
    label: string,
    value: number,
    step: number,
    limit: (typed: number) => number,
    commit: (value: number) => void,
  ): TemplateResult => html`
    <label class="sbus-mini-field">
      <span>${label}</span>
      <input
        type="number"
        name=${testId}
        data-testid=${testId}
        step=${step}
        ?disabled=${locked}
        .value=${shortNumber(value)}
        @change=${(ev: Event) => {
          const input = ev.target as HTMLInputElement;
          const typed = input.valueAsNumber;
          const next = Number.isNaN(typed) ? value : limit(typed);
          input.value = shortNumber(next);
          if (next !== value) commit(next);
        }}
      />
    </label>
  `;
  const limitPosition = (typed: number): number =>
    Math.max(-MAX_POSITION_M, Math.min(MAX_POSITION_M, typed));

  return html`
    <div class="sbus-form-section">
      <div class="sbus-form-section-title">Scale</div>
      <button
        class="sbus-btn sbus-btn-primary"
        style="width:100%"
        data-testid="btn-lp-set-scale"
        title="Click two points of the picture and type the distance between them"
        ?disabled=${locked || isMissing}
        @click=${() => ui.onStartScale(view)}
      >
        Set scale…
      </button>
      <p class="lp-text" data-testid="lp-size">
        ${(widthPx * metersPerPixel).toFixed(1)} × ${(heightPx * metersPerPixel).toFixed(1)} m,
        ${formatResolution(metersPerPixel)} m per pixel
      </p>
      ${
        isMissing
          ? html`<p class="lp-text is-note" data-testid="lp-missing">
              This browser does not have the image. Open the project file that contains it, or
              delete this picture and add it again.
            </p>`
          : nothing
      }
    </div>

    <div class="sbus-form-section">
      <div class="sbus-form-section-title">Position & Rotation</div>
      <div class="sbus-xyz-grid">
        ${numberField('lp-anchor-u', 'A: X (m)', anchorWorldM.u, 0.1, limitPosition, (u) =>
          update({ anchorWorldM: { ...anchorWorldM, u } }, 'u'),
        )}
        ${numberField(
          'lp-anchor-v',
          `A: ${view === 'plan' ? 'Y' : 'Z'} (m)`,
          anchorWorldM.v,
          0.1,
          limitPosition,
          (v) => update({ anchorWorldM: { ...anchorWorldM, v } }, 'v'),
        )}
        ${numberField(
          'lp-rotation-deg',
          'Rotation (°)',
          picture.rotationDeg,
          0.5,
          wrapDegrees,
          (rotationDeg) => turnTo(rotationDeg, 'rotation'),
        )}
      </div>
      ${renderSlider(store, {
        testId: 'lp-rotation-slider',
        label: view === 'plan' ? 'Around X 0, Y 0' : 'Turn around A',
        value: picture.rotationDeg,
        limits: [-180, 180],
        text: `${Math.round(picture.rotationDeg)}°`,
        isDisabled: locked,
        onInput: (rotationDeg) => turnTo(rotationDeg, 'rotation-slider'),
      })}
    </div>

    <div class="sbus-form-section">
      <div class="sbus-form-section-title">Appearance</div>
      ${renderPercentage(store, 'lp-opacity', 'Picture opacity', picture.opacity, (opacity) =>
        update({ opacity }, 'opacity'),
      )}
      ${renderPercentage(store, 'lp-map-opacity', 'Map opacity', picture.mapOpacity, (mapOpacity) =>
        update({ mapOpacity }, 'map-opacity'),
      )}
      <div class="sbus-check-row">
        ${renderCheckbox('lp-visible', 'Visible', picture.visible, (visible) =>
          update({ visible }),
        )}
        ${renderCheckbox('lp-locked', 'Locked', locked, (isLocked) => update({ locked: isLocked }))}
      </div>
      ${
        canShowLayoutPicture(store.scene, view)
          ? nothing
          : html`<div class="sbus-insp-subtitle">Shown when the section is at 0°</div>`
      }
    </div>
  `;
}

function renderCheckbox(
  testId: string,
  label: string,
  isChecked: boolean,
  onChange: (isChecked: boolean) => void,
): TemplateResult {
  return html`
    <label class="sbus-check-label">
      <input
        type="checkbox"
        name=${testId}
        data-testid=${testId}
        .checked=${isChecked}
        @change=${(ev: Event) => onChange((ev.target as HTMLInputElement).checked)}
      />
      ${label}
    </label>
  `;
}

function renderPercentage(
  store: ProjectStore,
  testId: string,
  label: string,
  share: number,
  onChange: (share: number) => void,
): TemplateResult {
  const percent = Math.round(share * 100);
  return renderSlider(store, {
    testId,
    label,
    value: percent,
    limits: [0, 100],
    text: `${percent} %`,
    isDisabled: false,
    onInput: (value) => onChange(value / 100),
  });
}

interface SliderOptions {
  readonly testId: string;
  readonly label: string;
  readonly value: number;
  readonly limits: readonly [number, number];
  readonly text: string;
  readonly isDisabled: boolean;
  readonly onInput: (value: number) => void;
}

function renderSlider(store: ProjectStore, options: SliderOptions): TemplateResult {
  const { testId, label, value, limits, text, isDisabled, onInput } = options;
  return html`
    <label class="lp-slider">
      <span class="field-label">${label}</span>
      <input
        type="range"
        name=${testId}
        data-testid=${testId}
        min=${limits[0]}
        max=${limits[1]}
        step="1"
        ?disabled=${isDisabled}
        .value=${String(Math.round(value))}
        @pointerdown=${(ev: Event) => holdUntilRelease(store, ev.target as HTMLInputElement)}
        @input=${(ev: Event) => {
          const next = (ev.target as HTMLInputElement).valueAsNumber;
          if (next !== value) onInput(next);
        }}
      />
      <output>${text}</output>
    </label>
  `;
}

/**
 * One undo step from the press to the release, which can come after the slider has gone away. A slider
 * that kept the focus would keep Ctrl+Z too.
 */
function holdUntilRelease(store: ProjectStore, slider: HTMLInputElement): void {
  const release = new AbortController();
  const end = (): void => {
    release.abort();
    store.endTransaction();
    slider.blur();
  };
  store.holdTransaction();
  window.addEventListener('pointerup', end, { signal: release.signal });
  window.addEventListener('pointercancel', end, { signal: release.signal });
}

/** Null when it is no number. With a comma too: a number field may drop it, and read 12,5 as 125. */
export function readDecimal(text: string): number | null {
  const typed = text.trim().replace(',', '.');
  return /^\d*\.?\d+$|^\d+\.$/.test(typed) ? Number(typed) : null;
}

/** Two decimals at most, without useless zeros. */
function shortNumber(value: number): string {
  return String(Number(value.toFixed(2)));
}

/** Three significant digits: a photo of a table has thousandths of a millimetre. */
function formatResolution(metersPerPixel: number): string {
  return metersPerPixel >= 100 ? metersPerPixel.toFixed(0) : metersPerPixel.toPrecision(3);
}
