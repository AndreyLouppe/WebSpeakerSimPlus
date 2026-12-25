// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { validateWssProjectV1 } from 'stagebus/contracts';
import { describe, expect, it } from 'vitest';
import { getDemoPresetById } from '../library/demo-presets.js';
import {
  createLayoutImageId,
  isLayoutImageId,
  layoutImageFromJson,
  layoutImageToJson,
  type LayoutImage,
} from './layout-images.js';
import { createLayoutPicture } from './layout-pictures.js';
import {
  buildProjectBundleDownload,
  importProjectBundleText,
  loadLayoutImages,
  saveSceneSnapshotToDb,
} from './project-io.js';
import { DEFAULT_COLORMAP_CONFIG, ProjectStore } from './project-store.js';
import {
  deserializeProjectBundle,
  serializeProjectBundle,
  SessionStorageRepository,
} from './session-storage.js';

/** The first bytes of an image, enough for its type and size, then `extra` bytes of every value. */
function imageBytes(type: string, width: number, height: number, extra = 100_000): Uint8Array {
  const u16 = (v: number) => [v >> 8, v & 255];
  const text = (t: string) => [...t].map((c) => c.charCodeAt(0));
  const heads: Record<string, number[]> = {
    'image/png': [
      ...text('\x89PNG\r\n\x1a\n\0\0\0\rIHDR'),
      ...[0, 0, ...u16(width)],
      ...[0, 0, ...u16(height)],
    ],
    // A segment before the frame, as cameras write
    'image/jpeg': [
      ...[0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2],
      ...[0xff, 0xc0, 0, 17, 8, ...u16(height), ...u16(width)],
    ],
    'image/webp': [
      ...text('RIFF\0\0\0\0WEBPVP8X\n\0\0\0\0\0\0\0'),
      ...[(width - 1) & 255, (width - 1) >> 8, 0],
      ...[(height - 1) & 255, (height - 1) >> 8, 0],
    ],
  };
  const tail = Array.from({ length: extra }, (_, i) => (i * 7 + (i >> 8)) & 255);
  return Uint8Array.from([...heads[type], ...tail]);
}

function makeImage(type: LayoutImage['mimeType'] = 'image/jpeg'): LayoutImage {
  const [widthPx, heightPx] = [640, 480];
  const bytes = imageBytes(type, widthPx, heightPx);
  return { id: createLayoutImageId(), mimeType: type, widthPx, heightPx, bytes };
}

function clubWithPicture(image: LayoutImage) {
  const scene = getDemoPresetById('club-cardioid-pa').createScene();
  return { ...scene, layoutPictures: { plan: createLayoutPicture('a', image, scene, 'plan') } };
}

const serialize = (scene: Parameters<typeof serializeProjectBundle>[0], images?: LayoutImage[]) =>
  serializeProjectBundle(scene, DEFAULT_COLORMAP_CONFIG, [], images);

describe('layout images in a project file', () => {
  it.each(['image/jpeg', 'image/png', 'image/webp'] as const)('round-trips a %s', (type) => {
    const image = makeImage(type);
    const json = serialize(clubWithPicture(image), [image, makeImage()]);
    expect(validateWssProjectV1(JSON.parse(json)).valid).toBe(true);
    const { layoutImages } = deserializeProjectBundle(json);
    // The image that no picture uses is not in the file
    expect(layoutImages).toEqual([image]);
  });

  it('writes the file of today without a picture', () => {
    const { layoutPictures: _none, ...scene } = clubWithPicture(makeImage());
    const withoutDate = (json: string) => json.replace(/"exportedAtIso": "[^"]*"/, '');
    expect(withoutDate(serialize(scene, [makeImage()]))).toBe(withoutDate(serialize(scene)));
    expect(JSON.parse(serialize(scene, [makeImage()]))).not.toHaveProperty('layoutImages');
    expect(deserializeProjectBundle(serialize(scene)).layoutImages).toEqual([]);
  });

  it('drops a damaged image and opens the project', () => {
    const image = makeImage();
    const good = layoutImageToJson(image);
    const file = JSON.parse(serialize(clubWithPicture(image), [image])) as object;
    const bad = (patch: object) => ({ ...good, ...patch });
    const lists: unknown[] = [
      null,
      'x',
      {},
      [null, 5, 'x', [], {}],
      [bad({ base64: '' })],
      [bad({ base64: '§§§' })],
      [bad({ base64: 12 })],
      [bad({ base64: btoa('<svg xmlns="http://www.w3.org/2000/svg"/>') })],
      [bad({ mimeType: 'image/svg+xml' })],
      [bad({ mimeType: 'image/png' })],
      [bad({ mimeType: undefined })],
      [bad({ widthPx: 641 })],
      [bad({ heightPx: '480' })],
      [bad({ id: 'img-1' })],
    ];
    for (const layoutImages of lists) {
      const bundle = deserializeProjectBundle(JSON.stringify({ ...file, layoutImages }));
      expect(bundle.layoutImages).toEqual([]);
      expect(bundle.scene.layoutPictures?.plan?.imageId).toBe(image.id);
    }
    expect(layoutImageFromJson(good)).toEqual(image);
  });

  it('refuses a small file that announces a huge image', () => {
    const bytes = imageBytes('image/png', 60_000, 60_000, 10);
    const image = { ...makeImage(), mimeType: 'image/png' as const, bytes };
    const json = layoutImageToJson({ ...image, widthPx: 60_000, heightPx: 60_000 });
    expect(layoutImageFromJson(json)).toBeNull();
  });

  it('makes IDs that are all different', () => {
    const ids = Array.from({ length: 50 }, createLayoutImageId);
    expect(new Set(ids).size).toBe(50);
    expect(ids.every(isLayoutImageId)).toBe(true);
  });
});

describe('layout images between the store and the browser', () => {
  it('stores the bytes of an opened file before the scene mentions them', async () => {
    const image = makeImage();
    const source = new ProjectStore(clubWithPicture(image));
    source.addLayoutImage(image);
    const store = new ProjectStore();
    const saved: string[] = [];
    await importProjectBundleText(buildProjectBundleDownload(source).json, store, {
      saveSpeaker: async () => {},
      saveLayoutImage: async ({ id }) => {
        expect(store.scene.layoutPictures).toBeUndefined();
        saved.push(id);
        return true;
      },
    });
    expect(saved).toEqual([image.id]);
    expect(store.getLayoutImage(image.id)).toEqual(image);
    expect(buildProjectBundleDownload(store).json).toContain('"layoutImages"');
  });

  it('gives an id of its own to an image that has the id of another one', async () => {
    const image = makeImage();
    const source = new ProjectStore(clubWithPicture(image));
    source.addLayoutImage(image);
    const { json } = buildProjectBundleDownload(source);
    const other = { ...makeImage('image/png'), id: image.id };
    const open = async (known: LayoutImage) => {
      const store = new ProjectStore();
      await importProjectBundleText(json, store, {
        saveSpeaker: async () => {},
        saveLayoutImage: async () => true,
        loadLayoutImage: async () => known,
      });
      const { imageId } = store.scene.layoutPictures!.plan!;
      expect(store.getLayoutImage(imageId)?.bytes).toEqual(image.bytes);
      return imageId;
    };
    expect(await open(image)).toBe(image.id);
    expect(await open(other)).not.toBe(image.id);
  });

  it('brings back the images that a scene lacks, and never replaces one', async () => {
    const image = makeImage();
    const store = new ProjectStore(clubWithPicture(image));
    const changes: string[] = [];
    store.subscribe((kind) => changes.push(kind));
    await loadLayoutImages(store, { loadLayoutImage: async () => null });
    expect(store.getLayoutImage(image.id)).toBeNull();
    await loadLayoutImages(store, { loadLayoutImage: async () => image });
    store.addLayoutImage({ ...makeImage('image/png'), id: image.id });
    expect(store.getLayoutImage(image.id)).toBe(image);
    expect(changes).toEqual(['layout-images']);
  });

  it('says so when the browser cannot keep an image', async () => {
    const image = makeImage();
    const store = new ProjectStore(clubWithPicture(image));
    store.addLayoutImage(image);
    // Node has no IndexedDB, as a browser that refuses it
    const repository = new SessionStorageRepository();
    await expect(repository.saveLayoutImage(image)).resolves.toBe(false);
    const { record, arePicturesKept } = await saveSceneSnapshotToDb(store, repository);
    expect(arePicturesKept).toBe(false);
    expect(record.scene.layoutPictures?.plan?.imageId).toBe(image.id);
    store.setLayoutPicture('plan', null);
    expect((await saveSceneSnapshotToDb(store, repository)).arePicturesKept).toBe(true);
  });
});
