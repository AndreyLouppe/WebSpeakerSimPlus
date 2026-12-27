// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * `<wss-object-sets>`: which sources and which audience areas are on, as lists of named sets. The
 * switches are those of the scene; the element only holds the names that are being typed.
 */

import { StoreSubscriptionController, sbusControlsCss, sbusTokensCss } from 'stagebus/ui';
import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { live } from 'lit/directives/live.js';
import {
  MAX_SET_NAME_LENGTH,
  activateMembers,
  cleanSetName,
  deleteObjectSet,
  explainRefusedName,
  findCurrentSet,
  findSetByName,
  isSetOn,
  listActiveIds,
  listMemberIds,
  readObjectSets,
  renameObjectSet,
  saveCurrentSet,
  type ObjectSet,
  type SetKind,
} from '../../model/object-sets.js';
import type { ProjectStore } from '../../model/project-store.js';
import { themeControls } from '../theme.js';

const ROWS = [
  { kind: 'source', title: 'Sources', oneOf: 'source' },
  { kind: 'area', title: 'Areas', oneOf: 'audience area' },
] as const satisfies readonly { kind: SetKind; title: string; oneOf: string }[];
type Row = (typeof ROWS)[number];

/** The name that is being typed for what is on. */
interface NameEdit {
  readonly kind: SetKind;
  readonly text: string;
  /** Another project ends the edit. */
  readonly projectKey: string;
}

/** The open list of stored sets, where they are renamed and deleted. */
interface SetsEdit {
  readonly kind: SetKind;
  readonly projectKey: string;
  /** A name that is typed and not stored yet, or refused. */
  readonly draft: { readonly id: string; readonly text: string } | null;
}

/** Two rows at most, one for each kind with something to choose from. */
@customElement('wss-object-sets')
export class WssObjectSets extends LitElement {
  static styles = [
    sbusTokensCss,
    sbusControlsCss,
    themeControls,
    css`
      :host {
        display: block;
      }

      .sets {
        display: grid;
        gap: 6px;
        margin: 18px 4px 8px 8px;
      }

      .heading {
        color: var(--_sbus-text-primary);
        font-size: 12.5px;
        font-weight: 600;
      }

      .row {
        display: flex;
        align-items: center;
        gap: 4px;
      }

      .title {
        flex: 0 0 46px;
        font-size: 11px;
        color: var(--_sbus-text-secondary);
      }

      .row select,
      .row input {
        flex: 1 1 0;
        min-inline-size: 0;
        inline-size: 0;
        text-overflow: ellipsis;
      }

      .row .sbus-btn {
        flex-shrink: 0;
        white-space: nowrap;
      }

      .icon {
        display: inline-grid;
        place-items: center;
        align-self: stretch;
      }

      .stored {
        display: grid;
        gap: 4px;
        max-block-size: 240px;
        margin: 0 -3px 0 47px;
        /* Room for the focus ring, which scrolling would cut */
        padding: 4px 3px;
        overflow-y: auto;
      }

      .stored .reason {
        margin-inline-start: 0;
      }

      .reason {
        margin: 4px 0 2px 50px;
        font-size: 11px;
        color: var(--_sbus-danger-text);
      }
    `,
  ];

  @property({ attribute: false })
  public store!: ProjectStore;

  @state() private edit: NameEdit | null = null;

  @state() private setsEdit: SetsEdit | null = null;

  /** Whether the choice under way in a list is made with the mouse, a pen or a finger. */
  private isPointerChoice = false;

  protected readonly storeSub = new StoreSubscriptionController(this, null);

  protected willUpdate(changed: PropertyValues<this>): void {
    if (changed.has('store')) this.storeSub.setSource(this.store ?? null);
    // An undo or another project can take away what the name was for
    if (this.edit && !this.isEditPossible(this.edit)) this.edit = null;
    if (
      this.setsEdit &&
      !(
        this.isEditPossible(this.setsEdit) &&
        readObjectSets(this.store.scene, this.setsEdit.kind).length > 0
      )
    ) {
      this.setsEdit = null;
    }
  }

  protected updated(): void {
    const { activeElement } = this.renderRoot as ShadowRoot;
    // Not a binding: it would run before the entries are there, and miss what the user has just chosen
    for (const list of this.renderRoot.querySelectorAll('select')) {
      // Of two entries that are the same, the arrows must be able to pass the second one
      const isPassing = list === activeElement && this.isEntryOn(list);
      if (!isPassing) list.selectedIndex = Number(list.dataset.index);
    }
  }

  /** True when the entry that the list shows is what is on, even if another one is too. */
  private isEntryOn({ selectedIndex, dataset }: HTMLSelectElement): boolean {
    const kind = dataset.kind as SetKind;
    const set = readObjectSets(this.store.scene, kind)[selectedIndex - 1];
    return set !== undefined && isSetOn(this.store.scene, kind, set);
  }

  private isEditPossible({ kind, projectKey }: NameEdit | SetsEdit): boolean {
    return projectKey === this.store.projectKey && listMemberIds(this.store.scene, kind).length > 1;
  }

  private choose(kind: SetKind, list: HTMLSelectElement): void {
    const { selectedIndex } = list;
    this.store.updateScene((scene) => {
      const ids =
        selectedIndex === 0
          ? listMemberIds(scene, kind)
          : readObjectSets(scene, kind)[selectedIndex - 1]?.memberIds;
      return ids ? activateMembers(scene, kind, ids) : scene;
    });
    // A list that keeps the focus keeps the shortcuts too; the next arrow, though, is for the list
    if (this.isPointerChoice) list.blur();
    this.isPointerChoice = false;
    this.requestUpdate();
  }

  private async startEdit(kind: SetKind): Promise<void> {
    this.setsEdit = null;
    this.edit = { kind, text: this.suggestName(kind), projectKey: this.store.projectKey };
    await this.updateComplete;
    this.renderRoot.querySelector('input')?.select();
  }

  private suggestName(kind: SetKind): string {
    let number = 1;
    while (findSetByName(this.store.scene, kind, `Set ${number}`)) number++;
    return `Set ${number}`;
  }

  private confirmEdit({ kind, text }: NameEdit): void {
    if (this.findObstacle(kind, text) !== null) return;
    this.store.updateScene((scene) => saveCurrentSet(scene, kind, text));
    this.edit = null;
  }

  /** Why what is on cannot be stored as `text` now; the switches may have changed since `Save`. */
  private findObstacle(kind: SetKind, text: string): string | null {
    const { scene } = this.store;
    const obstacle = this.explainUnsavable(kind) ?? explainRefusedName(text);
    if (obstacle !== null) return obstacle;
    const known = findCurrentSet(scene, kind);
    const replaced = findSetByName(scene, kind, text);
    return known && !(replaced && isSetOn(scene, kind, replaced))
      ? `Already stored as "${known.name}".`
      : null;
  }

  private toggleSetsEdit(kind: SetKind): void {
    const isOpen = this.setsEdit?.kind === kind;
    this.edit = null;
    this.setsEdit = isOpen ? null : { kind, projectKey: this.store.projectKey, draft: null };
  }

  /** Stores the name typed in the open list, unless it is refused. */
  private storeDraft(): void {
    const { setsEdit } = this;
    if (!setsEdit?.draft || this.explainRefusedDraft(setsEdit) !== null) return;
    const { kind, draft } = setsEdit;
    this.store.updateScene((scene) => renameObjectSet(scene, kind, draft.id, draft.text));
    this.setsEdit = { ...setsEdit, draft: null };
  }

  private explainRefusedDraft({ kind, draft }: SetsEdit): string | null {
    if (!draft) return null;
    const name = cleanSetName(draft.text);
    const sets = readObjectSets(this.store.scene, kind);
    if (sets.some((set) => set.id === draft.id && set.name === name)) return null;
    const other = sets.find(
      (set) => set.id !== draft.id && set.name.toLowerCase() === name.toLowerCase(),
    );
    return other ? `Another set is called "${other.name}".` : explainRefusedName(name);
  }

  /** Null when what is on can be stored. */
  private explainUnsavable(kind: SetKind): string | null {
    const active = listActiveIds(this.store.scene, kind).length;
    if (active === 0) return 'Nothing is on.';
    return active === listMemberIds(this.store.scene, kind).length
      ? 'All are on: "All" is already in the list.'
      : null;
  }

  protected render(): TemplateResult | typeof nothing {
    if (!this.store) return nothing;
    const rows = ROWS.filter(({ kind }) => listMemberIds(this.store.scene, kind).length > 1);
    if (rows.length === 0) return nothing;
    return html`
      <div class="sets" role="group" aria-label="Sets: what is on together">
        <span class="heading">Sets</span>
        ${rows.map((row) =>
          this.edit?.kind === row.kind ? this.renderEdit(row, this.edit) : this.renderList(row),
        )}
      </div>
    `;
  }

  private renderList({ kind, title, oneOf }: Row): TemplateResult {
    const { scene } = this.store;
    const all = listMemberIds(scene, kind);
    const active = listActiveIds(scene, kind);
    const sets = readObjectSets(scene, kind);
    const current = findCurrentSet(scene, kind);
    const isAll = active.length === all.length;
    const isCustom = !isAll && !current;
    const chosen = current ? sets.findIndex(({ id }) => id === current.id) + 1 : sets.length + 1;
    const obstacle =
      this.explainUnsavable(kind) ?? (current ? `This is already "${current.name}".` : null);
    const setsEdit = this.setsEdit?.kind === kind ? this.setsEdit : null;
    const row = html`
      <div class="row">
        <span class="title">${title}</span>
        <select
          data-testid=${`set-select-${kind}`}
          data-kind=${kind}
          data-index=${isAll ? 0 : chosen}
          aria-label=${`${title} that are on`}
          title=${`Choose every ${oneOf} that is on; the others go off`}
          @pointerdown=${() => {
            this.isPointerChoice = true;
          }}
          @keydown=${() => {
            this.isPointerChoice = false;
          }}
          @change=${(ev: Event) => this.choose(kind, ev.target as HTMLSelectElement)}
          @blur=${() => this.requestUpdate()}
        >
          <option value="all">All (${all.length})</option>
          ${sets.map(({ id, name, memberIds }) => {
            const count = all.filter((member) => memberIds.includes(member)).length;
            const label = `${name} (${count} of ${all.length})`;
            return html`<option value=${id} ?disabled=${count === 0}>${label}</option>`;
          })}
          ${
            isCustom
              ? html`<option value="custom" disabled>
                  Custom (${active.length} of ${all.length})
                </option>`
              : nothing
          }
        </select>
        <button
          type="button"
          class="sbus-btn sbus-btn-xs"
          data-testid=${`btn-save-set-${kind}`}
          title=${obstacle ?? 'Give a name to what is on now'}
          ?disabled=${obstacle !== null}
          @click=${() => void this.startEdit(kind)}
        >
          Save
        </button>
        ${sets.length > 0 ? this.renderSetsEditButton(kind, setsEdit !== null) : nothing}
      </div>
    `;
    return html`
      <div
        @keydown=${(ev: KeyboardEvent) => {
          if (ev.key !== 'Escape' || !setsEdit) return;
          // Elsewhere, Escape clears the selection
          ev.stopPropagation();
          this.setsEdit = null;
          this.renderRoot
            .querySelector<HTMLElement>(`[data-testid="btn-edit-sets-${kind}"]`)
            ?.focus();
        }}
      >
        ${row} ${setsEdit ? this.renderSetsEdit(sets, setsEdit) : nothing}
      </div>
    `;
  }

  private renderSetsEditButton(kind: SetKind, isOpen: boolean): TemplateResult {
    return html`
      <button
        type="button"
        class="sbus-btn sbus-btn-xs icon"
        data-testid=${`btn-edit-sets-${kind}`}
        aria-label="Rename or delete sets"
        aria-expanded=${isOpen ? 'true' : 'false'}
        title="Rename or delete sets"
        @click=${() => this.toggleSetsEdit(kind)}
      >
        ${renderIcon('M2.5 13.5 3.2 10.6 11 2.8 13.2 5 5.4 12.8ZM9.4 4.4 11.6 6.6')}
      </button>
    `;
  }

  private renderSetsEdit(sets: readonly ObjectSet[], setsEdit: SetsEdit): TemplateResult {
    const { kind, draft } = setsEdit;
    const refusal = this.explainRefusedDraft(setsEdit);
    return html`
      <div class="stored">
        ${sets.map(({ id, name }) => {
          const reason = draft?.id === id ? refusal : null;
          return html`
            <div>
              <div class="row">
                <input
                  type="text"
                  data-testid=${`set-name-${kind}-${id}`}
                  aria-label=${`Name of the set "${name}"`}
                  aria-invalid=${reason === null ? 'false' : 'true'}
                  maxlength=${MAX_SET_NAME_LENGTH}
                  autocomplete="off"
                  .value=${live(draft?.id === id ? draft.text : name)}
                  @input=${(ev: Event) => {
                    const { value: text } = ev.target as HTMLInputElement;
                    this.setsEdit = { ...setsEdit, draft: { id, text } };
                  }}
                  @keydown=${(ev: KeyboardEvent) => {
                    if (ev.key === 'Enter' && !ev.isComposing) this.storeDraft();
                  }}
                  @blur=${() => this.storeDraft()}
                />
                <button
                  type="button"
                  class="sbus-btn sbus-btn-xs icon"
                  data-testid=${`btn-delete-set-${kind}-${id}`}
                  aria-label=${`Delete the set "${name}"`}
                  title=${`Delete the name "${name}". What is on stays on.`}
                  @click=${() => this.store.updateScene((s) => deleteObjectSet(s, kind, id))}
                >
                  ${renderIcon('M2.5 4.5H13.5M6 4.5V2.5H10V4.5M4 4.5 4.7 13.5H11.3L12 4.5')}
                </button>
              </div>
              ${reason === null ? nothing : renderReason(reason)}
            </div>
          `;
        })}
      </div>
    `;
  }

  private renderEdit({ kind, title }: Row, edit: NameEdit): TemplateResult {
    const { text } = edit;
    const obstacle = this.findObstacle(kind, text);
    const isReplacing = findSetByName(this.store.scene, kind, text) !== undefined;
    return html`
      <div>
        <div
          class="row"
          @keydown=${(ev: KeyboardEvent) => {
            if (ev.key !== 'Escape') return;
            // Elsewhere, Escape clears the selection
            ev.stopPropagation();
            this.edit = null;
          }}
        >
          <span class="title">${title}</span>
          <input
            type="text"
            data-testid=${`set-name-${kind}`}
            aria-label="Name of the set"
            aria-invalid=${obstacle === null ? 'false' : 'true'}
            maxlength=${MAX_SET_NAME_LENGTH}
            autocomplete="off"
            .value=${text}
            @input=${(ev: Event) => {
              this.edit = { ...edit, text: (ev.target as HTMLInputElement).value };
            }}
            @keydown=${(ev: KeyboardEvent) => {
              if (ev.key === 'Enter' && !ev.isComposing) this.confirmEdit(edit);
            }}
          />
          <button
            type="button"
            class="sbus-btn sbus-btn-xs"
            data-testid=${`btn-confirm-set-${kind}`}
            title=${isReplacing ? 'The set of this name takes what is on now' : nothing}
            ?disabled=${obstacle !== null}
            @click=${() => this.confirmEdit(edit)}
          >
            ${isReplacing ? 'Replace' : 'Save'}
          </button>
          <button
            type="button"
            class="sbus-btn sbus-btn-xs"
            data-testid=${`btn-cancel-set-${kind}`}
            @click=${() => {
              this.edit = null;
            }}
          >
            Cancel
          </button>
        </div>
        ${obstacle === null ? nothing : renderReason(obstacle)}
      </div>
    `;
  }
}

function renderReason(reason: string): TemplateResult {
  return html`<p class="reason" role="alert">${reason}</p>`;
}

function renderIcon(path: string): TemplateResult {
  return html`
    <svg
      width="11"
      height="11"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d=${path} />
    </svg>
  `;
}

declare global {
  interface HTMLElementTagNameMap {
    'wss-object-sets': WssObjectSets;
  }
}
