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
export interface SavedProjectRecord {
  readonly id: string;
  readonly name: string;
  readonly updatedAtIso: string;
  readonly scene: ProjectScene;
  readonly colormap: ColormapConfig;
}

/** Portable `.wss-project.json` v1 bundle payload including scene, colormap, and custom speakers. */
export interface ProjectFileBundle {
  readonly format: 'wss-project-v1';
  readonly exportedAtIso: string;
  readonly scene: ProjectScene;
  readonly colormap: ColormapConfig;
  readonly customSpeakers: readonly SpeakerDefinition[];
}

/** Serializes a `ProjectScene`, `ColormapConfig`, and custom speaker list into formatted `.wss-project.json` text. */
export function serializeProjectBundle(
  scene: ProjectScene,
  colormap: ColormapConfig,
  customSpeakers: readonly SpeakerDefinition[],
): string {
  const speakerJsonObjects: WssSpeakerJson[] = customSpeakers.map(
    (s) => JSON.parse(serializeSpeakerToJson(s)) as WssSpeakerJson,
  );
  const bundle: WssProjectBundle = {
    format: 'wss-project-v1',
    exportedAtIso: new Date().toISOString(),
    scene,
    colormap,
    customSpeakers: speakerJsonObjects,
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
  };
}

/** IndexedDB repository managing saved projects, custom speaker definitions, and the active file handle. */
export class SessionStorageRepository {
  private readonly repo = new IdbRepository({
    dbName: IDB_DATABASE_NAME,
    dbVersion: IDB_DATABASE_VERSION,
    storeNames: [IDB_STORE_PROJECTS, IDB_STORE_SPEAKERS, IDB_STORE_FILE_HANDLES],
    fallbackMode: 'memory',
  });

  public async saveSpeaker(speaker: SpeakerDefinition): Promise<void> {
    const json = serializeSpeakerToJson(speaker);
    await this.repo.put(IDB_STORE_SPEAKERS, { id: speaker.id, json });
  }

  public async deleteSpeaker(speakerId: string): Promise<void> {
    await this.repo.delete(IDB_STORE_SPEAKERS, speakerId);
  }

  public async listSpeakers(): Promise<SpeakerDefinition[]> {
    const rows = await this.repo.getAll<{ id: string; json: string }>(IDB_STORE_SPEAKERS);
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

  public async saveProject(record: SavedProjectRecord): Promise<void> {
    await this.repo.put(IDB_STORE_PROJECTS, record);
  }

  public async deleteProject(projectId: string): Promise<void> {
    await this.repo.delete(IDB_STORE_PROJECTS, projectId);
  }

  public async listProjects(): Promise<SavedProjectRecord[]> {
    const rows = await this.repo.getAll<SavedProjectRecord>(IDB_STORE_PROJECTS);
    return rows.sort((a, b) => b.updatedAtIso.localeCompare(a.updatedAtIso));
  }

  public async saveActiveFileHandle(handle: ProjectFileHandleLike): Promise<void> {
    await this.repo.put(IDB_STORE_FILE_HANDLES, {
      id: ACTIVE_FILE_HANDLE_RECORD_ID,
      handle,
    });
  }

  public async loadActiveFileHandle(): Promise<ProjectFileHandleLike | null> {
    const found = await this.repo.get<{ id: string; handle?: ProjectFileHandleLike }>(
      IDB_STORE_FILE_HANDLES,
      ACTIVE_FILE_HANDLE_RECORD_ID,
    );
    return found?.handle && typeof found.handle.createWritable === 'function' ? found.handle : null;
  }

  public async clearActiveFileHandle(): Promise<void> {
    await this.repo.delete(IDB_STORE_FILE_HANDLES, ACTIVE_FILE_HANDLE_RECORD_ID);
  }
}
