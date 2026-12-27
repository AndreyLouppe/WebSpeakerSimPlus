// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Browser tests of `docs/parity/features/F11-picture-export.md`: AC4 to AC11. The texts of the
 * caption are checked in `src/export/picture-caption.test.ts`.
 */

import type { Locator, Page } from '@playwright/test';
import { expect, test } from 'stagebus/doc-tools/e2e-coverage-fixture';
import type { SimPlotType } from '../../src/charts/wss-chart-adapter.js';
import { WSS_TEST_IDS, WssPageDriver, type WssTestId } from './wss-page-driver.ts';

const { viewportPlan, viewportSection, chartDrawer } = WSS_TEST_IDS;
const CLUB_FILE = 'live-club-12-mains-cardioid-subs-front-fills';
const TABS: readonly SimPlotType[] = ['magnitude', 'phase', 'group-delay', 'arrivals', 'histogram'];

const toast = (page: Page): Locator => page.getByTestId(WSS_TEST_IDS.toastBanner);

async function openClub(page: Page): Promise<WssPageDriver> {
  const wss = new WssPageDriver(page);
  await wss.goto('/?preset=club-cardioid-pa');
  return wss;
}

/** Width and height written in the header of a PNG. */
function pngSize(png: Buffer): [number, number] {
  expect(png.subarray(1, 4).toString('latin1')).toBe('PNG');
  return [png.readUInt32BE(16), png.readUInt32BE(20)];
}

/** Size of the canvases of a view, in CSS pixels. */
async function viewSize(page: Page, viewId: WssTestId): Promise<{ w: number; h: number }> {
  return page
    .getByTestId(viewId)
    .locator('canvas')
    .last()
    .evaluate((canvas) => ({ w: canvas.clientWidth, h: canvas.clientHeight }));
}

function mapPictureSize({ w, h }: { w: number; h: number }): [number, number] {
  return [2 * w, 2 * h + Math.round(2 * 91 * Math.min(1, w / 480))];
}

/** Compares two PNG files pixel by pixel in the page: size, and number of differing pixels. */
async function countDifferences(page: Page, a: Buffer, b: Buffer, rows: number): Promise<number> {
  return page.evaluate(
    async ([first, second, height]) => {
      const read = async (base64: string): Promise<Uint8ClampedArray> => {
        const response = await fetch(`data:image/png;base64,${base64}`);
        const image = await createImageBitmap(await response.blob());
        const canvas = new OffscreenCanvas(image.width, height);
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(image, 0, 0);
        return ctx.getImageData(0, 0, image.width, height).data;
      };
      const [p, q] = [await read(first), await read(second)];
      if (p.length !== q.length) return Number.POSITIVE_INFINITY;
      let count = 0;
      for (let i = 0; i < p.length; i += 4) {
        if (p[i] !== q[i] || p[i + 1] !== q[i + 1] || p[i + 2] !== q[i + 2]) count++;
      }
      return count;
    },
    [a.toString('base64'), b.toString('base64'), rows] as const,
  );
}

for (const deviceScaleFactor of [1, 2]) {
  test.describe(`at a device pixel ratio of ${deviceScaleFactor}`, () => {
    test.use({ deviceScaleFactor });

    test('AC4: saves the views at twice their size on the screen', async ({ page }) => {
      const wss = await openClub(page);
      for (const [viewId, view] of [
        [viewportPlan, 'plan'],
        [viewportSection, 'section'],
      ] as const) {
        const { fileName, png } = await wss.savePicture(viewId);
        expect(fileName).toBe(`${CLUB_FILE}-${view}-broadband-pink-a-weighted.png`);
        expect(pngSize(png)).toEqual(mapPictureSize(await viewSize(page, viewId)));
      }
      const { w, h } = await viewSize(page, chartDrawer);
      expect(w).toBeGreaterThan(900);
      const chart = await wss.savePicture(chartDrawer);
      expect(chart.fileName).toBe(`${CLUB_FILE}-magnitude.png`);
      expect(pngSize(chart.png)).toEqual([2 * w, 2 * h + 156]);
      await expect(toast(page)).toContainText(`Exported "${chart.fileName}"`);
    });
  });
}

test.describe('at a device pixel ratio of 2', () => {
  test.use({ deviceScaleFactor: 2 });

  test('AC5: draws the map of the WebGL canvas', async ({ page }) => {
    const wss = await openClub(page);
    // The picture has no selection: the names would have other places
    await wss.selectEnvironment();
    await wss.setIsolineStep(0);
    await wss.waitForUiSettled();
    for (const viewId of [viewportPlan, viewportSection]) {
      const { png } = await wss.savePicture(viewId);
      const result = await page.getByTestId(viewId).evaluate(async (element, base64) => {
        const root = element.shadowRoot!;
        const glCanvas = root.querySelector<HTMLCanvasElement>('canvas.gl-canvas')!;
        const overlay = root.querySelector<HTMLCanvasElement>('canvas.cad-canvas')!;
        const { width, height } = glCanvas;
        const gl = glCanvas.getContext('webgl2')!;
        const app = new Uint8Array(width * height * 4);
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, app);
        const covered = overlay.getContext('2d')!.getImageData(0, 0, width, height).data;

        const image = await createImageBitmap(
          await (await fetch(`data:image/png;base64,${base64}`)).blob(),
        );
        const canvas = new OffscreenCanvas(width, height);
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(image, 0, 0);
        const picture = ctx.getImageData(0, 0, width, height).data;

        let compared = 0;
        let equal = 0;
        const colours = new Set<number>();
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const at = (y * width + x) * 4;
            if (covered[at + 3] !== 0) continue;
            // WebGL gives the bottom row first
            const from = ((height - 1 - y) * width + x) * 4;
            compared++;
            colours.add(app[from] * 65536 + app[from + 1] * 256 + app[from + 2]);
            if ([0, 1, 2].every((c) => Math.abs(app[from + c] - picture[at + c]) <= 2)) equal++;
          }
        }
        return { compared, total: width * height, share: equal / compared, colours: colours.size };
      }, png.toString('base64'));
      expect(result.compared).toBeGreaterThan(result.total / 2);
      expect(result.colours).toBeGreaterThan(200);
      expect(result.share).toBeGreaterThanOrEqual(0.99);
    }
  });
});

test('AC6: thirty exports ask for no WebGL context and leave the views alone', async ({ page }) => {
  await openClub(page);
  const result = await page.evaluate(
    async ([planId, sectionId]) => {
      /* eslint-disable @typescript-eslint/no-explicit-any -- private parts of the running app */
      const app = document.querySelector('web-speaker-sim-app') as any;
      const panels = [planId, sectionId].map((id) =>
        app.shadowRoot.querySelector(`[data-testid="${id}"]`),
      );
      const read = (): string[] =>
        panels.map((panel) => {
          // Drawn again first: the browser may erase a WebGL canvas once it is on the screen
          panel.paintNow();
          const canvas: HTMLCanvasElement = panel.shadowRoot.querySelector('canvas.gl-canvas');
          const lost = canvas.getContext('webgl2')?.isContextLost();
          return `${lost} ${canvas.width}x${canvas.height} ${canvas.toDataURL()}`;
        });
      const before = read();

      const asked: string[] = [];
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: any, kind: string, ...rest: any[]) {
        asked.push(kind);
        return (original as any).call(this, kind, ...rest);
      } as any;
      const chart = app.shadowRoot.querySelector('wss-chart-panel');
      const sizes = new Set<string>();
      try {
        for (let i = 0; i < 30; i++) {
          const { canvas } = [...panels, chart][i % 3].preparePicture()(app.simController.snapshot);
          sizes.add(`${canvas.width}x${canvas.height}`);
          await new Promise(requestAnimationFrame);
        }
      } finally {
        HTMLCanvasElement.prototype.getContext = original;
      }
      const after = read();
      return {
        kinds: [...new Set(asked)],
        sizes: sizes.size,
        same: before.map((text, i) => text === after[i]),
        starts: after.map((text) => text.split(' ')[0]),
      };
      /* eslint-enable @typescript-eslint/no-explicit-any */
    },
    [viewportPlan, viewportSection] as const,
  );
  expect(result.kinds).toEqual(['2d']);
  expect(result.sizes).toBeGreaterThanOrEqual(2);
  expect(result.starts).toEqual(['false', 'false']);
  expect(result.same).toEqual([true, true]);
});

test('AC7: leaves out what only helps editing, and waits for the fine map', async ({ page }) => {
  const wss = await openClub(page);
  // The strip holds the time, which can change in between: only the view is compared
  const planRows = 2 * (await viewSize(page, viewportPlan)).h;
  const chartRows = 2 * (await viewSize(page, chartDrawer)).h;
  const plan = await wss.savePicture(viewportPlan);
  const chart = await wss.savePicture(chartDrawer);

  await wss.selectPointSource('ps-main-l');
  expect(
    await countDifferences(page, plan.png, (await wss.savePicture(viewportPlan)).png, planRows),
  ).toBe(0);
  await wss.selectFirstDspGroup();
  expect(
    await countDifferences(page, chart.png, (await wss.savePicture(chartDrawer)).png, chartRows),
  ).toBe(0);

  const drag = await page.evaluate(async (planId) => {
    /* eslint-disable @typescript-eslint/no-explicit-any -- private parts of the running app */
    const app = document.querySelector('web-speaker-sim-app') as any;
    const button = app.shadowRoot
      .querySelector(`[data-testid="${planId}"]`)
      .shadowRoot.querySelector('wss-picture-button');
    const { preparePicture } = button;
    const [source] = app.store.scene.pointSources;
    const cols: number[] = [];
    const drawnX: number[] = [];
    button.preparePicture = () => {
      const draw = preparePicture();
      return (snapshot: any) => {
        cols.push(snapshot.planGrid.cols);
        drawnX.push(app.store.scene.pointSources[0].position.x);
        return draw(snapshot);
      };
    };
    const fineCols = app.simController.snapshot.planGrid.cols;
    const move = (dx: number): void =>
      app.store.updatePointSource(
        source.id,
        { position: { ...source.position, x: source.position.x + dx } },
        'test-drag',
      );
    move(0.5);
    const done = button.makePicture();
    for (let i = 0; i < 6; i++) {
      await new Promise((resolve) => setTimeout(resolve, 40));
      move(0.6 + i / 10);
    }
    await done;
    button.preparePicture = preparePicture;
    return { cols, fineCols, drawnX, lastX: app.store.scene.pointSources[0].position.x };
    /* eslint-enable @typescript-eslint/no-explicit-any */
  }, viewportPlan);
  expect(drag.cols).toEqual([drag.fineCols]);
  expect(drag.drawnX).toEqual([drag.lastX]);
});

test('AC8: copies a picture that the clipboard gives back', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const wss = await openClub(page);
  await wss.copyPicture(viewportPlan);
  await expect(toast(page)).toContainText('Picture copied.');
  const size = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const image = await createImageBitmap(await item.getType('image/png'));
    return [image.width, image.height];
  });
  expect(size).toEqual(mapPictureSize(await viewSize(page, viewportPlan)));
});

test('AC8: says when the browser refuses the copy, and downloads nothing', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.clipboard.write = () => Promise.reject(new DOMException('No', 'NotAllowedError'));
  });
  let downloads = 0;
  page.on('download', () => downloads++);
  const wss = await openClub(page);
  await wss.copyPicture(chartDrawer);
  await expect(toast(page)).toContainText('Clipboard access refused. Use "Save as PNG".');
  await page.waitForTimeout(300);
  expect(downloads).toBe(0);
});

test('AC8: offers no copy when the browser has none', async ({ page }) => {
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, 'ClipboardItem');
  });
  await openClub(page);
  const plan = page.getByTestId(viewportPlan);
  await plan.getByTestId(WSS_TEST_IDS.pictureBtn).click();
  const copy = plan.getByTestId(WSS_TEST_IDS.pictureCopyBtn);
  await expect(copy).toBeDisabled();
  await expect(copy).toHaveAttribute('title', /cannot copy pictures.*Save as PNG/);
  await expect(plan.getByTestId(WSS_TEST_IDS.pictureSaveBtn)).toBeEnabled();
});

test('AC9: every chart tab gives a picture of its own', async ({ page }) => {
  const wss = await openClub(page);
  const seen = new Set<string>();
  for (const tab of TABS) {
    await wss.selectChartTab(tab);
    const { fileName, png } = await wss.savePicture(chartDrawer);
    const suffix = tab === 'histogram' ? 'histogram-broadband-pink-a-weighted' : tab;
    expect(fileName).toBe(`${CLUB_FILE}-${suffix}.png`);
    const drawn = await page.evaluate(async (base64) => {
      const response = await fetch(`data:image/png;base64,${base64}`);
      const image = await createImageBitmap(await response.blob());
      const canvas = new OffscreenCanvas(image.width, image.height);
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      const { data } = ctx.getImageData(0, 0, image.width, image.height);
      let opaque = 0;
      let bright = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] === 255) opaque++;
        // Traces, stems and bars are saturated; the grid and the texts are gray
        if (
          Math.max(data[i], data[i + 1], data[i + 2]) -
            Math.min(data[i], data[i + 1], data[i + 2]) >
          90
        )
          bright++;
      }
      return { opaque: opaque / (data.length / 4), bright };
    }, png.toString('base64'));
    expect(drawn.opaque, tab).toBe(1);
    expect(drawn.bright, tab).toBeGreaterThan(1000);
    seen.add(png.toString('base64'));
  }
  expect(seen.size).toBe(TABS.length);
});

for (const font of [null, 'DejaVu Sans']) {
  for (const width of [1024, 1280]) {
    test(`AC10: the headers stay one line high at ${width} px, ${font ?? 'usual font'}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      const wss = await openClub(page);
      if (font) {
        await page.addStyleTag({
          content: `:root { --sbus-font-sans: '${font}'; --sbus-font-mono: '${font} Mono'; }`,
        });
      }
      await wss.waitForUiSettled();
      for (const viewId of [viewportPlan, viewportSection]) {
        const view = page.getByTestId(viewId);
        const header = view.locator('.vp-header');
        const button = view.getByTestId(WSS_TEST_IDS.pictureBtn);
        const heightOf = async (): Promise<number> => (await header.boundingBox())!.height;
        const expectButtonInside = async (): Promise<void> => {
          const [outer, inner] = [(await view.boundingBox())!, (await button.boundingBox())!];
          expect(inner.width).toBeLessThanOrEqual(26);
          expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width);
        };
        await page.mouse.move(2, 2);
        const alone = await heightOf();
        await expectButtonInside();
        await view.locator('.canvas-stage').hover();
        await expect(view.locator('.cursor-readout')).toContainText('dB');
        expect(await heightOf()).toBe(alone);
        // The title makes room for the reading, which stays whole
        const missingPx = await view.locator('.cursor-readout').evaluate((readout) => {
          const text = document.createRange();
          text.selectNodeContents(readout);
          return text.getBoundingClientRect().width - readout.getBoundingClientRect().width;
        });
        expect(missingPx).toBeLessThan(0.01);
        // The height of a text button, 4 px above and below, and the border
        const ruler = (await view.getByRole('button', { name: 'Ruler' }).boundingBox())!;
        expect(alone).toBeLessThanOrEqual(ruler.height + 9.5);
        await expectButtonInside();
      }
      const chart = page.getByTestId(chartDrawer);
      const outer = (await chart.boundingBox())!;
      const inner = (await chart.getByTestId(WSS_TEST_IDS.pictureBtn).boundingBox())!;
      expect(inner.width).toBeLessThanOrEqual(26);
      expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width);
    });
  }
}

test('AC11: draws and encodes a view of 1500 × 900 in less than a second', async ({ page }) => {
  await openClub(page);
  const times = await page.evaluate(async () => {
    const { renderViewPicture, encodePicture } = (await import(
      '/src/export/view-picture.ts' as string
    )) as typeof import('../../src/export/view-picture.js');
    const { fitCameraToWorldBox } = (await import(
      '/src/viewport/viewport-coords.ts' as string
    )) as typeof import('../../src/viewport/viewport-coords.js');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- private parts of the running app
    const { store, simController } = document.querySelector('web-speaker-sim-app') as any;
    const { xMin, xMax, yMin, yMax } = store.scene.planBounds;
    const results: { ms: number; width: number; height: number; bytes: number }[] = [];
    for (let i = 0; i < 3; i++) {
      const start = performance.now();
      const canvas = renderViewPicture({
        mode: 'plan',
        scene: store.scene,
        snapshot: simController.snapshot,
        colormap: store.colormap,
        now: new Date(),
        speakerMap: store.getSpeakerMap(),
        camera: fitCameraToWorldBox(xMin, xMax, yMin, yMax, 1500, 900),
        cssWidth: 1500,
        cssHeight: 900,
      });
      const { size } = await encodePicture(canvas);
      const { width, height } = canvas;
      results.push({ ms: performance.now() - start, width, height, bytes: size });
    }
    return results;
  });
  for (const { width, height, bytes } of times) {
    expect([width, height]).toEqual([3000, 1982]);
    expect(bytes).toBeGreaterThan(50_000);
  }
  // The best of three: the machine of the tests does other work at the same time
  expect(Math.min(...times.map(({ ms }) => ms))).toBeLessThan(1000);
});

test('Escape closes the menu, and a choice gives the focus back to the button', async ({
  page,
}) => {
  await openClub(page);
  const button = page.getByTestId(viewportPlan).getByTestId('btn-picture');
  const save = page.getByTestId(viewportPlan).getByTestId('btn-picture-save');
  await button.click();
  await expect(save).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(save).toBeHidden();
  await expect(button).toHaveAttribute('aria-expanded', 'false');

  await button.click();
  const download = page.waitForEvent('download');
  await save.press('Enter');
  await download;
  await expect(button).toBeFocused();
});

test('saves the tab of the click and says so, even when the charts close meanwhile', async ({
  page,
}) => {
  await openClub(page);
  const charts = page.getByTestId('chart-drawer');
  await charts.getByTestId('btn-picture').click();
  const download = page.waitForEvent('download');
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- private parts of the running app
    const { store } = document.querySelector('web-speaker-sim-app') as any;
    const [source] = store.scene.pointSources;
    store.updatePointSource(source.id, { position: { ...source.position, x: 2 } }, 'test-move');
  });
  await charts.getByTestId('btn-picture-save').click();
  await page.getByTestId('btn-toggle-charts').click();
  expect((await download).suggestedFilename()).toMatch(/-magnitude\.png$/);
  await expect(toast(page)).toContainText('Exported');
});
