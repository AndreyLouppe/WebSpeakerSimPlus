// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * `<wss-filter-files>`: `Filters ▾` of a DSP group or of the global filter, to save its filters, to copy
 * them as text and to read them from a file. What stands in the element comes before the button.
 */

import {
  StoreSubscriptionController,
  downloadTextFile,
  sbusControlsCss,
  sbusTokensCss,
} from 'stagebus/ui';
import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import {
  MAX_FILTER_FILE_BYTES,
  XGFB_NOTE,
  exportFilter,
  exportFilterResponse,
  filterFileStem,
  formatFilterText,
  listTextLimits,
  parseFilterFile,
  planFilterImport,
  readFilterSettings,
  withFilterSettings,
  type FilterFile,
  type FilterOwner,
} from '../../model/filter-files.js';
import type { ProjectStore } from '../../model/project-store.js';
import { themeControls } from '../theme.js';

/** What stands under the menu. */
type Message =
  | { readonly kind: 'done' | 'refused'; readonly text: string }
  /** A file that was read and waits for `Replace`. */
  | {
      readonly kind: 'import';
      readonly fileName: string;
      readonly file: Extract<FilterFile, { isRead: true }>;
    };

/** `Bypass` or whatever stands in it, the button `Filters ▾`, and under them the menu or its outcome. */
@customElement('wss-filter-files')
export class WssFilterFiles extends LitElement {
  static styles = [
    sbusTokensCss,
    sbusControlsCss,
    themeControls,
    css`
      :host {
        display: block;
      }

      .row {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }

      .menu {
        display: grid;
        gap: 4px;
        margin-block-start: 6px;
        padding: 6px;
        border: 1px solid var(--_sbus-border-subtle);
        border-radius: 5px;
      }

      .menu .sbus-btn {
        padding-block: 4px;
        text-align: start;
      }

      p {
        margin: 6px 0 0;
        font-size: 11px;
        line-height: 1.4;
        color: var(--_sbus-text-secondary);
        overflow-wrap: anywhere;
      }

      .menu p {
        margin: 2px 0 0;
      }

      .refused {
        color: var(--_sbus-danger-text);
      }

      .import .row {
        margin-block-start: 6px;
      }
    `,
  ];

  @property({ attribute: false })
  public store!: ProjectStore;

  @property({ attribute: false })
  public owner: FilterOwner = null;

  @state() private isOpen = false;

  @state() private message: Message | null = null;

  /** What the menu and its message are about: another group or another project closes them. */
  private subject = '';

  /** Of the file that is being read; an older one comes too late. */
  private reading = 0;

  protected readonly storeSub = new StoreSubscriptionController(this, null);

  protected willUpdate(changed: PropertyValues<this>): void {
    if (changed.has('store')) this.storeSub.setSource(this.store ?? null);
    const subject = this.readSubject();
    if (subject === this.subject) return;
    this.subject = subject;
    this.isOpen = false;
    this.message = null;
    this.reading++;
  }

  private readSubject(): string {
    return `${this.store?.projectKey}/${this.owner === null ? 'global' : `group-${this.owner}`}`;
  }

  private find(testId: string): HTMLElement | null {
    return this.renderRoot.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  }

  /** Closes the menu, whose button takes the focus that would get lost. */
  private finish(message: Message | null): void {
    this.isOpen = false;
    this.message = message;
    this.find('filters-menu')?.focus();
  }

  private save(ending: string, type: string, write: (name: string) => string): void {
    const name = readFilterSettings(this.store.scene, this.owner)?.name;
    if (name === undefined) return;
    const fileName = `${filterFileStem(name)}${ending}`;
    downloadTextFile(write(name), fileName, type);
    this.finish({ kind: 'done', text: `Saved as ${fileName}.` });
  }

  private copyText(): void {
    const found = readFilterSettings(this.store.scene, this.owner);
    if (!found) return;
    const text = formatFilterText(found.settings);
    if (text === '') {
      this.finish({ kind: 'done', text: 'There is no filter to copy.' });
      return;
    }
    const { subject } = this;
    const limits = listTextLimits(found.settings, this.owner);
    const lines = text.split('\n').length - 1;
    const say = (message: Message): void => {
      if (subject === this.subject) this.finish(message);
    };
    // Without a secure address there is no clipboard
    const written = navigator.clipboard?.writeText(text) ?? Promise.reject(new Error('none'));
    written.then(
      () =>
        say({
          kind: 'done',
          text: [`Copied: ${lines} line${lines === 1 ? '' : 's'}.`, ...limits].join(' '),
        }),
      () => say({ kind: 'refused', text: 'The browser did not allow the copy.' }),
    );
  }

  private async readFile(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    if (!file) return;
    const reading = ++this.reading;
    let result: FilterFile;
    try {
      // Too large to be one: not even read
      const text = file.size > MAX_FILTER_FILE_BYTES ? '' : decodeText(await file.arrayBuffer());
      result =
        file.size > MAX_FILTER_FILE_BYTES
          ? { isRead: false, reason: 'This file is too large for a filter file.' }
          : parseFilterFile(text, file.name);
    } catch {
      result = { isRead: false, reason: 'The browser could not read this file.' };
    }
    // The same file can be chosen again once it is corrected
    input.value = '';
    if (reading !== this.reading) return;
    if (!result.isRead) {
      this.finish({ kind: 'refused', text: `${result.reason} Nothing was changed.` });
      return;
    }
    this.isOpen = false;
    this.message = { kind: 'import', fileName: file.name, file: result };
    await this.updateComplete;
    this.find('filters-replace')?.focus();
  }

  private replace(file: Extract<FilterFile, { isRead: true }>): void {
    const plan = planFilterImport(this.store.scene, this.owner, file);
    if (!plan) return;
    this.store.updateScene((scene) => withFilterSettings(scene, this.owner, plan.patch));
    this.finish({ kind: 'done', text: 'Filters replaced. Undo brings the old ones back.' });
  }

  protected render(): TemplateResult | typeof nothing {
    if (!this.store) return nothing;
    return html`
      <div
        @keydown=${(ev: KeyboardEvent) => {
          if (ev.key !== 'Escape' || (!this.isOpen && this.message?.kind !== 'import')) return;
          // Elsewhere, Escape clears the selection
          ev.stopPropagation();
          this.finish(null);
        }}
      >
        <div class="row">
          <slot></slot>
          <button
            type="button"
            class="sbus-btn sbus-btn-xs"
            data-testid="filters-menu"
            aria-expanded=${this.isOpen ? 'true' : 'false'}
            title="Save these filters, or read them from a file"
            @click=${() => {
              this.isOpen = !this.isOpen;
              this.message = null;
            }}
          >
            Filters ▾
          </button>
        </div>
        ${this.isOpen ? this.renderMenu() : nothing} ${this.renderMessage()}
        <input
          type="file"
          hidden
          data-testid="filters-file-input"
          aria-label="Filter file"
          @change=${(ev: Event) => void this.readFile(ev.target as HTMLInputElement)}
        />
      </div>
    `;
  }

  private renderMenu(): TemplateResult {
    const settings = () => readFilterSettings(this.store.scene, this.owner)!.settings;
    const item = (testId: string, label: string, onClick: () => void): TemplateResult => html`
      <button type="button" class="sbus-btn sbus-btn-xs" data-testid=${testId} @click=${onClick}>
        ${label}
      </button>
    `;
    return html`
      <div class="menu" role="group" aria-label="Filters">
        ${item('filters-export', 'Export…', () =>
          this.save('.wss-filter.json', 'application/json', (name) =>
            exportFilter(name, settings()),
          ),
        )}
        ${item('filters-copy-text', 'Copy as text', () => this.copyText())}
        ${item('filters-export-frd', 'Export response (.frd)', () =>
          this.save('-filters.frd', 'text/plain;charset=utf-8', (name) =>
            exportFilterResponse(name, settings(), this.owner),
          ),
        )}
        ${item('filters-import', 'Import…', () => this.find('filters-file-input')?.click())}
        <p>Reads .wss-filter.json and lines such as "PK Fc 63 Hz Gain -5 dB Q 4". ${XGFB_NOTE}</p>
      </div>
    `;
  }

  private renderMessage(): TemplateResult | typeof nothing {
    const { message } = this;
    if (!message) return nothing;
    if (message.kind !== 'import') {
      return html`
        <p
          class=${message.kind}
          role=${message.kind === 'refused' ? 'alert' : 'status'}
          data-testid="filters-message"
        >
          ${message.text}
        </p>
      `;
    }
    const lines = planFilterImport(this.store.scene, this.owner, message.file)?.lines ?? [];
    return html`
      <div class="menu import" role="group" aria-labelledby="import-text">
        <div id="import-text" data-testid="filters-import-text">
          <p><strong>${message.fileName}</strong></p>
          ${lines.map((line) => html`<p>${line}</p>`)}
        </div>
        <div class="row">
          <button
            type="button"
            class="sbus-btn sbus-btn-xs sbus-btn-primary"
            data-testid="filters-replace"
            aria-describedby="import-text"
            @click=${() => this.replace(message.file)}
          >
            Replace
          </button>
          <button
            type="button"
            class="sbus-btn sbus-btn-xs"
            data-testid="filters-cancel"
            @click=${() => this.finish(null)}
          >
            Cancel
          </button>
        </div>
      </div>
    `;
  }
}

/** Some editors of Windows save a text with two bytes for each character. */
function decodeText(bytes: ArrayBuffer): string {
  const [first, second] = new Uint8Array(bytes);
  const encoding =
    first === 0xff && second === 0xfe
      ? 'utf-16le'
      : first === 0xfe && second === 0xff
        ? 'utf-16be'
        : 'utf-8';
  return new TextDecoder(encoding).decode(bytes);
}

declare global {
  interface HTMLElementTagNameMap {
    'wss-filter-files': WssFilterFiles;
  }
}
