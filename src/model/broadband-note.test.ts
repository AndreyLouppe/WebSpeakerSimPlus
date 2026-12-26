// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** The note of a project from before the finer broadband maps, through all that stores a project. */

import { describe, expect, it } from 'vitest';
import { getDemoPresetById } from '../library/demo-presets.js';
import { isBroadbandNoteDue } from './broadband-note.js';
import {
  buildProjectBundleDownload,
  importProjectBundleText,
  saveSceneSnapshotToDb,
} from './project-io.js';
import { ProjectStore } from './project-store.js';
import {
  WORKSPACE_STORAGE_KEY,
  loadWorkspaceSession,
  saveWorkspaceSession,
  type StorageLike,
} from './workspace-session.js';

const repository = {
  saveSpeaker: () => Promise.resolve(),
  saveProject: () => Promise.resolve(),
  listProjects: () => Promise.resolve([]),
};

const createScene = () => getDemoPresetById('club-cardioid-pa').createScene();

/** The file as an older version writes it. */
function writeOldFile(): string {
  const { finerBroadband, ...old } = JSON.parse(
    buildProjectBundleDownload(new ProjectStore(createScene())).json,
  ) as Record<string, unknown>;
  expect(finerBroadband).toBe(true);
  return JSON.stringify(old);
}

async function openOldFile(): Promise<ProjectStore> {
  const store = new ProjectStore(createScene());
  await importProjectBundleText(writeOldFile(), store, repository);
  return store;
}

async function reopen(store: ProjectStore): Promise<ProjectStore> {
  const opened = new ProjectStore(createScene());
  await importProjectBundleText(buildProjectBundleDownload(store).json, opened, repository);
  return opened;
}

describe('note of an old project', () => {
  it('is due for an old file until it is read, and not for a new one', async () => {
    const fresh = new ProjectStore(createScene());
    expect(fresh.isBroadbandNoteDue).toBe(false);
    expect((await reopen(fresh)).isBroadbandNoteDue).toBe(false);

    const old = await openOldFile();
    expect(old.isBroadbandNoteDue).toBe(true);
    expect((await reopen(old)).isBroadbandNoteDue).toBe(true);
    old.setBroadbandNoteDue(false);
    expect((await reopen(old)).isBroadbandNoteDue).toBe(false);
  });

  it('ends with the choice of a precision, the one in force too, and no undo brings it back', async () => {
    for (const precision of [1, 8] as const) {
      const store = await openOldFile();
      store.setDriveOffsetDb(-3);
      expect(store.isBroadbandNoteDue).toBe(true);
      store.setBroadbandPrecision(precision);
      expect(store.isBroadbandNoteDue).toBe(false);
      store.undo();
      expect(store.isBroadbandNoteDue).toBe(false);
    }
  });

  it('belongs to its project, also when an undo brings back the one before', async () => {
    const store = await openOldFile();
    expect(store.isBroadbandNoteDue).toBe(true);
    store.undo();
    expect(store.isBroadbandNoteDue).toBe(false);
    store.setDriveOffsetDb(-9);
    expect(store.isBroadbandNoteDue).toBe(false);
    store.undo();
    store.redo();
    expect(store.isBroadbandNoteDue).toBe(false);
    store.undo();
    store.loadPreset('outdoor-festival');
    expect(store.isBroadbandNoteDue).toBe(false);
  });

  it('comes back with the redo of the old project as long as nobody has read it', async () => {
    const store = await openOldFile();
    store.undo();
    store.redo();
    expect(store.isBroadbandNoteDue).toBe(true);
  });

  it('is kept by the projects of the browser and by the session', async () => {
    const old = await openOldFile();
    const { record } = await saveSceneSnapshotToDb(old, repository);
    expect(isBroadbandNoteDue(record, record.scene)).toBe(true);
    old.setBroadbandNoteDue(false);
    const read = await saveSceneSnapshotToDb(old, repository);
    expect(isBroadbandNoteDue(read.record, read.record.scene)).toBe(false);

    const values = new Map<string, string>();
    const storage: StorageLike = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => void values.set(key, value),
      removeItem: (key) => void values.delete(key),
    };
    const { scene, colormap } = old;
    const session = { scene, colormap, layoutMode: 'split', chartDrawerExpanded: true } as const;
    saveWorkspaceSession(session, storage);
    expect(isBroadbandNoteDue(loadWorkspaceSession(storage)!, scene)).toBe(true);
    saveWorkspaceSession({ ...session, finerBroadband: true }, storage);
    expect(isBroadbandNoteDue(loadWorkspaceSession(storage)!, scene)).toBe(false);
    expect(values.get(WORKSPACE_STORAGE_KEY)).toContain('finerBroadband');
  });

  it('is not due when the scene names a precision, which no older version could', () => {
    expect(isBroadbandNoteDue({}, { broadbandPrecision: 4 })).toBe(false);
    expect(isBroadbandNoteDue({ finerBroadband: 'yes' }, {})).toBe(true);
  });
});
