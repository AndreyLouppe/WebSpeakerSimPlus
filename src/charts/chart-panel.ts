// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * `<wss-chart-panel>` Lit 3 Web Component rendering Virtual Microphone Magnitude,
 * Phase, Group Delay, Impulse Arrivals, Audience SPL Histogram, Levels against Distance, and live draggable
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
import type { ParametricEqBand } from 'stagebus/dsp';
import { css, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import '../export/picture-button.js';
import type { FineMapProvider, PictureDrawer } from '../export/picture-button.js';
import { pictureBandText, pictureFileName } from '../export/picture-caption.js';
import { renderChartPicture } from '../export/view-picture.js';
import { isGroupBypassed, readGlobalFilter } from '../model/filter-chain.js';
import { listActiveTexts } from '../model/object-sets.js';
import type { ProjectStore } from '../model/project-store.js';
import { resolveBandwidthOctaves } from '../physics/analysis-bands.js';
import type { SimulationSnapshot } from '../physics/sim-controller.js';
import { resolveSummationSettings } from '../physics/summation-mode.js';
import { WSS_DYNAMIC_TEST_IDS } from '../ui/test-ids.js';
import { nameUnusualSummation } from '../ui/topbar/summation-options.js';
import {
  createSplayGapEvent,
  findSplayGapOver,
  nameSplayGap,
  type SplayRegionShape,
} from '../viewport/splay-region-overlay.js';
import {
  buildLevelDistanceReadout,
  computeLevelDistanceBounds,
  explainMissingLevelLines,
  nameDistanceAxis,
  formatLevel,
  formatLevelChange,
  groupLinesByArea,
  listLevelLines,
  type LevelLine,
} from './level-distance-chart.js';
import {
  DEFAULT_DISTRIBUTION_CLASS_WIDTH_DB,
  DISTRIBUTION_CLASS_WIDTHS_DB,
  buildMicLegend,
  buildWssChartScene,
  buildWssCursorReadoutModel,
  computeAudienceDistribution,
  describeAboveWindow,
  explainMissingDistribution,
  type AudienceDistribution,
  type DistributionClassWidthDb,
  type SimPlotType,
} from './wss-chart-adapter.js';

const PLOT_TABS: readonly { readonly id: SimPlotType; readonly shortLabel: string }[] = [
  { id: 'magnitude', shortLabel: 'Response' },
  { id: 'phase', shortLabel: 'Phase' },
  { id: 'group-delay', shortLabel: 'Group delay' },
  { id: 'arrivals', shortLabel: 'Arrivals' },
  { id: 'histogram', shortLabel: 'Spread' },
  { id: 'level-distance', shortLabel: 'By distance' },
];

/** From here on, the pattern of a pure tone is finer than the points of a line. */
const FINE_PATTERN_HZ = 500;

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

/** `isAngled`: the section can come in at any side of a zone, so that nothing is its front. */
function renderLevelFigures(lines: readonly LevelLine[], isAngled: boolean): TemplateResult {
  const [first, last, change] = isAngled
    ? ['Start', 'end', 'From where the section enters the zone to where it leaves it']
    : ['Front', 'rear', 'From the front edge to the rear edge'];
  const edge = isAngled ? '' : ' edge';
  const areas = groupLinesByArea(lines);
  const nameStyle = ({ lineDash }: LevelLine): string =>
    lineDash.length === 0 ? 'solid' : lineDash[0] > 2 ? 'dashed' : 'dotted';
  return html`
    <div
      class="figures levels"
      data-testid="chart-level-figures"
      role="group"
      aria-label=${isAngled ? 'Level change along the section' : 'Level change from front to back'}
    >
      <div class="title"><span>${first} (dB)</span><span title=${change}>Change</span></div>
      ${areas.map(
        (own) => html`
          <div class="area" title=${own[0].areaName}>
            ${
              areas.length > 1
                ? html`<span
                    class="line-style"
                    aria-hidden="true"
                    style="border-top-style:${nameStyle(own[0])}"
                  ></span>`
                : nothing
            }
            <span class="name">${own[0].areaName}</span>
          </div>
          <dl>
            ${own.map(
              ({ surfaceId, groupId, name, color, frontDb, rearDb, changeDb }) => html`
                <div
                  title="${name}: ${formatLevel(frontDb)} dB at the ${first.toLowerCase()}${edge}, ${formatLevel(rearDb)} dB at the ${last}${edge}"
                >
                  <dt>
                    <span class="dot" aria-hidden="true" style="background:${color}"></span>
                    <span class="name">${name}</span>
                  </dt>
                  <dd>${formatLevel(frontDb)}</dd>
                  <dd data-testid=${WSS_DYNAMIC_TEST_IDS.levelChange(surfaceId, groupId)}>
                    ${formatLevelChange(changeDb)}
                  </dd>
                </div>
              `,
            )}
          </dl>
        `,
      )}
    </div>
  `;
}

/**
 * Acoustic response chart panel for WebSpeakerSim with plot mode tabs, magnitude span selector, histogram and level figures, and interactive EQ handles.
 */
@customElement('wss-chart-panel')
export class WssChartPanel extends SbusChartPanelBase {
  static styles = [
    sbusChartPanelStyles,
    css`
      :host {
        container: chart / inline-size;
        display: grid;
        grid-template: auto minmax(0, 1fr) / minmax(0, 1fr) auto;
      }

      .chart-header {
        grid-column: 1 / -1;
        min-height: 36px;
        height: 36px;
        padding: 0 10px 0 14px;
        gap: 16px;
        font-family: var(--sbus-font-sans, system-ui, sans-serif);
        font-size: 12px;
      }

      .header-left {
        align-self: stretch;
      }

      .tab-group {
        display: flex;
        align-self: stretch;
        gap: 16px;
        flex-shrink: 0;
      }

      .tab-btn,
      .tab-btn[data-active='true'] {
        padding: 2px 0 0;
        border: 0;
        border-bottom: 2px solid transparent;
        border-radius: 0;
        background: none;
        box-shadow: none;
        color: var(--sbus-text-muted, #979eab);
        font-size: 12px;
        font-weight: 400;
      }

      .tab-btn:hover {
        color: var(--sbus-text-primary, #f1f2f4);
      }

      .tab-btn[data-active='true'] {
        border-bottom-color: var(--sbus-accent, #d99a62);
        color: var(--sbus-text-primary, #f1f2f4);
        font-weight: 600;
      }

      .tab-btn::after {
        display: none;
      }

      .span-select {
        padding: 3px 22px 3px 8px;
        border-color: transparent;
        background-position: right 7px center;
        font-size: 12px;
      }

      .span-label {
        color: var(--sbus-text-muted, #979eab);
        font-size: 12px;
        margin-left: 10px;
      }

      /* In the empty strip between the header and the top of the graph */
      .chart-note {
        position: absolute;
        grid-area: 2 / 1 / 3 / 2;
        top: 0;
        right: 18px;
        z-index: 1;
        color: var(--sbus-text-muted, #94a3b8);
        font-size: 10px;
        line-height: 12px;
        white-space: nowrap;
        pointer-events: none;
      }

      /* Inside the graph, above the figures of the axis */
      .axis-name {
        position: absolute;
        grid-area: 2 / 1 / 3 / 2;
        right: 24px;
        bottom: 27px;
        z-index: 3;
        padding: 0 3px;
        background: rgb(11 12 14 / 0.75);
        color: var(--sbus-text-secondary, #cbd5e1);
        font-size: 10px;
        line-height: 13px;
        white-space: nowrap;
        pointer-events: none;
      }

      .splay-area {
        position: absolute;
        grid-area: 2 / 1 / 3 / 2;
        z-index: 3;
        overflow: hidden;
        pointer-events: none;
      }

      .splay-region {
        position: absolute;
        inset-block: 0;
        box-sizing: border-box;
        /* Two aims without an angle between them meet the ears at nearly the same place */
        min-width: 4px;
        border: solid #ffffff;
        border-width: 0 2px;
        background: rgb(255 255 255 / 0.18);
      }

      .splay-region span {
        position: absolute;
        bottom: 2px;
        left: 0;
        padding: 0 4px;
        background: rgb(6 9 17 / 0.85);
        color: #ffffff;
        font-size: 11px;
        font-weight: 600;
        line-height: 16px;
        white-space: nowrap;
      }

      .splay-region .at-right {
        right: 0;
        left: auto;
      }

      /* Stays in view when the tabs are wider than the panel */
      wss-picture-button {
        position: sticky;
        right: -10px;
        z-index: 1;
        margin: 1px -10px 1px auto;
        padding-inline: 6px 10px;
        background: var(--sbus-bg-header);
      }

      .legend-bar {
        display: flex;
        align-items: center;
        gap: 12px;
        font-size: 12px;
        font-variant-numeric: tabular-nums;
        color: var(--sbus-text-muted, #979eab);
        min-width: 0;
        overflow-x: auto;
        white-space: nowrap;
        scrollbar-width: none;
      }

      .legend-item {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        min-width: 0;
      }

      .legend-item .dot {
        flex-shrink: 0;
      }

      .mic-name {
        overflow: hidden;
        text-overflow: ellipsis;
      }

      /* Without room for both, the names stay: the levels are on the maps and in the panels */
      @container chart (max-width: 1080px) {
        .legend-bar:has(.legend-item:nth-of-type(2)) strong {
          display: none;
        }
      }

      @media (max-width: 720px) {
        .stage {
          touch-action: pan-y;
        }

        :host([data-handles]) .stage {
          touch-action: none;
        }
      }

      .sr-only {
        position: absolute;
        clip-path: inset(50%);
      }

      .legend-bar strong {
        color: var(--sbus-text-primary, #f1f2f4);
        font-weight: 600;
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

      .figures.levels {
        display: block;
        align-content: safe center;
      }

      /* Two figures need more room. A shadow at the edge tells that there is more to scroll to */
      .figures.levels {
        width: 200px;
        background:
          linear-gradient(var(--sbus-bg-surface, #12141a) 30%, transparent) top / 100% 24px local,
          linear-gradient(transparent, var(--sbus-bg-surface, #12141a) 70%) bottom / 100% 24px local,
          linear-gradient(rgb(148 163 184 / 0.35), transparent) top / 100% 8px scroll,
          linear-gradient(transparent, rgb(148 163 184 / 0.35)) bottom / 100% 8px scroll;
        background-repeat: no-repeat;
      }

      .levels .title {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
        color: var(--sbus-text-muted, #94a3b8);
      }

      .levels .area {
        display: flex;
        align-items: center;
        gap: 6px;
        margin-top: 4px;
        color: var(--sbus-text-primary, #eef0f3);
        font-weight: 600;
      }

      .levels .line-style {
        flex: none;
        width: 18px;
        border-top: 2px solid currentColor;
      }

      .levels dl {
        margin: 0;
      }

      .levels dl > div {
        display: flex;
        gap: 4px;
      }

      .levels dt {
        display: flex;
        flex: 1;
        align-items: center;
        gap: 6px;
        min-width: 0;
      }

      .levels .dot {
        flex: none;
        width: 7px;
        height: 7px;
        border-radius: 50%;
      }

      .levels .name {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .levels dd {
        flex: none;
        width: 40px;
        white-space: nowrap;
      }

      /* Out of the flow: in it, the grid would give the graph another cell */
      .level-empty {
        position: absolute;
        grid-area: 2 / 1 / 3 / 2;
        inset: 0;
        z-index: 3;
        width: fit-content;
        height: fit-content;
        margin: auto;
        padding: 0 12px;
        text-align: center;
        font-size: 12px;
        color: var(--sbus-text-secondary, #cbd5e1);
        pointer-events: none;
      }

      /* Too narrow for both: the graph comes first */
      @media (max-width: 640px) {
        .figures,
        .figures.levels {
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

  /** What lies between the aims of the selected line array; empty without one. */
  @property({ attribute: false })
  public splayRegions: readonly SplayRegionShape[] = [];

  /** The one that is highlighted here, in the section and in the inspector. */
  @property({ attribute: false })
  public splayGap: number | null = null;

  @state()
  public plotType: SimPlotType = 'magnitude';

  @state()
  private magSpanMode: MagnitudeSpanMode = 'auto-60';

  @state()
  private classWidthDb: DistributionClassWidthDb = DEFAULT_DISTRIBUTION_CLASS_WIDTH_DB;

  /** The last gap that was told. */
  private pointedGap: number | null = null;
  private subscribedStore: ProjectStore | null = null;
  private unsubscribeStore: (() => void) | null = null;

  public connectedCallback(): void {
    super.connectedCallback();
    // A second tap at the same place moves no cursor
    this.addEventListener('pointerdown', this.pointAtSplay);
  }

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
    this.toggleAttribute('data-handles', (this.getSelectedEqBands()?.eqBands.length ?? 0) > 0);
    if (changed.has('cursorDomainX') || changed.has('plotType')) this.pointAtSplay();
  }

  /** Tells which space between two aims of the line array is at the cursor of `Level / Distance`. */
  private readonly pointAtSplay = (): void => {
    const d = this.plotType === 'level-distance' ? this.cursorDomainX : null;
    const gap = d === null ? null : findSplayGapOver(this.splayRegions, d);
    const known = gap === null ? this.pointedGap : this.splayGap;
    if (gap !== known) this.dispatchEvent(createSplayGapEvent(gap));
    this.pointedGap = gap;
  };

  /** On screen only: the picture of the graph is drawn elsewhere. */
  private renderSplayRegion(lines: readonly LevelLine[]): TemplateResult | typeof nothing {
    const region = this.splayRegions.find(({ gap }) => gap === this.splayGap);
    if (!region) return nothing;
    const { xMin, xMax } = computeLevelDistanceBounds(lines);
    const shown = region.reach.filter(({ from, to }) => to >= xMin && from <= xMax);
    if (shown.length === 0) return nothing;
    const percent = (d: number): number =>
      (100 * (Math.max(xMin, Math.min(xMax, d)) - xMin)) / (xMax - xMin);
    // The name once, on the widest piece
    const widest = shown.reduce((most, next) =>
      next.to - next.from > most.to - most.from ? next : most,
    );
    const { left, right, top, bottom } = this.chartPadding;
    return html`
      <div class="splay-area" style="inset:${top}px ${right}px ${bottom}px ${left}px">
        ${shown.map((span) => {
          const [from, to] = [percent(span.from), percent(span.to)];
          return html`
            <div
              class="splay-region"
              data-testid="chart-splay-region"
              style="left:${from}%;width:${to - from}%"
            >
              ${
                span === widest
                  ? html`<span class=${from + to > 100 ? 'at-right' : ''}
                      >${nameSplayGap(region.gap)}</span
                    >`
                  : nothing
              }
            </div>
          `;
        })}
      </div>
    `;
  }

  /** The bands of the selected group, by its ID, or of the global filter, by `null`. */
  private getSelectedEqBands(): {
    readonly groupId: string | null;
    readonly eqBands: readonly ParametricEqBand[];
    readonly isBypassed: boolean;
  } | null {
    if (!this.store) return null;
    const { scene, selectedEntity } = this.store;
    if (selectedEntity?.kind === 'global-filter') {
      const { eqBands, bypassed } = readGlobalFilter(scene);
      return { groupId: null, eqBands, isBypassed: bypassed };
    }
    if (selectedEntity?.kind !== 'dsp-group') return null;
    const group = scene.dspGroups.find((g) => g.id === selectedEntity.id);
    if (!group) return null;
    return { groupId: group.id, eqBands: group.dsp.eqBands, isBypassed: isGroupBypassed(group) };
  }

  protected onEqBandDrag(detail: EqBandDragDetail): void {
    const selected = this.getSelectedEqBands();
    if (!selected) return;
    const { groupId, eqBands } = selected;
    const nextBands = eqBands.map((b, idx) =>
      idx === detail.bandIndex
        ? {
            ...b,
            frequencyHz: detail.frequency,
            gainDb: detail.gainDb,
            ...(detail.q !== undefined ? { q: detail.q } : {}),
          }
        : b,
    );
    if (groupId === null) {
      this.store.updateGlobalFilter({ eqBands: nextBands }, `chart-eq-global:${detail.bandIndex}`);
      return;
    }
    this.store.updateDspGroup(
      groupId,
      { dsp: { eqBands: nextBands } },
      `chart-eq:${groupId}:${detail.bandIndex}`,
    );
  }

  protected onEqBandDragEnd(): void {
    this.store?.endTransaction();
    super.onEqBandDragEnd();
  }

  protected buildChartScene(): ChartScene {
    const selected = this.getSelectedEqBands();
    // Without effect, a band gets no handle
    const eqBands = selected?.eqBands.map((band) =>
      selected.isBypassed ? { ...band, enabled: false } : band,
    );
    return buildWssChartScene({
      plotType: this.plotType,
      magSpanMode: this.magSpanMode,
      mics: this.store?.scene.virtualMics ?? [],
      responses: this.snapshot?.virtualMics ?? [],
      planGrid: this.snapshot?.planGrid ?? null,
      activeDspGroup: eqBands ? { dsp: { eqBands } } : null,
      classWidthDb: this.classWidthDb,
      scene: this.store?.scene,
      levelProfile: this.snapshot?.levelProfile,
    });
  }

  private listLevelLines(): LevelLine[] {
    return this.store ? listLevelLines(this.store.scene, this.snapshot?.levelProfile) : [];
  }

  protected buildCursorReadout(domainX: number, scene: ChartScene): CursorReadoutModel | null {
    if (this.plotType === 'level-distance') {
      const lines = this.listLevelLines();
      if (lines.length === 0) return null;
      const axis = nameDistanceAxis(this.store.scene) ? 'D' : 'x';
      return buildLevelDistanceReadout(lines, domainX, axis);
    }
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
    // These two show no microphone, and their bars and lines have colors of the microphones
    const hidesMics = this.plotType === 'histogram' || this.plotType === 'level-distance';
    const responses = hidesMics ? [] : (this.snapshot?.virtualMics ?? []);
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
                  @click=${(ev: Event) => {
                    this.plotType = tab.id;
                    this.clearCursor();
                    // In a narrow panel, brings the next tab into view: the header has no scroll bar
                    (ev.currentTarget as HTMLElement).scrollIntoView({
                      block: 'nearest',
                      inline: 'center',
                    });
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
                  <label class="sr-only" for="wss-mag-span-select">Span</label>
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
                      30 dB
                    </option>
                    <option value="auto-60" ?selected=${this.magSpanMode === 'auto-60'}>
                      60 dB
                    </option>
                    <option value="auto-80" ?selected=${this.magSpanMode === 'auto-80'}>
                      80 dB
                    </option>
                  </select>
                `
              : nothing
          }
          ${this.plotType === 'histogram' ? this.renderClassWidthSelect() : nothing}
        </div>
        <div class="legend-bar">
          ${buildMicLegend(mics, responses).map(
            ({ color, name, detail }, i) => html`
              <span class="legend-item" title="${name} ${detail}">
                <span class="dot" aria-hidden="true" style="background:${color}"></span>
                <span class="mic-name">${name}</span>
                <strong>${responses[i].broadbandSplADb.toFixed(1)} dBA</strong>
              </span>
            `,
          )}
        </div>
        <wss-picture-button
          .available=${Boolean(this.snapshot?.planGrid)}
          .whenFineMap=${this.whenFineMap}
          .preparePicture=${this.preparePicture}
        ></wss-picture-button>
      </div>
    `;
  }

  private readonly preparePicture = (): PictureDrawer => {
    const { cssWidth, cssHeight } = this.canvasController.dimensions;
    const { plotType, magSpanMode, classWidthDb, store } = this;
    return (snapshot) => {
      const { scene, colormap } = store;
      const canvas = renderChartPicture({
        plotType,
        magSpanMode,
        classWidthDb,
        scene,
        snapshot,
        colormap,
        now: new Date(),
        speakerMap: store.getSpeakerMap(),
        cssWidth,
        cssHeight,
      });
      const band = pictureBandText(scene, plotType);
      return {
        canvas,
        fileName: pictureFileName(scene.name, plotType, band, listActiveTexts(scene)),
      };
    };
  };

  /**
   * Above the graph of the magnitudes: how high the zoom is left, and what the next tabs add up in another way.
   */
  private renderMagnitudeNote(): TemplateResult | typeof nothing {
    const above = describeAboveWindow(this.snapshot?.virtualMics ?? [], this.magSpanMode);
    const name = this.store
      ? nameUnusualSummation(resolveSummationSettings(this.store.scene).mode)
      : null;
    if (!above && !name) return nothing;
    return html`
      <div class="chart-note">
        ${above && html`<span data-testid="chart-above-note">${above}${name ? ' · ' : ''}</span>`}
        ${
          name &&
          html`<span data-testid="chart-summation-note"
            >${name} between sources. Phase, group delay, arrivals and .frd export: always with
            phase.</span
          >`
        }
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
    ${this.plotType === 'magnitude' ? this.renderMagnitudeNote() : nothing}
    ${this.plotType === 'level-distance' ? this.renderLevelDistance() : nothing}`;
  }

  /** Column of figures and note, or the reason why the graph is empty. */
  private renderLevelDistance(): TemplateResult | typeof nothing {
    if (!this.store) return nothing;
    const { scene } = this.store;
    const lines = this.listLevelLines();
    if (lines.length === 0) {
      const reason = explainMissingLevelLines(scene, this.snapshot?.levelProfile);
      return reason
        ? html`<div class="level-empty" data-testid="chart-level-empty">${reason}</div>`
        : nothing;
    }
    const axisName = nameDistanceAxis(scene);
    const band = scene.bandSelection;
    const note =
      band.kind !== 'single'
        ? 'Broadband hides missing highs: also look at 4 kHz, 1/3 octave'
        : band.frequencyHz >= FINE_PATTERN_HZ && resolveBandwidthOctaves(band) === 0
          ? 'Pure tone: pattern too fine to draw, 1/3 octave reads better'
          : '';
    return html`
      ${this.renderSplayRegion(lines)} ${renderLevelFigures(lines, axisName !== null)}
      ${axisName && html`<div class="axis-name" data-testid="chart-axis-name">${axisName}</div>`}
      ${note && html`<div class="chart-note" data-testid="chart-level-note">${note}</div>`}
    `;
  }

  private renderFigures(): TemplateResult {
    const planGrid = this.snapshot?.planGrid ?? null;
    const distribution = computeAudienceDistribution(planGrid, this.classWidthDb);
    if (distribution) return renderDistributionFigures(distribution);
    return html`
      <div class="figures empty" data-testid="chart-hist-figures">
        ${explainMissingDistribution(this.store.scene, planGrid)}
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'wss-chart-panel': WssChartPanel;
  }
}
