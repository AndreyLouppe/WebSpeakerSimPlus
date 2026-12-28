// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * `<wss-speaker-library-modal>` Lit 3 modal combining Catalog, Build from a data sheet,
 * and client-side `.gll` / `.clf` / `.frd` / `.csv` / `.json` Loudspeaker File Importer.
 */

import { downloadTextFile, sbusControlsCss, sbusTokensCss } from 'stagebus/ui';
import { LitElement, css, html } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import {
  CurveFileError,
  SPEAKER_FILE_DAMAGED,
  importSpeakerArrayBuffer,
  readCurveFile,
  serializeSpeakerToJson,
} from '../../library/importers/index.js';
import { settleMaxLevel } from '../../library/max-level.js';
import { listImportNotes } from '../../library/import-notes.js';
import type { SpeakerDefinition } from '../../library/speaker-schema.js';
import { buildSpeakerFromSpec } from '../../library/spec-builder.js';
import type { ProjectStore } from '../../model/project-store.js';
import { renderCatalogTab } from './catalog-tab.js';
import { renderImportTab } from './import-tab.js';
import {
  buildFromDraft,
  isDraftReady,
  renderCurveForm,
  startCurveDraft,
  type CurveDraft,
} from './curve-form.js';
import { NO_FACTS, checkFacts, readLevel, readOptional, readSize } from './speaker-facts.js';
import {
  USUAL_RANGE_HZ,
  checkLineBoxFields,
  checkSheetFields,
  renderSpecBuilderTab,
  type SpecBuilderDraft,
} from './spec-builder-tab.js';
import { themeControls } from '../theme.js';

type LibraryModalTab = 'catalog' | 'spec-builder' | 'import';

/** What was added, and where to find it next. */
const describeAdded = ({ name, category }: SpeakerDefinition): string =>
  `Added “${name}”. To place it, close this window, press “${category === 'subwoofer' ? '+ Sub' : '+ Top'}” and choose it as the model.`;

@customElement('wss-speaker-library-modal')
/** Modal dialog for browsing, synthesizing, and importing loudspeaker definitions. */
export class WssSpeakerLibraryModal extends LitElement {
  static styles = [
    sbusTokensCss,
    sbusControlsCss,
    themeControls,
    css`
      :where(button, select, input, a, [tabindex]):focus-visible {
        outline: 2px solid var(--_sbus-accent-bright);
        outline-offset: 2px;
      }

      .tabs {
        display: flex;
        gap: 18px;
        padding: 0 18px;
        border-bottom: 1px solid var(--_sbus-border-subtle);
      }

      .tab-btn {
        padding: 10px 0 9px;
        border: 0;
        border-bottom: 2px solid transparent;
        background: none;
        color: var(--_sbus-text-muted);
        font: inherit;
        font-size: 12.5px;
        cursor: pointer;
      }

      .tab-btn:hover {
        color: var(--_sbus-text-primary);
      }

      .tab-btn:is([aria-selected='true'], [data-active='true']) {
        border-bottom-color: var(--_sbus-accent);
        color: var(--_sbus-text-primary);
        font-weight: 600;
      }

      .body {
        padding: 12px 14px;
        overflow-y: auto;
        flex: 1;
      }

      .spk-group {
        margin: 18px 0 4px;
        font-size: 12.5px;
        font-weight: 600;
      }

      .spk-group:first-child {
        margin-top: 2px;
      }

      .spk-list {
        display: flex;
        flex-direction: column;
      }

      .spk-card-wrap + .spk-card-wrap {
        border-top: 1px solid var(--_sbus-border-subtle);
      }

      /* Coverage, band and level stand under each other, to compare one loudspeaker with the next */
      .spk-card {
        display: grid;
        grid-template-columns: minmax(0, 1fr) 72px 104px 96px auto;
        align-items: center;
        gap: 12px;
        padding: 8px 0;
        font-size: 12.5px;
      }

      .spk-card > span {
        color: var(--_sbus-text-secondary);
        white-space: nowrap;
      }

      .spk-name {
        font-weight: 500;
        overflow-wrap: anywhere;
      }

      .spk-actions {
        display: flex;
        justify-content: flex-end;
        gap: 4px;
        min-inline-size: 136px;
      }

      .spk-actions .sbus-btn {
        background: transparent;
        color: var(--_sbus-text-muted);
      }

      .spk-actions .sbus-btn:hover {
        background: var(--_sbus-bg-hover);
        color: var(--_sbus-text-primary);
      }

      .spk-acoustics-preview {
        padding: 0 0 12px;
      }

      .spk-meta {
        margin-top: 2px;
        color: var(--_sbus-text-muted);
        font-size: 12px;
      }

      @media (max-width: 720px) {
        .spk-card {
          grid-template-columns: repeat(3, auto);
          justify-content: start;
        }

        .spk-card > div {
          grid-column: 1 / -1;
        }

        .data-lines {
          grid-template-columns: auto minmax(0, 1fr);
        }

        .data-lines dd.advice {
          grid-column: 1 / -1;
        }
      }

      .form-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 10px;
      }

      .field {
        display: flex;
        flex-direction: column;
        gap: 4px;
      }

      .field label {
        font-size: 11px;
        color: var(--_sbus-text-secondary);
      }

      input,
      select {
        background-color: var(--_sbus-bg-input);
        color: var(--_sbus-text-primary);
        border: 1px solid var(--_sbus-border-strong);
        border-radius: var(--_sbus-radius-sm, 3px);
        padding: 5px 8px;
        font-size: 12px;
      }

      select {
        padding-inline-end: 26px;
      }

      .field select,
      .question > select {
        min-block-size: 36px;
      }

      .hint {
        margin: 2px 0 0;
        color: var(--_sbus-text-muted);
        font-size: 12px;
        line-height: 1.45;
      }

      .field-error {
        color: #fbbf24;
        font-size: 12px;
      }

      .form-title {
        margin: 2px 0 4px;
        font-size: 14px;
        font-weight: 600;
        overflow-wrap: anywhere;
      }

      .hint + .form-grid {
        margin-top: 12px;
      }

      /* One question under the other: the answer to one often decides the next */
      .question {
        display: flex;
        flex-direction: column;
        gap: 6px;
        margin: 14px 0 0;
        padding: 0;
        border: 0;
        min-inline-size: 0;
      }

      .question legend {
        padding: 0;
        margin-bottom: 6px;
        font-size: 12.5px;
        font-weight: 600;
      }

      .question > select {
        max-inline-size: 380px;
      }

      .three {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 120px));
        gap: 10px;
      }

      .result {
        margin-top: 18px;
        padding-top: 12px;
        border-top: 1px solid var(--_sbus-border-subtle);
        font-size: 13px;
      }

      .result sbus-speaker-acoustics-card {
        display: block;
        overflow-x: auto;
      }

      .result p {
        margin: 0 0 8px;
      }

      @media (max-width: 720px) {
        .form-grid {
          grid-template-columns: minmax(0, 1fr);
        }
      }

      .form-actions {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
        margin-top: 14px;
      }

      .file-kinds {
        display: inline-block;
        margin: 6px 0 0;
        padding: 0 0 0 16px;
        color: var(--_sbus-text-muted);
        font-size: 12px;
        line-height: 1.6;
        text-align: start;
      }

      .data-lines {
        display: grid;
        grid-template-columns: auto auto minmax(0, 1fr);
        gap: 4px 14px;
        margin: 0 0 10px;
        font-size: 12.5px;
      }

      .data-lines dt {
        color: var(--_sbus-text-muted);
      }

      .data-lines dd {
        margin: 0;
      }

      .data-lines dd.advice,
      .data-notes {
        color: var(--_sbus-text-secondary);
      }

      .data-notes {
        margin: 0 0 10px;
        padding-inline-start: 16px;
        font-size: 12.5px;
        line-height: 1.5;
      }

      .spk-estimate {
        margin-top: 2px;
        color: #fbbf24;
        font-size: 12px;
      }

      .dropzone {
        border: 2px dashed var(--_sbus-border-strong);
        border-radius: var(--_sbus-radius-lg, 6px);
        padding: 26px 16px;
        text-align: center;
        background: var(--_sbus-bg-card);
        cursor: pointer;
        margin-bottom: 12px;
      }

      .dropzone:hover,
      .dropzone[data-drag='true'] {
        border-color: var(--_sbus-accent-bright);
        background: var(--_sbus-accent-bg);
      }

      .status {
        position: sticky;
        bottom: 0;
        margin-top: 10px;
        padding: 7px 10px;
        border-radius: var(--_sbus-radius-md, 4px);
        background: var(--_sbus-bg-header);
        border: 1px solid var(--_sbus-accent-bright);
        font-size: 12px;
      }
    `,
  ];

  @property({ type: Boolean })
  public open = false;

  @property({ attribute: false })
  public store!: ProjectStore;

  @property({ attribute: false })
  /** False when the browser could not keep it. */
  public onSaveCustomSpeaker?: (spk: SpeakerDefinition) => Promise<boolean>;

  @property({ attribute: false })
  public onDeleteCustomSpeaker?: (speakerId: string) => void;

  @state()
  private activeTab: LibraryModalTab = 'catalog';

  @state()
  private statusMessage = '';

  @state()
  private dragActive = false;

  @state()
  private expandedSpeakerId: string | null = null;

  @state()
  private specDraft: SpecBuilderDraft = {
    name: 'My loudspeaker',
    manufacturer: '',
    category: 'point-source',
    hDeg: '',
    vDeg: '',
    lowHz: '',
    highHz: '',
    lfPattern: 'omni',
    ...NO_FACTS,
    waveguideHeight: '',
    maxSplay: '',
  };

  /** Set once a line array field is left, so that nothing is said while a number is typed. */
  @state() private isDraftChecked = false;

  /** Dropped curves whose questions are still open; the first one is on screen. */
  @state() private curves: readonly CurveDraft[] = [];

  /** Set once a field of the curve form is left. */
  @state() private isCurveChecked = false;

  private close(): void {
    this.statusMessage = '';
    this.dispatchEvent(new CustomEvent('close-modal', { bubbles: true, composed: true }));
  }

  private draftErrors(): ReturnType<typeof checkLineBoxFields> &
    ReturnType<typeof checkFacts> &
    ReturnType<typeof checkSheetFields> {
    return this.isDraftChecked
      ? {
          ...checkLineBoxFields(this.specDraft),
          ...checkFacts(this.specDraft),
          ...checkSheetFields(this.specDraft),
        }
      : { waveguide: null, splay: null, size: null, level: null, coverage: null, range: null };
  }

  private createFromSpecBuilder(): void {
    const d = this.specDraft;
    const isTop = d.category !== 'subwoofer';
    this.isDraftChecked = true;
    const { waveguide, splay } = checkLineBoxFields(d);
    if (isTop && (waveguide !== null || splay !== null)) return;
    const errors = { ...checkFacts(d), ...checkSheetFields(d) };
    if (Object.values(errors).some((error) => error !== null)) return;
    const [horizontal, vertical] = [d.hDeg, d.vDeg].map(readOptional);
    const [usualLow, usualHigh] = USUAL_RANGE_HZ[d.category];
    const lowHz = readOptional(d.lowHz) ?? usualLow;
    const highHz = readOptional(d.highHz) ?? Math.max(usualHigh, lowHz * 2);
    const isRangeGiven = d.lowHz.trim() !== '' && d.highHz.trim() !== '';
    const facts = readLevel(d);
    const isPlaceOpen = !isTop && facts !== undefined && d.place === 'unknown';
    const maxLevel = settleMaxLevel(facts, d.category, d.place === 'free' ? 'free' : 'floor', null);
    const dimensionsMeters = readSize(d);
    const spk = buildSpeakerFromSpec({
      name: d.name.trim() || 'My loudspeaker',
      manufacturer: d.manufacturer.trim() || 'From a data sheet',
      category: d.category,
      horizontalDispersionDeg: isTop ? horizontal : 360,
      verticalDispersionDeg: isTop ? vertical : 360,
      low3dBHz: lowHz,
      high3dBHz: highHz,
      maxContinuousSpl1mDb: maxLevel.db,
      dimensionsMeters,
      dataSources: {
        response: 'estimated',
        coverage: isTop && horizontal !== undefined ? 'datasheet' : 'estimated',
        maxLevel: maxLevel.source,
      },
      importNotes: [
        ...(dimensionsMeters ? [] : ['Size not given: a typical one is used.']),
        ...(isRangeGiven ? [] : ['Range not given in full: that of a usual box is used.']),
        ...(isPlaceOpen
          ? [
              'Where the level was measured is not known: taken as on the floor, so 6 dB less in free air.',
            ]
          : []),
        ...maxLevel.notes,
      ],
      lfPattern: d.lfPattern,
      waveguideHeightM: isTop ? readOptional(d.waveguideHeight) : undefined,
      maxSplayDeg: isTop && readOptional(d.waveguideHeight) ? readOptional(d.maxSplay) : undefined,
    });
    this.store.upsertCustomSpeaker(spk);
    this.showInCatalog(spk);
    void this.keepSpeakers([spk], describeAdded(spk));
  }

  /** Says `doneText` once it is known whether the browser has kept them all. */
  private async keepSpeakers(
    speakers: readonly SpeakerDefinition[],
    doneText: string,
  ): Promise<void> {
    const kept = await Promise.all(speakers.map((spk) => this.onSaveCustomSpeaker?.(spk) ?? true));
    this.statusMessage = kept.every(Boolean)
      ? doneText
      : `${doneText} In the project until this page is closed.`.trim();
  }

  private async handleFiles(files: FileList | null): Promise<void> {
    if (!files || files.length === 0) return;
    const imported: SpeakerDefinition[] = [];
    const curves: CurveDraft[] = [];
    const refused: string[] = [];
    const known = new Set(this.store.getAllSpeakers().map(({ id }) => id));

    for (const file of Array.from(files)) {
      try {
        const buffer = await file.arrayBuffer();
        const read = readCurveFile(file.name, buffer);
        if (read) {
          curves.push(startCurveDraft(file.name, read));
          continue;
        }
        for (const spk of await importSpeakerArrayBuffer(file.name, buffer)) {
          this.store.upsertCustomSpeaker(spk);
          imported.push(spk);
        }
      } catch (error) {
        const reason = error instanceof CurveFileError ? error.message : SPEAKER_FILE_DAMAGED;
        refused.push(`${file.name}: ${reason}`);
      }
    }

    const names = imported.map(({ name }) => name).join(', ');
    const replaced = imported.filter(({ id }) => known.has(id)).map(({ name }) => name);
    const doneText = [
      ...refused,
      ...(imported.length > 0 ? [`Imported ${imported.length} loudspeaker(s): ${names}.`] : []),
      ...(replaced.length > 0 ? [`Replaced: ${replaced.join(', ')}.`] : []),
      ...listImportNotes(imported),
    ].join(' ');
    if (curves.length > 0) {
      this.curves = [...this.curves, ...curves];
      this.isCurveChecked = false;
    } else if (refused.length === 0) this.activeTab = 'catalog';
    await this.keepSpeakers(imported, doneText);
  }

  /** Opens the entry of a new loudspeaker: it stands at the end of a long list. */
  private showInCatalog({ id }: SpeakerDefinition): void {
    this.activeTab = 'catalog';
    this.expandedSpeakerId = id;
    void this.updateComplete.then(() => {
      this.renderRoot
        .querySelector(`[data-testid="${CSS.escape(`catalog-item-${id}`)}"]`)
        ?.scrollIntoView({ block: 'start' });
    });
  }

  private patchCurve(patch: Partial<CurveDraft>): void {
    const [first, ...rest] = this.curves;
    this.curves = [{ ...first, ...patch }, ...rest];
  }

  /** Goes on to the next curve, or to the catalog after the last one. */
  private leaveCurve(): void {
    this.curves = this.curves.slice(1);
    this.isCurveChecked = false;
    if (this.curves.length === 0) return;
    void this.updateComplete.then(() => {
      this.renderRoot.querySelector<HTMLInputElement>('#curve-name')?.focus();
    });
  }

  private addCurve(): void {
    this.isCurveChecked = true;
    const [draft] = this.curves;
    if (!isDraftReady(draft)) {
      void this.updateComplete.then(() => {
        this.renderRoot
          .querySelector<HTMLInputElement>('.curve-form [aria-invalid="true"]')
          ?.focus();
      });
      return;
    }
    const spk = buildFromDraft(draft);
    this.store.upsertCustomSpeaker(spk);
    this.leaveCurve();
    if (this.curves.length === 0) this.showInCatalog(spk);
    void this.keepSpeakers([spk], describeAdded(spk));
  }

  private exportSpeakerJson(spk: SpeakerDefinition): void {
    downloadTextFile(serializeSpeakerToJson(spk), `${spk.id}.wss-speaker.json`, 'application/json');
  }

  protected render() {
    if (!this.open || !this.store) return html``;
    const allSpeakers = this.store.getAllSpeakers();

    return html`
      <sbus-modal
        .open=${this.open}
        modalTitle="Loudspeaker library"
        maxWidth="820px"
        docRegion="speaker-library-modal"
        dialogTestId="speaker-library-modal"
        closeButtonTestId="btn-close-library-modal"
        @close-modal=${() => this.close()}
      >
        <div
          class="tabs"
          slot="subheader"
          role="tablist"
          focusgroup="tablist nomemory"
          aria-label="Loudspeaker library sections"
          @keydown=${(ev: KeyboardEvent) => {
            if (typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype) {
              return;
            }
            const order: readonly LibraryModalTab[] = ['catalog', 'spec-builder', 'import'];
            const idx = order.indexOf(this.activeTab);
            let next = -1;
            if (ev.key === 'ArrowRight') next = (idx + 1) % order.length;
            else if (ev.key === 'ArrowLeft') next = (idx - 1 + order.length) % order.length;
            else if (ev.key === 'Home') next = 0;
            else if (ev.key === 'End') next = order.length - 1;
            if (next < 0) return;
            ev.preventDefault();
            this.activeTab = order[next];
            void this.updateComplete.then(() => {
              this.renderRoot.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
            });
          }}
        >
          <button
            type="button"
            role="tab"
            id="spk-lib-tab-catalog"
            class="tab-btn"
            data-testid="tab-catalog"
            aria-selected=${String(this.activeTab === 'catalog')}
            data-active=${String(this.activeTab === 'catalog')}
            ?focusgroupstart=${this.activeTab === 'catalog'}
            tabindex=${this.activeTab === 'catalog' ? '0' : '-1'}
            @click=${() => (this.activeTab = 'catalog')}
          >
            Catalog (${allSpeakers.length})
          </button>
          <button
            type="button"
            role="tab"
            id="spk-lib-tab-spec-builder"
            class="tab-btn"
            data-testid="tab-spec-builder"
            aria-selected=${String(this.activeTab === 'spec-builder')}
            data-active=${String(this.activeTab === 'spec-builder')}
            ?focusgroupstart=${this.activeTab === 'spec-builder'}
            tabindex=${this.activeTab === 'spec-builder' ? '0' : '-1'}
            @click=${() => (this.activeTab = 'spec-builder')}
          >
            Build from a data sheet
          </button>
          <button
            type="button"
            role="tab"
            id="spk-lib-tab-import"
            class="tab-btn"
            data-testid="tab-import-file"
            aria-selected=${String(this.activeTab === 'import')}
            data-active=${String(this.activeTab === 'import')}
            ?focusgroupstart=${this.activeTab === 'import'}
            tabindex=${this.activeTab === 'import' ? '0' : '-1'}
            @click=${() => (this.activeTab = 'import')}
          >
            Import a file
          </button>
        </div>

        <div class="body" role="tabpanel" aria-labelledby="spk-lib-tab-${this.activeTab}">
          ${
            this.activeTab === 'catalog'
              ? renderCatalogTab({
                  allSpeakers,
                  expandedSpeakerId: this.expandedSpeakerId,
                  onTogglePreview: (speakerId) => {
                    this.expandedSpeakerId =
                      this.expandedSpeakerId === speakerId ? null : speakerId;
                  },
                  onExportJson: (spk) => this.exportSpeakerJson(spk),
                  onDeleteCustom: (speakerId) => {
                    this.store.removeCustomSpeaker(speakerId);
                    this.onDeleteCustomSpeaker?.(speakerId);
                  },
                })
              : this.activeTab === 'spec-builder'
                ? renderSpecBuilderTab({
                    draft: this.specDraft,
                    errors: this.draftErrors(),
                    onCheck: () => {
                      this.isDraftChecked = true;
                    },
                    onPatchDraft: (patch) => {
                      if ('waveguideHeight' in patch || 'maxSplay' in patch) {
                        this.isDraftChecked = false;
                      }
                      this.specDraft = { ...this.specDraft, ...patch };
                    },
                    onCreate: () => this.createFromSpecBuilder(),
                  })
                : this.curves.length > 0
                  ? renderCurveForm({
                      draft: this.curves[0],
                      waiting: this.curves.length - 1,
                      isChecked: this.isCurveChecked,
                      onPatch: (patch) => this.patchCurve(patch),
                      onCheck: () => {
                        this.isCurveChecked = true;
                      },
                      onAdd: () => this.addCurve(),
                      onSkip: () => {
                        this.statusMessage = '';
                        this.leaveCurve();
                      },
                    })
                  : renderImportTab({
                      dragActive: this.dragActive,
                      onSetDragActive: (active) => {
                        this.dragActive = active;
                      },
                      onBrowseClick: () => {
                        const input = this.renderRoot.querySelector(
                          '#speaker-file-input',
                        ) as HTMLInputElement | null;
                        input?.click();
                      },
                      onFilesSelected: (files) => {
                        void this.handleFiles(files);
                      },
                    })
          }
          ${this.statusMessage ? html`<div class="status" role="status">${this.statusMessage}</div>` : ''}
        </div>
      </sbus-modal>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'wss-speaker-library-modal': WssSpeakerLibraryModal;
  }
}
