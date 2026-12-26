// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** "Auto splay…" in the inspector of a line array: choices, progress, and what the proposal would change. */

import { css, html, nothing, type TemplateResult } from 'lit';
import { live } from 'lit/directives/live.js';
import { formatFixed, formatShort } from '../../model/format-number.js';
import type { LineArrayInstance } from '../../model/project-types.js';
import type { SplayBand, SplayFigures, SplayStrategy } from '../../physics/auto-splay.js';
import { SPLAY_LOWS, SPLAY_STARTING_POINT } from '../../physics/splay-texts.js';
import type { AutoSplaySession, SplayPhase } from '../auto-splay-session.js';
import { WSS_DYNAMIC_TEST_IDS } from '../test-ids.js';

const STRATEGIES: readonly { readonly value: SplayStrategy; readonly label: string }[] = [
  { value: 'free', label: 'Free angles' },
  { value: 'arcuate', label: 'One angle' },
  { value: 'spiral', label: 'Growing angles' },
];

const CHOICES =
  'Free: each angle for itself, none smaller than the one above. One angle: all alike. Growing: each larger by the same step.';
const SPREAD =
  'Spread: how far the level differs from place to place along the axis. Less is more even.';

/** Styles of the panel, inside those of the inspector. */
export const autoSplayStyles = css`
  .as-panel,
  .as-closed {
    margin: 6px 0 8px;
  }

  .as-panel {
    padding: 6px 8px;
    border: 1px solid var(--_sbus-border-strong);
    border-radius: var(--_sbus-radius-md);
    font-size: 11px;
    line-height: 1.35;
    color: var(--_sbus-text-secondary);
  }

  .as-zones {
    display: grid;
    gap: 2px;
    margin: 0 0 6px;
    padding: 0;
    border: 0;
  }

  .as-zones .sbus-check-label {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .as-row {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 6px;
  }

  .as-row > :is(select, progress, .sbus-btn-primary) {
    flex: 1;
    min-width: 0;
  }

  .as-note {
    margin-top: 6px;
  }

  .as-result {
    margin-top: 8px;
    padding-top: 6px;
    border-top: 1px solid var(--_sbus-border-subtle);
  }

  .as-result:focus {
    outline: none;
  }

  .as-result .is-main {
    color: var(--_sbus-text-primary);
    font-weight: 600;
  }

  .as-result .is-warning {
    color: var(--_sbus-warning);
  }

  /* In sight while the figures above are read. The pane keeps 16px free below its content */
  .as-result .as-row {
    position: sticky;
    bottom: -16px;
    padding: 4px 0;
    margin-top: 4px;
    background: var(--_sbus-bg-panel);
  }

  /* Read down the columns, as the boxes hang */
  .as-angles {
    columns: 3;
    column-gap: 10px;
    margin: 5px 0;
    padding: 0;
    list-style: none;
    font-family: var(--_sbus-font-mono);
    font-size: 10px;
  }

  .as-angles li {
    display: flex;
    justify-content: space-between;
    break-inside: avoid;
    white-space: nowrap;
  }

  .as-angles .as-number {
    color: var(--_sbus-text-muted);
  }

  .as-result strong {
    color: var(--_sbus-text-primary);
  }

  .as-bands {
    width: 100%;
    border-collapse: collapse;
    font-family: var(--_sbus-font-mono);
    font-size: 10px;
  }

  .as-bands :is(th, td) {
    padding: 0 0 0 4px;
    text-align: right;
    white-space: nowrap;
    font-weight: 400;
  }

  .as-bands thead th {
    color: var(--_sbus-text-muted);
  }

  .as-bands :is(th, td):first-child {
    padding-left: 0;
    text-align: left;
  }

  .as-bands tbody tr:first-child > * {
    padding-top: 3px;
  }

  .as-bands .is-better {
    color: var(--_sbus-text-primary);
    font-weight: 700;
  }
`;

/** Renders the button, and under it the panel while it is open for `la`. */
export function renderAutoSplay(la: LineArrayInstance, session: AutoSplaySession): TemplateResult {
  const isOpen = session.isOpenFor(la.id);
  return html`
    <button
      class="sbus-btn sbus-btn-xs ${isOpen ? '' : 'as-closed'}"
      data-testid="btn-auto-splay"
      aria-expanded=${String(isOpen)}
      title="Propose tilt and angles for an even level along the axis of this array"
      @click=${() => (isOpen ? session.close() : session.open(la.id))}
    >
      ${isOpen ? 'Close auto splay' : 'Auto splay…'}
    </button>
    ${isOpen ? renderPanel(la, session) : nothing}
  `;
}

function renderPanel(la: LineArrayInstance, session: AutoSplaySession): TemplateResult {
  const { choice, phase } = session;
  const zones = session.listZones(la);
  const obstacle = session.findObstacle(la);
  const isRunning = phase.kind === 'running';
  return html`
    <div class="as-panel" data-testid="as-panel" role="group" aria-label="Auto splay">
      ${
        zones.length === 0
          ? nothing
          : html`<fieldset class="as-zones" aria-label="Audience to cover">
              ${zones.map(
                ({ id, name }) => html`
                  <label class="sbus-check-label">
                    <input
                      type="checkbox"
                      name="as-zone"
                      data-testid=${WSS_DYNAMIC_TEST_IDS.autoSplayZone(id)}
                      .checked=${live(!choice.leftOutZoneIds.includes(id))}
                      @change=${(ev: Event) => {
                        const others = choice.leftOutZoneIds.filter((zoneId) => zoneId !== id);
                        const isTicked = (ev.target as HTMLInputElement).checked;
                        session.choose({ leftOutZoneIds: isTicked ? others : [...others, id] });
                      }}
                    />
                    ${name}
                  </label>
                `,
              )}
            </fieldset>`
      }
      <div class="as-row" style="margin-top:0">
        <select
          name="as-strategy"
          aria-label="Angles to propose"
          data-testid="as-strategy"
          .value=${live(choice.strategy)}
          @change=${(ev: Event) =>
            session.choose({
              strategy: (ev.target as HTMLSelectElement).value as SplayStrategy,
            })}
        >
          ${STRATEGIES.map(
            ({ value, label }) =>
              html`<option value=${value} ?selected=${value === choice.strategy}>${label}</option>`,
          )}
        </select>
        <label class="sbus-check-label">
          <input
            type="checkbox"
            name="as-keep-tilt"
            data-testid="as-keep-tilt"
            .checked=${live(choice.keepTilt)}
            @change=${(ev: Event) =>
              session.choose({ keepTilt: (ev.target as HTMLInputElement).checked })}
          />
          Keep the tilt
        </label>
      </div>
      <div class="as-note">${CHOICES}</div>
      <div class="as-row">
        ${
          isRunning
            ? html`<progress max="100" .value=${phase.percent} aria-label="Calculating"></progress>
                <button
                  class="sbus-btn sbus-btn-xs"
                  data-testid="btn-as-stop"
                  @click=${() => session.stop()}
                >
                  Stop
                </button>`
            : html`<button
                class="sbus-btn sbus-btn-xs ${phase.kind === 'done' ? '' : 'sbus-btn-primary'}"
                data-testid="btn-as-run"
                ?disabled=${obstacle !== null}
                @click=${() => void session.calculate()}
              >
                ${phase.kind === 'done' ? 'Calculate again' : 'Calculate'}
              </button>`
        }
      </div>
      <div role="status">
        ${
          obstacle === null
            ? nothing
            : html`<div class="as-note is-warning" data-testid="as-obstacle">${obstacle}</div>`
        }
        ${
          phase.kind === 'ready' && phase.note
            ? html`<div class="as-note" data-testid="as-note">${phase.note}</div>`
            : nothing
        }
      </div>
      ${phase.kind === 'done' ? renderResult(phase, session) : nothing}
    </div>
  `;
}

function renderResult(
  { present, proposal, remarks }: Extract<SplayPhase, { kind: 'done' }>,
  session: AutoSplaySession,
): TemplateResult {
  const { array, before, after } = proposal;
  const isBetter = array !== present;
  return html`
    <div class="as-result" data-testid="as-result" tabindex="-1" role="group" aria-label="Proposal">
      ${
        isBetter
          ? html`
              <div class="is-main" data-testid="as-summary">${summarize(before, after)}</div>
              ${renderAngles(present, array)}
            `
          : html`<div class="is-main" data-testid="as-summary">${remarks[0]}</div>`
      }
      ${renderBands(before, isBetter ? after : null)}
      <div class="as-note">${SPREAD}</div>
      ${(isBetter ? remarks : remarks.slice(1)).map(
        (remark) => html` <div class="as-note is-warning" data-testid="as-remark">${remark}</div> `,
      )}
      <div class="as-note" data-testid="as-lows">${SPLAY_LOWS}</div>
      <div class="as-note">${SPLAY_STARTING_POINT}.</div>
      <div class="as-row">
        ${
          isBetter
            ? html`<button
                class="sbus-btn sbus-btn-xs sbus-btn-primary"
                data-testid="btn-as-apply"
                @click=${() => session.apply()}
              >
                Apply
              </button>`
            : nothing
        }
        <button
          class="sbus-btn sbus-btn-xs"
          data-testid="btn-as-discard"
          @click=${() => session.discard()}
        >
          ${isBetter ? 'Discard' : 'OK'}
        </button>
      </div>
    </div>
  `;
}

/** Evenness and level together: an even level can be even because it is low everywhere. */
function summarize(before: SplayFigures, after: SplayFigures): string {
  const mean = (figures: SplayFigures, read: (band: SplayBand) => number): number =>
    figures.bands.reduce((sum, band) => sum + read(band), 0) / figures.bands.length;
  const spread = ({ spreadDb }: SplayBand): number => spreadDb;
  const levelDb = mean(after, ({ meanDb }) => meanDb) - mean(before, ({ meanDb }) => meanDb);
  const [was, is] = [before, after].map((figures) => formatFixed(mean(figures, spread), 1));
  const change = Number(formatFixed(levelDb, 1));
  const level =
    change === 0
      ? 'as loud'
      : `${formatFixed(Math.abs(change), 1)} dB ${change < 0 ? 'quieter' : 'louder'}`;
  return `Spread ${was} → ${is} dB, ${level} on average`;
}

function renderAngles(present: LineArrayInstance, next: LineArrayInstance): TemplateResult {
  const change = (from: number, to: number): TemplateResult =>
    from === to
      ? html`<span>${formatShort(from)}°</span>`
      : html`<span>${formatShort(from)} → <strong>${formatShort(to)}°</strong></span>`;
  return html`
    <div data-testid="as-tilt">Tilt ${change(present.tiltDeg, next.tiltDeg)}. Splay by box:</div>
    <ol class="as-angles" data-testid="as-angles">
      ${next.boxes.map(({ splayDeg }, i) =>
        i === 0
          ? nothing
          : html`<li>
              <span class="as-number">${i + 1}</span>
              ${change(present.boxes[i].splayDeg, splayDeg)}
            </li>`,
      )}
    </ol>
  `;
}

function renderBands(before: SplayFigures, after: SplayFigures | null): TemplateResult {
  const depth = ({ meanDb, weakest }: SplayBand): number => weakest.db - meanDb;
  /** Bold and ticked when it is better than `other`, by what can be read. */
  const figure = (
    band: SplayBand,
    other: SplayBand | undefined,
    read: (band: SplayBand) => number,
    isMoreBetter: boolean,
  ): TemplateResult => {
    const text = formatFixed(read(band), 1);
    const gain = other ? Number(text) - Number(formatFixed(read(other), 1)) : 0;
    const isBetter = isMoreBetter ? gain > 0 : gain < 0;
    return isBetter ? html`<td class="is-better">✓${text}</td>` : html`<td>${text}</td>`;
  };
  const cells = (band: SplayBand, other?: SplayBand): TemplateResult => html`
    ${figure(band, other, ({ meanDb }) => meanDb, true)}
    ${figure(band, other, ({ spreadDb }) => spreadDb, false)} ${figure(band, other, depth, true)}
    <td>${formatFixed(band.weakest.distanceM, 1)}</td>
  `;
  return html`
    <table class="as-bands" data-testid="as-bands">
      <thead>
        <tr>
          <th>${after ? '✓ better' : 'dB'}</th>
          <th></th>
          <th title="Mean level in dB SPL">Mean</th>
          <th title="Standard deviation over the places, in dB: less is more even">Spread</th>
          <th title="The weakest place against the mean, in dB">Weakest</th>
          <th title="Distance of the weakest place along the axis, in meters">at m</th>
        </tr>
      </thead>
      ${before.bands.map((band, i) => {
        const next = after?.bands[i];
        return html`
          <tbody data-testid=${WSS_DYNAMIC_TEST_IDS.autoSplayBand(band.centerHz)}>
            <tr>
              <th scope="row">${band.centerHz / 1000} kHz</th>
              <td>${next ? 'now' : ''}</td>
              ${cells(band, next)}
            </tr>
            ${
              next
                ? html`<tr>
                    <th></th>
                    <td>new</td>
                    ${cells(next, band)}
                  </tr>`
                : nothing
            }
          </tbody>
        `;
      })}
    </table>
  `;
}
