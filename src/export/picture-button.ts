// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** `<wss-picture-button>`: icon button of a view, with a popover to copy or save it as a picture. */

import {
  closePopoverById,
  sbusControlsCss,
  sbusPopoverCss,
  sbusTokensCss,
  syncAnchoredPopoverToggle,
} from 'stagebus/ui';
import { LitElement, css, html, nothing } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import type { SimulationSnapshot } from '../physics/sim-controller.js';
import { canCopyPictures, copyPicture, encodePicture } from './view-picture.js';

const POPOVER_ID = 'wss-picture-popover';

/** A drawn view, with the name of its file. */
export interface DrawnPicture {
  readonly canvas: HTMLCanvasElement;
  readonly fileName: string;
}

/** Draws what the view showed at the time of the click, once the fine map is there. */
export type PictureDrawer = (snapshot: SimulationSnapshot) => DrawnPicture | Promise<DrawnPicture>;

/** Resolves with the fine map of the scene as it is, once it is computed. */
export type FineMapProvider = () => Promise<SimulationSnapshot>;

/** Detail of the `picture-notice` event: a sentence to show to the user. */
export interface PictureNotice {
  readonly message: string;
}

/** Copies or saves the view as it was at the click, as soon as the fine map is there. */
@customElement('wss-picture-button')
export class WssPictureButton extends LitElement {
  static styles = [
    sbusTokensCss,
    sbusControlsCss,
    sbusPopoverCss,
    css`
      :host {
        /* As high as the buttons beside it, and never higher */
        display: flex;
        align-self: stretch;
        flex-shrink: 0;
      }

      .trigger {
        box-sizing: border-box;
        inline-size: 26px;
        padding: 0;
        border-color: transparent;
        background: transparent;
      }

      .trigger:hover:not(:disabled) {
        background: var(--_sbus-bg-hover);
      }

      .sbus-popover {
        min-inline-size: 0;
      }

      .menu {
        display: grid;
        gap: 6px;
      }

      .menu .sbus-btn {
        padding-block: 5px;
      }
    `,
  ];

  /** False until the first map exists. */
  @property({ type: Boolean })
  public available = false;

  @property({ attribute: false })
  public whenFineMap!: FineMapProvider;

  @property({ attribute: false })
  public preparePicture!: () => PictureDrawer;

  private notify(message: string): void {
    // The view may have been closed since the click
    const target = this.isConnected ? this : window;
    target.dispatchEvent(
      new CustomEvent<PictureNotice>('picture-notice', {
        detail: { message },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private async makePicture(): Promise<{ readonly png: Blob; readonly fileName: string }> {
    const draw = this.preparePicture();
    const { canvas, fileName } = await draw(await this.whenFineMap());
    return { png: await encodePicture(canvas), fileName };
  }

  private closeMenu(): void {
    closePopoverById(this.renderRoot, POPOVER_ID);
    this.renderRoot.querySelector<HTMLElement>('.trigger')?.focus();
  }

  private async handleCopy(): Promise<void> {
    this.closeMenu();
    try {
      // No `await` before the copy: the browser allows it within the click only
      const outcome = await copyPicture(this.makePicture().then(({ png }) => png));
      this.notify(
        outcome === 'copied' ? 'Picture copied.' : 'Clipboard access refused. Use "Save as PNG".',
      );
    } catch (err) {
      this.notifyFailure(err);
    }
  }

  private async handleSave(): Promise<void> {
    this.closeMenu();
    try {
      const { png, fileName } = await this.makePicture();
      downloadBlob(png, fileName);
      this.notify(`Exported "${fileName}".`);
    } catch (err) {
      this.notifyFailure(err);
    }
  }

  private notifyFailure(err: unknown): void {
    this.notify(`Picture export failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  protected render() {
    const canCopy = canCopyPictures();
    return html`
      <button
        type="button"
        class="sbus-btn trigger"
        data-testid="btn-picture"
        data-popover-trigger=${POPOVER_ID}
        popovertarget=${POPOVER_ID}
        aria-label="Picture"
        aria-expanded="false"
        title="Picture: Copy or Save This View"
        ?disabled=${!this.available}
      >
        <svg
          width="13"
          height="13"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.4"
          stroke-linejoin="round"
          aria-hidden="true"
          focusable="false"
        >
          <path d="M1.7 4.7H4.6L5.8 2.8H10.2L11.4 4.7H14.3V13H1.7Z" />
          <circle cx="8" cy="8.6" r="2.5" />
        </svg>
      </button>
      <div
        id=${POPOVER_ID}
        popover="auto"
        class="sbus-popover"
        @toggle=${(ev: Event) => syncAnchoredPopoverToggle(ev, this.renderRoot)}
      >
        <div class="sbus-popover-title">Picture</div>
        <div class="menu">
          <button
            type="button"
            class="sbus-btn"
            data-testid="btn-picture-copy"
            ?disabled=${!canCopy}
            title=${
              canCopy
                ? nothing
                : 'The browser cannot copy pictures from this address. Use "Save as PNG".'
            }
            @click=${() => void this.handleCopy()}
          >
            Copy picture
          </button>
          <button
            type="button"
            class="sbus-btn"
            data-testid="btn-picture-save"
            @click=${() => void this.handleSave()}
          >
            Save as PNG
          </button>
        </div>
      </div>
    `;
  }
}

/** Saves `blob` as a file of the given name. */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  // Some browsers read the file after the click has returned
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

declare global {
  interface HTMLElementTagNameMap {
    'wss-picture-button': WssPictureButton;
  }
}
