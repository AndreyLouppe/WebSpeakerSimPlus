// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * LocalStorage persistence for restoring the active WebSpeakerSim workspace session across reloads.
 */

import {
  type StorageLike,
  readStorageJson,
  removeStorageKey,
  writeStorageJson,
} from 'stagebus/state';
import type { BroadbandMark } from './broadband-note.js';
import { DEFAULT_COLORMAP_CONFIG, type ColormapConfig } from './project-store.js';
import type { ProjectScene } from './project-types.js';
import type { ViewportLayoutMode } from './url-state.js';

export type { StorageLike };
/** LocalStorage key for the serialized WebSpeakerSim workspace session snapshot. */
export const WORKSPACE_STORAGE_KEY = 'wss.workspace.v1';

/** Versioned workspace session payload persisted in `localStorage`. */
export interface WorkspaceSessionSnapshot extends BroadbandMark {
  readonly version: 1;
  readonly savedAtIso: string;
  /** The tab whose work this is, see `tab-sessions.ts`. Absent in what older versions have written. */
  readonly tabId?: string;
  readonly activePresetId?: string;
  readonly scene: ProjectScene;
  readonly colormap: ColormapConfig;
  readonly layoutMode: ViewportLayoutMode;
  readonly chartDrawerExpanded: boolean;
}

/** What a tab hands over to be kept: the session without what the keeping adds. */
export type WorkspaceContent = Omit<WorkspaceSessionSnapshot, 'version' | 'savedAtIso' | 'tabId'>;

/** Writes the current workspace session snapshot to storage with a version tag and timestamp. */
export function saveWorkspaceSession(snapshot: WorkspaceContent, storage?: StorageLike): boolean {
  const payload: WorkspaceSessionSnapshot = {
    version: 1,
    savedAtIso: new Date().toISOString(),
    ...snapshot,
  };
  return writeStorageJson(WORKSPACE_STORAGE_KEY, payload, storage);
}

/** Loads and validates a previously saved `WorkspaceSessionSnapshot`, or returns `null` if absent or invalid. */
export function loadWorkspaceSession(storage?: StorageLike): WorkspaceSessionSnapshot | null {
  return readSnapshot(
    readStorageJson<Partial<WorkspaceSessionSnapshot>>(WORKSPACE_STORAGE_KEY, storage),
  );
}

/** The snapshot in a stored text, or `null` if there is none, or it is not valid. */
export function parseWorkspaceSession(text: string | null): WorkspaceSessionSnapshot | null {
  if (!text) return null;
  try {
    return readSnapshot(JSON.parse(text) as Partial<WorkspaceSessionSnapshot> | null);
  } catch {
    return null;
  }
}

function readSnapshot(
  parsed: Partial<WorkspaceSessionSnapshot> | null,
): WorkspaceSessionSnapshot | null {
  if (
    !parsed ||
    parsed.version !== 1 ||
    !parsed.scene ||
    typeof parsed.scene.id !== 'string' ||
    !Array.isArray(parsed.scene.surfaces)
  ) {
    return null;
  }

  return {
    version: 1,
    savedAtIso: typeof parsed.savedAtIso === 'string' ? parsed.savedAtIso : '',
    ...(typeof parsed.tabId === 'string' && parsed.tabId && { tabId: parsed.tabId }),
    activePresetId: typeof parsed.activePresetId === 'string' ? parsed.activePresetId : undefined,
    scene: parsed.scene,
    colormap: parsed.colormap
      ? { ...DEFAULT_COLORMAP_CONFIG, ...parsed.colormap }
      : DEFAULT_COLORMAP_CONFIG,
    layoutMode:
      parsed.layoutMode === 'plan' || parsed.layoutMode === 'section' ? parsed.layoutMode : 'split',
    chartDrawerExpanded: parsed.chartDrawerExpanded !== false,
    ...(parsed.finerBroadband === true && { finerBroadband: true }),
  };
}

/** Removes any saved WebSpeakerSim workspace session from storage. */
export function clearWorkspaceSession(storage?: StorageLike): void {
  removeStorageKey(WORKSPACE_STORAGE_KEY, storage);
}
