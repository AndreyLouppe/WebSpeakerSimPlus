// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Loudspeaker file importer tab (`.gll`, `.clf`, `.frd`, `.csv`, `.json`) for `<wss-speaker-library-modal>`.
 */

import { html, type TemplateResult } from 'lit';

/** Renders the place where loudspeaker files are dropped, in the library modal. */
export function renderImportTab(params: {
  readonly dragActive: boolean;
  readonly onSetDragActive: (active: boolean) => void;
  readonly onBrowseClick: () => void;
  readonly onFilesSelected: (files: FileList | null) => void;
}): TemplateResult {
  const { dragActive, onSetDragActive, onBrowseClick, onFilesSelected } = params;

  return html`
    <div
      class="dropzone"
      data-drag=${String(dragActive)}
      @dragover=${(ev: DragEvent) => {
        ev.preventDefault();
        onSetDragActive(true);
      }}
      @dragleave=${() => onSetDragActive(false)}
      @drop=${(ev: DragEvent) => {
        ev.preventDefault();
        onSetDragActive(false);
        onFilesSelected(ev.dataTransfer?.files ?? null);
      }}
      @click=${onBrowseClick}
    >
      <div style="font-weight:600;font-size:13px;margin-bottom:4px">
        Drop loudspeaker files here or click to browse
      </div>
      <ul class="file-kinds">
        <li><code>.gll</code> or <code>.clf</code> from the maker: everything is in the file.</li>
        <li>
          <code>.frd</code>, <code>.txt</code> or <code>.csv</code> with a curve, from Hornresp, REW
          or another program: the app asks a few questions about the box.
        </li>
        <li>
          A design of Hornresp, or a recipe in <code>.json</code>: the app calculates the box from
          it.
        </li>
        <li><code>.wss-speaker.json</code>: a loudspeaker of this app.</li>
      </ul>
      <input
        id="speaker-file-input"
        name="speaker-file-input"
        aria-label="Import Loudspeaker Files"
        data-testid="speaker-file-input"
        type="file"
        multiple
        accept=".gll,.clf,.tab,.frd,.csv,.txt,.json"
        style="display:none"
        @click=${(ev: Event) => ev.stopPropagation()}
        @change=${(ev: Event) => {
          const input = ev.target as HTMLInputElement;
          onFilesSelected(input.files);
          input.value = '';
        }}
      />
    </div>
  `;
}
