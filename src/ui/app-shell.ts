// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Root application shell `<web-speaker-sim-app>` (`src/ui/app-shell.ts`),
 * composing `ProjectStore`, `SimulationController`, `<wss-topbar>`,
 * `<wss-viewport-panel>`, `<wss-chart-panel>`, `<wss-projects-modal>`,
 * and `<wss-speaker-library-modal>`.
 */

import { observeServiceWorkerUpdate, observeWindowControlsOverlay } from 'stagebus/pwa/client';
import { DebouncedAutosave } from 'stagebus/state';
import 'stagebus/ui';
import { ShellWindowController } from 'stagebus/ui';
import { LitElement, html } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import '../charts/chart-panel.js';
import type { PictureNotice } from '../export/picture-button.js';
import { DEMO_VENUE_PRESETS, getDemoPresetById } from '../library/demo-presets.js';
import type { SpeakerDefinition } from '../library/speaker-schema.js';
import {
  DamagedProjectFileError,
  importProjectBundleFile,
  LAYOUT_PICTURE_NOT_KEPT,
  layoutImagesInUse,
  loadLayoutImages,
  openProjectViaFilePicker,
  saveProjectAsViaPicker,
  saveProjectToHandle,
  saveSceneSnapshotToDb,
  WORK_NOT_KEPT,
  type ProjectFileHandleLike,
} from '../model/project-io.js';
import {
  createLayoutPicture,
  layoutImageIdsInUse,
  resolveLayoutPicture,
  type LayoutPictureView,
  type LayoutPixel,
} from '../model/layout-pictures.js';
import { readLineArrays } from '../model/line-arrays.js';
import { ProjectStore } from '../model/project-store.js';
import { ALSO_OPEN_IN_ANOTHER_TAB, TabSessions } from '../model/tab-sessions.js';
import type { LineArrayInstance } from '../model/project-types.js';
import { isBroadbandNoteDue, markBroadband } from '../model/broadband-note.js';
import { SessionStorageRepository, type SavedProjectRecord } from '../model/session-storage.js';
import {
  parseUrlState,
  replaceBrowserUrlState,
  type ViewportLayoutMode,
} from '../model/url-state.js';
import type { WorkspaceContent } from '../model/workspace-session.js';
import { SimulationController, type SimulationSnapshot } from '../physics/sim-controller.js';
import { DEFAULT_GROUND_REFLECTOR } from '../physics/transform3d.js';
import '../viewport/viewport-panel.js';
import {
  layOutSplayRegions,
  type SplayGapEvent,
  type SplayRegionShape,
} from '../viewport/splay-region-overlay.js';
import { appShellStyles } from './app-shell-styles.js';
import { DEFAULT_ARRANGE_STEPS, selectionHandlers, type ArrangeSteps } from './arrange-actions.js';
import {
  WSS_GITHUB_REPO_URL,
  WSS_HELP_ATTRIBUTION,
  WSS_HELP_FOOTER_NOTE,
  WSS_HELP_RESOURCES,
  WSS_HELP_SHORTCUTS,
  WSS_HELP_SUMMARY,
} from './help-content.js';
import { AutoSplaySession } from './auto-splay-session.js';
import { DEFAULT_ALIGNMENT_CHOICE } from './inspectors/auto-alignment-panel.js';
import { renderEntityInspector } from './inspectors/index.js';
import type { PlacementTarget } from './inspectors/placement-rows.js';
import './inspectors/speaker-library-modal.js';
import {
  LAYOUT_PICTURE_FILE_TYPES,
  LAYOUT_PICTURE_TOO_LARGE,
  LAYOUT_PICTURE_UNREADABLE,
  prepareLayoutImage,
} from './layout-image-import.js';
import {
  canGoOn,
  pickScalePoint,
  scaledPicture,
  showsView,
  startScaleSetting,
  type ScaleSetting,
} from './scale-setting.js';
import { dispatchAppShortcut, worksBehindDialog } from './keyboard-shortcuts.js';
import './modals/wss-projects-modal.js';
import './modals/wss-report-modal.js';
import { renderFilterStateLine } from './filter-state-line.js';
import { renderSimulationFailure } from './simulation-failure.js';
import type { ReportData } from './modals/wss-report-modal.js';
import {
  REPORT_SECTIONS,
  listReportSections,
  type ReportSectionId,
} from '../report/report-model.js';
import { renderSceneSidebar } from './sidebar/sidebar-view.js';
import { closeOpenPopovers, hasOpenOverlay, OPEN_DIALOG } from './open-popovers.js';
import './topbar/wss-topbar.js';
import type { WssTopbar } from './topbar/wss-topbar.js';

/** How long saving waits for the pictures to come out of the browser. */
const IMAGE_WAIT_MS = 3000;
/** For a picture or a report without maps. */
const NO_MAPS = 'The maps could not be calculated. Use "Retry" above them.';
/** How long the pointer rests on the audience of an angle before the inspector scrolls to it. */
const REVEAL_DELAY_MS = 400;

/** The angle between box `gap`, counted from 0, and the one below it. */
interface ArrayGap {
  readonly arrayId: string;
  readonly gap: number;
}
interface SplayRegions {
  readonly revision: number;
  readonly shapes: readonly SplayRegionShape[];
}
const NO_SPLAY_REGIONS: SplayRegions = { revision: -1, shapes: [] };

/** Null where the browser refuses even to look, as with all cookies blocked. */
function findStorage(name: 'localStorage' | 'sessionStorage'): Storage | null {
  try {
    return globalThis[name] ?? null;
  } catch {
    return null;
  }
}

/** What the browser could not keep of a project; null when it kept everything. */
function describeNotKept(outcome: {
  readonly isKept?: boolean;
  readonly areSpeakersKept?: boolean;
  readonly arePicturesKept: boolean;
}): string | null {
  if (outcome.isKept === false || outcome.areSpeakersKept === false) return WORK_NOT_KEPT;
  return outcome.arePicturesKept ? null : LAYOUT_PICTURE_NOT_KEPT;
}

function describeFileFailure(action: string, err: unknown): string {
  if (err instanceof DamagedProjectFileError) return err.message;
  return `${action}: ${err instanceof Error ? err.message : String(err)}`;
}

@customElement('web-speaker-sim-app')
/** Root `<web-speaker-sim-app>` application shell custom element. */
export class WebSpeakerSimApp extends LitElement {
  static styles = appShellStyles;

  public readonly store: ProjectStore;
  public readonly simController: SimulationController;
  public readonly repository = new SessionStorageRepository(() => this.tab.id);
  private readonly tab: TabSessions;

  @state() private snapshot: SimulationSnapshot | null = null;
  @state() private activePresetId = 'club-cardioid-pa';
  @state() private layoutMode: ViewportLayoutMode = 'split';
  @state() private chartDrawerExpanded = true;
  @state() private speakerLibraryOpen = false;
  @state() private projectsModalOpen = false;
  @state() private reportModalOpen = false;
  /** Sections of the report that are ticked, until the page is reloaded. */
  @state() private reportSections: ReadonlySet<ReportSectionId> = new Set(
    REPORT_SECTIONS.map((s) => s.id),
  );
  @state() private helpModalOpen = false;
  @state() private savedProjects: SavedProjectRecord[] = [];
  @state() private activeFileHandle: ProjectFileHandleLike | null = null;
  @state() private hasUnsavedFileChanges = false;
  @state() private toastMessage = '';
  @state() private toastSeq = 0;

  // Alignment UI state for Virtual Mic inspector
  @state() private alignment = DEFAULT_ALIGNMENT_CHOICE;

  @state() private arrangeSteps: ArrangeSteps = DEFAULT_ARRANGE_STEPS;
  @state() private arrangeTarget: PlacementTarget | null = null;
  @state() private isArrangeOpen = false;

  @state() private scaleSetting: ScaleSetting | null = null;
  /** The view whose picture is being read. */
  @state() private importingView: LayoutPictureView | null = null;
  /** The view of the button that opened the file dialog. */
  private viewToFill: LayoutPictureView = 'plan';

  private readonly autoSplay: AutoSplaySession;
  /** The angle of a line array that the pointer is at, in the inspector, the section or the graph. */
  @state() private pointedGap: ArrayGap | null = null;
  /** The one whose field is being edited. */
  @state() private focusedGap: ArrayGap | null = null;
  private splayRegions: SplayRegions = NO_SPLAY_REGIONS;
  private revealTimer = 0;

  // Counter incremented on store notifications to trigger Lit re-render & viewport sync
  @state() private storeRevision = 0;

  private isSceneModified = false;
  private isLoadingPreset = false;
  /** Images already looked for in the browser, found or not. */
  private readonly requestedImageIds = new Set<string>();
  private imagesLoading: Promise<void> = Promise.resolve();
  private unsubStore: (() => void) | null = null;
  private unsubSim: (() => void) | null = null;

  /** Said once, until the autosave works again. */
  private isAutosaveFailing = false;

  private readonly autosave = new DebouncedAutosave({
    delayMs: 220,
    save: () => {
      void this.autosaveSession();
    },
  });

  private readonly shellWindow = new ShellWindowController(this, {
    observeWco: observeWindowControlsOverlay,
    observeSwUpdate: observeServiceWorkerUpdate,
    onFlushPersistence: () => {
      void this.autosave.flush();
      this.tab.secure();
    },
    onKeyDown: (ev) => this.handleKeyDown(ev),
  });

  constructor() {
    super();

    const urlState = typeof window !== 'undefined' ? parseUrlState(window.location.search) : {};
    const urlPreset = DEMO_VENUE_PRESETS.find((p) => p.id === urlState.presetId);
    this.tab = new TabSessions(
      {
        projects: this.repository,
        local: findStorage('localStorage'),
        session: findStorage('sessionStorage'),
        locks: globalThis.navigator?.locks ?? null,
      },
      urlPreset !== undefined,
    );
    const savedSession = this.tab.start;

    let initialScene = getDemoPresetById('club-cardioid-pa').createScene();
    if (urlPreset) {
      this.activePresetId = urlPreset.id;
      initialScene = urlPreset.createScene();
    } else if (savedSession) {
      initialScene = savedSession.scene;
      this.isSceneModified = true;
      if (savedSession.activePresetId) {
        this.activePresetId = savedSession.activePresetId;
      }
      this.layoutMode = savedSession.layoutMode;
      this.chartDrawerExpanded = savedSession.chartDrawerExpanded;
    }

    if (urlState.layoutMode) {
      this.layoutMode = urlState.layoutMode;
    }

    this.store = new ProjectStore(initialScene);
    if (savedSession && initialScene === savedSession.scene) {
      this.store.setBroadbandNoteDue(isBroadbandNoteDue(savedSession, initialScene));
    }
    if (
      savedSession?.colormap &&
      (!urlState.presetId || savedSession.activePresetId === urlState.presetId)
    ) {
      this.store.setColormap(savedSession.colormap);
    }
    const { bandSelection } = urlState;
    if (bandSelection) {
      // As written in the address: a band without a width there is a pure tone, whatever came before
      this.store.updateScene((s) => ({ ...s, bandSelection }));
    }

    if (!savedSession && !urlPreset) this.tab.begin(this.readSession());

    this.simController = new SimulationController(this.store);
    this.autoSplay = new AutoSplaySession(this.store, () => void this.showAutoSplay());
  }

  /** On the window: a picture can be ready after its view was closed. */
  private readonly handlePictureNotice = (ev: Event): void =>
    this.showToast((ev as CustomEvent<PictureNotice>).detail.message);

  private readonly handleStorage = (ev: StorageEvent): void => void this.tab.handleStorage(ev);

  public connectedCallback(): void {
    super.connectedCallback();
    window.addEventListener('picture-notice', this.handlePictureNotice);
    window.addEventListener('storage', this.handleStorage);

    this.unsubStore = this.store.subscribe((changeKind) => {
      this.storeRevision++;
      this.checkScaleSetting();
      this.autoSplay.check();
      if (changeKind === 'scene' && !this.isLoadingPreset) {
        this.isSceneModified = true;
        this.hasUnsavedFileChanges = true;
      }
      if (changeKind === 'colormap' && !this.isLoadingPreset) {
        this.hasUnsavedFileChanges = true;
      }
      if (changeKind === 'scene' || changeKind === 'colormap' || changeKind === 'broadband-note') {
        this.scheduleAutosave();
      }
      if (changeKind === 'scene') {
        this.requestLayoutImages();
        this.syncUrlBar();
      }
    });

    this.unsubSim = this.simController.subscribe((snap) => {
      this.snapshot = snap;
    });

    this.requestLayoutImages();
    const broadbandNote = this.describeBroadbandNote();
    const openingNote = broadbandNote && `Your last project is open.${broadbandNote}`;
    if (openingNote) this.showToast(openingNote);
    void this.tab.isBesideAnother.then((isBeside) => {
      if (isBeside) this.showToast(`${ALSO_OPEN_IN_ANOTHER_TAB} ${openingNote}`.trim());
    });
    void this.hydrateIndexedDb();
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener('picture-notice', this.handlePictureNotice);
    window.removeEventListener('storage', this.handleStorage);
    this.unsubStore?.();
    this.unsubSim?.();
    this.autoSplay.close();
    window.clearTimeout(this.revealTimer);
    this.autosave.cancel();
    this.simController.dispose();
  }

  private handleKeyDown(ev: KeyboardEvent): void {
    if (!worksBehindDialog(ev) && hasOpenOverlay(this.renderRoot, OPEN_DIALOG)) return;
    dispatchAppShortcut(ev, {
      // During `Set scale`, Backspace is for the distance, not for the picture
      ...(!this.scaleSetting &&
        !hasOpenOverlay(this.renderRoot) &&
        selectionHandlers(this.store, this.arrangeSteps, (count) =>
          this.showToast(
            `Deleted ${count} ${count === 1 ? 'object' : 'objects'}. Undo with Ctrl/Cmd + Z.`,
          ),
        )),
      undo: () => this.store.undo(),
      redo: () => this.store.redo(),
      save: () => {
        void this.handleSaveProjectFile();
      },
      addPointSource: () => this.store.addPointSource(),
      addSubArray: () => this.store.addSubArray(),
      addVirtualMic: () => this.store.addVirtualMic(),
      toggleGroundReflection: () => {
        const g = this.store.scene.reflectors.find((r) => r.id === DEFAULT_GROUND_REFLECTOR.id);
        this.store.setGroundReflection(!(g?.enabled ?? false));
      },
      setLayoutMode: (m) => this.setLayoutMode(m),
      openSpeakerLibrary: () => {
        this.speakerLibraryOpen = true;
      },
      openHelp: () => {
        this.helpModalOpen = !this.helpModalOpen;
      },
      onEscape: () => {
        // The shortcut router cancels the key, so the browser does not close the popover itself
        if (closeOpenPopovers(this.renderRoot)) return;
        if (this.helpModalOpen) {
          this.helpModalOpen = false;
        } else if (this.speakerLibraryOpen) {
          this.speakerLibraryOpen = false;
        } else if (this.reportModalOpen) {
          void this.closeReport();
        } else if (this.projectsModalOpen) {
          this.projectsModalOpen = false;
        } else if (this.scaleSetting) {
          this.cancelScale();
          void this.focusScaleButton();
        } else {
          this.store.setSelection(null);
        }
      },
    });
  }

  private async hydrateIndexedDb(): Promise<void> {
    const [speakers, projects, savedHandle] = await Promise.all([
      this.repository.listSpeakers(),
      this.listProjects(),
      this.tab.whenKnown.then(() => this.repository.loadActiveFileHandle()).catch(() => null),
    ]);
    if (speakers.length > 0) {
      this.store.setCustomSpeakers(speakers);
    }
    this.savedProjects = projects;
    if (savedHandle) {
      this.activeFileHandle = savedHandle;
    }
  }

  private async listProjects(): Promise<SavedProjectRecord[]> {
    return this.tab.listed(await this.repository.listProjects());
  }

  /** Another tab may have put its work there since. */
  private async openProjects(): Promise<void> {
    this.projectsModalOpen = true;
    this.savedProjects = await this.listProjects();
  }

  /** The work of another tab can use loudspeakers that were added there after this one was opened. */
  private async addLoudspeakersOfOtherTabs(): Promise<void> {
    const known = new Set(this.store.getCustomSpeakers().map(({ id }) => id));
    for (const speaker of await this.repository.listSpeakers()) {
      if (!known.has(speaker.id)) this.store.upsertCustomSpeaker(speaker);
    }
  }

  private async loadProject(proj: SavedProjectRecord): Promise<void> {
    await this.addLoudspeakersOfOtherTabs();
    this.activeFileHandle = null;
    void this.repository.clearActiveFileHandle().catch(() => {});
    this.store.setColormap({ relativeToleranceDb: undefined, ...proj.colormap });
    this.store.replaceProject(proj.scene, true);
    this.store.setBroadbandNoteDue(isBroadbandNoteDue(proj, proj.scene));
    this.alignment = DEFAULT_ALIGNMENT_CHOICE;
    this.hasUnsavedFileChanges = false;
    this.projectsModalOpen = false;
    this.showToast(`Loaded "${proj.name}".${this.describeBroadbandNote()}`);
  }

  /**
   * Looks once in the browser for each image that the scene mentions and the store lacks, however the
   * scene came: reload, saved project, project file without the bytes, undo.
   */
  private requestLayoutImages(): void {
    const ids = layoutImageIdsInUse(this.store.scene).filter(
      (id) => !this.store.getLayoutImage(id) && !this.requestedImageIds.has(id),
    );
    if (ids.length === 0) return;
    for (const id of ids) this.requestedImageIds.add(id);
    this.imagesLoading = Promise.all([
      this.imagesLoading,
      loadLayoutImages(this.store, this.repository),
    ]).then(() => {});
  }

  /** A browser that never answers may not prevent a project from being saved. */
  private async waitForLayoutImages(): Promise<void> {
    let timer = 0;
    const limit = new Promise<void>((resolve) => {
      timer = window.setTimeout(resolve, IMAGE_WAIT_MS);
    });
    await Promise.race([this.imagesLoading, limit]);
    window.clearTimeout(timer);
  }

  /** Added to the message of a saved file that lacks a picture. */
  private describeMissingImages(): string {
    const { store } = this;
    const areAllThere = layoutImageIdsInUse(store.scene).every((id) => store.getLayoutImage(id));
    return areAllThere ? '' : ' A picture behind the views is not in it: this browser lacks it.';
  }

  private handleAddLayoutPicture(view: LayoutPictureView): void {
    this.viewToFill = view;
    this.renderRoot.querySelector<HTMLInputElement>('#layout-picture-input')?.click();
  }

  /** The project can change while a large photo is read: the picture goes to the one of the click. */
  private async importLayoutPicture(file: File | undefined): Promise<void> {
    if (!file || this.importingView) return;
    const { store, viewToFill: view } = this;
    const { projectKey } = store;
    this.importingView = view;
    try {
      const image = await prepareLayoutImage(file).catch((err: unknown) => {
        const isTooLarge = err instanceof RangeError;
        this.showToast(isTooLarge ? LAYOUT_PICTURE_TOO_LARGE : LAYOUT_PICTURE_UNREADABLE);
        return null;
      });
      if (!image) return;
      const isKept = await this.repository.saveLayoutImage(image);
      if (store.projectKey !== projectKey || resolveLayoutPicture(store.scene, view)) {
        this.showToast('The project changed while the picture was read. Add the picture again.');
        return;
      }
      store.addLayoutImage(image);
      store.setLayoutPicture(view, createLayoutPicture(file.name, image, store.scene, view));
      if (!isKept) this.showToast(LAYOUT_PICTURE_NOT_KEPT);
    } finally {
      this.importingView = null;
    }
  }

  private startScale(view: LayoutPictureView): void {
    const setting = startScaleSetting(this.store, view, this.layoutMode);
    if (!setting) return;
    if (!showsView(this.layoutMode, view)) this.setLayoutMode('split');
    this.scaleSetting = setting;
  }

  /** Ends `Set scale` when the picture is gone, locked or deselected, or its view is hidden. */
  private checkScaleSetting(): void {
    const { scaleSetting } = this;
    if (scaleSetting && !canGoOn(scaleSetting, this.store, this.layoutMode)) this.cancelScale();
  }

  private cancelScale(): void {
    const { scaleSetting } = this;
    this.scaleSetting = null;
    // Only the layout that `Set scale` chose: another one is the choice of the user
    if (
      scaleSetting &&
      this.layoutMode === 'split' &&
      !showsView(scaleSetting.layoutBefore, scaleSetting.view)
    ) {
      this.setLayoutMode(scaleSetting.layoutBefore);
    }
  }

  private applyScale(): void {
    const { scaleSetting, store } = this;
    const picture = scaleSetting && scaledPicture(store.scene, scaleSetting);
    if (!picture) return;
    this.scaleSetting = null;
    store.updateLayoutPicture(scaleSetting.view, picture);
    void this.focusScaleButton();
  }

  /** The field that had the focus is gone. */
  private async focusScaleButton(): Promise<void> {
    await this.updateComplete;
    this.renderRoot.querySelector<HTMLElement>('[data-testid="btn-lp-set-scale"]')?.focus();
  }

  private readonly handleScalePoint = async (pixel: LayoutPixel): Promise<void> => {
    if (!this.scaleSetting) return;
    this.scaleSetting = pickScalePoint(this.scaleSetting, pixel);
    if (!this.scaleSetting.b) return;
    await this.updateComplete;
    this.renderRoot.querySelector<HTMLInputElement>('#lp-distance-m')?.focus();
  };

  /** Renders the panel again. Its buttons come and go: the focus moves on, and a result comes into view. */
  private async showAutoSplay(): Promise<void> {
    const wasDone = Boolean(this.shadowRoot?.querySelector('.as-result'));
    const hadFocus = Boolean(this.shadowRoot?.activeElement?.closest('.as-panel'));
    this.requestUpdate();
    await this.updateComplete;
    const result = this.renderRoot.querySelector<HTMLElement>('.as-result');
    if (result && !wasDone) result.scrollIntoView({ block: 'nearest' });
    if (!hadFocus || this.shadowRoot?.activeElement) return;
    const next =
      result ??
      this.renderRoot.querySelector<HTMLElement>(
        '[data-testid="btn-as-stop"], [data-testid="btn-as-run"]',
      );
    next?.focus({ preventScroll: true });
  }

  private get selectedLineArray(): LineArrayInstance | null {
    const { selectedEntity, selectedObjects, scene } = this.store;
    if (selectedEntity?.kind !== 'line-array' || selectedObjects.length !== 1) return null;
    return readLineArrays(scene).find(({ id }) => id === selectedEntity.id) ?? null;
  }

  /** Laid out once for each change of the project, not for each move of the pointer. */
  private listSplayRegions(): readonly SplayRegionShape[] {
    const array = this.selectedLineArray;
    if (!array) return NO_SPLAY_REGIONS.shapes;
    if (this.splayRegions.revision !== this.storeRevision) {
      this.splayRegions = {
        revision: this.storeRevision,
        shapes: layOutSplayRegions(this.store.scene, array, this.store.getSpeakerMap()),
      };
    }
    return this.splayRegions.shapes;
  }

  /** The highlighted gap of the selected line array: under the pointer or, without one, in the field. */
  private get splayGap(): number | null {
    const shown = this.pointedGap ?? this.focusedGap;
    return shown && shown.arrayId === this.selectedLineArray?.id ? shown.gap : null;
  }

  private toArrayGap(gap: number | null): ArrayGap | null {
    const array = this.selectedLineArray;
    return array && gap !== null ? { arrayId: array.id, gap } : null;
  }

  /** From the section or the graph: the field comes into view when the pointer rests, unless a proposal is read. */
  private readonly handleSplayGap = (ev: Event): void => {
    this.pointedGap = this.toArrayGap((ev as SplayGapEvent).detail);
    window.clearTimeout(this.revealTimer);
    const array = this.selectedLineArray;
    if (!this.pointedGap || !array || this.autoSplay.isOpenFor(array.id)) return;
    this.revealTimer = window.setTimeout(() => {
      this.renderRoot.querySelector('.la-lit')?.scrollIntoView({ block: 'nearest' });
    }, REVEAL_DELAY_MS);
  };

  private scheduleAutosave(): void {
    this.autosave.schedule();
  }

  /** After the project was written to a file: a failure can wait for the next edit. */
  private flushAutosave(): void {
    this.autosave.cancel();
    void this.storeSession();
  }

  /** Stores the session; the message to show when that fails for the first time, and it is shown. */
  private async autosaveSession(): Promise<string | null> {
    const isKept = await this.storeSession();
    const isNews = !isKept && !this.isAutosaveFailing;
    this.isAutosaveFailing = !isKept;
    if (isNews) this.showToast(WORK_NOT_KEPT);
    return isNews ? WORK_NOT_KEPT : null;
  }

  private storeSession(): Promise<boolean> {
    return this.tab.save(this.readSession());
  }

  private readSession(): WorkspaceContent {
    return {
      activePresetId: this.activePresetId,
      scene: this.store.scene,
      ...markBroadband(this.store.isBroadbandNoteDue),
      colormap: this.store.colormap,
      layoutMode: this.layoutMode,
      chartDrawerExpanded: this.chartDrawerExpanded,
    };
  }

  private syncUrlBar(): void {
    replaceBrowserUrlState({
      presetId: this.isSceneModified ? undefined : this.activePresetId,
      bandSelection: this.store.scene.bandSelection,
      layoutMode: this.layoutMode,
    });
  }

  private showToast(msg: string): void {
    this.toastMessage = msg;
    this.toastSeq++;
  }

  /** Said when a project opens, where nobody has opened the panel with the whole note yet. */
  private describeBroadbandNote(): string {
    return this.store.isBroadbandNoteDue && this.store.scene.bandSelection.kind !== 'single'
      ? ' Broadband levels are finer than when it was saved, so they differ: see the marked button beside the band.'
      : '';
  }

  private readonly whenFineMap = async (): Promise<SimulationSnapshot> => {
    await this.simController.whenIdle();
    const { snapshot } = this.simController;
    if (snapshot.failure) throw new Error(NO_MAPS);
    return snapshot;
  };

  /** The button of the report is in a menu that is closed by then: the focus goes to its opener. */
  private async closeReport(): Promise<void> {
    this.reportModalOpen = false;
    await this.updateComplete;
    // Nothing outside an open dialog can take the focus
    await this.renderRoot.querySelector('wss-report-modal')?.whenClosed();
    this.renderRoot
      .querySelector('wss-topbar')
      ?.renderRoot.querySelector<HTMLElement>('[data-popover-trigger="wss-scene-popover"]')
      ?.focus();
  }

  private readonly prepareReport = async (): Promise<ReportData> => {
    await this.waitForLayoutImages();
    const snapshot = await this.whenFineMap();
    return {
      scene: this.store.scene,
      speakerMap: this.store.getSpeakerMap(),
      colormap: this.store.colormap,
      snapshot,
      layoutImages: layoutImagesInUse(this.store),
      now: new Date(),
    };
  };

  private setLayoutMode(mode: ViewportLayoutMode): void {
    this.layoutMode = mode;
    this.checkScaleSetting();
    this.scheduleAutosave();
    this.syncUrlBar();
  }

  private handleSelectPreset(presetId: string): void {
    this.activePresetId = presetId;
    this.alignment = DEFAULT_ALIGNMENT_CHOICE;
    this.isSceneModified = false;
    this.hasUnsavedFileChanges = false;
    this.activeFileHandle = null;
    void this.repository.clearActiveFileHandle().catch(() => {});
    this.isLoadingPreset = true;
    try {
      this.store.loadPreset(presetId);
    } finally {
      this.isLoadingPreset = false;
    }
    this.syncUrlBar();
    this.scheduleAutosave();
    this.showToast(`Loaded venue preset: ${this.store.scene.name}`);
  }

  private async handleSaveProjectFile(): Promise<void> {
    // Saved right after a reload, the file would lose its pictures
    await this.waitForLayoutImages();
    if (this.activeFileHandle) {
      const res = await saveProjectToHandle(this.activeFileHandle, this.store);
      if (res.ok) {
        this.hasUnsavedFileChanges = false;
        this.flushAutosave();
        this.showToast(`Saved directly to "${res.fileName}".${this.describeMissingImages()}`);
        return;
      }
      if (res.reason === 'permission-denied') {
        this.showToast(res.message);
        return;
      }
    }
    await this.handleSaveProjectAs();
  }

  private async handleSaveProjectAs(): Promise<void> {
    await this.waitForLayoutImages();
    try {
      const res = await saveProjectAsViaPicker(this.store, this.repository);
      if (res.kind === 'cancelled') return;
      if (res.kind === 'saved-handle') {
        this.activeFileHandle = res.handle;
        this.hasUnsavedFileChanges = false;
        this.flushAutosave();
        this.showToast(`Saved project to "${res.fileName}".${this.describeMissingImages()}`);
        return;
      }
      this.hasUnsavedFileChanges = false;
      this.showToast(`Exported "${res.fileName}".${this.describeMissingImages()}`);
    } catch (err) {
      this.showToast(`Project save failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async handleOpenProjectPickerOrFallback(): Promise<void> {
    try {
      const res = await openProjectViaFilePicker(this.store, this.repository);
      if (res.kind === 'cancelled') return;
      if (res.kind === 'opened') {
        this.activeFileHandle = res.handle;
        this.alignment = DEFAULT_ALIGNMENT_CHOICE;
        this.isSceneModified = true;
        this.hasUnsavedFileChanges = false;
        this.autosave.cancel();
        const notKept = await this.autosaveSession();
        this.showToast(
          describeNotKept(res) ??
            notKept ??
            `Opened "${res.handle.name}".${this.describeBroadbandNote()}`,
        );
        return;
      }
    } catch (err) {
      this.showToast(describeFileFailure('Project open failed', err));
      return;
    }
    const inp = this.renderRoot.querySelector('#project-file-input') as HTMLInputElement | null;
    inp?.click();
  }

  private async importProjectFile(file: File | undefined): Promise<void> {
    if (!file) return;
    try {
      const imported = await importProjectBundleFile(file, this.store, this.repository);
      this.activeFileHandle = null;
      this.alignment = DEFAULT_ALIGNMENT_CHOICE;
      this.isSceneModified = true;
      this.hasUnsavedFileChanges = false;
      this.scheduleAutosave();
      this.showToast(
        describeNotKept(imported) ??
          `Imported project "${imported.scene.name}".${this.describeBroadbandNote()}`,
      );
    } catch (err) {
      this.showToast(describeFileFailure('Project import failed', err));
    }
  }

  private async saveSpeaker(speaker: SpeakerDefinition): Promise<boolean> {
    const isKept = await this.repository.saveSpeaker(speaker);
    if (!isKept) this.showToast(WORK_NOT_KEPT);
    return isKept;
  }

  private async saveCurrentProjectToDb(): Promise<void> {
    const saved = await saveSceneSnapshotToDb(this.store, this.repository);
    this.savedProjects = await this.listProjects();
    this.showToast(describeNotKept(saved) ?? `Saved "${saved.record.name}" to browser library.`);
  }

  protected render() {
    void this.storeRevision;

    return html`
      <wss-topbar
        .store=${this.store}
        .snapshot=${this.snapshot}
        .activePresetId=${this.activePresetId}
        .layoutMode=${this.layoutMode}
        .chartDrawerExpanded=${this.chartDrawerExpanded}
        .wcoVisible=${this.shellWindow.wcoVisible}
        .wcoInsets=${this.shellWindow.wcoInsets}
        .updateReady=${this.shellWindow.swUpdateReady}
        .isSceneModified=${this.isSceneModified}
        .activeFileName=${this.activeFileHandle?.name ?? ''}
        .hasUnsavedFileChanges=${this.hasUnsavedFileChanges}
        .onSelectPreset=${(id: string) => this.handleSelectPreset(id)}
        .onOpenProjectsModal=${() => void this.openProjects()}
        .onOpenReport=${() => {
          this.reportModalOpen = true;
        }}
        .onSaveSnapshot=${() => {
          void this.saveCurrentProjectToDb();
        }}
        .onSaveProjectFile=${() => {
          void this.handleSaveProjectFile();
        }}
        .onExportProjectJson=${() => {
          void this.handleSaveProjectAs();
        }}
        .onTriggerImportProjectJson=${() => {
          void this.handleOpenProjectPickerOrFallback();
        }}
        .onOpenSpeakerLibrary=${() => {
          this.speakerLibraryOpen = true;
        }}
        .onSetLayoutMode=${(m: ViewportLayoutMode) => this.setLayoutMode(m)}
        .onToggleChartDrawer=${() => {
          this.chartDrawerExpanded = !this.chartDrawerExpanded;
          this.scheduleAutosave();
        }}
        .onOpenHelp=${() => {
          this.helpModalOpen = true;
        }}
      ></wss-topbar>

      <input
        id="project-file-input"
        name="project-file-input"
        aria-label="Import Project Bundle JSON"
        data-testid="project-file-input"
        type="file"
        accept=".json"
        class="sbus-sr-only"
        tabindex="-1"
        @change=${(ev: Event) => {
          const input = ev.target as HTMLInputElement;
          void this.importProjectFile(input.files?.[0]);
          input.value = '';
        }}
      />

      <input
        id="layout-picture-input"
        name="layout-picture-input"
        aria-label="Layout Picture"
        data-testid="layout-picture-input"
        type="file"
        accept=${LAYOUT_PICTURE_FILE_TYPES}
        class="sbus-sr-only"
        tabindex="-1"
        @change=${(ev: Event) => {
          const input = ev.target as HTMLInputElement;
          void this.importLayoutPicture(input.files?.[0]);
          input.value = '';
        }}
      />

      <main class="workspace">
        <div class="center-column">
          ${renderFilterStateLine(this.store.scene)}
          ${renderSimulationFailure(this.snapshot ?? {}, () => this.simController.retry())}
          <div class="viewports">
            <div
              class="viewports-grid"
              data-layout=${this.layoutMode}
              @open-heatmap-popover=${() => {
                (
                  this.renderRoot.querySelector('wss-topbar') as WssTopbar | null
                )?.openHeatmapPopover();
              }}
            >
              ${
                this.layoutMode !== 'section'
                  ? html`
                      <wss-viewport-panel
                        data-testid="viewport-plan"
                        data-doc-region="viewport-plan"
                        mode="plan"
                        .scalePoints=${this.scaleSetting?.view === 'plan' ? this.scaleSetting : null}
                        .onScalePoint=${this.handleScalePoint}
                        .store=${this.store}
                        .snapshot=${this.snapshot}
                        .revision=${this.storeRevision}
                        .whenFineMap=${this.whenFineMap}
                      ></wss-viewport-panel>
                    `
                  : ''
              }
              ${
                this.layoutMode !== 'plan'
                  ? html`
                      <wss-viewport-panel
                        data-testid="viewport-section"
                        data-doc-region="viewport-section"
                        mode="section"
                        ?without-legend=${this.layoutMode === 'split'}
                        .splayRegions=${this.listSplayRegions()}
                        .splayGap=${this.splayGap}
                        @splay-gap=${this.handleSplayGap}
                        .scalePoints=${this.scaleSetting?.view === 'section' ? this.scaleSetting : null}
                        .onScalePoint=${this.handleScalePoint}
                        .store=${this.store}
                        .snapshot=${this.snapshot}
                        .revision=${this.storeRevision}
                        .whenFineMap=${this.whenFineMap}
                      ></wss-viewport-panel>
                    `
                  : ''
              }
            </div>
          </div>

          ${
            this.chartDrawerExpanded
              ? html`
                  <div
                    class="chart-drawer"
                    data-testid="chart-drawer"
                    data-doc-region="chart-drawer"
                  >
                    <wss-chart-panel
                      .splayRegions=${this.listSplayRegions()}
                      .splayGap=${this.splayGap}
                      @splay-gap=${this.handleSplayGap}
                      .store=${this.store}
                      .snapshot=${this.snapshot}
                      .revision=${this.storeRevision}
                      .whenFineMap=${this.whenFineMap}
                    ></wss-chart-panel>
                  </div>
                `
              : ''
          }
        </div>

        <aside class="right-dock" data-doc-region="right-dock">
          ${renderSceneSidebar(this.store, {
            importingView: this.importingView,
            onAdd: (view) => this.handleAddLayoutPicture(view),
          })}
          <div class="inspector-pane" data-testid="inspector-pane" data-doc-region="inspector-pane">
            ${renderEntityInspector(
              this.store,
              this.snapshot,
              {
                ...this.alignment,
                onChange: (patch) => {
                  this.alignment = { ...this.alignment, ...patch };
                },
                onNotify: (msg) => this.showToast(msg),
              },
              {
                steps: this.arrangeSteps,
                isOpen: this.isArrangeOpen,
                target: this.arrangeTarget,
                onChange: ({ steps, isOpen, target }) => {
                  this.arrangeSteps = steps ?? this.arrangeSteps;
                  this.isArrangeOpen = isOpen ?? this.isArrangeOpen;
                  this.arrangeTarget = target ?? this.arrangeTarget;
                },
              },
              {
                scaleSetting: this.scaleSetting,
                onStartScale: (view) => this.startScale(view),
                onDistance: (distanceM) => {
                  this.scaleSetting &&= { ...this.scaleSetting, distanceM };
                },
                onApplyScale: () => this.applyScale(),
                onCancelScale: () => this.cancelScale(),
              },
              {
                autoSplay: this.autoSplay,
                gap: this.splayGap,
                onPointAtGap: (gap) => {
                  this.pointedGap = this.toArrayGap(gap);
                },
                onFocusGap: (gap) => {
                  this.pointedGap = null;
                  this.focusedGap = this.toArrayGap(gap);
                },
              },
            )}
          </div>
        </aside>
      </main>

      <wss-speaker-library-modal
        .open=${this.speakerLibraryOpen}
        .store=${this.store}
        .onSaveCustomSpeaker=${(spk: SpeakerDefinition) => this.saveSpeaker(spk)}
        .onDeleteCustomSpeaker=${(speakerId: string) => {
          void this.repository.deleteSpeaker(speakerId);
        }}
        @close-modal=${() => {
          this.speakerLibraryOpen = false;
        }}
      ></wss-speaker-library-modal>

      <wss-report-modal
        .open=${this.reportModalOpen}
        .sections=${listReportSections(this.store.scene)}
        .include=${this.reportSections}
        .prepare=${this.prepareReport}
        .onIncludeChange=${(include: ReadonlySet<ReportSectionId>) => {
          this.reportSections = include;
        }}
        @close-modal=${() => {
          void this.closeReport();
        }}
      ></wss-report-modal>

      <wss-projects-modal
        .open=${this.projectsModalOpen}
        .sceneName=${this.store.scene.name}
        .savedProjects=${this.savedProjects}
        .onSaveCurrent=${() => {
          void this.saveCurrentProjectToDb();
        }}
        .onResetAutosave=${() => {
          this.tab.clear();
          this.handleSelectPreset('club-cardioid-pa');
          this.projectsModalOpen = false;
        }}
        .onLoadProject=${(proj: SavedProjectRecord) => void this.loadProject(proj)}
        .onDeleteProject=${async (projectId: string) => {
          await this.repository.deleteProject(projectId);
          this.savedProjects = await this.listProjects();
        }}
        @close-modal=${() => {
          this.projectsModalOpen = false;
        }}
      ></wss-projects-modal>

      <sbus-help-modal
        .open=${this.helpModalOpen}
        .updateReady=${this.shellWindow.swUpdateReady}
        appName="WebSpeakerSim"
        .appSummary=${WSS_HELP_SUMMARY}
        .resources=${WSS_HELP_RESOURCES}
        .shortcuts=${WSS_HELP_SHORTCUTS}
        .footerNote=${WSS_HELP_FOOTER_NOTE}
        .attribution=${WSS_HELP_ATTRIBUTION}
        .repoUrl=${WSS_GITHUB_REPO_URL}
        dialogTestId="help-modal"
        @apply-app-update=${() => this.shellWindow.applyServiceWorkerUpdate()}
        @close-modal=${() => {
          this.helpModalOpen = false;
        }}
      ></sbus-help-modal>

      <sbus-toast
        data-testid="toast-banner"
        .message=${this.toastMessage}
        .seq=${this.toastSeq}
        .durationMs=${3200}
        @dismiss-toast=${() => {
          this.toastMessage = '';
        }}
      ></sbus-toast>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'web-speaker-sim-app': WebSpeakerSimApp;
  }
}
