// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Browser tests of `docs/parity/features/F13-layout-pictures.md`. The pictures are put in through the
 * store of the running application: drawing, storage and project file, without any button.
 */

import { readFile } from 'node:fs/promises';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from 'stagebus/doc-tools/e2e-coverage-fixture';
import type { LayoutPicture, LayoutPictureView } from '../../src/model/layout-pictures.js';
import type { WebSpeakerSimApp } from '../../src/ui/app-shell.js';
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
  await img.evaluate((element: HTMLImageElement) => element.decode());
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
        expect(result.share).toBeGreaterThanOrEqual(0.999);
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
