// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * SPL Heatmap range, palette, contour interval, and stepped-isobar popover
 * (`#wss-heatmap-popover`) rendered inside `<wss-topbar>`.
 */

import { syncAnchoredPopoverToggle, type PopoverParentRootLike } from 'stagebus/ui';
import { html, nothing, type TemplateResult } from 'lit';
import {
  RELATIVE_TOLERANCES_DB,
  resolveEffectiveSplRange,
  resolveRelativeToleranceDb,
  type RelativeToleranceDb,
} from '../../model/colormap-config.js';
import type {
  ColormapPaletteId,
  ColormapRangeMode,
  IsolineStepDb,
  ProjectStore,
} from '../../model/project-store.js';
import {
  adviseRelativeBand,
  formatRelativeReading,
  readRelativeMap,
} from '../../model/relative-reading.js';
import { levelUnit } from '../../export/picture-caption.js';
import type { PlanGridResult } from '../../physics/summation-solver.js';

/** Compact toolbar pill labels for each `ColormapRangeMode`. */
export const SHORT_RANGE_LABELS: Record<ColormapRangeMode, string> = {
  'auto-6': '±3dB',
  'auto-12': '±6dB',
  'auto-21': '21dB',
  'auto-36': '36dB',
  manual: 'Man',
};

/** CSS linear-gradient previews for each SPL colormap palette. */
export const PALETTE_SWATCH_CSS: Record<ColormapPaletteId, string> = {
  turbo: 'linear-gradient(90deg, #3b82f6 0%, #10b981 48%, #ef4444 100%)',
  inferno: 'linear-gradient(90deg, #311068 0%, #dc2626 52%, #fde047 100%)',
  viridis: 'linear-gradient(90deg, #440154 0%, #21918c 50%, #fde725 100%)',
};

/** Swatch of the relative map: blue, the calm band, orange. */
export const RELATIVE_SWATCH_CSS =
  'linear-gradient(90deg, #102a7a 0%, #9ccaf6 25%, #708c78 25%, #708c78 75%, #fdc478 75%, #962c08 100%)';

/** Why the other colour controls are off while the relative map is on. */
export const SET_BY_HIGHLIGHT_TITLE =
  'Highlight Outside sets the colours: choose Off to change this';

/** The control of the relative map, in the menu and in the inspector of the venue. */
export function renderToleranceOptions(store: ProjectStore): {
  readonly value: string;
  readonly options: TemplateResult;
  readonly onChange: (ev: Event) => void;
} {
  const toleranceDb = resolveRelativeToleranceDb(store.colormap);
  return {
    value: String(toleranceDb ?? ''),
    options: html`
      <option value="" ?selected=${toleranceDb === null}>Off</option>
      ${RELATIVE_TOLERANCES_DB.map(
        (db) =>
          html`<option value=${db} ?selected=${toleranceDb === db}>
            ±${db} dB around the average
          </option>`,
      )}
    `,
    onChange: (ev: Event) => {
      const value = Number((ev.target as HTMLSelectElement).value);
      store.setColormap({
        relativeToleranceDb: value ? (value as RelativeToleranceDb) : undefined,
      });
    },
  };
}

/** The figures of the relative map under its control, or why there are none. */
function renderRelativeReading(
  store: ProjectStore,
  planGrid: PlanGridResult | null,
): TemplateResult | typeof nothing {
  if (resolveRelativeToleranceDb(store.colormap) === null || !planGrid) return nothing;
  const { bandSelection } = store.scene;
  const reading = readRelativeMap(store.colormap, planGrid);
  const advice = reading && adviseRelativeBand(bandSelection);
  return html`<div class="wss-popover-hint" data-testid="relative-reading">
    ${
      reading
        ? // A share and its sign stay on one line
          formatRelativeReading(reading, levelUnit(bandSelection)).replaceAll(' %', '\u00a0%')
        : 'No audience area with sound: nothing to compare with.'
    }
    ${advice ? html`<br />${advice}` : nothing}
  </div>`;
}

/** Props passed to `renderHeatmapPopover`. */
export interface HeatmapPopoverProps {
  readonly store: ProjectStore;
  readonly computeTimeMs: number;
  readonly planGrid: PlanGridResult | null;
  readonly popoverRoot?: PopoverParentRootLike;
}

/** Renders the anchored SPL heatmap and isoline configuration popover. */
export function renderHeatmapPopover(props: HeatmapPopoverProps): TemplateResult {
  const { store, computeTimeMs, planGrid, popoverRoot } = props;
  const cmap = store.colormap;
  // Without an average the map keeps its usual colours, and their controls stay on
  const isRelative = resolveEffectiveSplRange(cmap, planGrid?.stats).relative !== undefined;
  const tolerance = renderToleranceOptions(store);
  const offTitle = isRelative ? SET_BY_HIGHLIGHT_TITLE : undefined;

  return html`
    <div
      id="wss-heatmap-popover"
      popover="auto"
      class="sbus-popover"
      data-doc-region="heatmap-popover"
      @toggle=${(ev: Event) => {
        if (popoverRoot) syncAnchoredPopoverToggle(ev, popoverRoot);
      }}
    >
      <div class="sbus-popover-title">SPL Heatmap &amp; Contours</div>
      <div class="sbus-popover-grid">
        <div class="sbus-popover-row">
          <label for="relative-tolerance-select">Highlight Outside</label>
          <select
            id="relative-tolerance-select"
            name="colormap-relative-tolerance"
            data-testid="relative-tolerance-select"
            title="Show what is louder or quieter than the average of the audience by more than this"
            .value=${tolerance.value}
            @change=${tolerance.onChange}
          >
            ${tolerance.options}
          </select>
        </div>
        ${renderRelativeReading(store, planGrid)}

        <div class="sbus-popover-row">
          <label for="colormap-range-select">SPL Color Window</label>
          <select
            id="colormap-range-select"
            name="colormap-range-mode"
            data-testid="colormap-range-select"
            title=${offTitle ?? 'SPL color window — choose Auto ±3 dB or ±6 dB to highlight small coverage differences'}
            ?disabled=${isRelative}
            .value=${cmap.rangeMode}
            @change=${(ev: Event) => {
              const rangeMode = (ev.target as HTMLSelectElement).value as ColormapRangeMode;
              store.setColormap({ rangeMode });
            }}
          >
            <option value="auto-6" ?selected=${cmap.rangeMode === 'auto-6'}>
              Auto ±3 dB (Tight Homogeneity)
            </option>
            <option value="auto-12" ?selected=${cmap.rangeMode === 'auto-12'}>Auto ±6 dB</option>
            <option value="auto-21" ?selected=${cmap.rangeMode === 'auto-21'}>Auto 21 dB</option>
            <option value="auto-36" ?selected=${cmap.rangeMode === 'auto-36'}>
              Auto 36 dB (Wide Throw / Subs)
            </option>
            <option value="manual" ?selected=${cmap.rangeMode === 'manual'}>
              Manual Min / Max
            </option>
          </select>
        </div>

        ${
          cmap.rangeMode === 'manual'
            ? html`
                <div class="sbus-xy-grid">
                  <div class="sbus-popover-row">
                    <label for="topbar-min-spl">Min SPL (dB)</label>
                    <input
                      type="number"
                      id="topbar-min-spl"
                      name="topbar-min-spl"
                      aria-label="Manual Min SPL (dB)"
                      step="3"
                      ?disabled=${isRelative}
                      title=${offTitle ?? ''}
                      data-testid="topbar-min-spl"
                      .value=${String(cmap.minSplDb)}
                      @input=${(ev: Event) => {
                        const v = Number((ev.target as HTMLInputElement).value);
                        if (Number.isFinite(v)) {
                          store.setColormap({ minSplDb: v, rangeMode: 'manual' });
                        }
                      }}
                    />
                  </div>
                  <div class="sbus-popover-row">
                    <label for="topbar-max-spl">Max SPL (dB)</label>
                    <input
                      type="number"
                      id="topbar-max-spl"
                      name="topbar-max-spl"
                      aria-label="Manual Max SPL (dB)"
                      step="3"
                      ?disabled=${isRelative}
                      title=${offTitle ?? ''}
                      data-testid="topbar-max-spl"
                      .value=${String(cmap.maxSplDb)}
                      @input=${(ev: Event) => {
                        const v = Number((ev.target as HTMLInputElement).value);
                        if (Number.isFinite(v)) {
                          store.setColormap({ maxSplDb: v, rangeMode: 'manual' });
                        }
                      }}
                    />
                  </div>
                </div>
              `
            : nothing
        }

        <div class="sbus-xy-grid">
          <div class="sbus-popover-row">
            <label for="colormap-palette-select">Color Palette</label>
            <select
              id="colormap-palette-select"
              name="colormap-palette"
              data-testid="colormap-palette-select"
              ?disabled=${isRelative}
              title=${offTitle ?? ''}
              .value=${cmap.palette}
              @change=${(ev: Event) => {
                const palette = (ev.target as HTMLSelectElement).value as ColormapPaletteId;
                store.setColormap({ palette });
              }}
            >
              <option value="turbo" ?selected=${cmap.palette === 'turbo'}>Rainbow</option>
              <option value="inferno" ?selected=${cmap.palette === 'inferno'}>Thermal</option>
              <option value="viridis" ?selected=${cmap.palette === 'viridis'}>Viridis</option>
            </select>
          </div>

          <div class="sbus-popover-row">
            <label for="isoline-select">Isobar Contours</label>
            <select
              id="isoline-select"
              name="colormap-contours"
              data-testid="isoline-select"
              .value=${String(cmap.isolineStepDb)}
              @change=${(ev: Event) => {
                const step = Number((ev.target as HTMLSelectElement).value) as IsolineStepDb;
                store.setColormap({ isolineStepDb: step });
              }}
            >
              <option value="1" ?selected=${cmap.isolineStepDb === 1}>1 dB</option>
              <option value="2" ?selected=${cmap.isolineStepDb === 2}>2 dB</option>
              <option value="3" ?selected=${cmap.isolineStepDb === 3}>3 dB</option>
              <option value="6" ?selected=${cmap.isolineStepDb === 6}>6 dB</option>
              <option value="0" ?selected=${cmap.isolineStepDb === 0}>Off</option>
            </select>
          </div>
        </div>

        <div class="wss-popover-footer">
          <button
            type="button"
            class="sbus-tb-pill"
            data-testid="btn-colormap-stepped"
            aria-pressed=${String(cmap.stepped)}
            title=${offTitle ?? 'Toggle discrete dB isobar color bands vs. smooth gradient'}
            ?disabled=${isRelative}
            @click=${() => store.setColormap({ stepped: !cmap.stepped })}
          >
            Stepped Isobars: ${cmap.stepped ? 'ON' : 'OFF'}
          </button>
          <span class="wss-sim-time">Solver: ${computeTimeMs.toFixed(0)} ms</span>
        </div>
      </div>
    </div>
  `;
}
