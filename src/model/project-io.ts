// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Portable `.wss-project.json` bundle I/O, File System Access API (`showOpenFilePicker` /
 * `showSaveFilePicker` + direct `Cmd/Ctrl + S` save-in-place), and IndexedDB scene snapshots.
 */

import { downloadTextFile, slugifyFilename } from 'stagebus/ui';
import type { SpeakerDefinition } from '../library/speaker-schema.js';
import { markBroadband } from './broadband-note.js';
import { createLayoutImageId, type LayoutImage } from './layout-images.js';
import { layoutImageIdsInUse, replaceLayoutImageId } from './layout-pictures.js';
import type { ProjectStore } from './project-store.js';
import type { ProjectScene } from './project-types.js';
import {
  deserializeProjectBundle,
  serializeProjectBundle,
  type ProjectFileBundle,
  type ProjectFileHandleLike,
  type SavedProjectRecord,
} from './session-storage.js';

export type { ProjectFileHandleLike };

/** Repository interface required for persisting speakers, project snapshots, and active file handles. */
export interface ProjectPersistenceRepositoryLike {
  /** False when the browser could not keep it; so does `saveProject`. */
  saveSpeaker(speaker: SpeakerDefinition): Promise<boolean | void>;
  saveProject(record: SavedProjectRecord): Promise<boolean | void>;
  listProjects(): Promise<SavedProjectRecord[]>;
  deleteProject(projectId: string): Promise<void>;
  saveActiveFileHandle?(handle: ProjectFileHandleLike): Promise<void>;
  clearActiveFileHandle?(): Promise<void>;
  /** True once the bytes are safe in the browser. */
  saveLayoutImage?(image: LayoutImage): Promise<boolean>;
  loadLayoutImage?(id: string): Promise<LayoutImage | null>;
}

/** Minimal `window` subset exposing the File System Access API open/save file pickers. */
export interface FilePickerWindowLike {
  showOpenFilePicker?: (options?: unknown) => Promise<ProjectFileHandleLike[]>;
  showSaveFilePicker?: (options?: unknown) => Promise<ProjectFileHandleLike>;
}

/** Filename and serialized JSON text prepared for a `.wss-project.json` download. */
export interface SerializedProjectDownload {
  readonly filename: string;
  readonly json: string;
}

const WSS_PROJECT_PICKER_TYPES = [
  {
    description: 'WebSpeakerSim Project Bundle (.wss-project.json, .json)',
    accept: {
      'application/json': ['.wss-project.json', '.json'],
    },
  },
];

/** Returns `true` when `win` (or global `window`) supports `showOpenFilePicker`. */
export function supportsOpenFilePicker(win?: FilePickerWindowLike | null): boolean {
  const target = win ?? (typeof window !== 'undefined' ? (window as FilePickerWindowLike) : null);
  return Boolean(target && typeof target.showOpenFilePicker === 'function');
}

/** Returns `true` when `win` (or global `window`) supports `showSaveFilePicker`. */
export function supportsSaveFilePicker(win?: FilePickerWindowLike | null): boolean {
  const target = win ?? (typeof window !== 'undefined' ? (window as FilePickerWindowLike) : null);
  return Boolean(target && typeof target.showSaveFilePicker === 'function');
}

function isAbortError(err: unknown): boolean {
  return Boolean(
    err && typeof err === 'object' && (err as { name?: string }).name === 'AbortError',
  );
}

/** Shown when `saveLayoutImage` answers false: the picture is there until the page closes. */
export const LAYOUT_PICTURE_NOT_KEPT =
  'The browser could not keep this picture. Save the project file to keep it.';

/** Shown when the autosave, a saved project or a loudspeaker could not be read back. */
export const WORK_NOT_KEPT = 'The browser could not keep your work. Save it as a file.';

/** Shown for a project file that cannot be read. */
export const PROJECT_FILE_DAMAGED = 'This file is damaged, or not a project of WebSpeakerSim.';

/** A project file that cannot be read; the reason stands in `cause`. */
export class DamagedProjectFileError extends Error {
  constructor(cause: unknown) {
    super(PROJECT_FILE_DAMAGED, { cause });
    this.name = 'DamagedProjectFileError';
  }
}

function readProjectFile(jsonText: string): ProjectFileBundle {
  try {
    return deserializeProjectBundle(jsonText);
  } catch (err) {
    throw new DamagedProjectFileError(err);
  }
}

/** The images of the layout pictures of the project, without those whose bytes are missing. */
export function layoutImagesInUse(store: ProjectStore): LayoutImage[] {
  return layoutImageIdsInUse(store.scene).flatMap((id) => store.getLayoutImage(id) ?? []);
}

/** Brings the images that the project uses from the browser into `store`, when they are not there. */
export async function loadLayoutImages(
  store: ProjectStore,
  repository: Pick<ProjectPersistenceRepositoryLike, 'loadLayoutImage'>,
): Promise<void> {
  const missing = layoutImageIdsInUse(store.scene).filter((id) => !store.getLayoutImage(id));
  for (const id of missing) {
    const image = await repository.loadLayoutImage?.(id);
    if (image) store.addLayoutImage(image);
  }
}

/** Keeps the images of the project in the browser. False when one could not be kept. */
async function saveLayoutImages(
  images: readonly LayoutImage[],
  repository: Pick<ProjectPersistenceRepositoryLike, 'saveLayoutImage'>,
): Promise<boolean> {
  let areKept = true;
  for (const image of images) {
    if (!(await repository.saveLayoutImage?.(image))) areKept = false;
  }
  return areKept;
}

/**
 * Serializes the active project scene, colormap, and custom speaker definitions
 * into a downloadable `.wss-project.json` payload.
 */
export function buildProjectBundleDownload(store: ProjectStore): SerializedProjectDownload {
  const json = serializeProjectBundle(
    store.scene,
    store.colormap,
    store.getCustomSpeakers(),
    layoutImagesInUse(store),
    store.isBroadbandNoteDue,
  );
  const slug = slugifyFilename(store.scene.name, 'project');
  return {
    filename: `${slug}.wss-project.json`,
    json,
  };
}

/**
 * Triggers a browser download of the active project's `.wss-project.json` bundle.
 */
export function exportProjectBundleToFile(store: ProjectStore): SerializedProjectDownload {
  const payload = buildProjectBundleDownload(store);
  downloadTextFile(payload.json, payload.filename, 'application/json');
  return payload;
}

/**
 * Parses a `.wss-project.json` text payload, upserts embedded custom speakers into
 * both `ProjectStore` and IndexedDB, and replaces the active scene + colormap. The images of the layout
 * pictures are kept first.
 */
export async function importProjectBundleText(
  jsonText: string,
  store: ProjectStore,
  repository: Pick<
    ProjectPersistenceRepositoryLike,
    'saveSpeaker' | 'saveLayoutImage' | 'loadLayoutImage'
  >,
): Promise<ProjectScene> {
  return (await importProjectBundle(jsonText, store, repository)).scene;
}

/** `arePicturesKept` and `areSpeakersKept` are false when the browser could not keep one of them. */
interface ImportedProject {
  readonly scene: ProjectScene;
  readonly areSpeakersKept: boolean;
  readonly arePicturesKept: boolean;
}

/**
 * An image that has the id of another one, already here, gets an id of its own: otherwise the project
 * would show the other one, and be saved with it.
 */
async function separateLayoutImages(
  bundle: ProjectFileBundle,
  store: ProjectStore,
  repository: Pick<ProjectPersistenceRepositoryLike, 'loadLayoutImage'>,
): Promise<ProjectFileBundle> {
  let { scene } = bundle;
  const layoutImages: LayoutImage[] = [];
  for (const image of bundle.layoutImages) {
    const known = store.getLayoutImage(image.id) ?? (await repository.loadLayoutImage?.(image.id));
    const isOther = known && !hasSameBytes(known.bytes, image.bytes);
    const id = isOther ? createLayoutImageId() : image.id;
    if (isOther) scene = replaceLayoutImageId(scene, image.id, id);
    layoutImages.push({ ...image, id });
  }
  return { ...bundle, scene, layoutImages };
}

function hasSameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

async function importProjectBundle(
  jsonText: string,
  store: ProjectStore,
  repository: Pick<
    ProjectPersistenceRepositoryLike,
    'saveSpeaker' | 'saveLayoutImage' | 'loadLayoutImage'
  >,
): Promise<ImportedProject> {
  const bundle = await separateLayoutImages(readProjectFile(jsonText), store, repository);
  let areSpeakersKept = true;
  for (const spk of bundle.customSpeakers) {
    store.upsertCustomSpeaker(spk);
    if ((await repository.saveSpeaker(spk)) === false) areSpeakersKept = false;
  }
  const arePicturesKept = await saveLayoutImages(bundle.layoutImages, repository);
  for (const image of bundle.layoutImages) store.addLayoutImage(image);
  store.setColormap({ relativeToleranceDb: undefined, ...bundle.colormap });
  store.replaceProject(bundle.scene, true);
  store.setBroadbandNoteDue(bundle.isBroadbandNoteDue);
  return { scene: bundle.scene, arePicturesKept, areSpeakersKept };
}

/**
 * Reads a user-selected `.json` `File` and imports it into `store` and `repository`.
 */
export async function importProjectBundleFile(
  file: File,
  store: ProjectStore,
  repository: Pick<
    ProjectPersistenceRepositoryLike,
    'saveSpeaker' | 'saveLayoutImage' | 'clearActiveFileHandle'
  >,
): Promise<ImportedProject> {
  const text = await file.text();
  const imported = await importProjectBundle(text, store, repository);
  await repository.clearActiveFileHandle?.().catch(() => {});
  return imported;
}

/** Result of attempting to open a project bundle via `showOpenFilePicker`. */
export type OpenProjectPickerOutcome =
  | {
      readonly kind: 'opened';
      readonly scene: ProjectScene;
      readonly arePicturesKept: boolean;
      readonly areSpeakersKept: boolean;
      readonly handle: ProjectFileHandleLike;
    }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'unsupported' };

/**
 * Opens a `.wss-project.json` file via the File System Access API (`showOpenFilePicker`),
 * persisting the `FileSystemFileHandle` for subsequent `Cmd/Ctrl + S` direct saves.
 * Returns `{ kind: 'unsupported' }` when the browser lacks `showOpenFilePicker`.
 */
export async function openProjectViaFilePicker(
  store: ProjectStore,
  repository: Pick<
    ProjectPersistenceRepositoryLike,
    'saveSpeaker' | 'saveLayoutImage' | 'saveActiveFileHandle'
  >,
  win?: FilePickerWindowLike,
): Promise<OpenProjectPickerOutcome> {
  const target =
    win ?? (typeof window !== 'undefined' ? (window as FilePickerWindowLike) : undefined);
  if (!target || typeof target.showOpenFilePicker !== 'function') {
    return { kind: 'unsupported' };
  }
  try {
    const [handle] = await target.showOpenFilePicker({
      multiple: false,
      types: WSS_PROJECT_PICKER_TYPES,
    });
    if (!handle) return { kind: 'cancelled' };
    const file = await handle.getFile();
    const imported = await importProjectBundle(await file.text(), store, repository);
    await repository.saveActiveFileHandle?.(handle).catch(() => {});
    return { kind: 'opened', ...imported, handle };
  } catch (err) {
    if (isAbortError(err)) {
      return { kind: 'cancelled' };
    }
    throw err;
  }
}

/** Result of writing the current project bundle directly to a `FileSystemFileHandle`. */
export type DirectSaveOutcome =
  | { readonly ok: true; readonly fileName: string }
  | {
      readonly ok: false;
      readonly reason: 'permission-denied' | 'error';
      readonly message: string;
    };

/**
 * Writes the current project bundle directly into an existing `FileSystemFileHandle`.
 */
export async function saveProjectToHandle(
  handle: ProjectFileHandleLike,
  store: ProjectStore,
): Promise<DirectSaveOutcome> {
  try {
    if (typeof handle.queryPermission === 'function') {
      let perm = await handle.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted' && typeof handle.requestPermission === 'function') {
        perm = await handle.requestPermission({ mode: 'readwrite' });
      }
      if (perm !== 'granted') {
        return {
          ok: false,
          reason: 'permission-denied',
          message: `Write permission was not granted for "${handle.name}".`,
        };
      }
    }
    const { json } = buildProjectBundleDownload(store);
    const writable = await handle.createWritable();
    await writable.write(json);
    await writable.close();
    return { ok: true, fileName: handle.name };
  } catch (err) {
    return {
      ok: false,
      reason: 'error',
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Result of saving the project via `showSaveFilePicker` or falling back to a browser download. */
export type SaveProjectAsOutcome =
  | {
      readonly kind: 'saved-handle';
      readonly handle: ProjectFileHandleLike;
      readonly fileName: string;
    }
  | { readonly kind: 'downloaded'; readonly fileName: string }
  | { readonly kind: 'cancelled' };

/**
 * Prompts via `showSaveFilePicker` when supported (upgrading the session to direct-save
 * `Cmd/Ctrl + S` mode), or triggers a standard `.wss-project.json` download fallback.
 */
export async function saveProjectAsViaPicker(
  store: ProjectStore,
  repository: Pick<ProjectPersistenceRepositoryLike, 'saveActiveFileHandle'>,
  win?: FilePickerWindowLike,
): Promise<SaveProjectAsOutcome> {
  const target =
    win ?? (typeof window !== 'undefined' ? (window as FilePickerWindowLike) : undefined);
  const payload = buildProjectBundleDownload(store);

  if (target && typeof target.showSaveFilePicker === 'function') {
    try {
      const handle = await target.showSaveFilePicker({
        suggestedName: payload.filename,
        types: WSS_PROJECT_PICKER_TYPES,
      });
      const writable = await handle.createWritable();
      await writable.write(payload.json);
      await writable.close();
      await repository.saveActiveFileHandle?.(handle).catch(() => {});
      return { kind: 'saved-handle', handle, fileName: handle.name };
    } catch (err) {
      if (isAbortError(err)) {
        return { kind: 'cancelled' };
      }
      throw err;
    }
  }

  downloadTextFile(payload.json, payload.filename, 'application/json');
  return { kind: 'downloaded', fileName: payload.filename };
}

/**
 * Saves the current `store.scene` and `store.colormap` into IndexedDB (`projects` store)
 * and returns both the saved record and the refreshed project list. `isKept` is false when the browser could
 * not keep the project, `arePicturesKept` when it could not keep the image of a layout picture.
 */
export async function saveSceneSnapshotToDb(
  store: ProjectStore,
  repository: Pick<
    ProjectPersistenceRepositoryLike,
    'saveProject' | 'listProjects' | 'saveLayoutImage'
  >,
  now: Date = new Date(),
): Promise<{
  readonly record: SavedProjectRecord;
  readonly projects: SavedProjectRecord[];
  readonly isKept: boolean;
  readonly arePicturesKept: boolean;
}> {
  const scene = store.scene;
  const projectId = scene.id.startsWith('proj-') ? scene.id : `proj-${now.getTime().toString(36)}`;
  const record: SavedProjectRecord = {
    id: projectId,
    name: scene.name,
    updatedAtIso: now.toISOString(),
    ...markBroadband(store.isBroadbandNoteDue),
    scene: {
      ...scene,
      id: projectId,
    },
    colormap: store.colormap,
  };
  const arePicturesKept = await saveLayoutImages(layoutImagesInUse(store), repository);
  const isKept = (await repository.saveProject(record)) !== false;
  const projects = await repository.listProjects();
  return { record, projects, isKept, arePicturesKept };
}
