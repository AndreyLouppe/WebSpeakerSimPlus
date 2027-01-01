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
  readPlanFile,
  serializeSpeakerToJson,
} from '../../library/importers/index.js';
import type { CurveText } from '../../library/importers/curve-text.js';
import { settleMaxLevel } from '../../library/max-level.js';
import { listImportNotes } from '../../library/import-notes.js';
import type { SpeakerDefinition } from '../../library/speaker-schema.js';
import { buildSpeakerFromSpec } from '../../library/spec-builder.js';
import { describeRecipe } from '../../library/recipe/describe-recipe.js';
import type { SpeakerRecipe } from '../../library/recipe/recipe.js';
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
import { emptyDraft, isDraftEmpty, readDraft, startDraft, type AnyDraft } from './any-draft.js';
import { renderPlanForm } from './plan-form.js';
import { EMPTY_PASTE, describeRenewed, readPaste, type PasteState } from './recipe-paste.js';
import { withCurve } from './top-draft.js';
import { NO_FACTS, checkFacts, readLevel, readOptional, readSize } from './speaker-facts.js';
import {
  USUAL_RANGE_HZ,
  checkLineBoxFields,
  checkSheetFields,
  renderSpecBuilderTab,
  type SpecBuilderDraft,
} from './spec-builder-tab.js';
import { themeControls } from '../theme.js';

type LibraryModalTab = 'catalog' | 'spec-builder' | 'plan' | 'import';

const TABS: readonly (readonly [LibraryModalTab, testId: string, label: string])[] = [
  ['catalog', 'tab-catalog', 'Catalog'],
  ['spec-builder', 'tab-spec-builder', 'Build from a data sheet'],
  ['plan', 'tab-plan', 'Build from a plan'],
  ['import', 'tab-import-file', 'Import a file'],
];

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

        .data-about {
          margin: 0 0 8px;
          font-size: 12.5px;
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

      .hint + .form-grid,
      .form-title + .hint + .field {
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
        align-items: end;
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

      .horn-pieces {
        display: grid;
        gap: 8px;
      }
      .horn-piece {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 120px)) 36px;
        align-items: end;
        gap: 10px;
      }
      .horn-piece .sbus-btn {
        block-size: 36px;
        padding: 0;
        justify-content: center;
      }
      .paste {
        margin: 10px 0 12px;
        font-size: 12.5px;
      }
      .paste summary {
        cursor: pointer;
        color: var(--_sbus-text-secondary);
      }
      .paste[open] summary {
        margin-bottom: 8px;
      }
      .paste-steps {
        display: grid;
        gap: 12px;
        margin: 0;
        padding-inline-start: 20px;
        line-height: 1.5;
      }
      .paste-steps li > div {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
        margin-top: 4px;
      }
      .paste textarea {
        display: block;
        inline-size: 100%;
        box-sizing: border-box;
        margin: 6px 0;
        padding: 6px 8px;
        border: 1px solid var(--_sbus-border-strong);
        border-radius: var(--_sbus-radius-sm, 3px);
        background: var(--_sbus-bg-input);
        color: var(--_sbus-text-primary);
        font:
          12px/1.4 ui-monospace,
          monospace;
      }
      .way {
        padding: 10px 12px 12px;
        border: 1px solid var(--_sbus-border-strong);
        border-radius: var(--_sbus-radius-sm, 3px);
        gap: 10px;
      }
      .way-part {
        margin: 6px 0 -4px;
        font-size: 12px;
        font-weight: 600;
      }
      .way legend {
        padding: 0 6px;
      }
      .plan-warnings {
        margin: 0 0 10px;
        padding-inline-start: 16px;
        color: #fbbf24;
        font-size: 12.5px;
        line-height: 1.5;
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

  /** Plans whose form is still open; the first one is on screen. */
  @state() private plans: readonly AnyDraft[] = [emptyDraft('box')];

  /** What was typed in the form of the other kind of plan. */
  private otherPlan: AnyDraft | null = null;

  /** Set once a field of the plan form is left. */
  @state() private isPlanChecked = false;

  /** Set while plans that came with curves wait until those are done. */
  private arePlansNext = false;

  @state() private paste: PasteState = EMPTY_PASTE;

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
    const plans: AnyDraft[] = [];
    const refused: string[] = [];
    const remarks: string[] = [];
    const known = new Set(this.store.getAllSpeakers().map(({ id }) => id));

    for (const file of Array.from(files)) {
      try {
        const buffer = await file.arrayBuffer();
        const { recipes, renewed } = readPlanFile(file.name, buffer);
        if (recipes.length > 0) {
          plans.push(...recipes.map((recipe) => startDraft(recipe)));
          const note = describeRenewed(renewed);
          if (note) remarks.push(`${file.name}: ${note}`);
          continue;
        }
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
      ...remarks,
      ...(imported.length > 0 ? [`Imported ${imported.length} loudspeaker(s): ${names}.`] : []),
      ...(replaced.length > 0 ? [`Replaced: ${replaced.join(', ')}.`] : []),
      ...listImportNotes(imported),
    ].join(' ');
    if (curves.length > 0) {
      this.curves = [...this.curves, ...curves];
      this.isCurveChecked = false;
    }
    // Curves come first: their form stands where the files were dropped
    if (plans.length > 0) this.openPlans(plans, curves.length > 0 ? 'import' : 'plan');
    else if (curves.length === 0 && refused.length === 0) this.activeTab = 'catalog';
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
    if (this.curves.length === 0) {
      if (this.arePlansNext) this.openPlans([]);
      return;
    }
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
    const arePlansNext = this.arePlansNext;
    this.leaveCurve();
    if (this.curves.length === 0 && !arePlansNext) this.showInCatalog(spk);
    void this.keepSpeakers([spk], describeAdded(spk));
  }

  /** Puts plans on top; one that somebody is typing waits behind them. */
  private openPlans(plans: readonly AnyDraft[], tab: LibraryModalTab = 'plan'): void {
    const begun = this.otherPlan ? [...this.plans, this.otherPlan] : this.plans;
    this.otherPlan = null;
    this.plans = [...plans, ...begun.filter((plan) => !isDraftEmpty(plan))];
    this.isPlanChecked = false;
    this.arePlansNext = tab !== 'plan';
    this.activeTab = tab;
    if (tab === 'plan') this.focusPlanName();
  }

  /** Opens the plan of a loudspeaker; a change that is not saved yet goes on. */
  private changePlan(speakerId: string, recipe: SpeakerRecipe): void {
    const begun = this.plans.find(({ replacesId }) => replacesId === speakerId);
    this.plans = this.plans.filter((plan) => plan !== begun);
    this.openPlans([begun ?? startDraft(recipe, speakerId)]);
  }

  private focusPlanName(): void {
    void this.updateComplete.then(() => {
      const field = this.renderRoot.querySelector<HTMLInputElement>('#plan-name');
      field?.focus();
      field?.closest('.plan-form')?.scrollIntoView({ block: 'start' });
    });
  }

  private readPastedPlan(): void {
    const { recipes, error, isForAi, note } = readPaste(this.paste.text);
    this.paste = { ...this.paste, error, isForAi, copied: null };
    if (recipes.length === 0) return;
    // What the AI has to correct stays on the screen
    if (error === null) this.paste = EMPTY_PASTE;
    this.statusMessage = note ?? '';
    const hasResult = (recipe: SpeakerRecipe | null): boolean =>
      recipe !== null && !('error' in describeRecipe(recipe));
    const plans = recipes.map((recipe) => {
      const draft = startDraft(recipe);
      return hasResult(recipe) ? draft : { ...draft, isRefused: true };
    });
    // A corrected answer takes the place of the refused one, and the same answer twice is one
    const isReplaced = (old: AnyDraft): boolean =>
      (old.isRefused && !hasResult(readDraft(old).recipe)) ||
      plans.some((plan) => JSON.stringify(plan) === JSON.stringify(old));
    this.plans = this.plans.filter((old) => !isReplaced(old));
    if (this.otherPlan && isReplaced(this.otherPlan)) this.otherPlan = null;
    this.openPlans(plans);
  }

  /** Changes between bass box and top; what was typed for one stays for the way back. */
  private changePlanKind(kind: AnyDraft['kind']): void {
    const [draft, ...rest] = this.plans;
    if (draft.kind === kind) return;
    this.plans = [this.otherPlan ?? emptyDraft(kind), ...rest];
    this.otherPlan = draft;
    this.isPlanChecked = false;
  }

  /** Puts the curve of a file into a way of the top on screen. */
  private async readWayCurve(index: number, file: File): Promise<void> {
    const [before] = this.plans;
    const buffer = await file.arrayBuffer();
    let read: CurveText | string;
    try {
      read = readCurveFile(file.name, buffer) ?? 'This is no curve as text.';
    } catch (error) {
      if (!(error instanceof CurveFileError)) throw error;
      read = error.message;
    }
    const [draft, ...rest] = this.plans;
    // While the file loaded, the way can have gone: its curve is not one of its neighbour
    const isSame =
      before.kind === 'top' && draft.kind === 'top' && before.replacesId === draft.replacesId;
    if (!isSame || before.ways.length !== draft.ways.length) return;
    const ways = draft.ways.map((way, i) => (i === index ? withCurve(way, file.name, read) : way));
    this.plans = [{ ...draft, ways }, ...rest];
  }

  /** Goes on to the next plan, to what was begun under the other kind, or back to an empty form. */
  private leavePlan(): void {
    const rest = this.plans.slice(1);
    if (this.otherPlan && !isDraftEmpty(this.otherPlan)) rest.push(this.otherPlan);
    this.otherPlan = null;
    this.plans = rest.length > 0 ? rest : [emptyDraft('box')];
    this.isPlanChecked = false;
  }

  /** Empties the form, or skips to the next plan; what was begun under the other kind stays there. */
  private clearPlan(): void {
    this.statusMessage = '';
    if (this.plans.length > 1) this.leavePlan();
    else this.plans = [emptyDraft(this.plans[0].kind)];
    this.isPlanChecked = false;
  }

  private addPlan(): void {
    const [draft] = this.plans;
    this.isPlanChecked = true;
    const { recipe } = readDraft(draft);
    const calculated = recipe && describeRecipe(recipe);
    if (!calculated || 'error' in calculated) {
      void this.updateComplete.then(() => {
        const field =
          this.renderRoot.querySelector<HTMLElement>('.plan-form [aria-invalid="true"]') ??
          this.renderRoot.querySelector<HTMLElement>('.plan-form .result');
        field?.scrollIntoView({ block: 'center' });
        field?.focus();
      });
      return;
    }
    const { speaker } = calculated;
    const spk = draft.replacesId === null ? speaker : { ...speaker, id: draft.replacesId };
    this.store.upsertCustomSpeaker(spk);
    const isNextWaiting = this.plans.length > 1;
    this.leavePlan();
    if (!isNextWaiting) this.showInCatalog(spk);
    else this.focusPlanName();
    void this.keepSpeakers(
      [spk],
      draft.replacesId === null
        ? describeAdded(spk)
        : `Changed “${spk.name}”, also where it is placed.`,
    );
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
            const order = TABS.map(([tab]) => tab);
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
          ${TABS.map(
            ([tab, testId, label]) => html`
              <button
                type="button"
                role="tab"
                id="spk-lib-tab-${tab}"
                class="tab-btn"
                data-testid=${testId}
                aria-selected=${String(this.activeTab === tab)}
                data-active=${String(this.activeTab === tab)}
                ?focusgroupstart=${this.activeTab === tab}
                tabindex=${this.activeTab === tab ? '0' : '-1'}
                @click=${() => (this.activeTab = tab)}
              >
                ${label}${tab === 'catalog' ? ` (${allSpeakers.length})` : ''}
              </button>
            `,
          )}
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
                  onChangePlan: (spk) => {
                    if (spk.recipe) this.changePlan(spk.id, spk.recipe);
                  },
                  onDeleteCustom: (speakerId) => {
                    this.store.removeCustomSpeaker(speakerId);
                    // Saving a change of it would bring it back
                    const plans = this.plans.filter((plan) => plan.replacesId !== speakerId);
                    this.plans = plans.length > 0 ? plans : [emptyDraft('box')];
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
                : this.activeTab === 'plan'
                  ? renderPlanForm({
                      draft: this.plans[0],
                      waiting: this.plans.length - 1,
                      isChecked: this.isPlanChecked,
                      isEmpty: isDraftEmpty(this.plans[0]),
                      paste: this.paste,
                      onChange: (draft) => {
                        this.plans = [draft, ...this.plans.slice(1)];
                      },
                      onCheck: () => {
                        this.isPlanChecked = true;
                      },
                      onPaste: (patch) => {
                        this.paste = { ...this.paste, ...patch };
                      },
                      onKind: (kind) => this.changePlanKind(kind),
                      onCurveFile: (way, file) => void this.readWayCurve(way, file),
                      onPasteRead: () => this.readPastedPlan(),
                      onAdd: () => this.addPlan(),
                      onLeave: () => this.clearPlan(),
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
