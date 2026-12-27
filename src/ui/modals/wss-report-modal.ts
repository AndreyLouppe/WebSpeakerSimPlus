// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** `<wss-report-modal>`: choice of the sections of the report, its preview, printing and saving. */

import { sbusControlsCss, sbusTokensCss } from 'stagebus/ui';
import { slugify } from 'stagebus/utils';
import { LitElement, css, html, nothing, type PropertyValues } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { downloadBlob } from '../../export/picture-button.js';
import { renderReportHtml, type ReportPicture } from '../../report/report-html.js';
import {
  REPORT_SECTIONS,
  buildReportModel,
  type ReportModel,
  type ReportSectionId,
} from '../../report/report-model.js';
import { renderReportPictures } from '../../report/report-pictures.js';
import { WSS_DYNAMIC_TEST_IDS } from '../test-ids.js';
import { themeControls } from '../theme.js';

/** The project as the report describes it. */
export type ReportData = Parameters<typeof renderReportPictures>[0];

const PRINT_FAILURE = 'Printing is not available here. Download the .html and print it from there.';

interface ReportDocument {
  readonly model: ReportModel;
  readonly html: string;
  readonly projectName: string;
}

@customElement('wss-report-modal')
/** Dialog of the printable report. */
export class WssReportModal extends LitElement {
  static styles = [
    sbusTokensCss,
    sbusControlsCss,
    themeControls,
    css`
      .layout {
        display: grid;
        grid-template-columns: max-content minmax(0, 1fr);
        gap: 14px;
        block-size: calc(88dvh - 130px);
      }

      fieldset {
        display: flex;
        flex-direction: column;
        gap: 6px;
        margin: 0;
        padding: 0;
        border: 0;
        overflow-y: auto;
      }

      legend {
        margin-bottom: 6px;
        font-weight: 700;
      }

      label {
        display: flex;
        align-items: center;
        gap: 6px;
      }

      iframe,
      .preparing {
        inline-size: 100%;
        block-size: 100%;
        border: 1px solid var(--_sbus-border-strong);
        background: #fff;
        color: #000;
      }

      .preparing {
        display: grid;
        place-items: center;
      }

      .footer {
        display: flex;
        align-items: center;
        gap: 8px;
      }

      .failure {
        color: var(--_sbus-danger-text, #fca5a5);
      }
    `,
  ];

  @property({ type: Boolean }) public open = false;
  /** What this project can have in its report. */
  @property({ attribute: false }) public sections = REPORT_SECTIONS;
  /** Kept by the application, so that the choice outlasts the dialog. */
  @property({ attribute: false }) public include: ReadonlySet<ReportSectionId> = new Set();
  @property({ attribute: false }) public onIncludeChange: (
    include: ReadonlySet<ReportSectionId>,
  ) => void = () => {};
  /** Resolves with the project as it is, once the fine map is there. */
  @property({ attribute: false }) public prepare!: () => Promise<ReportData>;

  @state() private data: ReportData | null = null;
  @state() private pictures: readonly ReportPicture[] = [];
  @state() private failure = '';
  /** The document that the preview shows completely: a print before that would lack its end. */
  @state() private shownHtml = '';
  private document: ReportDocument | null = null;
  /** Counts the openings, to drop what was prepared for an earlier one. */
  private opening = 0;

  protected willUpdate(changed: PropertyValues): void {
    if (changed.has('open')) {
      this.data = null;
      this.pictures = [];
      this.failure = '';
      this.shownHtml = '';
      this.opening++;
      if (this.open) void this.load(this.opening);
    }
    this.document = this.buildDocument();
  }

  private async load(opening: number): Promise<void> {
    try {
      const data = await this.prepare();
      if (opening !== this.opening) return;
      const pictures = await renderReportPictures(data);
      if (opening !== this.opening) return;
      this.pictures = pictures;
      this.data = data;
    } catch (err) {
      this.failure = `The report failed: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  private buildDocument(): ReportDocument | null {
    if (!this.data) return null;
    const model = buildReportModel(this.data, this.include);
    return {
      model,
      html: renderReportHtml(model, this.pictures),
      projectName: this.data.scene.name,
    };
  }

  private toggle(id: ReportSectionId, isTicked: boolean): void {
    const include = new Set(this.include);
    if (isTicked) include.add(id);
    else include.delete(id);
    this.onIncludeChange(include);
  }

  private print(): void {
    const view = this.renderRoot.querySelector('iframe')?.contentWindow;
    const pageTitle = document.title;
    this.failure = '';
    try {
      if (!view || !this.document) throw new Error('No preview');
      // Browsers propose the title of the page as the name of the PDF
      document.title = this.document.model.title;
      view.focus();
      view.print();
    } catch {
      this.failure = PRINT_FAILURE;
    } finally {
      document.title = pageTitle;
    }
  }

  private onPreviewLoad(frame: HTMLIFrameElement): void {
    this.shownHtml = frame.srcdoc;
    // The keys pressed after a click in the preview stay there
    frame.contentWindow?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') this.close();
    });
  }

  private download(): void {
    if (!this.document) return;
    downloadBlob(
      new Blob([this.document.html], { type: 'text/html' }),
      `${slugify(this.document.projectName, 'project')}-report.html`,
    );
  }

  /** Resolves when the dialog has let go of the page. */
  public async whenClosed(): Promise<void> {
    await this.updateComplete;
    await this.renderRoot.querySelector('sbus-modal')?.updateComplete;
  }

  private close(): void {
    this.dispatchEvent(new CustomEvent('close-modal', { bubbles: true, composed: true }));
  }

  protected render() {
    const ready = this.document !== null && this.sections.some(({ id }) => this.include.has(id));
    return html`
      <sbus-modal
        .open=${this.open}
        modalTitle="Project Report"
        maxWidth="1240px"
        docRegion="report-modal"
        dialogTestId="report-modal"
        @close-modal=${() => this.close()}
      >
        ${this.open ? this.renderContent() : nothing}
        <div slot="footer" class="footer">
          <span class="failure" role="alert">${this.failure}</span>
          <button
            type="button"
            class="sbus-btn"
            data-testid="btn-download-report"
            ?disabled=${!ready}
            @click=${() => this.download()}
          >
            Download .html
          </button>
          <button
            type="button"
            class="sbus-btn sbus-btn-primary"
            data-testid="btn-print-report"
            ?disabled=${!ready || this.shownHtml !== this.document?.html}
            @click=${() => this.print()}
          >
            Print / Save as PDF
          </button>
        </div>
      </sbus-modal>
    `;
  }

  private renderContent() {
    return html`
      <div class="layout">
        <fieldset>
          <legend>Sections</legend>
          ${this.sections.map(
            ({ id, title }) => html`
              <label>
                <input
                  type="checkbox"
                  data-testid=${WSS_DYNAMIC_TEST_IDS.reportInclude(id)}
                  .checked=${this.include.has(id)}
                  @change=${(ev: Event) => this.toggle(id, (ev.target as HTMLInputElement).checked)}
                />
                ${title}
              </label>
            `,
          )}
        </fieldset>
        ${
          this.document
            ? html`<iframe
                title="Preview of the report"
                data-testid="report-preview"
                sandbox="allow-same-origin allow-modals"
                .srcdoc=${this.document.html}
                @load=${(ev: Event) => this.onPreviewLoad(ev.target as HTMLIFrameElement)}
              ></iframe>`
            : html`<div class="preparing" data-testid="report-preview">Preparing…</div>`
        }
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'wss-report-modal': WssReportModal;
  }
}
