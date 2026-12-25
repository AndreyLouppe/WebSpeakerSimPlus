// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * `<wss-chart-panel>` Lit 3 Web Component rendering Virtual Microphone Magnitude,
 * Phase, Group Delay, Impulse Arrivals, Audience SPL Histogram, and live draggable
 * DSP Group EQ handles via `stagebus/charts`.
 */

import {
  SbusChartPanelBase,
  sbusChartPanelStyles,
  type ChartScene,
  type CursorReadoutModel,
  type EqBandDragDetail,
  type MagnitudeSpanMode,
} from 'stagebus/charts';
import { css, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import '../export/picture-button.js';
import type { DrawnPicture, FineMapProvider } from '../export/picture-button.js';
import { pictureBandText, pictureFileName } from '../export/picture-caption.js';
import { renderChartPicture } from '../export/view-picture.js';
import type { ProjectStore } from '../model/project-store.js';
import type { DspGroup, ProjectScene } from '../model/project-types.js';
import type { SimulationSnapshot } from '../physics/sim-controller.js';
import { resolveSummationSettings } from '../physics/summation-mode.js';
import { CELL_MASK_AUDIENCE, type PlanGridResult } from '../physics/summation-solver.js';
import { nameUnusualSummation } from '../ui/topbar/summation-options.js';
import {
  DEFAULT_DISTRIBUTION_CLASS_WIDTH_DB,
  DISTRIBUTION_CLASS_WIDTHS_DB,
  buildMicLegend,
  buildWssChartScene,
  buildWssCursorReadoutModel,
  computeAudienceDistribution,
  type AudienceDistribution,
  type DistributionClassWidthDb,
  type SimPlotType,
} from './wss-chart-adapter.js';

const PLOT_TABS: readonly { readonly id: SimPlotType; readonly shortLabel: string }[] = [
  { id: 'magnitude', shortLabel: 'Magnitude (dB)' },
  { id: 'phase', shortLabel: 'Phase (°)' },
  { id: 'group-delay', shortLabel: 'Group Delay' },
  { id: 'arrivals', shortLabel: 'Arrivals' },
  { id: 'histogram', shortLabel: 'SPL Histogram' },
];

const formatDb = (valueDb: number): string => `${valueDb.toFixed(1)} dB`;
/** A few points out of thousands must not read as none, nor nearly all of them as all. */
function formatPercent(percent: number): string {
  if (percent > 0 && percent < 0.05) return '<0.1%';
  if (percent < 100 && percent >= 99.95) return '>99.9%';
  return `${percent.toFixed(1)}%`;
}

function renderFigure(label: string, testId: string, text: string, good = false): TemplateResult {
  return html`
    <dt>${label}</dt>
    <dd class=${good ? 'good' : nothing} data-testid=${testId}>${text}</dd>
  `;
}

function renderDistributionFigures(d: AudienceDistribution): TemplateResult {
  return html`
    <dl class="figures" data-testid="chart-hist-figures" aria-label="Audience SPL distribution">
      ${renderFigure('Average', 'dist-average', formatDb(d.averageDb))}
      ${renderFigure('Std deviation', 'dist-std-dev', formatDb(d.stdDevDb))}
      ${renderFigure('Minimum', 'dist-min', formatDb(d.minDb))}
      ${renderFigure('Maximum', 'dist-max', formatDb(d.maxDb))}
      ${renderFigure(
        'Within ±3 dB',
        'dist-within-3',
        formatPercent(d.within3DbPercent),
        d.within3DbPercent >= 75,
      )}
      ${renderFigure(
        'Within ±6 dB',
        'dist-within-6',
        formatPercent(d.within6DbPercent),
        d.within6DbPercent >= 90,
      )}
      ${renderFigure('Points', 'dist-points', String(d.pointCount))}
      ${renderFigure('In the graph', 'dist-included', formatPercent(d.includedPercent))}
      <dd class="outside" data-testid="dist-outside">
        above ${formatPercent(d.abovePercent)} · below ${formatPercent(d.belowPercent)}
      </dd>
    </dl>
  `;
}

/** Says why there are no figures; nothing before the first map has arrived. */
function explainMissingFigures(scene: ProjectScene, planGrid: PlanGridResult | null): string {
  if (!planGrid) return '';
  if (!scene.surfaces.some((zone) => zone.enabled && zone.role === 'audience')) {
    return 'No audience zone';
  }
  return planGrid.surfaceMask.includes(CELL_MASK_AUDIENCE)
    ? 'No sound in the audience'
    : 'No point of the map in the audience zone';
}

/**
 * Acoustic response chart panel for WebSpeakerSim with plot mode tabs, magnitude span selector, histogram figures, and interactive EQ handles.
 */
@customElement('wss-chart-panel')
export class WssChartPanel extends SbusChartPanelBase {
  static styles = [
    sbusChartPanelStyles,
    css`
      :host {
        display: grid;
        grid-template: auto minmax(0, 1fr) / minmax(0, 1fr) auto;
      }

      .chart-header {
        grid-column: 1 / -1;
        min-height: 29px;
        height: 30px;
        padding: 4px 10px;
        font-size: 11px;
      }

      .tab-group {
        display: flex;
        align-items: center;
        gap: 4px;
        flex-shrink: 0;
      }

      .tab-btn {
        padding: 2px 8px;
        font-size: 10.5px;
      }

      .span-select {
        padding: 1px 22px 1px 6px;
        background-position: right 6px center;
        font-size: 10.5px;
        margin-left: 4px;
      }

      .span-label {
        color: var(--sbus-text-muted, #94a3b8);
        font-size: 10px;
        margin-left: 6px;
      }

      /* In the empty strip between the header and the top of the graph */
      .summation-note {
        position: absolute;
        grid-area: 2 / 1;
        top: 0;
        right: 18px;
        z-index: 1;
        color: var(--sbus-text-muted, #94a3b8);
        font-size: 10px;
        line-height: 12px;
        white-space: nowrap;
        pointer-events: none;
      }

      /* Stays in view when the tabs are wider than the panel */
      wss-picture-button {
        position: sticky;
        right: 0;
        z-index: 1;
        margin: 1px 0 1px auto;
      }

      .legend-bar {
        display: flex;
        align-items: center;
        gap: 12px;
        font-size: 10.5px;
        color: var(--sbus-text-secondary, #cbd5e1);
        font-family: var(--sbus-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
        min-width: 0;
        overflow-x: auto;
        white-space: nowrap;
        scrollbar-width: none;
      }

      .legend-bar::-webkit-scrollbar {
        display: none;
      }

      .figures {
        display: grid;
        grid-template-columns: 1fr auto;
        align-content: space-evenly;
        align-items: baseline;
        box-sizing: border-box;
        width: 176px;
        margin: 0;
        padding: 4px 10px;
        overflow-y: auto;
        border-left: 1px solid var(--sbus-border-subtle, #272b33);
        font-size: 11px;
        line-height: 16px;
        color: var(--sbus-text-secondary, #cbd5e1);
      }

      .figures dd {
        margin: 0;
        text-align: right;
        font-family: var(--sbus-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
        color: var(--sbus-text-primary, #eef0f3);
      }

      .figures dd.good {
        color: var(--sbus-success, #4cc382);
      }

      .figures dd.outside {
        grid-column: 1 / -1;
        font-size: 10px;
        color: var(--sbus-text-muted, #94a3b8);
      }

      .figures.empty {
        grid-template-columns: 1fr;
        text-align: center;
        color: var(--sbus-text-muted, #94a3b8);
      }

      /* Too narrow for both: the graph comes first */
      @media (max-width: 640px) {
        .figures {
          display: none;
        }
      }
    `,
  ];

  @property({ attribute: false })
  public store!: ProjectStore;

  @property({ attribute: false })
  public snapshot: SimulationSnapshot | null = null;

  @property({ type: Number })
  public revision = 0;

  /** Gives the fine map of the scene as it is, for a picture. */
  @property({ attribute: false })
  public whenFineMap!: FineMapProvider;

  @state()
  public plotType: SimPlotType = 'magnitude';

  @state()
  private magSpanMode: MagnitudeSpanMode = 'auto-60';

  @state()
  private classWidthDb: DistributionClassWidthDb = DEFAULT_DISTRIBUTION_CLASS_WIDTH_DB;

  private subscribedStore: ProjectStore | null = null;
  private unsubscribeStore: (() => void) | null = null;

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    if (this.unsubscribeStore) {
      this.unsubscribeStore();
      this.unsubscribeStore = null;
      this.subscribedStore = null;
    }
  }

  protected updated(changed: Map<string, unknown>): void {
    if (this.store !== this.subscribedStore) {
      if (this.unsubscribeStore) {
        this.unsubscribeStore();
        this.unsubscribeStore = null;
      }
      this.subscribedStore = this.store ?? null;
      if (this.subscribedStore) {
        this.unsubscribeStore = this.subscribedStore.subscribe(() => {
          this.requestUpdate();
          this.requestChartRepaint();
        });
      }
    }
    super.updated(changed);
  }

  private getSelectedDspGroup(): DspGroup | null {
    if (!this.store || this.store.selectedEntity?.kind !== 'dsp-group') {
      return null;
    }
    const groupId = this.store.selectedEntity.id;
    return this.store.scene.dspGroups.find((g) => g.id === groupId) ?? null;
  }

  protected onEqBandDrag(detail: EqBandDragDetail): void {
    const grp = this.getSelectedDspGroup();
    if (!grp) return;
    const nextBands = grp.dsp.eqBands.map((b, idx) =>
      idx === detail.bandIndex
        ? {
            ...b,
            frequencyHz: detail.frequency,
            gainDb: detail.gainDb,
            ...(detail.q !== undefined ? { q: detail.q } : {}),
          }
        : b,
    );
    this.store.updateDspGroup(
      grp.id,
      { dsp: { eqBands: nextBands } },
      `chart-eq:${grp.id}:${detail.bandIndex}`,
    );
  }

  protected onEqBandDragEnd(): void {
    this.store?.endTransaction();
    super.onEqBandDragEnd();
  }

  protected buildChartScene(): ChartScene {
    return buildWssChartScene({
      plotType: this.plotType,
      magSpanMode: this.magSpanMode,
      mics: this.store?.scene.virtualMics ?? [],
      responses: this.snapshot?.virtualMics ?? [],
      planGrid: this.snapshot?.planGrid ?? null,
      activeDspGroup: this.getSelectedDspGroup(),
      classWidthDb: this.classWidthDb,
    });
  }

  protected buildCursorReadout(domainX: number, scene: ChartScene): CursorReadoutModel | null {
    return buildWssCursorReadoutModel(
      this.plotType,
      domainX,
      this.store?.scene.virtualMics ?? [],
      this.snapshot?.virtualMics ?? [],
      this.snapshot?.planGrid ?? null,
      scene.axis.bounds,
      this.classWidthDb,
    );
  }

  private handleTablistKeyDown = (ev: KeyboardEvent): void => {
    if (typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype) {
      return;
    }
    const count = PLOT_TABS.length;
    const currentIdx = PLOT_TABS.findIndex((t) => t.id === this.plotType);
    let nextIdx = -1;
    if (ev.key === 'ArrowRight') {
      nextIdx = (currentIdx + 1) % count;
    } else if (ev.key === 'ArrowLeft') {
      nextIdx = (currentIdx - 1 + count) % count;
    } else if (ev.key === 'Home') {
      nextIdx = 0;
    } else if (ev.key === 'End') {
      nextIdx = count - 1;
    }
    if (nextIdx < 0) return;
    ev.preventDefault();
    this.plotType = PLOT_TABS[nextIdx].id;
    this.clearCursor();
    void this.updateComplete.then(() => {
      const buttons = this.renderRoot.querySelectorAll<HTMLButtonElement>('[role="tab"]');
      buttons[nextIdx]?.focus();
    });
  };

  protected renderHeader(): TemplateResult {
    // The histogram shows no microphone, and its bars have colors of the microphones
    const responses = this.plotType === 'histogram' ? [] : (this.snapshot?.virtualMics ?? []);
    const mics = this.store?.scene.virtualMics ?? [];

    return html`
      <div class="chart-header">
        <div class="header-left">
          <div
            class="tab-group"
            role="tablist"
            focusgroup="tablist nomemory"
            aria-label="Acoustic response plot view"
            @keydown=${this.handleTablistKeyDown}
          >
            ${PLOT_TABS.map((tab) => {
              const selected = this.plotType === tab.id;
              return html`
                <button
                  type="button"
                  role="tab"
                  class="tab-btn"
                  aria-selected=${String(selected)}
                  data-active=${String(selected)}
                  ?focusgroupstart=${selected}
                  tabindex=${selected ? '0' : '-1'}
                  @click=${() => {
                    this.plotType = tab.id;
                    this.clearCursor();
                  }}
                >
                  ${tab.shortLabel}
                </button>
              `;
            })}
          </div>
          ${
            this.plotType === 'magnitude'
              ? html`
                  <label class="span-label" for="wss-mag-span-select">Span:</label>
                  <select
                    id="wss-mag-span-select"
                    name="chart-mag-span"
                    class="span-select"
                    data-testid="chart-mag-span-select"
                    title="Vertical dB span for Magnitude plot"
                    .value=${this.magSpanMode}
                    @change=${(ev: Event) => {
                      this.magSpanMode = (ev.target as HTMLSelectElement)
                        .value as MagnitudeSpanMode;
                    }}
                  >
                    <option value="auto-30" ?selected=${this.magSpanMode === 'auto-30'}>
                      30 dB (Zoom)
                    </option>
                    <option value="auto-60" ?selected=${this.magSpanMode === 'auto-60'}>
                      60 dB (Std)
                    </option>
                    <option value="auto-80" ?selected=${this.magSpanMode === 'auto-80'}>
                      80 dB (Wide)
                    </option>
                  </select>
                `
              : nothing
          }
          ${this.plotType === 'histogram' ? this.renderClassWidthSelect() : nothing}
        </div>
        <div class="legend-bar">
          ${buildMicLegend(mics, responses).map(
            ({ color, name, detail }) => html`
              <span class="legend-item">
                <span class="dot" aria-hidden="true" style="background:${color}"></span>
                ${name} ${detail}
              </span>
            `,
          )}
        </div>
        <wss-picture-button
          .available=${Boolean(this.snapshot?.planGrid)}
          .whenFineMap=${this.whenFineMap}
          .drawPicture=${this.drawPicture}
        ></wss-picture-button>
      </div>
    `;
  }

  private readonly drawPicture = (snapshot: SimulationSnapshot): DrawnPicture => {
    const { cssWidth, cssHeight } = this.canvasController.dimensions;
    if (cssWidth <= 0 || cssHeight <= 0) throw new Error('The view is closed.');
    const { plotType } = this;
    const { scene, colormap } = this.store;
    const canvas = renderChartPicture({
      plotType,
      magSpanMode: this.magSpanMode,
      classWidthDb: this.classWidthDb,
      scene,
      snapshot,
      colormap,
      now: new Date(),
      speakerMap: this.store.getSpeakerMap(),
      cssWidth,
      cssHeight,
    });
    const band = pictureBandText(scene, plotType);
    return { canvas, fileName: pictureFileName(scene.name, plotType, band) };
  };

  /** Outside the default mode, this tab and the next ones do not show the same sum. */
  private renderSummationNote(): TemplateResult | typeof nothing {
    const name = this.store
      ? nameUnusualSummation(resolveSummationSettings(this.store.scene).mode)
      : null;
    if (!name) return nothing;
    return html`
      <div class="summation-note" data-testid="chart-summation-note">
        ${name} between sources. Phase, group delay, arrivals and .frd export: always with phase.
      </div>
    `;
  }

  private renderClassWidthSelect(): TemplateResult {
    return html`
      <label class="span-label" for="wss-hist-class-select">Class:</label>
      <select
        id="wss-hist-class-select"
        name="chart-hist-class"
        class="span-select"
        data-testid="chart-hist-class-select"
        title="Class width of the SPL histogram"
        .value=${String(this.classWidthDb)}
        @change=${(ev: Event) => {
          const width = Number((ev.target as HTMLSelectElement).value);
          this.classWidthDb = width as DistributionClassWidthDb;
        }}
      >
        ${DISTRIBUTION_CLASS_WIDTHS_DB.map(
          (width) =>
            html`<option value=${width} ?selected=${width === this.classWidthDb}>
              ${width} dB
            </option>`,
        )}
      </select>
    `;
  }

  public render(): TemplateResult<1> {
    return html`${super.render()}${this.plotType === 'histogram' ? this.renderFigures() : nothing}
    ${this.plotType === 'magnitude' ? this.renderSummationNote() : nothing}`;
  }

  private renderFigures(): TemplateResult {
    const planGrid = this.snapshot?.planGrid ?? null;
    const distribution = computeAudienceDistribution(planGrid, this.classWidthDb);
    if (distribution) return renderDistributionFigures(distribution);
    return html`
      <div class="figures empty" data-testid="chart-hist-figures">
        ${explainMissingFigures(this.store.scene, planGrid)}
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'wss-chart-panel': WssChartPanel;
  }
}
