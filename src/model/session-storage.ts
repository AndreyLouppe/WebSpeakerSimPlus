// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Tier-3 `IndexedDB` persistence (`web-speaker-sim-db` v2) backed by `stagebus/state`
 * + portable `.wss-project.json` project bundle I/O (`src/model/session-storage.ts`).
 */

import {
  validateWssProjectV1,
  type WssProjectBundle,
  type WssSpeakerJson,
} from 'stagebus/contracts';
import { IdbRepository } from 'stagebus/state';
import {
  deserializeSpeakerFromJson,
  serializeSpeakerToJson,
} from '../library/importers/frd-importer.js';
import type { SpeakerDefinition } from '../library/speaker-schema.js';
import {
  isLayoutImage,
  layoutImageToJson,
  readLayoutImages,
  type LayoutImage,
} from './layout-images.js';
import { layoutImageIdsInUse } from './layout-pictures.js';
import { isBroadbandNoteDue, markBroadband, type BroadbandMark } from './broadband-note.js';
import { DEFAULT_COLORMAP_CONFIG, type ColormapConfig } from './project-store.js';
import type { ProjectScene } from './project-types.js';

/** IndexedDB database name used by WebSpeakerSim. */
export const IDB_DATABASE_NAME = 'web-speaker-sim-db';
/** IndexedDB schema version for `web-speaker-sim-db`. */
export const IDB_DATABASE_VERSION = 2;
/** Object store name for saved project snapshots. */
export const IDB_STORE_PROJECTS = 'projects';
/** Object store name for imported custom speaker definitions. */
export const IDB_STORE_SPEAKERS = 'speakers';
/** Object store name for persisted `FileSystemFileHandle` references. */
export const IDB_STORE_FILE_HANDLES = 'file-handles';

/** Second database, with the bytes of the layout pictures: the version of the first one is frozen. */
export const IDB_PICTURES_DATABASE_NAME = 'web-speaker-sim-pictures';
/** IndexedDB schema version for `web-speaker-sim-pictures`. */
export const IDB_PICTURES_DATABASE_VERSION = 1;
/** Object store name for the images of layout pictures, by ID. */
export const IDB_STORE_IMAGES = 'images';

const ACTIVE_FILE_HANDLE_RECORD_ID = 'active-project-handle';

/** Minimal writable file stream interface returned by `ProjectFileHandleLike.createWritable`. */
export interface ProjectFileWritableLike {
  write(data: string): Promise<void>;
  close(): Promise<void>;
}

/** Minimal `FileSystemFileHandle` interface used for opening and saving project files in place. */
export interface ProjectFileHandleLike {
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<ProjectFileWritableLike>;
  queryPermission?: (descriptor: { mode: 'read' | 'readwrite' }) => Promise<string>;
  requestPermission?: (descriptor: { mode: 'read' | 'readwrite' }) => Promise<string>;
}

/** Persisted project snapshot record stored in the `projects` IndexedDB object store. */
export interface SavedProjectRecord extends BroadbandMark {
  readonly id: string;
  readonly name: string;
  readonly updatedAtIso: string;
  readonly scene: ProjectScene;
  readonly colormap: ColormapConfig;
  /** Work of another tab, put aside by `tab-sessions.ts`, which also removes it. */
  readonly otherTab?: true;
}

/** Portable `.wss-project.json` v1 bundle payload including scene, colormap, and custom speakers. */
export interface ProjectFileBundle {
  readonly format: 'wss-project-v1';
  readonly exportedAtIso: string;
  readonly scene: ProjectScene;
  readonly colormap: ColormapConfig;
  readonly customSpeakers: readonly SpeakerDefinition[];
  /** Images of the layout pictures of `scene`; those that are damaged or unused are left out. */
  readonly layoutImages: readonly LayoutImage[];
  /** See `broadband-note.ts`. */
  readonly isBroadbandNoteDue: boolean;
}

/** Serializes a `ProjectScene`, `ColormapConfig`, and custom speaker list into formatted `.wss-project.json` text. */
export function serializeProjectBundle(
  scene: ProjectScene,
  colormap: ColormapConfig,
  customSpeakers: readonly SpeakerDefinition[],
  layoutImages: readonly LayoutImage[] = [],
  isNoteDue = false,
): string {
  const speakerJsonObjects: WssSpeakerJson[] = customSpeakers.map(
    (s) => JSON.parse(serializeSpeakerToJson(s)) as WssSpeakerJson,
  );
  const idsInUse = layoutImageIdsInUse(scene);
  const imagesInUse = layoutImages.filter(({ id }) => idsInUse.includes(id));
  const bundle: WssProjectBundle & BroadbandMark & { readonly layoutImages?: readonly unknown[] } =
    {
      format: 'wss-project-v1',
      exportedAtIso: new Date().toISOString(),
      ...markBroadband(isNoteDue),
      scene,
      colormap,
      customSpeakers: speakerJsonObjects,
      ...(imagesInUse.length > 0 && { layoutImages: imagesInUse.map(layoutImageToJson) }),
    };
  return JSON.stringify(bundle, null, 2);
}

/** Parses and validates a `.wss-project.json` string into a `ProjectFileBundle`. */
export function deserializeProjectBundle(jsonText: string): ProjectFileBundle {
  const raw = JSON.parse(jsonText) as Record<string, unknown>;
  const validation = validateWssProjectV1(raw);
  if (!validation.valid) {
    const first = validation.issues[0];
    throw new Error(
      first
        ? `Invalid .wss-project.json project bundle (${first.path}: ${first.message})`
        : 'Invalid .wss-project.json project bundle.',
    );
  }
  const scene = raw.scene as ProjectScene;
  const colormap: ColormapConfig = raw.colormap
    ? { ...DEFAULT_COLORMAP_CONFIG, ...(raw.colormap as Partial<ColormapConfig>) }
    : DEFAULT_COLORMAP_CONFIG;

  const rawSpeakers = Array.isArray(raw.customSpeakers) ? raw.customSpeakers : [];
  const customSpeakers: SpeakerDefinition[] = rawSpeakers.map((item) =>
    deserializeSpeakerFromJson(JSON.stringify(item), true),
  );

  return {
    format: 'wss-project-v1',
    exportedAtIso: typeof raw.exportedAtIso === 'string' ? raw.exportedAtIso : '',
    scene,
    colormap,
    customSpeakers,
    layoutImages: readLayoutImages(raw.layoutImages, layoutImageIdsInUse(scene)),
    isBroadbandNoteDue: isBroadbandNoteDue(raw, scene),
  };
}

const MAIN_DATABASE = {
  dbName: IDB_DATABASE_NAME,
  dbVersion: IDB_DATABASE_VERSION,
  storeNames: [IDB_STORE_PROJECTS, IDB_STORE_SPEAKERS, IDB_STORE_FILE_HANDLES],
};

interface SpeakerRecord {
  readonly id: string;
  readonly json: string;
}

/** The file that Ctrl/Cmd + S writes to. `tabId` is absent in what older versions have written. */
interface FileHandleRecord {
  readonly id: string;
  readonly handle?: ProjectFileHandleLike;
  readonly tabId?: string;
}

/** IndexedDB repository managing saved projects, custom speakers, layout images, and the active file handle. */
export class SessionStorageRepository {
  private readonly repo = new IdbRepository({ ...MAIN_DATABASE, fallbackMode: 'memory' });
  /** The same database without the fallback in memory, which would call lost work safe. */
  private readonly disk = new IdbRepository({ ...MAIN_DATABASE, fallbackMode: 'noop' });
  /** Without a fallback in memory: `saveLayoutImage` would say that the bytes are safe. */
  private readonly pictures = new IdbRepository({
    dbName: IDB_PICTURES_DATABASE_NAME,
    dbVersion: IDB_PICTURES_DATABASE_VERSION,
    storeNames: [IDB_STORE_IMAGES],
    fallbackMode: 'noop',
  });

  /** `readTabId`: whose file handle is stored and loaded, see `tab-sessions.ts`. */
  constructor(private readonly readTabId: () => string | undefined = () => undefined) {}

  /** True once the record has been read back from the disk: `IdbRepository` hides failed writes. */
  private async putProven(
    storeName: string,
    record: SavedProjectRecord | SpeakerRecord,
  ): Promise<boolean> {
    // Not awaited: it never ends when the disk is full. The reading waits for the end of the writing.
    void this.repo.put(storeName, record);
    const expected = JSON.stringify(record);
    if (JSON.stringify(await this.repo.get(storeName, record.id)) !== expected) return false;
    return JSON.stringify(await this.disk.get(storeName, record.id)) === expected;
  }

  /** True once the bytes have been read back: `IdbRepository` hides failed writes. */
  public async saveLayoutImage(image: LayoutImage): Promise<boolean> {
    if (await this.loadLayoutImage(image.id)) return true;
    // Not awaited: it never ends when the disk is full. The reading waits for the end of the writing.
    void this.pictures.put(IDB_STORE_IMAGES, image);
    const stored = await this.loadLayoutImage(image.id);
    return stored?.bytes.length === image.bytes.length;
  }

  /** Null when it is not there, or damaged. */
  public async loadLayoutImage(id: string): Promise<LayoutImage | null> {
    const found = await this.pictures.get<unknown>(IDB_STORE_IMAGES, id);
    return isLayoutImage(found) ? found : null;
  }

  /** False when the browser could not keep it. */
  public async saveSpeaker(speaker: SpeakerDefinition): Promise<boolean> {
    const json = serializeSpeakerToJson(speaker);
    return this.putProven(IDB_STORE_SPEAKERS, { id: speaker.id, json });
  }

  public async deleteSpeaker(speakerId: string): Promise<void> {
    await this.repo.delete(IDB_STORE_SPEAKERS, speakerId);
  }

  public async listSpeakers(): Promise<SpeakerDefinition[]> {
    const rows = await this.repo.getAll<SpeakerRecord>(IDB_STORE_SPEAKERS);
    const out: SpeakerDefinition[] = [];
    for (const row of rows) {
      try {
        out.push(deserializeSpeakerFromJson(row.json, true));
      } catch {
        // Ignore corrupted entries
      }
    }
    return out;
  }

  /** False when the browser could not keep it. The writing starts before this returns. */
  public async saveProject(record: SavedProjectRecord): Promise<boolean> {
    return this.putProven(IDB_STORE_PROJECTS, record);
  }

  public async deleteProject(projectId: string): Promise<void> {
    await this.repo.delete(IDB_STORE_PROJECTS, projectId);
  }

  public async listProjects(): Promise<SavedProjectRecord[]> {
    const rows = await this.repo.getAll<SavedProjectRecord>(IDB_STORE_PROJECTS);
    return rows.sort((a, b) => b.updatedAtIso.localeCompare(a.updatedAtIso));
  }

  public async saveActiveFileHandle(handle: ProjectFileHandleLike): Promise<void> {
    const tabId = this.readTabId();
    await this.repo.put(IDB_STORE_FILE_HANDLES, {
      id: ACTIVE_FILE_HANDLE_RECORD_ID,
      handle,
      ...(tabId !== undefined && { tabId }),
    });
  }

  /** Null for the file of another tab: this one would write its own project into it. */
  public async loadActiveFileHandle(): Promise<ProjectFileHandleLike | null> {
    const found = await this.repo.get<FileHandleRecord>(
      IDB_STORE_FILE_HANDLES,
      ACTIVE_FILE_HANDLE_RECORD_ID,
    );
    if (!found?.handle || typeof found.handle.createWritable !== 'function') return null;
    const tabId = this.readTabId();
    if (found.tabId === undefined) {
      if (tabId !== undefined) await this.saveActiveFileHandle(found.handle);
      return found.handle;
    }
    return tabId === undefined || found.tabId === tabId ? found.handle : null;
  }

  public async clearActiveFileHandle(): Promise<void> {
    await this.repo.delete(IDB_STORE_FILE_HANDLES, ACTIVE_FILE_HANDLE_RECORD_ID);
  }
}
