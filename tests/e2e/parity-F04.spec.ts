// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Browser tests of `docs/parity/features/F04-level-distance.md`: AC10 (tab, layout, figures against
 * cursor, empty sentences), AC11 (lines during a drag) and the file of AC12. Levels and texts are
 * tested against known values in `tests/parity/F04-*.test.ts`.
 */

import type { Locator, Page } from '@playwright/test';
import { expect, test } from 'stagebus/doc-tools/e2e-coverage-fixture';
import { WSS_TEST_IDS, WssPageDriver } from './wss-page-driver.ts';

test.use({ viewport: { width: 1280, height: 720 } });

const TABS = ['magnitude', 'phase', 'group-delay', 'arrivals', 'histogram'] as const;
/** Room of the axes around the graph, in CSS pixels. */
const [PLOT_LEFT, PLOT_RIGHT] = [52, 18];

const panel = (page: Page): Locator => page.locator('wss-chart-panel');
const stage = (page: Page): Locator => panel(page).locator('.stage');
const figures = (page: Page): Locator => page.getByTestId(WSS_TEST_IDS.chartLevelFigures);
const emptyText = (page: Page): Locator => page.getByTestId(WSS_TEST_IDS.chartLevelEmpty);
const changeOf = (page: Page, line: string): Locator => page.getByTestId(`level-change-${line}`);

/** What the tests reach through the application, beside the interface. */
interface App extends HTMLElement {
  store: {
    updateSurface(id: string, patch: Record<string, number>): void;
    setSliceYM(y: number): void;
  };
}

async function openTab(page: Page, preset = 'club-cardioid-pa'): Promise<WssPageDriver> {
  // Keeps the texts of the last drawing of the chart: the label of the cursor is painted
  await page.addInitScript(() => {
    const painted: string[] = [];
    Object.assign(window, { painted });
    const { fillText, clearRect } = CanvasRenderingContext2D.prototype;
    const isChart = (ctx: CanvasRenderingContext2D): boolean =>
      (ctx.canvas.getRootNode() as ShadowRoot).host?.localName === 'wss-chart-panel';
    CanvasRenderingContext2D.prototype.clearRect = function (...box) {
      if (isChart(this)) painted.length = 0;
      clearRect.apply(this, box);
    };
    CanvasRenderingContext2D.prototype.fillText = function (text, ...place) {
      if (isChart(this)) painted.push(text);
      fillText.call(this, text, ...place);
    };
  });
  const wss = new WssPageDriver(page);
  await wss.goto(`/?preset=${preset}`);
  await wss.selectChartTab('level-distance');
  await wss.waitForUiSettled();
  return wss;
}

const paintedTexts = (page: Page): Promise<string[]> =>
  page.evaluate(() => [...(window as unknown as { painted: string[] }).painted]);

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error('This element is not on screen');
  return { ...box, right: box.x + box.width, bottom: box.y + box.height };
}

/** False when something else, such as the drawing, covers the middle of the element. */
const isOnTop = (locator: Locator): Promise<boolean> =>
  locator.evaluate((el) => {
    (el as HTMLElement).style.pointerEvents = 'auto';
    const { x, y, width, height } = el.getBoundingClientRect();
    const root = el.getRootNode() as ShadowRoot;
    const top = root.elementFromPoint(x + width / 2, y + height / 2);
    (el as HTMLElement).style.pointerEvents = '';
    return top === el;
  });

/** Center of the graph at a share of its width, 0 at the left end of the axis. */
async function graphPoint(page: Page, share: number): Promise<[number, number]> {
  const { x, y, width, height } = await boxOf(stage(page));
  return [x + PLOT_LEFT + share * (width - PLOT_LEFT - PLOT_RIGHT), y + height / 2];
}

async function toggleRow(row: Locator): Promise<void> {
  await row.locator('button.sbus-tree-toggle-btn').click();
}

async function typeSectionY(page: Page, y: number): Promise<void> {
  await page.getByTestId(WSS_TEST_IDS.treeEnvironment).click();
  const input = page.getByTestId(WSS_TEST_IDS.envSliceY);
  await input.fill(String(y));
  await input.press('Enter');
}

test('AC10: the tab opens in a header of the same height, the column beside the graph', async ({
  page,
}) => {
  const wss = await openTab(page);
  const header = panel(page).locator('.chart-header');
  const { height } = await boxOf(header);
  await expect(panel(page).getByRole('tab').last()).toHaveText('Level / Distance');
  await expect(figures(page)).toBeVisible();
  await expect(panel(page).locator('.legend-item')).toHaveCount(0);
  const [graph, column, whole] = [
    await boxOf(stage(page)),
    await boxOf(figures(page)),
    await boxOf(panel(page)),
  ];
  expect(column.width).toBe(200);
  expect(graph.right).toBeLessThanOrEqual(column.x);
  expect(column.right).toBeLessThanOrEqual(whole.right);
  expect(Math.abs(graph.y - column.y)).toBeLessThan(1);
  await expect(figures(page)).toContainText('Change');
  await expect(figures(page)).toContainText('Main Standing Floor');
  // The level at the front edge and the change, for `All` and three groups
  await expect(figures(page).locator('dd')).toHaveCount(8);

  for (const tab of TABS) {
    await wss.selectChartTab(tab);
    expect((await boxOf(header)).height).toBe(height);
    await expect(figures(page)).toHaveCount(0);
  }
});

test('AC10: the column agrees with the cursor at both edges', async ({ page }) => {
  const wss = await openTab(page);
  // Edges on whole meters: both ends of the axis
  await page.evaluate(() => {
    const app = document.querySelector('web-speaker-sim-app') as unknown as App;
    app.store.updateSurface('surf-floor', { xStart: 2, xEnd: 18 });
  });
  await wss.waitForUiSettled();
  const column = await figures(page)
    .locator('dl > div')
    .evaluateAll((rows) =>
      rows.map((row) => ({
        name: row.querySelector('.name')!.textContent,
        change: row.querySelector('dd:last-child')!.textContent.trim(),
        levels: Array.from(row.getAttribute('title')!.matchAll(/([\d.]+) dB/g), (m) =>
          Number(m[1]),
        ),
      })),
    );
  expect(column).toHaveLength(4);
  for (const [share, header, edge] of [
    [0.0005, 'x = 2.0 m', 0],
    [0.9995, 'x = 18.0 m', 1],
  ] as const) {
    await page.mouse.move(...(await graphPoint(page, share)));
    await expect.poll(() => paintedTexts(page)).toContain(header);
    const texts = await paintedTexts(page);
    const rows = texts.slice(texts.indexOf(header) + 1);
    expect(rows).toHaveLength(column.length);
    rows.forEach((text, i) => {
      const { name, change, levels } = column[i];
      const [, shownName, level, shownChange] = /^(.*): ([\d.]+) dB \((.*)\)$/.exec(text)!;
      expect(shownName).toBe(name);
      // The pointer is up to one centimeter away from the edge, and both are rounded
      expect(Math.abs(Number(level) - levels[edge])).toBeLessThan(0.15);
      const toNumber = (s: string): number => Number.parseFloat(s.replace('−', '-'));
      const expected = edge === 0 ? 0 : toNumber(change);
      expect(Math.abs(toNumber(shownChange) - expected)).toBeLessThan(0.15);
    });
  }
});

test('AC10: the section out of the zones shows the sentence alone, and the graph comes back', async ({
  page,
}) => {
  const wss = await openTab(page);
  const before = await changeOf(page, 'surf-floor-all').innerText();
  expect(before).toMatch(/^[−+]\d+\.\d$/);
  await typeSectionY(page, 6.5);
  await wss.waitForUiSettled();
  await expect(emptyText(page)).toHaveText('The section at Y = 6.5 m cuts no audience zone');
  await expect(figures(page)).toHaveCount(0);
  const [graph, sentence] = [await boxOf(stage(page)), await boxOf(emptyText(page))];
  expect(graph.right).toBeGreaterThan((await boxOf(panel(page))).right - 4);
  expect(sentence.x).toBeGreaterThan(graph.x);
  expect(sentence.right).toBeLessThan(graph.right);
  expect(await isOnTop(emptyText(page))).toBe(true);
  expect(Math.abs((sentence.y + sentence.bottom) / 2 - (graph.y + graph.bottom) / 2)).toBeLessThan(
    2,
  );

  await typeSectionY(page, 0);
  await wss.waitForUiSettled();
  await expect(emptyText(page)).toHaveCount(0);
  await expect(changeOf(page, 'surf-floor-all')).toHaveText(before);

  await toggleRow(wss.treeRow('surf', 'surf-floor'));
  await wss.waitForUiSettled();
  await expect(emptyText(page)).toHaveText('No audience zone');
});

test('AC10: in a window of 600 px, the sentence stays and the column goes', async ({ page }) => {
  const wss = await openTab(page);
  await page.setViewportSize({ width: 600, height: 800 });
  await wss.waitForUiSettled();
  await expect(figures(page)).toBeHidden();
  await page.evaluate(() => {
    (document.querySelector('web-speaker-sim-app') as unknown as App).store.setSliceYM(6.5);
  });
  await wss.waitForUiSettled();
  expect(await isOnTop(emptyText(page))).toBe(true);
  await expect(emptyText(page)).toHaveText('The section at Y = 6.5 m cuts no audience zone');
});

for (const font of [null, 'DejaVu Sans']) {
  for (const width of [1280, 960, 600]) {
    test(`Behaviour: every tab can be reached at ${width} px, ${font ?? 'usual font'}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 720 });
      const wss = await openTab(page);
      if (font) {
        await page.addStyleTag({
          content: `:root { --sbus-font-sans: '${font}'; --sbus-font-mono: '${font} Mono'; }`,
        });
      }
      await wss.selectChartTab('magnitude');
      const header = panel(page).locator('.chart-header');
      const { height } = await boxOf(header);
      const tab = panel(page).getByRole('tab', { name: 'Level / Distance' });
      const picture = panel(page).getByTestId(WSS_TEST_IDS.pictureBtn);
      if (width >= 960 && !font) {
        // Without scrolling
        expect((await boxOf(tab)).right).toBeLessThanOrEqual((await boxOf(picture)).x);
      }
      // With a mouse alone, from one tab to the next: the header has no scroll bar
      for (const next of await panel(page).getByRole('tab').all()) {
        const { x, y } = await boxOf(next);
        expect(x + 6).toBeLessThan((await boxOf(picture)).x);
        await page.mouse.click(x + 5, y + 8);
        await expect(next).toHaveAttribute('aria-selected', 'true');
      }
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      expect((await boxOf(header)).height).toBe(height);
      // Whole, and not under the picture button, which stays in view
      expect((await boxOf(tab)).right).toBeLessThanOrEqual((await boxOf(picture)).x + 0.5);
      await panel(page).getByRole('tab', { name: 'Magnitude' }).click();
      await expect(tab).toHaveAttribute('aria-selected', 'false');
    });
  }
}

test('Behaviour: under a balcony, both areas have their figures', async ({ page }) => {
  await openTab(page, 'theater-raked-balcony');
  await expect(figures(page).locator('.area')).toHaveCount(2);
  await expect(figures(page).locator('.line-style')).toHaveCount(2);
  await expect(changeOf(page, 'surf-orchestra-all')).toHaveText(/^\s*[−+]\d+\.\d\s*$/);
  await expect(changeOf(page, 'surf-balcony-all')).toHaveText(/^\s*[−+]\d+\.\d\s*$/);
  await page.mouse.move(...(await graphPoint(page, 0.8)));
  await expect
    .poll(async () => (await paintedTexts(page)).filter((t) => t.includes(' · All: ')).length)
    .toBe(2);
});

test('Behaviour: a broadband level and a pure tone from 500 Hz have a note', async ({ page }) => {
  const wss = await openTab(page);
  const note = page.getByTestId(WSS_TEST_IDS.chartLevelNote);
  await expect(note).toContainText('Broadband hides missing highs');
  expect((await boxOf(note)).right).toBeLessThanOrEqual((await boxOf(figures(page))).x);
  await wss.selectBand('hz-1000');
  await wss.setAnalysisBandwidth('tone');
  await wss.waitForUiSettled();
  await expect(note).toHaveText('Pure tone: pattern too fine to draw, 1/3 octave reads better');
  expect((await boxOf(note)).right).toBeLessThanOrEqual((await boxOf(figures(page))).x);
  await wss.setAnalysisBandwidth('third');
  await expect(note).toHaveCount(0);
});

test.describe('with a finger', () => {
  test.use({ hasTouch: true });
  test('Behaviour: a tap reads the levels, and they stay', async ({ page }) => {
    await openTab(page);
    await page.touchscreen.tap(...(await graphPoint(page, 0.5)));
    await expect.poll(() => paintedTexts(page)).toContain('x = 10.0 m');
    const rows = (await paintedTexts(page)).filter((text) => / dB \([−+]?\d+\.\d\)$/.test(text));
    expect(rows).toHaveLength(4);
  });
});

test('AC11: during the drag of a loudspeaker, the lines move before the button is released', async ({
  page,
}) => {
  const wss = await openTab(page);
  const all = changeOf(page, 'surf-floor-all');
  const before = await all.innerText();
  const drawnBefore = await drawing(page);
  const [from, to] = await page.getByTestId(WSS_TEST_IDS.viewportPlan).evaluate((el) => {
    const view = el as HTMLElement & {
      store: { scene: { pointSources: { id: string; position: { x: number; y: number } }[] } };
      camera: { centerX: number; centerV: number; pixelsPerMeter: number };
    };
    const rect = view.shadowRoot!.querySelector('.canvas-stage')!.getBoundingClientRect();
    const { x, y } = view.store.scene.pointSources.find((s) => s.id === 'ps-main-l')!.position;
    const { centerX, centerV, pixelsPerMeter } = view.camera;
    const at = (wx: number, wy: number): [number, number] => [
      rect.left + rect.width / 2 + (wx - centerX) * pixelsPerMeter,
      rect.top + rect.height / 2 - (wy - centerV) * pixelsPerMeter,
    ];
    return [at(x, y), at(x + 4, y)];
  });
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 6 });
  await expect(all).not.toHaveText(before);
  expect(await drawing(page)).not.toBe(drawnBefore);
  const moved = await page.evaluate(() => {
    const app = document.querySelector('web-speaker-sim-app') as unknown as {
      store: { scene: { pointSources: { id: string; position: { x: number } }[] } };
    };
    return app.store.scene.pointSources.find((s) => s.id === 'ps-main-l')!.position.x;
  });
  expect(moved).toBeGreaterThan(2);
  await page.mouse.up();
  await wss.waitForUiSettled();
});

const drawing = (page: Page): Promise<string> =>
  panel(page)
    .locator('canvas.overlay-canvas')
    .evaluate((el) => (el as HTMLCanvasElement).toDataURL());

test('AC12: the picture has its file name and lines, also when the graph is empty', async ({
  page,
}) => {
  const wss = await openTab(page);
  /** Pixels in a vivid colour: only the lines of the groups and their dots have one. */
  const countVivid = (png: Buffer): Promise<number> =>
    page.evaluate(async (base64) => {
      const response = await fetch(`data:image/png;base64,${base64}`);
      const image = await createImageBitmap(await response.blob());
      const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      const { data } = ctx.getImageData(0, 0, image.width, image.height);
      let count = 0;
      for (let i = 0; i < data.length; i += 4) {
        const rgb = [data[i], data[i + 1], data[i + 2]];
        if (Math.max(...rgb) - Math.min(...rgb) > 90) count++;
      }
      return count;
    }, png.toString('base64'));
  const full = await wss.savePicture(WSS_TEST_IDS.chartDrawer);
  expect(full.fileName).toMatch(/-level-distance-broadband-pink-a-weighted\.png$/);
  expect(await countVivid(full.png)).toBeGreaterThan(1000);

  await typeSectionY(page, 6.5);
  await wss.waitForUiSettled();
  const empty = await wss.savePicture(WSS_TEST_IDS.chartDrawer);
  expect(empty.fileName).toBe(full.fileName);
  expect(await countVivid(empty.png)).toBe(0);
});
