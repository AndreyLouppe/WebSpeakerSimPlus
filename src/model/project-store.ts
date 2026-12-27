// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Reactive `ProjectStore` with transaction-coalesced Undo/Redo history,
 * selection state, colormap settings, and merged speaker library.
 */

import type { AtmosphericConditions } from 'stagebus/acoustics';
import { DEFAULT_SOURCE_DSP_CONFIG, type SourceDspConfigPatch } from 'stagebus/dsp';
import { ReactiveUndoStore } from 'stagebus/state';
import { getBuiltinSpeakerMap } from '../library/builtin-speakers.js';
import { getDemoPresetById } from '../library/demo-presets.js';
import type { SpeakerDefinition } from '../library/speaker-schema.js';
import { applyBandwidth, resolveBandwidthOctaves } from '../physics/analysis-bands.js';
import {
  resolveBroadbandPrecision,
  withBroadbandPrecision,
  type BroadbandPrecision,
} from '../physics/broadband-tones.js';
import { applySplayPreset, copySetup } from '../physics/line-array.js';
import { resolveSummationSettings } from '../physics/summation-mode.js';
import { DEFAULT_GROUND_REFLECTOR } from '../physics/transform3d.js';
import {
  DEFAULT_COLORMAP_CONFIG,
  resolveEffectiveSplRange,
  type ColormapConfig,
  type ColormapPaletteId,
  type ColormapRangeMode,
  type IsolineStepDb,
} from './colormap-config.js';
import { readGlobalFilter, withGlobalFilter, type GlobalFilter } from './filter-chain.js';
import {
  copyObjects,
  pasteObjects,
  type CopiedObjects,
  type CopyResult,
  type SceneObjectRef,
} from './group-edit.js';
import { settleSolo } from './group-solo.js';
import type { LayoutImage } from './layout-images.js';
import {
  resolveLayoutPicture,
  type LayoutPicture,
  type LayoutPictureView,
} from './layout-pictures.js';
import { mapLineArrays, readLineArrays, withLineArrays } from './line-arrays.js';
import { isInScene, isSameEntity, isSceneObject } from './object-selection.js';
import type {
  AnalysisBandSelection,
  AudienceSurface,
  ZoneBreak,
  DspGroup,
  LineArrayInstance,
  PointSourceInstance,
  ProjectScene,
  SectionAttachment,
  SubArrayInstance,
  SummationSettings,
  VirtualMicInstance,
} from './project-types.js';
import {
  releaseLostSection,
  resolveSectionPlane,
  withSectionAttachment,
  withSectionPlane,
  type SectionPlanePatch,
} from './section-plane.js';
import { besideZone, continueZone, copySlope, readBreaks } from './zone-geometry.js';

export {
  DEFAULT_COLORMAP_CONFIG,
  resolveEffectiveSplRange,
  type ColormapConfig,
  type ColormapPaletteId,
  type ColormapRangeMode,
  type IsolineStepDb,
};

/** Discriminated union identifying the currently selected scene entity or environment panel. */
export type SelectedEntity =
  | { readonly kind: 'surface'; readonly id: string }
  | { readonly kind: 'point-source'; readonly id: string }
  | { readonly kind: 'sub-array'; readonly id: string }
  | { readonly kind: 'line-array'; readonly id: string }
  | { readonly kind: 'dsp-group'; readonly id: string }
  | { readonly kind: 'virtual-mic'; readonly id: string }
  | { readonly kind: 'layout-picture'; readonly id: LayoutPictureView }
  | { readonly kind: 'global-filter' }
  | { readonly kind: 'environment' };

/** Category of state mutation emitted by `ProjectStore`. */
export type StoreChangeKind =
  'scene' | 'selection' | 'colormap' | 'speakers' | 'layout-images' | 'broadband-note';

/** Subscriber callback invoked whenever scene, selection, colormap, or speaker library state changes. */
export type ProjectStoreListener = (changeKind: StoreChangeKind, isInteractive: boolean) => void;

/** Colors given in turn to new groups and microphones. */
export const GROUP_PALETTE = ['#38bdf8', '#10b981', '#f59e0b', '#a855f7', '#ec4899', '#eab308'];

/** Edits with one transaction key that follow each other within this time are one undo step. */
const COALESCE_MS = 800;

/** Whether two values of a project are alike in all they hold. What is shared is not looked into. */
function isSameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  const [one, other] = [a as Record<string, unknown>, b as Record<string, unknown>];
  return Object.keys({ ...one, ...other }).every((key) => isSameValue(one[key], other[key]));
}

/** Reactive store managing the active `ProjectScene`, undo/redo history, selection, colormap, and custom speakers. */
export class ProjectStore {
  private readonly sceneStore: ReactiveUndoStore<ProjectScene>;

  /** In the order of the clicks. Keeps what an undo or a deletion took away: it may come back. */
  private selection: readonly SelectedEntity[] = [];
  private isSelectSeveralOn = false;
  private isPicked = false;
  private origins: readonly SceneObjectRef[] = [];
  private copied: CopiedObjects | null = null;
  private pasteCount = 0;
  private colormapState: ColormapConfig = { ...DEFAULT_COLORMAP_CONFIG };
  private readonly customSpeakers = new Map<string, SpeakerDefinition>();
  /** Kept until the page closes: an undo can bring any of them back. */
  private readonly layoutImages = new Map<string, LayoutImage>();
  private readonly listeners = new Set<ProjectStoreListener>();
  private heldAtMs: number | null = null;
  /** The transaction of the last change of the scene, and its time: what the next one may join. */
  private lastEdit: { key: string | undefined; atMs: number } | null = null;
  private replacements = 0;
  /** The last value typed into a break, and the scene it gave. */
  private breakEdit: { scene: ProjectScene; key: string; atMs: number } | null = null;
  private idCounter = 1;
  private lastBandwidthOctaves = 0;
  /** One for each opened project. */
  private broadbandNote = { isDue: false };
  /** To which project a scene belongs: an undo can bring back the one before. */
  private readonly broadbandNotes = new WeakMap<ProjectScene, { isDue: boolean }>();

  constructor(initialScene?: ProjectScene, maxHistory: number = 60) {
    const startScene = initialScene ?? getDemoPresetById('club-cardioid-pa').createScene();
    this.sceneStore = new ReactiveUndoStore<ProjectScene>(startScene, {
      maxHistory,
      coalesceWindowMs: COALESCE_MS,
      now: () => this.heldAtMs ?? performance.now(),
    });
    this.rememberBandwidth();
    this.broadbandNotes.set(startScene, this.broadbandNote);
    this.sceneStore.subscribe((state, isInteractive) => {
      this.rememberBandwidth();
      this.followBroadbandNote(state);
      this.emit('scene', isInteractive);
    });
    if (startScene.pointSources.length > 0) {
      this.selection = [{ kind: 'point-source', id: startScene.pointSources[0].id }];
    }
  }

  public get scene(): ProjectScene {
    return this.sceneStore.state;
  }

  public get selectedEntity(): SelectedEntity | null {
    return this.selection.filter((entity) => isInScene(this.scene, entity)).at(-1) ?? null;
  }

  /** Existing objects in the order they were selected. `selectedEntity` is the last one. */
  public get selectedObjects(): readonly SceneObjectRef[] {
    return this.selection.filter(isSceneObject).filter((ref) => isInScene(this.scene, ref));
  }

  /** Another value once another project is open, for an action that waits. */
  public get projectKey(): string {
    return `${this.replacements}/${this.scene.id}`;
  }

  /** Whether a click adds to the selection without Ctrl. Ends with the last selected object. */
  public get selectSeveral(): boolean {
    return this.isSelectSeveralOn;
  }

  /** False for the object that is selected when a project opens: no key may delete it. */
  public get isSelectionPicked(): boolean {
    return this.isPicked;
  }

  /** What was selected when the selected copies were made. Empty when they are no fresh copies. */
  public get copyOrigins(): readonly SceneObjectRef[] {
    return this.origins;
  }

  public get canPaste(): boolean {
    return this.copied !== null;
  }

  public get colormap(): ColormapConfig {
    return this.colormapState;
  }

  /** Width in octaves of the current single band or, on a broadband selection, of the next one. */
  public get analysisBandwidthOctaves(): number {
    return this.lastBandwidthOctaves;
  }

  public get canUndo(): boolean {
    return this.sceneStore.canUndo;
  }

  public get canRedo(): boolean {
    return this.sceneStore.canRedo;
  }

  public subscribe(listener: ProjectStoreListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(kind: StoreChangeKind, isInteractive: boolean = false): void {
    if (this.selectedObjects.length === 0) this.isSelectSeveralOn = false;
    for (const fn of this.listeners) {
      fn(kind, isInteractive);
    }
  }

  /** Follows every change of the scene, so that undo, redo and an opened project count too. */
  private rememberBandwidth(): void {
    const { bandSelection } = this.scene;
    if (bandSelection.kind === 'single') {
      this.lastBandwidthOctaves = resolveBandwidthOctaves(bandSelection);
    }
  }

  private followBroadbandNote(scene: ProjectScene): void {
    const known = this.broadbandNotes.get(scene);
    if (known) this.broadbandNote = known;
    else this.broadbandNotes.set(scene, this.broadbandNote);
  }

  /** Whether the user still has to learn that broadband figures of this project have changed. */
  public get isBroadbandNoteDue(): boolean {
    return this.broadbandNote.isDue;
  }

  /** Not an edit of the scene: no undo brings the note back. */
  public setBroadbandNoteDue(isDue: boolean): void {
    if (isDue === this.broadbandNote.isDue) return;
    this.broadbandNote.isDue = isDue;
    this.emit('broadband-note');
  }

  private nextId(prefix: string): string {
    return `${prefix}-${Date.now().toString(36)}-${this.idCounter++}`;
  }

  public getSpeakerMap(): Map<string, SpeakerDefinition> {
    const merged = new Map<string, SpeakerDefinition>(getBuiltinSpeakerMap());
    for (const [id, spk] of this.customSpeakers) {
      merged.set(id, spk);
    }
    return merged;
  }

  public getAllSpeakers(): SpeakerDefinition[] {
    return Array.from(this.getSpeakerMap().values());
  }

  public getCustomSpeakers(): SpeakerDefinition[] {
    return Array.from(this.customSpeakers.values());
  }

  public getSpeakerById(id: string): SpeakerDefinition | undefined {
    return this.customSpeakers.get(id) ?? getBuiltinSpeakerMap().get(id);
  }

  public upsertCustomSpeaker(speaker: SpeakerDefinition): void {
    this.customSpeakers.set(speaker.id, speaker);
    this.emit('speakers', false);
  }

  public setCustomSpeakers(speakers: readonly SpeakerDefinition[]): void {
    this.customSpeakers.clear();
    for (const spk of speakers) {
      this.customSpeakers.set(spk.id, spk);
    }
    this.emit('speakers', false);
  }

  public removeCustomSpeaker(speakerId: string): void {
    if (this.customSpeakers.delete(speakerId)) {
      this.emit('speakers', false);
    }
  }

  /** Null while the bytes are not there. */
  public getLayoutImage(id: string): LayoutImage | null {
    return this.layoutImages.get(id) ?? null;
  }

  /** An image never changes: one that is already there stays. */
  public addLayoutImage(image: LayoutImage): void {
    if (this.layoutImages.has(image.id)) return;
    this.layoutImages.set(image.id, image);
    this.emit('layout-images', false);
  }

  public setSelection(selection: SelectedEntity | null): void {
    this.selection = selection ? [selection] : [];
    this.isPicked = true;
    this.origins = [];
    this.emit('selection', false);
  }

  public setSelectedObjects(refs: readonly SceneObjectRef[]): void {
    this.selection = refs.filter(
      (ref, index) =>
        isInScene(this.scene, ref) && index === refs.findIndex((r) => isSameEntity(r, ref)),
    );
    this.isPicked = true;
    this.origins = [];
    this.emit('selection', false);
  }

  /** Adds an object to the selection or takes it away. */
  public toggleSelectedObject(ref: SceneObjectRef): void {
    const others = this.selectedObjects.filter((other) => !isSameEntity(other, ref));
    this.setSelectedObjects(
      others.length < this.selectedObjects.length ? others : [...others, ref],
    );
  }

  public setSelectSeveral(on: boolean): void {
    this.isSelectSeveralOn = on;
    this.emit('selection', false);
  }

  /**
   * One undo step. What was created becomes the selection. False when nothing changed. As in
   * `updateScene`, edits that share a key are one step, here as long as the selection is the same.
   */
  public editSelection(
    edit: (
      scene: ProjectScene,
      refs: readonly SceneObjectRef[],
    ) => ProjectScene | CopyResult | null,
    transactionKey?: string,
  ): boolean {
    const refs = this.selectedObjects;
    const result = edit(this.scene, refs);
    if (!result) return false;
    const created = 'created' in result ? result.created : null;
    const scene = 'created' in result ? result.scene : result;
    if (scene === this.scene) return false;

    if (created) {
      this.selection = created;
      this.isPicked = true;
      this.origins = refs;
    }
    const ids = refs.map(({ kind, id }) => `${kind}/${id}`).join();
    this.updateScene(() => scene, transactionKey && `${transactionKey}:${ids}`);
    if (created || this.selectedObjects.length < refs.length) this.emit('selection', false);
    return true;
  }

  public copySelection(): void {
    if (this.selectedObjects.length === 0) return;
    this.copied = copyObjects(this.scene, this.selectedObjects);
    this.pasteCount = 0;
    this.emit('selection', false);
  }

  /** The n-th paste after a copy lands n metres along X from the original. */
  public pasteCopies(): boolean {
    const { copied } = this;
    if (!copied) return false;
    const x = this.pasteCount + 1;
    const hasPasted = this.editSelection((scene) => pasteObjects(scene, copied, { x, y: 0, z: 0 }));
    if (hasPasted) this.pasteCount = x;
    return hasPasted;
  }

  private isSelected(entity: SelectedEntity): boolean {
    return this.selection.some((other) => isSameEntity(other, entity));
  }

  public setColormap(patch: Partial<ColormapConfig>): void {
    const switchToManual =
      patch.rangeMode === undefined &&
      (patch.minSplDb !== undefined || patch.maxSplDb !== undefined);
    this.colormapState = {
      ...this.colormapState,
      ...(switchToManual ? { rangeMode: 'manual' as const } : {}),
      ...patch,
    };
    // Turned off, the relative map leaves no field behind
    if (this.colormapState.relativeToleranceDb === undefined) {
      const { relativeToleranceDb: _off, ...rest } = this.colormapState;
      this.colormapState = rest;
    }
    this.emit('colormap', false);
  }

  /**
   * For a drag: until `endTransaction`, updates that share a key are one undo step, however long the
   * pointer rests between them.
   */
  public holdTransaction(): void {
    this.endTransaction();
    this.heldAtMs = performance.now();
  }

  public endTransaction(): void {
    this.heldAtMs = null;
    this.lastEdit = null;
    this.sceneStore.endTransaction();
  }

  /**
   * Applies an immutable scene update. Consecutive updates sharing a non-empty `transactionKey`
   * within 800 ms coalesce into a single Undo snapshot while firing live interactive updates.
   */
  public updateScene(updater: (prev: ProjectScene) => ProjectScene, transactionKey?: string): void {
    const nowMs = this.heldAtMs ?? performance.now();
    const last = this.lastEdit;
    const isJoining =
      transactionKey !== undefined &&
      transactionKey === last?.key &&
      nowMs - last.atMs < COALESCE_MS;
    let isSameAgain = false;
    this.sceneStore.update((prev) => {
      // An attached section stays where it was when its object is deleted, whatever deletes it
      const next = settleSolo(prev, releaseLostSection(prev, updater(prev)));
      // No undo step without a change: a field that is typed into can store its value once more. An edit
      // without a key is a choice, which may change what is only kept beside the values, such as a preset
      isSameAgain =
        next !== prev && transactionKey !== undefined && !isJoining && isSameValue(prev, next);
      if (isSameAgain) return prev;
      if (next !== prev) this.lastEdit = { key: transactionKey, atMs: nowMs };
      return next;
    }, transactionKey);
    // The views hear of it as of any edit: a field shows the value that was kept
    if (isSameAgain) this.emit('scene', true);
  }

  /** Replaces the entire active project (e.g. preset load or file open) and clears undo history. */
  public replaceProject(scene: ProjectScene, recordUndo: boolean = false): void {
    if (scene.pointSources.length > 0) {
      this.selection = [{ kind: 'point-source', id: scene.pointSources[0].id }];
    } else if (scene.subArrays.length > 0) {
      this.selection = [{ kind: 'sub-array', id: scene.subArrays[0].id }];
    } else {
      const [first] = readLineArrays(scene);
      this.selection = first ? [{ kind: 'line-array', id: first.id }] : [];
    }
    this.isSelectSeveralOn = false;
    this.isPicked = false;
    this.origins = [];
    this.replacements++;
    this.lastEdit = null;
    this.broadbandNote = { isDue: false };
    this.sceneStore.replace(scene, recordUndo);
  }

  public loadPreset(presetId: string): void {
    const preset = getDemoPresetById(presetId);
    this.replaceProject(preset.createScene(), true);
  }

  public undo(): boolean {
    this.breakEdit = null;
    this.lastEdit = null;
    return this.sceneStore.undo();
  }

  public redo(): boolean {
    this.breakEdit = null;
    this.lastEdit = null;
    return this.sceneStore.redo();
  }

  // --- Domain Convenience Mutators ---

  /** Changes the analysis band. A single band without a width takes the last one in force. */
  public setBandSelection(selection: AnalysisBandSelection): void {
    const bandSelection =
      selection.kind === 'single' && selection.bandwidthOctaves === undefined
        ? applyBandwidth(selection, this.lastBandwidthOctaves)
        : selection;
    this.updateScene((s) => ({ ...s, bandSelection }));
  }

  /** Sets the width of the current single band in octaves, 0 for a pure tone. */
  public setAnalysisBandwidth(octaves: number): void {
    this.updateScene((s) =>
      s.bandSelection.kind === 'single'
        ? { ...s, bandSelection: applyBandwidth(s.bandSelection, octaves) }
        : s,
    );
  }

  /** Changes how separate sources add up; what `patch` leaves out keeps its value. */
  public setSummation(patch: Partial<SummationSettings>): void {
    const before = resolveSummationSettings(this.scene);
    const after = resolveSummationSettings({ summation: { ...before, ...patch } });
    if (after.mode === before.mode && after.transitionHz === before.transitionHz) return;
    this.updateScene((s) => ({ ...s, summation: after }));
  }

  /** Changes how many tones stand for each 1/3 octave of a broadband map. */
  public setBroadbandPrecision(precision: BroadbandPrecision): void {
    this.setBroadbandNoteDue(false);
    if (precision === resolveBroadbandPrecision(this.scene)) return;
    this.updateScene((s) => withBroadbandPrecision(s, precision));
  }

  public setAtmosphere(patch: Partial<AtmosphericConditions>, txKey?: string): void {
    this.updateScene((s) => ({ ...s, atmosphere: { ...s.atmosphere, ...patch } }), txKey);
  }

  public setDriveOffsetDb(driveOffsetDb: number, txKey?: string): void {
    this.updateScene((s) => ({ ...s, driveOffsetDb }), txKey);
  }

  public setGroundReflection(enabled: boolean, reflectionFactor?: number, txKey?: string): void {
    this.updateScene((s) => {
      const existing = s.reflectors.find((r) => r.id === DEFAULT_GROUND_REFLECTOR.id);
      const updated = existing
        ? s.reflectors.map((r) =>
            r.id === DEFAULT_GROUND_REFLECTOR.id
              ? {
                  ...r,
                  enabled,
                  reflectionFactor: reflectionFactor ?? r.reflectionFactor,
                }
              : r,
          )
        : [
            ...s.reflectors,
            {
              ...DEFAULT_GROUND_REFLECTOR,
              enabled,
              reflectionFactor: reflectionFactor ?? DEFAULT_GROUND_REFLECTOR.reflectionFactor,
            },
          ];
      return { ...s, reflectors: updated };
    }, txKey);
  }

  public setSliceYM(sliceYM: number, txKey?: string): void {
    this.setSectionPlane({ sliceYM }, txKey);
  }

  /** Moves or turns the section. One that follows an object becomes free first, at its present place. */
  public setSectionPlane(patch: SectionPlanePatch, txKey?: string): void {
    this.updateScene((s) => withSectionPlane(s, patch), txKey);
  }

  /** Lets the section follow an object; null leaves it free where it is. */
  public attachSection(ref: SectionAttachment | null): void {
    if (withSectionAttachment(this.scene, ref) === this.scene) return;
    this.updateScene((s) => withSectionAttachment(s, ref));
  }

  public setVenueBounds(
    patch: {
      readonly xMin?: number;
      readonly xMax?: number;
      readonly yMin?: number;
      readonly yMax?: number;
      readonly zMax?: number;
    },
    txKey?: string,
  ): void {
    this.updateScene((s) => {
      const rawXMin = patch.xMin ?? s.planBounds.xMin;
      const rawXMax = patch.xMax ?? s.planBounds.xMax;
      const xMin = Math.min(rawXMin, rawXMax - 4);
      const xMax = Math.max(rawXMax, xMin + 4);

      const rawYMin = patch.yMin ?? s.planBounds.yMin;
      const rawYMax = patch.yMax ?? s.planBounds.yMax;
      const yMin = Math.min(rawYMin, rawYMax - 4);
      const yMax = Math.max(rawYMax, yMin + 4);

      const zMax = Math.max(2, patch.zMax ?? s.sectionBounds.zMax);
      const { angleDeg, attachedTo } = resolveSectionPlane(s);
      // Only a section that would leave the view moves: one at an angle still crosses the plan
      const sliceYM =
        attachedTo || angleDeg !== 0
          ? s.sectionBounds.sliceYM
          : Math.max(yMin, Math.min(yMax, s.sectionBounds.sliceYM));

      return {
        ...s,
        planBounds: { xMin, xMax, yMin, yMax },
        sectionBounds: {
          ...s.sectionBounds,
          xMin,
          xMax,
          zMax,
          sliceYM,
        },
      };
    }, txKey);
  }

  public addDspGroup(partial?: Partial<DspGroup>): DspGroup {
    const idx = this.scene.dspGroups.length;
    const group: DspGroup = {
      id: partial?.id ?? this.nextId('grp'),
      name: partial?.name ?? `DSP Group ${idx + 1}`,
      color: partial?.color ?? GROUP_PALETTE[idx % GROUP_PALETTE.length],
      dsp: partial?.dsp ?? { ...DEFAULT_SOURCE_DSP_CONFIG },
    };
    this.updateScene((s) => ({ ...s, dspGroups: [...s.dspGroups, group] }));
    this.setSelection({ kind: 'dsp-group', id: group.id });
    return group;
  }

  public updateDspGroup(
    groupId: string,
    patch: Partial<Omit<DspGroup, 'id' | 'dsp'>> & { dsp?: SourceDspConfigPatch },
    txKey?: string,
  ): void {
    this.updateScene(
      (s) => ({
        ...s,
        dspGroups: s.dspGroups.map((g) =>
          g.id === groupId
            ? {
                ...g,
                ...patch,
                dsp: patch.dsp
                  ? {
                      ...g.dsp,
                      ...patch.dsp,
                      highPass: patch.dsp.highPass
                        ? { ...g.dsp.highPass, ...patch.dsp.highPass }
                        : g.dsp.highPass,
                      lowPass: patch.dsp.lowPass
                        ? { ...g.dsp.lowPass, ...patch.dsp.lowPass }
                        : g.dsp.lowPass,
                    }
                  : g.dsp,
              }
            : g,
        ),
      }),
      txKey,
    );
  }

  /** Fields without a value in `patch` stay. */
  public updateGlobalFilter(patch: Partial<GlobalFilter>, txKey?: string): void {
    this.updateScene((s) => withGlobalFilter(s, { ...readGlobalFilter(s), ...patch }), txKey);
  }

  public setGroupBypassed(groupId: string, isBypassed: boolean): void {
    this.updateScene((s) => ({
      ...s,
      dspGroups: s.dspGroups.map((group) => {
        if (group.id !== groupId) return group;
        const { bypassed: _previous, ...rest } = group;
        return isBypassed ? { ...rest, bypassed: true } : rest;
      }),
    }));
  }

  public removeDspGroup(groupId: string): void {
    if (this.scene.dspGroups.length <= 1) return;
    const wasSelected = this.isSelected({ kind: 'dsp-group', id: groupId });
    const fallbackGroupId = this.scene.dspGroups.find((g) => g.id !== groupId)?.id ?? groupId;
    this.updateScene((s) => ({
      ...mapLineArrays(s, (la) =>
        la.dspGroupId === groupId ? { ...la, dspGroupId: fallbackGroupId } : la,
      ),
      dspGroups: s.dspGroups.filter((g) => g.id !== groupId),
      pointSources: s.pointSources.map((ps) =>
        ps.dspGroupId === groupId ? { ...ps, dspGroupId: fallbackGroupId } : ps,
      ),
      subArrays: s.subArrays.map((sa) =>
        sa.dspGroupId === groupId ? { ...sa, dspGroupId: fallbackGroupId } : sa,
      ),
    }));
    if (wasSelected) this.setSelection({ kind: 'dsp-group', id: fallbackGroupId });
  }

  public addPointSource(partial?: Partial<PointSourceInstance>): PointSourceInstance {
    const defaultGroup = this.scene.dspGroups[0]?.id ?? this.addDspGroup().id;
    const idx = this.scene.pointSources.length + 1;
    const ps: PointSourceInstance = {
      id: partial?.id ?? this.nextId('ps'),
      name: partial?.name ?? `Point Source ${idx}`,
      speakerId: partial?.speakerId ?? 'builtin-top-12-90x60',
      dspGroupId: partial?.dspGroupId ?? defaultGroup,
      position: partial?.position ?? { x: 0.5, y: 4.0, z: 3.5 },
      orientation: partial?.orientation ?? { azimuthDeg: -10, tiltDeg: -10, rollDeg: 0 },
      mirrorLeftRight: partial?.mirrorLeftRight ?? true,
      trimGainDb: partial?.trimGainDb ?? 0,
      trimDelayMs: partial?.trimDelayMs ?? 0,
      invertPolarity: partial?.invertPolarity ?? false,
      muted: partial?.muted ?? false,
    };
    this.updateScene((s) => ({ ...s, pointSources: [...s.pointSources, ps] }));
    this.setSelection({ kind: 'point-source', id: ps.id });
    return ps;
  }

  public updatePointSource(
    id: string,
    patch: Partial<Omit<PointSourceInstance, 'id'>>,
    txKey?: string,
  ): void {
    this.updateScene(
      (s) => ({
        ...s,
        pointSources: s.pointSources.map((ps) => (ps.id === id ? { ...ps, ...patch } : ps)),
      }),
      txKey,
    );
  }

  public removePointSource(id: string): void {
    const wasSelected = this.isSelected({ kind: 'point-source', id });
    this.updateScene((s) => ({
      ...s,
      pointSources: s.pointSources.filter((ps) => ps.id !== id),
    }));
    if (wasSelected) this.emit('selection', false);
  }

  public addSubArray(partial?: Partial<SubArrayInstance>): SubArrayInstance {
    const defaultGroup =
      this.scene.dspGroups.find((g) => g.dsp.lowPass.topology !== 'off')?.id ??
      this.scene.dspGroups[0]?.id ??
      this.addDspGroup().id;
    const idx = this.scene.subArrays.length + 1;
    const sa: SubArrayInstance = {
      id: partial?.id ?? this.nextId('sa'),
      name: partial?.name ?? `Sub Array ${idx}`,
      speakerId: partial?.speakerId ?? 'builtin-sub-18-reflex',
      dspGroupId: partial?.dspGroupId ?? defaultGroup,
      mode: partial?.mode ?? 'cardioid-csa',
      boxCount: partial?.boxCount ?? 4,
      boxesPerColumn: partial?.boxesPerColumn ?? 1,
      rowPlacement: partial?.rowPlacement,
      origin: partial?.origin ?? { x: 0.4, y: 0, z: 0.35 },
      azimuthDeg: partial?.azimuthDeg ?? 0,
      spacingM: partial?.spacingM ?? 1.4,
      arrayWidthM: partial?.arrayWidthM,
      cardioidDepthOffsetM: partial?.cardioidDepthOffsetM ?? 0.85,
      tuningFrequencyHz: partial?.tuningFrequencyHz ?? 63,
      arcAngleDeg: partial?.arcAngleDeg ?? 75,
      muted: partial?.muted ?? false,
    };
    this.updateScene((s) => ({ ...s, subArrays: [...s.subArrays, sa] }));
    this.setSelection({ kind: 'sub-array', id: sa.id });
    return sa;
  }

  public updateSubArray(
    id: string,
    patch: Partial<Omit<SubArrayInstance, 'id'>>,
    txKey?: string,
  ): void {
    this.updateScene(
      (s) => ({
        ...s,
        subArrays: s.subArrays.map((sa) => (sa.id === id ? { ...sa, ...patch } : sa)),
      }),
      txKey,
    );
  }

  public removeSubArray(id: string): void {
    const wasSelected = this.isSelected({ kind: 'sub-array', id });
    this.updateScene((s) => ({
      ...s,
      subArrays: s.subArrays.filter((sa) => sa.id !== id),
    }));
    if (wasSelected) this.emit('selection', false);
  }

  public addLineArray(partial?: Partial<LineArrayInstance>): LineArrayInstance {
    const defaultGroup = this.scene.dspGroups[0]?.id ?? this.addDspGroup().id;
    const box = { speakerId: 'builtin-line-8-100', splayDeg: 0 };
    const la: LineArrayInstance = {
      id: this.nextId('la'),
      name: `Line Array ${readLineArrays(this.scene).length + 1}`,
      dspGroupId: defaultGroup,
      setup: 'flown',
      position: { x: 0, y: 3, z: 6 },
      azimuthDeg: 0,
      tiltDeg: 0,
      mirrorLeftRight: true,
      trimGainDb: 0,
      trimDelayMs: 0,
      invertPolarity: false,
      muted: false,
      boxes: applySplayPreset(new Array<typeof box>(6).fill(box), 'curved', 10),
      ...partial,
    };
    this.updateScene((s) => withLineArrays(s, [...readLineArrays(s), la]));
    this.setSelection({ kind: 'line-array', id: la.id });
    return la;
  }

  public updateLineArray(
    id: string,
    patch: Partial<Omit<LineArrayInstance, 'id'>>,
    txKey?: string,
  ): void {
    this.updateScene(
      (s) => mapLineArrays(s, (la) => (la.id === id ? { ...la, ...patch } : la)),
      txKey,
    );
  }

  /** Gives boxes, angles, gains, setup, tilt and height of an array to others, in one undo step. */
  public copyLineArraySetup(id: string, targetIds: readonly string[]): void {
    this.updateScene((s) => {
      const from = readLineArrays(s).find((la) => la.id === id);
      if (!from) return s;
      return mapLineArrays(s, (la) =>
        la.id !== id && targetIds.includes(la.id) ? copySetup(from, la) : la,
      );
    });
  }

  public removeLineArray(id: string): void {
    const wasSelected = this.isSelected({ kind: 'line-array', id });
    this.updateScene((s) =>
      withLineArrays(
        s,
        readLineArrays(s).filter((la) => la.id !== id),
      ),
    );
    if (wasSelected) this.emit('selection', false);
  }

  public addSurface(partial?: Partial<AudienceSurface>): AudienceSurface {
    const idx = this.scene.surfaces.length + 1;
    const surf: AudienceSurface = {
      ...partial,
      id: partial?.id ?? this.nextId('surf'),
      name: partial?.name ?? `Audience Zone ${idx}`,
      role: partial?.role ?? 'audience',
      enabled: partial?.enabled ?? true,
      xStart: partial?.xStart ?? 4,
      xEnd: partial?.xEnd ?? 18,
      yCenter: partial?.yCenter ?? 0,
      widthStart: partial?.widthStart ?? 12,
      widthEnd: partial?.widthEnd ?? 12,
      zStart: partial?.zStart ?? 0,
      zEnd: partial?.zEnd ?? 0,
      earHeightM: partial?.earHeightM ?? 1.65,
    };
    this.updateScene((s) => ({ ...s, surfaces: [...s.surfaces, surf] }));
    this.setSelection({ kind: 'surface', id: surf.id });
    return surf;
  }

  public updateSurface(
    id: string,
    patch: Partial<Omit<AudienceSurface, 'id'>>,
    txKey?: string,
  ): void {
    this.editSurface(id, (sf) => ({ ...sf, ...patch }), txKey);
  }

  /** For an edit that also takes fields away. */
  public editSurface(
    id: string,
    edit: (zone: AudienceSurface) => AudienceSurface,
    txKey?: string,
  ): void {
    this.updateScene(
      (s) => ({ ...s, surfaces: s.surfaces.map((sf) => (sf.id === id ? edit(sf) : sf)) }),
      txKey,
    );
  }

  /** The breaks as typed: the order of the list stays, so that no field changes its break under the typing. */
  public setBreaks(id: string, breaks: readonly ZoneBreak[], txKey: string): void {
    this.updateSurface(id, { breaks }, txKey);
    this.breakEdit = { scene: this.scene, key: txKey, atMs: performance.now() };
  }

  /**
   * Stores the breaks in the order of their distances, which the next typing starts from. It joins the undo step
   * of the last value typed: alone it changes nothing that is seen.
   */
  public settleBreaks(id: string): void {
    const last = this.breakEdit;
    const zone = this.scene.surfaces.find((sf) => sf.id === id);
    if (!zone || last?.scene !== this.scene) return;
    this.breakEdit = null;
    const breaks = readBreaks(zone);
    // Stable: of two at one distance, the one that was behind stays behind
    const sorted = [...breaks].sort((a, b) => a.d - b.d);
    if (sorted.every((point, i) => point === breaks[i])) return;
    this.heldAtMs = last.atMs;
    this.updateSurface(id, { breaks: sorted }, last.key);
    this.endTransaction();
  }

  /** Gives the heights, the breaks and the ear height of a zone to others. */
  public copySlopeTo(id: string, targetIds: readonly string[]): void {
    this.updateScene((s) => {
      const from = s.surfaces.find((sf) => sf.id === id);
      if (!from) return s;
      return {
        ...s,
        surfaces: s.surfaces.map((sf) =>
          sf.id !== id && targetIds.includes(sf.id) ? copySlope(from, sf) : sf,
        ),
      };
    });
  }

  /** Adds a zone that begins where this one ends, and selects it. */
  public continueSurface(id: string): void {
    this.addSurfaceFrom(id, continueZone);
  }

  private addSurfaceFrom(id: string, make: (zone: AudienceSurface) => AudienceSurface): void {
    const zone = this.scene.surfaces.find((sf) => sf.id === id);
    if (!zone) return;
    const added = { ...copyObjects(this.scene, []), surfaces: [make(zone)] };
    this.editSelection((scene) => pasteObjects(scene, added, { x: 0, y: 0, z: 0 }));
  }

  /** Adds the same zone to the left of an arc, and selects it. */
  public besideSurface(id: string): void {
    this.addSurfaceFrom(id, besideZone);
  }

  public removeSurface(id: string): void {
    const wasSelected = this.isSelected({ kind: 'surface', id });
    this.updateScene((s) => ({
      ...s,
      surfaces: s.surfaces.filter((sf) => sf.id !== id),
    }));
    if (wasSelected) this.emit('selection', false);
  }

  public addVirtualMic(partial?: Partial<VirtualMicInstance>): VirtualMicInstance {
    const idx = this.scene.virtualMics.length + 1;
    const mic: VirtualMicInstance = {
      id: partial?.id ?? this.nextId('mic'),
      name: partial?.name ?? `Virtual Mic ${idx}`,
      color: partial?.color ?? GROUP_PALETTE[(idx - 1) % GROUP_PALETTE.length],
      position: partial?.position ?? { x: 10, y: 0, z: 1.65 },
      enabled: partial?.enabled ?? true,
    };
    this.updateScene((s) => ({ ...s, virtualMics: [...s.virtualMics, mic] }));
    this.setSelection({ kind: 'virtual-mic', id: mic.id });
    return mic;
  }

  public updateVirtualMic(
    id: string,
    patch: Partial<Omit<VirtualMicInstance, 'id'>>,
    txKey?: string,
  ): void {
    this.updateScene(
      (s) => ({
        ...s,
        virtualMics: s.virtualMics.map((m) => (m.id === id ? { ...m, ...patch } : m)),
      }),
      txKey,
    );
  }

  public removeVirtualMic(id: string): void {
    const wasSelected = this.isSelected({ kind: 'virtual-mic', id });
    this.updateScene((s) => ({
      ...s,
      virtualMics: s.virtualMics.filter((m) => m.id !== id),
    }));
    if (wasSelected) this.emit('selection', false);
  }

  /** Puts a picture behind a view, and selects it when the view had none. Null takes it away. */
  public setLayoutPicture(view: LayoutPictureView, picture: LayoutPicture | null): void {
    const entity = { kind: 'layout-picture', id: view } as const;
    const isNew = !isInScene(this.scene, entity);
    const wasSelected = this.isSelected(entity);
    if (!picture && isNew) return;
    this.updateScene((s) => {
      const { layoutPictures: _replaced, ...scene } = s;
      const other = view === 'plan' ? 'section' : 'plan';
      const kept = resolveLayoutPicture(s, other);
      const next = { ...(kept && { [other]: kept }), ...(picture && { [view]: picture }) };
      // Without any picture, the scene is as if there had never been one
      return Object.keys(next).length > 0 ? { ...scene, layoutPictures: next } : scene;
    });
    if (!picture && wasSelected) this.emit('selection', false);
    if (picture && isNew) this.setSelection(entity);
  }

  public updateLayoutPicture(
    view: LayoutPictureView,
    patch: Partial<LayoutPicture>,
    txKey?: string,
  ): void {
    this.updateScene((s) => {
      const picture = resolveLayoutPicture(s, view);
      if (!picture) return s;
      return {
        ...s,
        layoutPictures: { ...s.layoutPictures, [view]: { ...picture, ...patch } },
      };
    }, txKey);
  }
}
