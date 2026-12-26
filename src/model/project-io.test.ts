// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { buildSpeakerFromSpec } from '../library/spec-builder.js';
import {
  PROJECT_FILE_DAMAGED,
  buildProjectBundleDownload,
  importProjectBundleFile,
  importProjectBundleText,
  openProjectViaFilePicker,
  saveProjectAsViaPicker,
  saveProjectToHandle,
  saveSceneSnapshotToDb,
  type ProjectFileHandleLike,
  type ProjectPersistenceRepositoryLike,
} from './project-io.js';
import { ProjectStore } from './project-store.js';
import { SessionStorageRepository, type SavedProjectRecord } from './session-storage.js';

function createMemoryRepo(): ProjectPersistenceRepositoryLike & {
  readonly speakers: Map<string, unknown>;
  readonly projects: Map<string, SavedProjectRecord>;
} {
  const speakers = new Map<string, unknown>();
  const projects = new Map<string, SavedProjectRecord>();
  return {
    speakers,
    projects,
    async saveSpeaker(spk) {
      speakers.set(spk.id, spk);
    },
    async saveProject(rec) {
      projects.set(rec.id, rec);
    },
    async listProjects() {
      return Array.from(projects.values());
    },
    async deleteProject(id) {
      projects.delete(id);
    },
  };
}

/** F30, AC4 and AC5. */
describe('project files that are damaged, and a browser that keeps nothing', () => {
  const makeFile = (): string => {
    const source = new ProjectStore();
    source.updateScene((s) => ({ ...s, name: 'Other' }));
    source.upsertCustomSpeaker({ ...source.getSpeakerById('builtin-top-12-90x60')!, id: 'own' });
    return buildProjectBundleDownload(source).json;
  };
  const change = (patch: object): string =>
    JSON.stringify({ ...(JSON.parse(makeFile()) as object), ...patch });

  it.each([
    ['empty', ''],
    ['cut in the middle', makeFile().slice(0, 900)],
    ['no JSON', '<html>'],
    ['a number', '3'],
    ['null', 'null'],
    ['of another application', '{"name":"x","version":3}'],
    ['without a scene', change({ scene: null })],
    ['with half a scene', change({ scene: { id: 'a', name: 'b', surfaces: [] } })],
    ['with a damaged loudspeaker', change({ customSpeakers: [{ name: 'a', balloon: {} }] })],
  ])('says so and leaves the project as it is: %s', async (_name, text) => {
    const store = new ProjectStore();
    store.updateScene((s) => ({ ...s, name: 'Mine' }));
    const { scene, colormap } = store;
    const repo = createMemoryRepo();
    await expect(importProjectBundleText(text, store, repo)).rejects.toThrow(PROJECT_FILE_DAMAGED);
    expect(store.scene).toBe(scene);
    expect(store.colormap).toBe(colormap);
    expect(store.getCustomSpeakers()).toEqual([]);
    expect(repo.speakers.size).toBe(0);
    store.undo();
    expect(store.scene.name).not.toBe('Mine');
  });

  it('opens a file whose loudspeakers cannot be kept, and says that', async () => {
    const store = new ProjectStore();
    const repo = { ...createMemoryRepo(), saveSpeaker: () => Promise.resolve(false) };
    const file = new File([makeFile()], 'other.json');
    const outcome = await importProjectBundleFile(file, store, repo);
    expect(outcome.areSpeakersKept).toBe(false);
    expect(store.scene.name).toBe('Other');
    const kept = await importProjectBundleFile(file, store, createMemoryRepo());
    expect(kept.areSpeakersKept).toBe(true);
  });

  it('says when a project was not kept', async () => {
    const store = new ProjectStore();
    const repo = createMemoryRepo();
    expect((await saveSceneSnapshotToDb(store, repo)).isKept).toBe(true);
    const full = { ...repo, saveProject: () => Promise.resolve(false) };
    expect((await saveSceneSnapshotToDb(store, full)).isKept).toBe(false);
  });

  it('calls nothing safe without a database, though the page can still use it', async () => {
    const repo = new SessionStorageRepository();
    const store = new ProjectStore();
    const { isKept, projects } = await saveSceneSnapshotToDb(store, repo);
    expect(isKept).toBe(false);
    expect(projects).toHaveLength(1);
    const speaker = { ...store.getSpeakerById('builtin-top-12-90x60')!, id: 'own' };
    expect(await repo.saveSpeaker(speaker)).toBe(false);
    expect(await repo.listSpeakers()).toHaveLength(1);
  });

  it('gives the file of a tab to that tab only, and one of an older version to the first', async () => {
    let tabId: string | undefined;
    const repo = new SessionStorageRepository(() => tabId);
    const handle = { name: 'a.json', createWritable: () => {} } as unknown as ProjectFileHandleLike;
    await repo.saveActiveFileHandle(handle);
    tabId = 'one';
    expect(await repo.loadActiveFileHandle()).toBe(handle);
    tabId = 'two';
    expect(await repo.loadActiveFileHandle()).toBeNull();
    tabId = 'one';
    expect(await repo.loadActiveFileHandle()).toBe(handle);
  });
});

describe('project-io helpers', () => {
  it('serializes and re-imports project bundles including custom speakers and colormap', async () => {
    const srcStore = new ProjectStore();
    srcStore.updateScene((s) => ({ ...s, name: 'Arena Main Hang #2' }));
    srcStore.setColormap({ palette: 'viridis', rangeMode: 'auto-12' });

    const customSpk = buildSpeakerFromSpec({
      name: 'Custom 15" Wedge',
      manufacturer: 'Test Labs',
      category: 'point-source',
      horizontalDispersionDeg: 80,
      verticalDispersionDeg: 50,
      low3dBHz: 52,
      high3dBHz: 18500,
      maxContinuousSpl1mDb: 133,
      lfPattern: 'omni',
    });
    srcStore.upsertCustomSpeaker(customSpk);

    const download = buildProjectBundleDownload(srcStore);
    expect(download.filename).toBe('arena-main-hang-2.wss-project.json');

    const dstStore = new ProjectStore();
    const repo = createMemoryRepo();
    const importedScene = await importProjectBundleText(download.json, dstStore, repo);

    expect(importedScene.name).toBe('Arena Main Hang #2');
    expect(dstStore.scene.name).toBe('Arena Main Hang #2');
    expect(dstStore.colormap.palette).toBe('viridis');
    expect(dstStore.colormap.rangeMode).toBe('auto-12');
    expect(dstStore.getSpeakerById(customSpk.id)?.name).toBe('Custom 15" Wedge');
    expect(repo.speakers.has(customSpk.id)).toBe(true);
  });

  it('saves scene snapshots to the repository with normalized proj-* identifiers', async () => {
    const store = new ProjectStore();
    store.updateScene((s) => ({ ...s, name: 'Festival Delay Tower' }));
    const repo = createMemoryRepo();

    const fixedNow = new Date('2026-06-15T18:30:00.000Z');
    const { record, projects } = await saveSceneSnapshotToDb(store, repo, fixedNow);

    expect(record.id.startsWith('proj-')).toBe(true);
    expect(record.name).toBe('Festival Delay Tower');
    expect(record.updatedAtIso).toBe('2026-06-15T18:30:00.000Z');
    expect(projects).toHaveLength(1);
    expect(projects[0]?.name).toBe('Festival Delay Tower');
  });

  it('supports showSaveFilePicker, direct saveProjectToHandle, and showOpenFilePicker round-trips', async () => {
    const store = new ProjectStore();
    store.updateScene((s) => ({ ...s, name: 'Touring Theater Rig' }));
    const repo = createMemoryRepo();

    let diskContent = '';
    let savedHandleRef: ProjectFileHandleLike | undefined;
    const mockHandle: ProjectFileHandleLike = {
      name: 'touring-theater-rig.wss-project.json',
      async getFile() {
        return new File([diskContent], 'touring-theater-rig.wss-project.json', {
          type: 'application/json',
        });
      },
      async createWritable() {
        let buf = '';
        return {
          async write(data: string) {
            buf += data;
          },
          async close() {
            diskContent = buf;
          },
        };
      },
      async queryPermission() {
        return 'granted';
      },
    };

    const saveAsRes = await saveProjectAsViaPicker(
      store,
      {
        async saveActiveFileHandle(h) {
          savedHandleRef = h;
        },
      },
      {
        async showSaveFilePicker() {
          return mockHandle;
        },
      },
    );
    expect(saveAsRes.kind).toBe('saved-handle');
    expect(savedHandleRef).toBe(mockHandle);
    expect(diskContent).toContain('Touring Theater Rig');

    // Modify scene and save directly in-place via Cmd/Ctrl+S handle
    store.updateScene((s) => ({ ...s, name: 'Touring Theater Rig v2' }));
    const directRes = await saveProjectToHandle(mockHandle, store);
    expect(directRes).toEqual({ ok: true, fileName: 'touring-theater-rig.wss-project.json' });
    expect(diskContent).toContain('Touring Theater Rig v2');

    // Re-open into a fresh store via showOpenFilePicker
    const reopenedStore = new ProjectStore();
    const openRes = await openProjectViaFilePicker(reopenedStore, repo, {
      async showOpenFilePicker() {
        return [mockHandle];
      },
    });
    expect(openRes.kind).toBe('opened');
    expect(reopenedStore.scene.name).toBe('Touring Theater Rig v2');
  });
});
