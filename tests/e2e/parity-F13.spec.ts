// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Browser tests of `docs/parity/features/F13-layout-pictures.md`. The first half puts the pictures in
 * through the store of the running application: drawing, storage and project file, without any button.
 * The second half does what a user does: import, scale, drag, inspector.
 */

import { readFile } from 'node:fs/promises';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from 'stagebus/doc-tools/e2e-coverage-fixture';
import type { LayoutPicture, LayoutPictureView } from '../../src/model/layout-pictures.js';
import type { WebSpeakerSimApp } from '../../src/ui/app-shell.js';
import { WSS_DYNAMIC_TEST_IDS } from '../../src/ui/test-ids.ts';
import { WSS_TEST_IDS, WssPageDriver } from './wss-page-driver.ts';

const { viewportPlan, viewportSection, projectFileInput } = WSS_TEST_IDS;
const VIEWS = [
  ['plan', viewportPlan],
  ['section', viewportSection],
] as const;

declare global {
  interface Window {
    /** Object URLs made and not released yet. */
    liveUrls: Set<string>;
  }
}

const stage = (page: Page, viewId: string): Locator =>
  page.getByTestId(viewId).locator('.canvas-stage');
const image = (page: Page, viewId: string): Locator => stage(page, viewId).locator('img');

async function openClub(page: Page): Promise<WssPageDriver> {
  const wss = new WssPageDriver(page);
  await wss.goto('/?preset=club-cardioid-pa');
  return wss;
}

interface NewPicture {
  readonly color: string;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly patch?: Partial<LayoutPicture>;
  /** Leaves the bytes out, in the memory and in the browser. */
  readonly isMissing?: boolean;
}

/** Puts a picture of one colour behind a view, centred on X 7.5, Y or Z 0. */
async function putPicture(page: Page, view: LayoutPictureView, options: NewPicture): Promise<void> {
  await page.evaluate(
    async ([target, { color, widthPx, heightPx, patch, isMissing }]) => {
      const app = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
      const canvas = new OffscreenCanvas(widthPx, heightPx);
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, widthPx, heightPx);
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const id = `img-${crypto.randomUUID().replaceAll('-', '')}`;
      if (!isMissing) {
        const stored = { id, mimeType: 'image/png' as const, widthPx, heightPx, bytes };
        if (!(await app.repository.saveLayoutImage(stored))) throw new Error('Not kept');
        app.store.addLayoutImage(stored);
      }
      app.store.setLayoutPicture(target, {
        name: 'site plan.png',
        imageId: id,
        widthPx,
        heightPx,
        anchorPx: { x: widthPx / 2, y: heightPx / 2 },
        anchorWorldM: { u: 7.5, v: 0 },
        metersPerPixel: 0.1,
        rotationDeg: 0,
        opacity: 0.5,
        mapOpacity: 0.6,
        visible: true,
        locked: false,
        ...patch,
      });
      app.store.setSelection(null);
    },
    [view, options] as const,
  );
  if (!options.isMissing) await waitForPicture(page, view);
}

async function waitForPicture(page: Page, view: LayoutPictureView): Promise<void> {
  const img = image(page, view === 'plan' ? viewportPlan : viewportSection);
  await expect(img).toBeVisible();
  // While a picture replaces another, `decode()` of the old one fails: ask again
  await expect(() => img.evaluate((element: HTMLImageElement) => element.decode())).toPass();
}

/** Calls the store of the application. */
async function withStore(
  page: Page,
  view: LayoutPictureView,
  patch: Partial<LayoutPicture> | null,
): Promise<void> {
  await page.evaluate(
    ([target, change]) => {
      const { store } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
      if (change) store.updateLayoutPicture(target, change);
      else store.setLayoutPicture(target, null);
    },
    [view, patch] as const,
  );
}

/**
 * Compares two pictures of a view, without and with a white layout picture, with the colours of the
 * spec: `(T − (1 − c)·B)·o + P·(1 − c·o)`. Leaves out what the overlay covers.
 */
async function compareColours(page: Page, viewId: string, today: Buffer, covered: Buffer) {
  return page.getByTestId(viewId).evaluate(
    async (element, [first, second]) => {
      /* eslint-disable @typescript-eslint/no-explicit-any -- private fields of the running app */
      const panel = element as any;
      const { camera, mode, snapshot } = panel;
      const { cssWidth, cssHeight } = panel.stageController.dimensions;
      const overlay: HTMLCanvasElement = panel.shadowRoot.querySelector('canvas.cad-canvas');
      const { width, height } = overlay;
      const drawn = overlay.getContext('2d')!.getImageData(0, 0, width, height).data;
      const read = async (base64: string): Promise<Uint8ClampedArray> => {
        const response = await fetch(`data:image/png;base64,${base64}`);
        const ctx = new OffscreenCanvas(width, height).getContext('2d')!;
        ctx.drawImage(await createImageBitmap(await response.blob()), 0, 0);
        return ctx.getImageData(0, 0, width, height).data;
      };
      const [before, after] = [await read(first), await read(second)];

      const isPlan = mode === 'plan';
      const grid = isPlan ? snapshot.planGrid : snapshot.sectionGrid;
      const { xMin, xMax } = grid.bounds;
      const vMin = isPlan ? grid.bounds.yMin : grid.bounds.zMin;
      const vMax = isPlan ? grid.bounds.yMax : grid.bounds.zMax;
      const coverage = (x: number, y: number): number => {
        const u =
          camera.centerX + (((x + 0.5) * cssWidth) / width - cssWidth / 2) / camera.pixelsPerMeter;
        const v =
          camera.centerV -
          (((y + 0.5) * cssHeight) / height - cssHeight / 2) / camera.pixelsPerMeter;
        const tu = (u - xMin) / (xMax - xMin);
        const tv = (v - vMin) / (vMax - vMin);
        if (Math.min(tu, tv) < 0 || Math.max(tu, tv) > 1) return 0;
        if (!isPlan) return 0.9;
        const at = Math.round(tv * (grid.rows - 1)) * grid.cols + Math.round(tu * (grid.cols - 1));
        return [0.48, 0.95, 0.8][grid.surfaceMask[at]];
      };

      const background = [6, 9, 17];
      let compared = 0;
      let good = 0;
      const seen = new Set<number>();
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const at = (y * width + x) * 4;
          if (drawn[at + 3] !== 0) continue;
          const c = coverage(x, y);
          seen.add(c);
          compared++;
          const isGood = background.every((b, i) => {
            const picture = 0.5 * 255 + 0.5 * b;
            const expected = (before[at + i] - (1 - c) * b) * 0.6 + picture * (1 - c * 0.6);
            return Math.abs(after[at + i] - expected) <= 3;
          });
          if (isGood) good++;
        }
      }
      return { compared, total: width * height, share: good / compared, coverages: seen.size };
    },
    [today.toString('base64'), covered.toString('base64')] as const,
  );
}

test.describe('at a device pixel ratio of 2', () => {
  test.use({ deviceScaleFactor: 2 });

  test('AC1, AC4: colours of the map over a picture, on the screen and exported', async ({
    page,
  }) => {
    test.slow(); // Eight pictures of the views, compared pixel by pixel
    // The caption of an exported picture holds the time
    await page.clock.setFixedTime(new Date('2026-03-01T10:00:00'));
    const wss = await openClub(page);
    await wss.setIsolineStep(0);
    await page.evaluate(() => {
      document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!.store.setSelection(null);
    });
    for (const [view, viewId] of VIEWS) {
      await wss.waitForUiSettled();
      const today = await stage(page, viewId).screenshot();
      const exportedToday = (await wss.savePicture(viewId)).png;

      // 200 × 200 m: it covers the whole view
      await putPicture(page, view, { color: '#ffffff', widthPx: 2000, heightPx: 2000 });
      await wss.waitForUiSettled();
      const covered = await stage(page, viewId).screenshot();
      const exported = (await wss.savePicture(viewId)).png;
      for (const [first, second] of [
        [today, covered],
        [exportedToday, exported],
      ]) {
        const result = await compareColours(page, viewId, first, second);
        expect(result.compared).toBeGreaterThan(result.total / 2);
        expect(result.coverages).toBeGreaterThan(1);
        // A saved picture also has the names that found no room on the screen: about 0.4 % of its pixels
        expect(result.share).toBeGreaterThanOrEqual(first === today ? 0.999 : 0.995);
      }

      await withStore(page, view, { visible: false });
      await expect(image(page, viewId)).toBeHidden();
      await wss.waitForUiSettled();
      expect((await stage(page, viewId).screenshot()).equals(today)).toBe(true);
      expect((await wss.savePicture(viewId)).png.equals(exportedToday)).toBe(true);
      await withStore(page, view, null);
    }
  });
});

test('places the picture to scale, turned, and moves it with the view', async ({ page }) => {
  const wss = await openClub(page);
  // 10 × 5 m, turned by 90°: 5 m wide and 10 m high, with A at its lower right corner
  const patch = { rotationDeg: 90, anchorPx: { x: 0, y: 50 }, anchorWorldM: { u: 10, v: -5 } };
  await putPicture(page, 'plan', { color: '#ff0000', widthPx: 100, heightPx: 50, patch });
  const boxes = () =>
    page.getByTestId(viewportPlan).evaluate((element) => {
      /* eslint-disable @typescript-eslint/no-explicit-any -- private fields of the running app */
      const { camera, stageController, shadowRoot } = element as any;
      const { cssWidth, cssHeight } = stageController.dimensions;
      const outer = shadowRoot.querySelector('.canvas-stage').getBoundingClientRect();
      const inner = shadowRoot.querySelector('img').getBoundingClientRect();
      const x = (u: number) =>
        outer.x + cssWidth / 2 + (u - camera.centerX) * camera.pixelsPerMeter;
      const y = (v: number) =>
        outer.y + cssHeight / 2 - (v - camera.centerV) * camera.pixelsPerMeter;
      return {
        actual: [inner.left, inner.right, inner.top, inner.bottom],
        expected: [x(5), x(10), y(5), y(-5)],
      };
    });
  const expectInPlace = async () => {
    await wss.waitForUiSettled();
    const { actual, expected } = await boxes();
    actual.forEach((value, i) => expect(Math.abs(value - expected[i])).toBeLessThan(0.1));
    return actual;
  };
  const before = await expectInPlace();
  await stage(page, viewportPlan).hover({ position: { x: 200, y: 150 } });
  await page.mouse.wheel(0, -300);
  const after = await expectInPlace();
  expect(after[1] - after[0]).toBeGreaterThan(1.3 * (before[1] - before[0]));
});

test('AC7: the picture outlives a reload, and is in the project file and the report', async ({
  page,
  browser,
}) => {
  const wss = await openClub(page);
  const savedLength = () => page.evaluate(() => localStorage.getItem('wss.workspace.v1')!.length);
  await wss.setIsolineStep(3);
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('wss.workspace.v1')))
    .toBeTruthy();
  await wss.waitForUiSettled();
  const before = await savedLength();
  await putPicture(page, 'plan', { color: '#00ff00', widthPx: 1200, heightPx: 800 });
  await putPicture(page, 'section', { color: '#00ff00', widthPx: 1200, heightPx: 800 });
  await expect
    .poll(() =>
      page.evaluate(() => localStorage.getItem('wss.workspace.v1')!.includes('"section":{')),
    )
    .toBe(true);
  expect(await savedLength()).toBeLessThan(before + 2000);

  await page.goto('/');
  await wss.waitForSimulationReady();
  await waitForPicture(page, 'plan');
  await waitForPicture(page, 'section');

  // Without the file dialogs of the browser, the key downloads the file
  await page.evaluate(() => Object.assign(window, { showSaveFilePicker: undefined }));
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.keyboard.press('ControlOrMeta+s'),
  ]);
  const buffer = await readFile(await download.path());
  expect(JSON.parse(buffer.toString()).layoutImages).toHaveLength(2);

  const context = await browser.newContext({ baseURL: new URL(page.url()).origin });
  const other = await context.newPage();
  const otherWss = new WssPageDriver(other);
  await otherWss.goto('/');
  const file = { name: 'club.wss-project.json', mimeType: 'application/json', buffer };
  await other.getByTestId(projectFileInput).setInputFiles(file);
  await waitForPicture(other, 'plan');
  await other.goto('/');
  await otherWss.waitForSimulationReady();
  await waitForPicture(other, 'plan');

  // The green of the picture around the map, in the plan of the report
  await other.getByTestId(WSS_TEST_IDS.scenePopoverBtn).click();
  await other.getByTestId(WSS_TEST_IDS.openReportBtn).click();
  // A frame locator fails at once on the text shown before the frame
  await expect(other.getByTestId(WSS_TEST_IDS.printReportBtn)).toBeEnabled();
  const plan = other.frameLocator('[data-testid="report-preview"]').locator('img').first();
  await expect(plan).toBeVisible();
  const corner = await plan.evaluate(async (img: HTMLImageElement) => {
    await img.decode();
    const ctx = Object.assign(document.createElement('canvas'), { width: 9, height: 9 }).getContext(
      '2d',
    )!;
    ctx.drawImage(img, 0, 0);
    return [...ctx.getImageData(4, 4, 1, 1).data];
  });
  expect(Math.abs(corner[1] - 132)).toBeLessThanOrEqual(3);
  expect(corner[0]).toBeLessThan(8);
  await context.close();
});

test('draws the outline and the name of a picture without its bytes', async ({ page }) => {
  await openClub(page);
  await putPicture(page, 'plan', { color: '#fff', widthPx: 120, heightPx: 80, isMissing: true });
  await expect(image(page, viewportPlan)).toBeHidden();
  const outline = await page.getByTestId(viewportPlan).evaluate((element) => {
    /* eslint-disable @typescript-eslint/no-explicit-any -- private fields of the running app */
    const { camera, stageController, shadowRoot } = element as any;
    const { cssWidth, cssHeight, dpr } = stageController.dimensions;
    const ctx = shadowRoot.querySelector('canvas.cad-canvas').getContext('2d');
    // Along the top edge, Y = 4 m, from X = 1.5 to 13.5 m
    const x = (u: number) => (cssWidth / 2 + (u - camera.centerX) * camera.pixelsPerMeter) * dpr;
    const y = (cssHeight / 2 - (4 - camera.centerV) * camera.pixelsPerMeter) * dpr;
    const { data } = ctx.getImageData(x(1.5), y - 1, x(13.5) - x(1.5), 3);
    let marked = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] > 100 && data[i + 3] > 60) marked++;
    return marked / (x(13.5) - x(1.5));
  });
  expect(outline).toBeGreaterThan(0.5);
});

test('releases the object URL of a picture that is hidden, replaced, or whose view is closed', async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.liveUrls = new Set();
    const { createObjectURL, revokeObjectURL } = URL;
    URL.createObjectURL = (source) => {
      const url = createObjectURL.call(URL, source);
      window.liveUrls.add(url);
      return url;
    };
    URL.revokeObjectURL = (url) => {
      window.liveUrls.delete(url);
      revokeObjectURL.call(URL, url);
    };
  });
  const wss = await openClub(page);
  const live = () => page.evaluate(() => window.liveUrls.size);
  const base = await live();
  const picture = { color: '#0000ff', widthPx: 300, heightPx: 200 };
  await putPicture(page, 'plan', picture);
  await putPicture(page, 'plan', picture);
  await putPicture(page, 'section', picture);
  expect(await live()).toBe(base + 2);
  await wss.setViewportLayout('plan');
  await expect.poll(live).toBe(base + 1);
  await withStore(page, 'plan', { visible: false });
  await expect.poll(live).toBe(base);
  await withStore(page, 'plan', { visible: true });
  await expect.poll(live).toBe(base + 1);
  await withStore(page, 'plan', null);
  await expect.poll(live).toBe(base);
});

const {
  addLayoutPlanBtn,
  addLayoutSectionBtn,
  layoutPictureInspector,
  lpAnchorU,
  lpAnchorV,
  lpApplyScaleBtn,
  lpDistanceM,
  lpLocked,
  lpOpacity,
  lpRotationDeg,
  lpScaleHint,
  lpSetScaleBtn,
  lpSize,
  lpVisible,
  toastBanner,
} = WSS_TEST_IDS;
const UNREADABLE = 'This file is not a picture the browser can read. Use JPEG, PNG or WebP.';
const NOT_KEPT = 'The browser could not keep this picture. Save the project file to keep it.';

interface PhotoOptions {
  readonly widthPx: number;
  readonly heightPx: number;
  /** Orientation of an EXIF block, with the bytes `GPS-HERE` behind it. */
  readonly orientation?: number;
}

/** A green JPEG, with a red square in the upper left corner of its stored pixels. */
async function makePhoto(page: Page, options: PhotoOptions): Promise<Buffer> {
  const base64 = await page.evaluate(async ({ widthPx, heightPx, orientation }) => {
    const canvas = new OffscreenCanvas(widthPx, heightPx);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#00a000';
    ctx.fillRect(0, 0, widthPx, heightPx);
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(0, 0, widthPx / 4, widthPx / 4);
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
    const tiff = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1];
    const entry = [0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation ?? 1, 0, 0, 0, 0, 0, 0];
    const payload = [
      ...new TextEncoder().encode('Exif\0\0'),
      ...tiff,
      ...entry,
      ...new TextEncoder().encode('GPS-HERE'),
    ];
    const length = payload.length + 2;
    const exif = new Uint8Array([0xff, 0xe1, length >> 8, length & 255, ...payload]);
    const file = new Blob(orientation ? [blob.slice(0, 2), exif, blob.slice(2)] : [blob]);
    return new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve((reader.result as string).split(',')[1]);
      reader.readAsDataURL(file);
    });
  }, options);
  return Buffer.from(base64, 'base64');
}

/** Chooses a file with the button of a view. */
async function addPicture(
  page: Page,
  view: LayoutPictureView,
  buffer: Buffer,
  [name, mimeType] = ['site.jpg', 'image/jpeg'],
): Promise<void> {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByTestId(view === 'plan' ? addLayoutPlanBtn : addLayoutSectionBtn).click(),
  ]);
  await chooser.setFiles({ name, mimeType, buffer });
}

const pictureOf = (page: Page, view: LayoutPictureView): Promise<LayoutPicture | undefined> =>
  page.evaluate(
    (v) =>
      document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!.store.scene.layoutPictures?.[
        v
      ],
    view,
  );

const sceneText = (page: Page): Promise<string> =>
  page.evaluate(() =>
    JSON.stringify(document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!.store.scene),
  );

/** Where a share of the picture, from its upper left corner, is in the window. */
async function onPicture(page: Page, viewId: string, x: number, y: number) {
  await new WssPageDriver(page).waitForUiSettled();
  const box = await image(page, viewId).evaluate((img) => {
    const { left, top, width, height } = img.getBoundingClientRect();
    return { left, top, width, height };
  });
  return { x: box.left + x * box.width, y: box.top + y * box.height };
}

async function drag(page: Page, from: { x: number; y: number }, dx: number, dy: number) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2);
  await page.mouse.move(from.x + dx, from.y + dy);
  await page.mouse.up();
}

test('AC9: imports a turned photo of 48 megapixels, and refuses a PDF', async ({ page }) => {
  await openClub(page);
  const before = await sceneText(page);
  await addPicture(page, 'plan', Buffer.from('%PDF-1.4\n%%EOF'), ['plan.pdf', 'application/pdf']);
  await expect(page.getByTestId(toastBanner)).toContainText(UNREADABLE);
  expect(await sceneText(page)).toBe(before);
  await expect(page.getByTestId(addLayoutPlanBtn)).toBeEnabled();

  const photo = await makePhoto(page, { widthPx: 8064, heightPx: 6048, orientation: 6 });
  expect(photo.includes('GPS-HERE')).toBe(true);
  await addPicture(page, 'plan', photo, ['field.jpg', 'image/jpeg']);
  await expect(page.getByTestId(layoutPictureInspector)).toContainText('field.jpg');
  await expect(page.getByTestId(addLayoutPlanBtn)).toBeDisabled();
  await expect(page.getByTestId(addLayoutSectionBtn)).toBeEnabled();
  const stored = await page.evaluate(async () => {
    const { store, repository } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
    const { plan } = store.scene.layoutPictures!;
    const saved = (await repository.loadLayoutImage(plan!.imageId))!;
    const { mimeType, widthPx, heightPx, bytes } = saved;
    const bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>]));
    const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    const red = (x: number, y: number) => ctx.getImageData(x, y, 1, 1).data[0];
    const text = new TextDecoder('latin1').decode(bytes);
    return {
      mimeType,
      size: [widthPx, heightPx, bitmap.width, bitmap.height],
      hasExif: text.includes('Exif') || text.includes('GPS-HERE'),
      corners: [red(100, 100) > 200, red(widthPx - 100, 100) > 200],
    };
  });
  expect(stored).toEqual({
    mimeType: 'image/jpeg',
    size: [3072, 4096, 3072, 4096],
    hasExif: false,
    // Turned clockwise: the stored upper left corner is now on the right
    corners: [false, true],
  });
});

test('draws a transparent plan on white', async ({ page }) => {
  await openClub(page);
  const base64 = await page.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 80, height: 40 });
    canvas.getContext('2d')!.fillRect(0, 0, 20, 40);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await addPicture(page, 'section', Buffer.from(base64, 'base64'), ['hall.png', 'image/png']);
  await waitForPicture(page, 'section');
  const pixels = await image(page, viewportSection).evaluate((img: HTMLImageElement) => {
    const ctx = new OffscreenCanvas(80, 40).getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    return [ctx.getImageData(5, 20, 1, 1).data[0], ctx.getImageData(60, 20, 1, 1).data[0]];
  });
  expect(pixels[0]).toBeLessThan(10);
  expect(pixels[1]).toBeGreaterThan(245);
});

test('AC6: a picture added with the button outlives a reload and a saved project', async ({
  page,
}) => {
  const wss = await openClub(page);
  await addPicture(page, 'plan', await makePhoto(page, { widthPx: 600, heightPx: 400 }));
  await waitForPicture(page, 'plan');
  await page.getByTestId(WSS_TEST_IDS.scenePopoverBtn).click();
  await page.getByTestId(WSS_TEST_IDS.saveSnapshotBtn).click();
  await expect(page.getByTestId(toastBanner)).toContainText('to browser library');
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('wss.workspace.v1') ?? ''))
    .toContain('site.jpg');
  await page.goto('/');
  await wss.waitForSimulationReady();
  await waitForPicture(page, 'plan');

  await wss.selectVenuePreset('club-cardioid-pa');
  await expect(image(page, viewportPlan)).toBeHidden();
  await page.reload();
  await wss.waitForSimulationReady();
  await page.getByTestId(WSS_TEST_IDS.scenePopoverBtn).click();
  await page.getByTestId(WSS_TEST_IDS.projectsBtn).click();
  await page
    .getByRole('button', { name: /^(Load|Open)/ })
    .first()
    .click();
  await waitForPicture(page, 'plan');
});

/** The plan without its last rows: the smoothing of the round corners there varies by a shade. */
async function shootMap(page: Page): Promise<Buffer> {
  const { x, y, width, height } = (await stage(page, viewportPlan).boundingBox())!;
  return page.screenshot({ clip: { x, y, width, height: height - 6 } });
}

test('AC10: sets the scale with two clicks and a distance', async ({ page }) => {
  const wss = await openClub(page);
  await wss.setViewportLayout('section');
  await addPicture(page, 'plan', await makePhoto(page, { widthPx: 2000, heightPx: 1000 }));
  await expect(page.getByTestId(lpSize)).toHaveText('25.0 × 12.5 m, 0.0125 m per pixel');
  const before = await sceneText(page);

  // The view is hidden: both are shown, and Escape takes that back too
  await page.getByTestId(lpSetScaleBtn).click();
  await expect(page.getByTestId(viewportPlan)).toBeVisible();
  await expect(page.getByTestId(lpScaleHint)).toContainText('point A');
  await waitForPicture(page, 'plan');
  const first = await onPicture(page, viewportPlan, 0.25, 0.5);
  await page.mouse.click(first.x, first.y);
  await expect(page.getByTestId(lpScaleHint)).toContainText('point B');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId(lpScaleHint)).toHaveCount(0);
  await expect(page.getByTestId(viewportPlan)).toHaveCount(0);
  await expect(page.getByTestId(layoutPictureInspector)).toBeVisible();
  expect(await sceneText(page)).toBe(before);

  await wss.setViewportLayout('split');
  await waitForPicture(page, 'plan');
  await wss.waitForUiSettled();
  const framed = await shootMap(page);
  await page.getByTestId(lpSetScaleBtn).click();
  await wss.waitForUiSettled();
  // The picture alone, at full strength
  const alone = await page.getByTestId(viewportPlan).evaluate((element) => {
    const root = element.shadowRoot!;
    const overlay = root.querySelector<HTMLCanvasElement>('canvas.cad-canvas')!;
    const { data } = overlay.getContext('2d')!.getImageData(0, 0, overlay.width, overlay.height);
    return {
      opacity: getComputedStyle(root.querySelector('img')!).opacity,
      isOverlayEmpty: data.every((value) => value === 0),
    };
  });
  expect(alone).toEqual({ opacity: '1', isOverlayEmpty: true });

  const a = await onPicture(page, viewportPlan, 0.25, 0.5);
  await page.mouse.click(a.x, a.y);
  // Zoom and pan between the points
  const width = async () => (await image(page, viewportPlan).boundingBox())!.width;
  const widthBefore = await width();
  await page.mouse.wheel(0, 200);
  await expect.poll(width).toBeLessThan(widthBefore * 0.9);
  const middle = await onPicture(page, viewportPlan, 0.5, 0.5);
  await page.keyboard.down('Alt');
  await drag(page, middle, 20, 10);
  await page.keyboard.up('Alt');
  const moved = await onPicture(page, viewportPlan, 0.5, 0.5);
  expect(moved.x - middle.x).toBeCloseTo(20, 0);
  await expect(page.getByTestId(lpScaleHint)).toContainText('point B');
  const b = await onPicture(page, viewportPlan, 0.75, 0.5);
  await page.mouse.click(b.x, b.y);

  const distance = page.getByTestId(lpDistanceM);
  const apply = page.getByTestId(lpApplyScaleBtn);
  await expect(distance).toBeFocused();
  await expect(apply).toBeDisabled();
  await distance.fill('0.05');
  await expect(apply).toBeDisabled();
  // A comma is a decimal point too
  await distance.fill('20,0');
  await expect(apply).toBeEnabled();
  expect(await sceneText(page)).toBe(before);
  await distance.press('Enter');
  await expect(page.getByTestId(lpScaleHint)).toHaveCount(0);

  const scaled = (await pictureOf(page, 'plan'))!;
  expect(Math.abs(scaled.metersPerPixel / 0.02 - 1)).toBeLessThan(0.01);
  expect(Math.abs(scaled.anchorWorldM.u - 1.25)).toBeLessThan(0.1);
  expect(Math.abs(scaled.anchorWorldM.v)).toBeLessThan(0.1);
  // One key too many, to correct the number: the picture stays
  await expect(page.getByTestId(lpSetScaleBtn)).toBeFocused();
  await page.keyboard.press('Backspace');
  expect(await pictureOf(page, 'plan')).toEqual(scaled);
  // The whole picture is in sight with the venue, ready to be moved
  await wss.waitForUiSettled();
  const seen = (await image(page, viewportPlan).boundingBox())!;
  const view = (await stage(page, viewportPlan).boundingBox())!;
  expect(seen.x).toBeGreaterThanOrEqual(view.x);
  expect(seen.x + seen.width).toBeLessThanOrEqual(view.x + view.width);
  await page.keyboard.press('ControlOrMeta+z');
  expect(await sceneText(page)).toBe(before);
  await page.getByTestId(viewportPlan).getByTitle('Reset zoom to venue bounds').click();
  await wss.waitForUiSettled();
  expect((await shootMap(page)).equals(framed)).toBe(true);
});

test('shows the whole picture of a large site while the scale is set', async ({ page }) => {
  const wss = await openClub(page);
  await addPicture(page, 'plan', await makePhoto(page, { widthPx: 2000, heightPx: 1500 }));
  await waitForPicture(page, 'plan');
  const setScale = async (distance: string) => {
    await page.getByTestId(lpSetScaleBtn).click();
    await wss.waitForUiSettled();
    for (const x of [0.02, 0.98]) {
      const at = await onPicture(page, viewportPlan, x, 0.5);
      await page.mouse.click(at.x, at.y);
    }
    await page.getByTestId(lpDistanceM).fill(distance);
    await page.getByTestId(lpDistanceM).press('Enter');
    await wss.waitForUiSettled();
  };
  await setScale('800');
  await page.getByTestId(lpSetScaleBtn).click();
  await wss.waitForUiSettled();
  const seen = (await image(page, viewportPlan).boundingBox())!;
  const view = (await stage(page, viewportPlan).boundingBox())!;
  expect(seen.width).toBeLessThanOrEqual(view.width);
  expect(seen.height).toBeLessThanOrEqual(view.height);
});

test('refuses two points at one place, and ends when the picture is deselected', async ({
  page,
}) => {
  await openClub(page);
  await addPicture(page, 'plan', await makePhoto(page, { widthPx: 2000, heightPx: 1000 }));
  await waitForPicture(page, 'plan');
  await page.getByTestId(lpSetScaleBtn).click();
  const at = await onPicture(page, viewportPlan, 0.5, 0.5);
  await page.mouse.dblclick(at.x, at.y);
  await page.getByTestId(lpDistanceM).fill('20');
  await expect(page.getByTestId(lpApplyScaleBtn)).toBeDisabled();
  await expect(page.getByTestId(WSS_TEST_IDS.lpScaleObstacle)).toContainText('too close');
  const b = await onPicture(page, viewportPlan, 0.8, 0.5);
  await page.mouse.click(b.x, b.y);
  await expect(page.getByTestId(lpApplyScaleBtn)).toBeEnabled();
  await page.getByTestId(WSS_TEST_IDS.treeEnvironment).getByRole('button').click();
  await expect(page.getByTestId(lpScaleHint)).toHaveCount(0);
});

test('AC11: drags the picture when it is selected, visible and unlocked, one undo per action', async ({
  page,
}) => {
  await openClub(page);
  await addPicture(page, 'plan', await makePhoto(page, { widthPx: 2000, heightPx: 1000 }));
  await waitForPicture(page, 'plan');
  const place = async () => (await pictureOf(page, 'plan'))!.anchorWorldM;
  const undo = () => page.keyboard.press('ControlOrMeta+z');
  const start = await place();
  // In the upper left corner, away from the objects of the demo
  const corner = () => onPicture(page, viewportPlan, 0.03, 0.06);
  await drag(page, await corner(), 30, 20);
  const after = await place();
  expect(after.u).toBeGreaterThan(start.u + 0.5);
  expect(after.v).toBeLessThan(start.v - 0.3);
  expect(Math.abs(after.u / 0.05 - Math.round(after.u / 0.05))).toBeLessThan(1e-6);
  await undo();
  expect(await place()).toEqual(start);

  await page.getByTestId(lpLocked).check();
  for (const id of [lpSetScaleBtn, lpAnchorU, lpAnchorV, lpRotationDeg]) {
    await expect(page.getByTestId(id)).toBeDisabled();
  }
  await expect(page.getByTestId(lpOpacity)).toBeEnabled();
  await drag(page, await corner(), 30, 20);
  expect(await place()).toEqual(start);
  await page.getByTestId(lpLocked).uncheck();
  await page.getByTestId(lpVisible).uncheck();
  await expect(image(page, viewportPlan)).toBeHidden();
  const view = (await stage(page, viewportPlan).boundingBox())!;
  await drag(page, { x: view.x + 30, y: view.y + 30 }, 30, 20);
  expect(await place()).toEqual(start);
  await page.getByTestId(lpVisible).check();
  await page.keyboard.press('Escape');
  await drag(page, await corner(), 30, 20);
  expect(await place()).toEqual(start);

  // Selected in the tree only
  const row = page.getByTestId(WSS_DYNAMIC_TEST_IDS.treeLayoutPicture('plan'));
  const at = await corner();
  await page.mouse.click(at.x, at.y);
  await expect(page.getByTestId(layoutPictureInspector)).toHaveCount(0);
  await row.getByRole('button').first().click();

  // A slider that rests for a second is still one step, and a typed value counts once it is complete
  const slider = (await page.getByTestId(lpOpacity).boundingBox())!;
  const y = slider.y + slider.height / 2;
  await page.mouse.move(slider.x + slider.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(slider.x + slider.width * 0.7, y);
  await page.waitForTimeout(1000);
  await page.mouse.move(slider.x + slider.width - 1, y);
  await page.mouse.up();
  expect((await pictureOf(page, 'plan'))!.opacity).toBeGreaterThan(0.95);
  await undo();
  expect((await pictureOf(page, 'plan'))!.opacity).toBe(0.5);

  const rotation = page.getByTestId(lpRotationDeg);
  await rotation.fill('');
  await rotation.pressSequentially('-9');
  expect((await pictureOf(page, 'plan'))!.rotationDeg).toBe(0);
  await rotation.pressSequentially('0');
  await rotation.press('Enter');
  expect((await pictureOf(page, 'plan'))!.rotationDeg).toBe(-90);
  // Around X 0, Y 0
  const turned = await place();
  expect(turned.u).toBeCloseTo(start.v, 6);
  expect(turned.v).toBeCloseTo(-start.u, 6);
  await page.getByTestId(lpAnchorU).fill('3');
  await page.getByTestId(lpAnchorV).fill('-2');
  await page.getByTestId(lpAnchorV).press('Tab');
  expect(await place()).toEqual({ u: 3, v: -2 });

  await row.getByRole('button').first().click();
  await page.keyboard.press('Delete');
  await expect(image(page, viewportPlan)).toBeHidden();
  await expect(page.getByTestId(addLayoutPlanBtn)).toBeEnabled();
  await undo();
  await waitForPicture(page, 'plan');
  await expect(page.getByTestId(layoutPictureInspector)).toBeVisible();
});

test.describe('with a finger', () => {
  test.use({ hasTouch: true });

  test('sets the scale and drags', async ({ page }) => {
    await openClub(page);
    await addPicture(page, 'plan', await makePhoto(page, { widthPx: 2000, heightPx: 1000 }));
    await waitForPicture(page, 'plan');
    await page.getByTestId(lpSetScaleBtn).tap();
    for (const x of [0.25, 0.75]) {
      const at = await onPicture(page, viewportPlan, x, 0.5);
      await page.touchscreen.tap(at.x, at.y);
    }
    await page.getByTestId(lpDistanceM).fill('12.5');
    await page.getByTestId(lpApplyScaleBtn).tap();
    const { metersPerPixel, anchorWorldM } = (await pictureOf(page, 'plan'))!;
    expect(Math.abs(metersPerPixel / 0.0125 - 1)).toBeLessThan(0.01);

    const from = await onPicture(page, viewportPlan, 0.03, 0.06);
    const client = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', dx: number) =>
      client.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x: from.x + dx, y: from.y }],
      });
    await touch('touchStart', 0);
    for (const dx of [10, 25, 40]) await touch('touchMove', dx);
    await touch('touchEnd', 40);
    expect((await pictureOf(page, 'plan'))!.anchorWorldM.u).toBeGreaterThan(anchorWorldM.u + 0.5);
  });
});

test('AC12: shows a picture that the browser cannot keep, with the message', async ({
  page,
  browser,
}) => {
  const refuse = (target: Page) =>
    target.evaluate(() => {
      document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!.repository.saveLayoutImage =
        () => Promise.resolve(false);
    });
  await openClub(page);
  await refuse(page);
  await addPicture(page, 'plan', await makePhoto(page, { widthPx: 600, heightPx: 400 }));
  await waitForPicture(page, 'plan');
  await expect(page.getByTestId(toastBanner)).toContainText(NOT_KEPT);

  await page.evaluate(() => Object.assign(window, { showSaveFilePicker: undefined }));
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.keyboard.press('ControlOrMeta+s'),
  ]);
  const buffer = await readFile(await download.path());
  const context = await browser.newContext({ baseURL: new URL(page.url()).origin });
  const other = await context.newPage();
  await new WssPageDriver(other).goto('/');
  await refuse(other);
  const file = { name: 'club.wss-project.json', mimeType: 'application/json', buffer };
  await other.getByTestId(projectFileInput).setInputFiles(file);
  await waitForPicture(other, 'plan');
  await expect(other.getByTestId(toastBanner)).toContainText(NOT_KEPT);
  await context.close();
});

test('leaves alone a project that was opened while the picture was read', async ({ page }) => {
  const wss = await openClub(page);
  const photo = await makePhoto(page, { widthPx: 600, heightPx: 400 });
  await page.evaluate(() => {
    const decode = window.createImageBitmap;
    const gate = new Promise<void>((resolve) => Object.assign(window, { letGo: resolve }));
    window.createImageBitmap = (async (...args: Parameters<typeof decode>) => {
      await gate;
      return decode(...args);
    }) as typeof decode;
  });
  await addPicture(page, 'plan', photo);
  await expect(page.getByTestId(addLayoutPlanBtn)).toHaveText('Reading…');
  await expect(page.getByTestId(addLayoutSectionBtn)).toBeDisabled();
  await wss.selectVenuePreset('club-cardioid-pa');
  await page.evaluate(() => (window as unknown as { letGo: () => void }).letGo());
  await expect(page.getByTestId(toastBanner)).toContainText('The project changed');
  expect(await pictureOf(page, 'plan')).toBeUndefined();
  await expect(page.getByTestId(addLayoutPlanBtn)).toBeEnabled();
});
