// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Browser tests of `docs/parity/features/F08-relative-map.md`: AC3, AC4 and AC7. */

import type { Page } from '@playwright/test';
import { expect, test } from 'stagebus/doc-tools/e2e-coverage-fixture';
import { WSS_TEST_IDS, WssPageDriver } from './wss-page-driver.ts';

const { viewportPlan, heatmapPopoverBtn, colormapRangeSelect } = WSS_TEST_IDS;

async function openClub(page: Page): Promise<WssPageDriver> {
  const wss = new WssPageDriver(page);
  await wss.goto('/?preset=club-cardioid-pa');
  return wss;
}

async function highlightOutside(page: Page, value: string): Promise<void> {
  const select = page.getByTestId('relative-tolerance-select');
  if (!(await select.isVisible())) await page.getByTestId(heatmapPopoverBtn).click();
  await select.selectOption(value);
}

/** The pixels of the WebGL map of the plan, drawn again first. */
function readMap(page: Page): Promise<string> {
  return page.getByTestId(viewportPlan).evaluate((panel) => {
    /* eslint-disable-next-line @typescript-eslint/no-explicit-any -- private part of the app */
    (panel as any).paintNow();
    return panel.shadowRoot!.querySelector<HTMLCanvasElement>('canvas.gl-canvas')!.toDataURL();
  });
}

/** The shares within, above and below 3 dB, counted from the cells of the map. */
function countCells(page: Page): Promise<{ average: string; shares: number[] }> {
  return page.evaluate(() => {
    /* eslint-disable-next-line @typescript-eslint/no-explicit-any -- private part of the app */
    const app = document.querySelector('web-speaker-sim-app') as any;
    const { splDb, surfaceMask, stats } = app.simController.snapshot.planGrid;
    const average = stats.meanAudienceSplDb;
    let within = 0;
    let louder = 0;
    let quieter = 0;
    for (let i = 0; i < splDb.length; i++) {
      if (surfaceMask[i] !== 1 || splDb[i] <= -110) continue;
      if (splDb[i] - average > 3) louder++;
      else if (splDb[i] - average < -3) quieter++;
      else within++;
    }
    const count = within + louder + quieter;
    return {
      average: average.toFixed(1),
      shares: [within, louder, quieter].map((n) => (100 * n) / count),
    };
  });
}

test('AC3: the menu gives the shares of the map, and Off brings the colours back', async ({
  page,
}) => {
  const wss = await openClub(page);
  const usual = await readMap(page);
  await highlightOutside(page, '3');
  const reading = page.getByTestId('relative-reading');
  await expect(reading).toContainText('Within ±3 dB');
  await expect(reading).toContainText('Also look at 4 kHz, 1/3 octave');
  const text = (await reading.textContent())!;
  const shown = [...text.matchAll(/(\d+)\s%/g)].map((match) => Number(match[1]));
  const { average, shares } = await countCells(page);
  expect(text).toContain(`Average ${average} dBA`);
  expect(shown.reduce((a, b) => a + b, 0)).toBe(100);
  shares.forEach((share, i) => expect(Math.abs(shown[i] - share)).toBeLessThan(1));

  await expect(page.getByTestId(colormapRangeSelect)).toBeDisabled();
  await expect(page.getByTestId(WSS_TEST_IDS.colormapPaletteSelect)).toBeDisabled();
  await expect(page.getByTestId(WSS_TEST_IDS.colormapSteppedBtn)).toBeDisabled();
  await expect(page.getByTestId(heatmapPopoverBtn)).toContainText('±3 rel');
  expect(await readMap(page)).not.toBe(usual);

  await page.reload();
  await wss.waitForSimulationReady();
  await expect(page.getByTestId(heatmapPopoverBtn)).toContainText('±3 rel');
  await page.keyboard.press('g');
  await wss.waitForUiSettled();
  await page.keyboard.press('ControlOrMeta+z');
  await wss.waitForUiSettled();
  await expect(page.getByTestId(heatmapPopoverBtn)).toContainText('±3 rel');

  // The inspector of the venue has the same control
  await wss.selectEnvironment();
  await expect(page.locator('#env-cmap-relative')).toHaveValue('3');
  await expect(page.locator('#env-cmap-range')).toBeDisabled();

  await highlightOutside(page, '');
  await expect(page.getByTestId(colormapRangeSelect)).toBeEnabled();
  await expect(reading).toHaveCount(0);
  await wss.waitForUiSettled();
  expect(await readMap(page)).toBe(usual);
});

test('the advice follows the band', async ({ page }) => {
  const wss = await openClub(page);
  await highlightOutside(page, '3');
  await page.getByTestId(heatmapPopoverBtn).click();
  const reading = page.getByTestId('relative-reading');
  const choose = async (band: string): Promise<void> => {
    await page.getByTestId('band-select').selectOption(band);
    await wss.waitForSimulationReady();
  };
  await choose('sub-band');
  await expect(reading).toContainText('Within ±3 dB');
  await expect(reading).not.toContainText('4 kHz');
  await expect(reading).not.toContainText('stripes');
  await choose('hz-4000');
  await expect(reading).toContainText(
    'A tone shows interference stripes: choose 1/3 octave or wider to judge the coverage.',
  );
});

test('without an average the usual colours keep their controls', async ({ page }) => {
  const wss = await openClub(page);
  const button = page.getByTestId(heatmapPopoverBtn);
  const usual = (await button.textContent())!;
  await highlightOutside(page, '3');
  await page.evaluate(() => {
    /* eslint-disable-next-line @typescript-eslint/no-explicit-any -- private part of the app */
    const { store } = document.querySelector('web-speaker-sim-app') as any;
    const surfaces = store.scene.surfaces.map((surface: { role: string }) =>
      surface.role === 'audience' ? { ...surface, enabled: false } : surface,
    );
    store.replaceProject({ ...store.scene, surfaces }, true);
  });
  await wss.waitForSimulationReady();
  await expect(page.getByTestId('relative-reading')).toContainText('nothing to compare with');
  await expect(button).toHaveText(usual);
  for (const id of [
    colormapRangeSelect,
    WSS_TEST_IDS.colormapPaletteSelect,
    WSS_TEST_IDS.colormapSteppedBtn,
  ]) {
    await expect(page.getByTestId(id)).toBeEnabled();
    expect(await page.getByTestId(id).getAttribute('title')).not.toContain('Highlight Outside');
  }
  await wss.selectEnvironment();
  await expect(page.locator('#env-cmap-range')).toBeEnabled();
});

test('the map ignores stepped colours while it is relative', async ({ page }) => {
  const wss = await openClub(page);
  const stepped = page.getByTestId(WSS_TEST_IDS.colormapSteppedBtn);
  await highlightOutside(page, '3');
  await wss.waitForUiSettled();
  const smooth = await readMap(page);
  await highlightOutside(page, '');
  await stepped.click();
  await expect(stepped).toHaveAttribute('aria-pressed', 'true');
  await highlightOutside(page, '3');
  await wss.waitForUiSettled();
  expect(await readMap(page)).toBe(smooth);
});

test.describe('at a device pixel ratio of 2', () => {
  test.use({ deviceScaleFactor: 2 });

  test('AC4: the software map and the WebGL map give the same colours', async ({ page }) => {
    const wss = await openClub(page);
    await wss.setIsolineStep(0);
    await highlightOutside(page, '3');
    await page.getByTestId(heatmapPopoverBtn).click();
    await wss.waitForUiSettled();
    // The saved picture draws the map without a GPU
    const { png } = await wss.savePicture(viewportPlan);
    const places = await page.getByTestId(viewportPlan).evaluate(async (panel, base64) => {
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any -- private part of the app */
      (panel as any).paintNow();
      const root = panel.shadowRoot!;
      const glCanvas = root.querySelector<HTMLCanvasElement>('canvas.gl-canvas')!;
      const overlay = root.querySelector<HTMLCanvasElement>('canvas.cad-canvas')!;
      const { width, height } = glCanvas;
      const gl = glCanvas.getContext('webgl2')!;
      const covered = overlay.getContext('2d')!.getImageData(0, 0, width, height).data;
      const image = await createImageBitmap(
        await (await fetch(`data:image/png;base64,${base64}`)).blob(),
      );
      const ctx = new OffscreenCanvas(width, height).getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      const picture = ctx.getImageData(0, 0, width, height).data;
      const found: { gl: number[]; software: number[] }[] = [];
      for (const [fx, fy] of [
        [0.3, 0.42],
        [0.45, 0.35],
        [0.6, 0.6],
        [0.75, 0.45],
        [0.9, 0.3],
      ]) {
        let x = Math.round(fx * width);
        const y = Math.round(fy * height);
        while (covered[(y * width + x) * 4 + 3] !== 0) x++;
        const app = new Uint8Array(4);
        gl.readPixels(x, height - 1 - y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, app);
        const at = (y * width + x) * 4;
        found.push({ gl: [...app.slice(0, 3)], software: [...picture.slice(at, at + 3)] });
      }
      return found;
    }, png.toString('base64'));
    for (const { gl, software } of places) {
      gl.forEach((value, i) => expect(Math.abs(value - software[i])).toBeLessThanOrEqual(2));
    }
    expect(new Set(places.map(({ gl }) => gl.join())).size).toBeGreaterThan(1);
  });
});

test.describe('at 1280 px', () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test('AC7: the top bar stays on one line', async ({ page }) => {
    await openClub(page);
    const bar = page.locator('wss-topbar header').first();
    const before = (await bar.boundingBox())!.height;
    await highlightOutside(page, '6');
    expect((await bar.boundingBox())!.height).toBe(before);
    const button = (await page.getByTestId(heatmapPopoverBtn).boundingBox())!;
    expect(button.y + button.height).toBeLessThanOrEqual(before);
    const last = await bar.evaluate((el) => ({ scroll: el.scrollWidth, width: el.clientWidth }));
    expect(last.scroll).toBeLessThanOrEqual(last.width);
  });
});

test.describe('at 390 px', () => {
  test.use({ viewport: { width: 390, height: 780 } });

  test('AC7: the menu fits', async ({ page }) => {
    await openClub(page);
    // The top bar overlaps itself at this width, with or without the relative map
    await page
      .locator('#wss-heatmap-popover')
      .evaluate((popover: HTMLElement) => popover.showPopover());
    await highlightOutside(page, '3');
    const menu = page.locator('#wss-heatmap-popover');
    const box = (await menu.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.y + box.height).toBeLessThanOrEqual(780);
    for (const id of ['relative-tolerance-select', 'relative-reading']) {
      const inner = (await page.getByTestId(id).boundingBox())!;
      expect(inner.x + inner.width).toBeLessThanOrEqual(box.x + box.width);
    }
  });
});
