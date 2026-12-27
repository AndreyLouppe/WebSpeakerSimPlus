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
  SPEAKER_FILE_DAMAGED,
  importSpeakerArrayBuffer,
  serializeSpeakerToJson,
} from '../../library/importers/index.js';
import { listImportNotes } from '../../library/import-notes.js';
import type { SpeakerDefinition } from '../../library/speaker-schema.js';
import { buildSpeakerFromSpec } from '../../library/spec-builder.js';
import type { ProjectStore } from '../../model/project-store.js';
import { renderCatalogTab } from './catalog-tab.js';
import { renderImportTab } from './import-tab.js';
import {
  checkLineBoxFields,
  readOptional,
  renderSpecBuilderTab,
  type SpecBuilderDraft,
} from './spec-builder-tab.js';
import { themeControls } from '../theme.js';

type LibraryModalTab = 'catalog' | 'spec-builder' | 'import';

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
      }

      .form-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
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
    name: 'Custom 12" 90×50 Top',
    manufacturer: 'Custom Spec',
    category: 'point-source',
    hDeg: 90,
    vDeg: 50,
    lowHz: 55,
    highHz: 19000,
    maxSplDb: 132,
    lfPattern: 'omni',
    waveguideHeight: '',
    maxSplay: '',
  };

  /** Set once a line array field is left, so that nothing is said while a number is typed. */
  @state() private isDraftChecked = false;

  @state() private frdHDeg = 90;
  @state() private frdVDeg = 60;
  @state() private frdMaxSplDb = 131;

  private close(): void {
    this.statusMessage = '';
    this.dispatchEvent(new CustomEvent('close-modal', { bubbles: true, composed: true }));
  }

  private draftErrors(): ReturnType<typeof checkLineBoxFields> {
    return this.isDraftChecked
      ? checkLineBoxFields(this.specDraft)
      : { waveguide: null, splay: null };
  }

  private createFromSpecBuilder(): void {
    const d = this.specDraft;
    const isTop = d.category !== 'subwoofer';
    this.isDraftChecked = true;
    const { waveguide, splay } = checkLineBoxFields(d);
    if (isTop && (waveguide !== null || splay !== null)) return;
    const spk = buildSpeakerFromSpec({
      name: d.name.trim() || 'Custom Spec Loudspeaker',
      manufacturer: d.manufacturer.trim() || 'Custom Spec',
      category: d.category,
      horizontalDispersionDeg: d.category === 'subwoofer' ? 360 : d.hDeg,
      verticalDispersionDeg: d.category === 'subwoofer' ? 360 : d.vDeg,
      low3dBHz: d.lowHz,
      high3dBHz: d.highHz,
      maxContinuousSpl1mDb: d.maxSplDb,
      lfPattern: d.lfPattern,
      waveguideHeightM: isTop ? readOptional(d.waveguideHeight) : undefined,
      maxSplayDeg: isTop && readOptional(d.waveguideHeight) ? readOptional(d.maxSplay) : undefined,
    });
    this.store.upsertCustomSpeaker(spk);
    this.activeTab = 'catalog';
    void this.keepSpeakers([spk], `Added "${spk.name}" to Loudspeaker Library.`);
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
    const known = new Set(this.store.getAllSpeakers().map(({ id }) => id));

    for (const file of Array.from(files)) {
      try {
        const buffer = await file.arrayBuffer();
        const parsedList = await importSpeakerArrayBuffer(file.name, buffer, {
          horizontalDispersionDeg: this.frdHDeg,
          verticalDispersionDeg: this.frdVDeg,
          maxContinuousSpl1mDb: this.frdMaxSplDb,
        });
        for (const spk of parsedList) {
          this.store.upsertCustomSpeaker(spk);
          imported.push(spk);
        }
      } catch {
        await this.keepSpeakers(imported, '');
        this.statusMessage = `${file.name}: ${SPEAKER_FILE_DAMAGED} ${this.statusMessage}`.trim();
        return;
      }
    }

    if (imported.length > 0) {
      const names = imported.map(({ name }) => name).join(', ');
      this.activeTab = 'catalog';
      const replaced = imported.filter(({ id }) => known.has(id)).map(({ name }) => name);
      const notes = [
        ...(replaced.length > 0 ? [`Replaced: ${replaced.join(', ')}.`] : []),
        ...listImportNotes(imported),
      ];
      await this.keepSpeakers(
        imported,
        [`Imported ${imported.length} loudspeaker(s): ${names}.`, ...notes].join(' '),
      );
    }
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
                : renderImportTab({
                    dragActive: this.dragActive,
                    frdHDeg: this.frdHDeg,
                    frdVDeg: this.frdVDeg,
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
                    onPatchFallbackDispersion: (patch) => {
                      if (patch.frdHDeg !== undefined) this.frdHDeg = patch.frdHDeg;
                      if (patch.frdVDeg !== undefined) this.frdVDeg = patch.frdVDeg;
                    },
                  })
          }
          ${this.statusMessage ? html`<div class="status">${this.statusMessage}</div>` : ''}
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
