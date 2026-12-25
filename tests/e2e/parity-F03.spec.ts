// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Browser tests of `docs/parity/features/F03-distribution-graph.md`, written from the spec alone.
 * Covers AC7 and AC8, and what "Behaviour" says about the class width and the column of figures.
 * AC1 to AC6 are in `tests/parity/F03-distribution-graph.test.ts`.
 *
 * Expected figures are read in the top bar, or worked out here from the levels of the map that the
 * page holds. They never come from the function that fills the column.
 */

import type { Locator, Page } from '@playwright/test';
import { expect, test } from 'stagebus/doc-tools/e2e-coverage-fixture';
import { WssPageDriver } from './wss-page-driver.ts';

/** The window size for which the spec gives the layout. */
test.use({ viewport: { width: 1280, height: 720 } });

const OTHER_TABS = ['magnitude', 'phase', 'group-delay', 'arrivals'] as const;
const CLASS_WIDTHS_DB = [1, 2, 3, 6] as const;

/** The nine figures of the column, from top to bottom. */
const FIGURE_IDS = [
  'dist-average',
  'dist-std-dev',
  'dist-min',
  'dist-max',
  'dist-within-3',
  'dist-within-6',
  'dist-points',
  'dist-included',
  'dist-outside',
] as const;

const classSelect = (page: Page): Locator => page.getByTestId('chart-hist-class-select');
const figureColumn = (page: Page): Locator => page.getByTestId('chart-hist-figures');
const chartCanvas = (page: Page): Locator =>
  page.locator('wss-chart-panel').locator('canvas.overlay-canvas');

/** Opens the club venue on the distribution tab. */
async function openDistribution(page: Page): Promise<WssPageDriver> {
  const wss = new WssPageDriver(page);
  await wss.goto('/?preset=club-cardioid-pa');
  await wss.selectChartTab('histogram');
  await wss.waitForUiSettled();
  return wss;
}

/** Picks a class width by the number that its option starts with. */
async function chooseClassWidth(page: Page, widthDb: number): Promise<void> {
  const labels = await classSelect(page).locator('option').allTextContents();
  await classSelect(page).selectOption({ index: labels.map(Number.parseFloat).indexOf(widthDb) });
}

async function chosenClassWidth(page: Page): Promise<number> {
  return classSelect(page).evaluate((el) =>
    Number.parseFloat((el as HTMLSelectElement).selectedOptions[0].text),
  );
}

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error('This element is not on screen');
  return { ...box, right: box.x + box.width, bottom: box.y + box.height };
}

async function headerHeight(page: Page): Promise<number> {
  return (await boxOf(page.locator('wss-chart-panel').locator('.chart-header'))).height;
}

/** Right end, in page pixels, of what is painted in the chart: axes, bars, cursor label. */
async function paintedRightEnd(page: Page): Promise<number> {
  return chartCanvas(page).evaluate((el) => {
    const canvas = el as HTMLCanvasElement;
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    let columns = 0;
    for (let i = 0; i < data.length / 4; i++) {
      if (data[4 * i + 3] > 0) columns = Math.max(columns, (i % canvas.width) + 1);
    }
    const rect = canvas.getBoundingClientRect();
    return rect.left + (columns / canvas.width) * rect.width;
  });
}

/** Number of pixels in a vivid colour. Bars and average line are vivid, axes and labels are grey. */
async function vividPixels(page: Page): Promise<number> {
  return chartCanvas(page).evaluate((el) => {
    const canvas = el as HTMLCanvasElement;
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      const strongest = Math.max(data[i], data[i + 1], data[i + 2]);
      const weakest = Math.min(data[i], data[i + 1], data[i + 2]);
      if (data[i + 3] > 100 && strongest - weakest > 60) count++;
    }
    return count;
  });
}

async function isGreen(locator: Locator): Promise<boolean> {
  const [r, g, b] = await locator.evaluate((el) => {
    const ctx = document.createElement('canvas').getContext('2d')!;
    ctx.fillStyle = getComputedStyle(el).color;
    ctx.fillRect(0, 0, 1, 1);
    return Array.from(ctx.getImageData(0, 0, 1, 1).data);
  });
  return g > r + 40 && g > b + 20;
}

/** The figures of the map on screen, worked out from its levels, for classes of 2 dB. */
async function figuresOfTheMap(page: Page) {
  const levels = await page.evaluate(() => {
    const app = document.querySelector('web-speaker-sim-app') as unknown as {
      snapshot: { planGrid: { splDb: Float32Array; surfaceMask: Uint8Array } };
    };
    const { splDb, surfaceMask } = app.snapshot.planGrid;
    return Array.from(splDb).filter((level, i) => surfaceMask[i] === 1 && level > -110);
  });
  const n = levels.length;
  const average = levels.reduce((sum, level) => sum + level, 0) / n;
  const share = (keep: (deviation: number) => boolean): number =>
    (100 * levels.filter((level) => keep(level - average)).length) / n;
  const min = levels.reduce((low, level) => Math.min(low, level));
  const max = levels.reduce((high, level) => Math.max(high, level));
  /** Distance from the average to the end of the graph: 12 to 24 dB, up to a whole class. */
  const reach = (farthest: number): number =>
    2 * Math.ceil(Math.min(24, Math.max(12, farthest)) / 2 - 0.5) + 1;
  const above = share((d) => d > reach(max - average));
  const below = share((d) => d < -reach(average - min));
  return {
    average,
    stdDev: Math.sqrt(levels.reduce((sum, level) => sum + (level - average) ** 2, 0) / n),
    min,
    max,
    within3: share((d) => Math.abs(d) <= 3),
    within6: share((d) => Math.abs(d) <= 6),
    points: n,
    included: 100 - above - below,
    above,
    below,
  };
}

/** Clicks the on/off button of a row of the scene tree. */
async function toggleRow(row: Locator): Promise<void> {
  await row.locator('button.sbus-tree-toggle-btn').click();
}

async function muteEverySource(wss: WssPageDriver): Promise<void> {
  await toggleRow(wss.treeRow('ps', 'ps-main-l'));
  await toggleRow(wss.treeRow('ps', 'ps-fill-l'));
  await toggleRow(wss.treeRow('sa', 'sa-center-cardioid'));
}

/** The sentence stands in the column, there is no figure and nothing is drawn but the axes. */
async function expectEmptyGraph(page: Page, sentence: string): Promise<void> {
  await expect(figureColumn(page)).toContainText(sentence);
  await expect.poll(() => vividPixels(page)).toBe(0);
  for (const id of FIGURE_IDS) {
    const texts = await page.getByTestId(id).allTextContents();
    expect(texts.join(' '), id).not.toMatch(/\d/);
  }
}

test.describe('F03 distribution graph', () => {
  test('AC7: "Class" stands beside the tabs, on this tab only: 1, 2, 3 or 6 dB, 2 dB at start', async ({
    page,
  }) => {
    const wss = await openDistribution(page);
    const select = classSelect(page);
    await expect(select).toBeVisible();
    await expect(select).toHaveAccessibleName(/class/i);
    const labels = await select.locator('option').allTextContents();
    expect(labels.map(Number.parseFloat)).toEqual([...CLASS_WIDTHS_DB]);
    for (const label of labels) expect(label).toContain('dB');
    expect(await chosenClassWidth(page)).toBe(2);

    const lastTab = await boxOf(page.locator('wss-chart-panel').getByRole('tab').last());
    const place = await boxOf(select);
    expect(place.x).toBeGreaterThanOrEqual(lastTab.right);
    expect(Math.abs((place.y + place.bottom - lastTab.y - lastTab.bottom) / 2)).toBeLessThan(3);

    for (const tab of OTHER_TABS) {
      await wss.selectChartTab(tab);
      await expect(select, tab).toHaveCount(0);
      await expect(figureColumn(page), tab).toHaveCount(0);
    }
  });

  test('AC7: the header keeps its height on every tab and for every class width', async ({
    page,
  }) => {
    const wss = await openDistribution(page);
    await expect(classSelect(page)).toBeVisible();
    const heights: Record<string, number> = {};
    for (const widthDb of CLASS_WIDTHS_DB) {
      await chooseClassWidth(page, widthDb);
      await wss.waitForUiSettled();
      heights[`${widthDb} dB`] = await headerHeight(page);
    }
    for (const tab of OTHER_TABS) {
      await wss.selectChartTab(tab);
      await wss.waitForUiSettled();
      heights[tab] = await headerHeight(page);
    }
    // 30 px, 8 px of padding and 1 px of border, as before this feature.
    for (const [where, height] of Object.entries(heights)) expect(height, where).toBe(39);
  });

  test('AC7: the column shows its nine lines without scrolling, beside the graph', async ({
    page,
  }) => {
    const wss = await openDistribution(page);
    const column = figureColumn(page);
    await expect(column).toBeVisible();
    const place = await boxOf(column);
    const panel = await boxOf(page.locator('wss-chart-panel'));
    expect(Math.abs(place.width - 176)).toBeLessThanOrEqual(1);
    // On the right side; the panel has a border of 1 px.
    expect(Math.abs(panel.right - place.right)).toBeLessThanOrEqual(2);
    expect(place.bottom).toBeLessThanOrEqual(panel.bottom);

    expect(await column.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
    expect(await column.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    let middleOfPrevious = place.y;
    for (const id of FIGURE_IDS) {
      const figure = page.getByTestId(id);
      await expect(figure, id).toHaveText(/\d/);
      // Counts what the column or the panel would cut off, not the window alone.
      await expect(figure, id).toBeInViewport({ ratio: 0.95 });
      const box = await boxOf(figure);
      expect(box.x, id).toBeGreaterThanOrEqual(place.x);
      expect(box.right, id).toBeLessThanOrEqual(place.right);
      expect((box.y + box.bottom) / 2, `${id} below the line before`).toBeGreaterThan(
        middleOfPrevious + 5,
      );
      middleOfPrevious = (box.y + box.bottom) / 2;
    }

    // The graph ends just before the column, for every class width, cursor label included.
    for (const widthDb of CLASS_WIDTHS_DB) {
      await chooseClassWidth(page, widthDb);
      await wss.waitForUiSettled();
      const graphEnd = await paintedRightEnd(page);
      expect(graphEnd, `${widthDb} dB`).toBeLessThanOrEqual(place.x + 0.5);
      expect(graphEnd, `${widthDb} dB`).toBeGreaterThan(place.x - 40);
      await page.mouse.move(graphEnd - 25, (place.y + place.bottom) / 2);
      await wss.waitForUiSettled();
      expect(await paintedRightEnd(page), 'with the cursor').toBeLessThanOrEqual(place.x + 0.5);
    }
  });

  test('AC7: average and share within 3 dB agree with the top bar, band after band', async ({
    page,
  }) => {
    const wss = await openDistribution(page);
    await expect(page.getByTestId('dist-average')).toBeVisible();
    const seen = new Set<string>();
    for (const band of ['pink-A', 'hz-63', 'hz-1000'] as const) {
      await wss.selectBand(band);
      await wss.waitForUiSettled();
      const topBar = (await page.getByTestId('coverage-metrics').textContent()) ?? '';
      const [, mean, within3] = /Mean\s+(-?\d+\.\d) dB\s+±3dB\s+(\d+)%/.exec(topBar) ?? [];
      expect(mean, `top bar: ${topBar}`).toBeDefined();
      await expect(page.getByTestId('dist-average'), band).toContainText(mean);
      const share = Number.parseFloat(await page.getByTestId('dist-within-3').innerText());
      // The top bar rounds to 1 %, the column to 0.1 %.
      expect(Math.abs(share - Number(within3)), band).toBeLessThanOrEqual(0.551);
      seen.add(mean);
    }
    expect(seen.size).toBe(3);
  });

  test('Behaviour: every line shows its own figure, with one decimal', async ({ page }) => {
    const wss = await openDistribution(page);
    await expect(figureColumn(page)).toBeVisible();
    // At 250 Hz some points of the club lie beyond the graph: the last line is not a row of zeros.
    await wss.selectBand('hz-250');
    await wss.waitForUiSettled();
    const map = await figuresOfTheMap(page);
    expect(map.above + map.below).toBeGreaterThan(0.1);

    const levels = { 'dist-average': map.average, 'dist-std-dev': map.stdDev } as const;
    const limits = { 'dist-min': map.min, 'dist-max': map.max } as const;
    const shares = {
      'dist-within-3': map.within3,
      'dist-within-6': map.within6,
      'dist-included': map.included,
    } as const;
    for (const [id, value] of Object.entries({ ...levels, ...limits })) {
      await expect(page.getByTestId(id), id).toHaveText(
        new RegExp(`^\\s*${value.toFixed(1)}(\\s*dB)?\\s*$`),
      );
    }
    for (const [id, value] of Object.entries(shares)) {
      await expect(page.getByTestId(id), id).toHaveText(
        new RegExp(`^\\s*${value.toFixed(1)}(\\s*%)?\\s*$`),
      );
    }
    // A separator between thousands is allowed.
    const points = await page.getByTestId('dist-points').innerText();
    expect(Number(points.replace(/\D/g, ''))).toBe(map.points);
    // "The shares above and below the graph", in this order.
    const outside = await page.getByTestId('dist-outside').innerText();
    expect(outside.match(/\d+\.\d/g)).toEqual([map.above.toFixed(1), map.below.toFixed(1)]);

    await expect(figureColumn(page)).toContainText(
      /Average.*Std deviation.*Minimum.*Maximum.*Within ±3 dB.*Within ±6 dB.*Points.*In the graph/s,
    );
  });

  test('Behaviour: "Within ±3 dB" is green from 75 %, "Within ±6 dB" from 90 %', async ({
    page,
  }) => {
    const wss = await openDistribution(page);
    await expect(figureColumn(page)).toBeVisible();
    const seen: string[] = [];
    // Shares in the club: 82 and 100 %, then 57 and 92 %, then 44 and 79 %.
    for (const band of ['pink-A', 'pink-C', 'hz-1000'] as const) {
      await wss.selectBand(band);
      await wss.waitForUiSettled();
      const { within3, within6 } = await figuresOfTheMap(page);
      const green3 = await isGreen(page.getByTestId('dist-within-3'));
      const green6 = await isGreen(page.getByTestId('dist-within-6'));
      expect(green3, `${band}: ${within3} % within 3 dB`).toBe(within3 >= 75);
      expect(green6, `${band}: ${within6} % within 6 dB`).toBe(within6 >= 90);
      seen.push(`${green3} ${green6}`);
    }
    expect(seen).toEqual(['true true', 'false true', 'false false']);
  });

  test('Behaviour: the class width changes the graph, lasts while the page is open, is no edit', async ({
    page,
  }) => {
    const wss = await openDistribution(page);
    await expect(classSelect(page)).toBeVisible();
    await expect(page.getByTestId('btn-undo')).toHaveAttribute('aria-disabled', 'true');
    const pictures = new Set<string>();
    for (const widthDb of CLASS_WIDTHS_DB) {
      await chooseClassWidth(page, widthDb);
      await wss.waitForUiSettled();
      pictures.add(await chartCanvas(page).evaluate((el) => (el as HTMLCanvasElement).toDataURL()));
    }
    expect(pictures.size).toBe(4);

    await wss.selectChartTab('magnitude');
    await wss.selectChartTab('histogram');
    expect(await chosenClassWidth(page)).toBe(6);
    await expect(page.getByTestId('btn-undo')).toHaveAttribute('aria-disabled', 'true');

    await page.reload();
    await wss.waitForSimulationReady();
    await wss.selectChartTab('histogram');
    expect(await chosenClassWidth(page)).toBe(2);
  });

  test('AC8: without an audience zone the column says so, and no bar is drawn', async ({
    page,
  }) => {
    const wss = await openDistribution(page);
    await expect(figureColumn(page)).toBeVisible();
    // The probe does see the bars when there are some.
    expect(await vividPixels(page)).toBeGreaterThan(500);

    // The stage zone stays on: it is not an audience.
    await toggleRow(wss.treeRow('surf', 'surf-floor'));
    await wss.waitForUiSettled();
    await expectEmptyGraph(page, 'No audience zone');

    // Without a zone and without sound, the zone is what is missing first.
    await muteEverySource(wss);
    await wss.waitForUiSettled();
    await expectEmptyGraph(page, 'No audience zone');
  });

  test('AC8: with a zone but no sound the column says so, and the graph comes back', async ({
    page,
  }) => {
    const wss = await openDistribution(page);
    await expect(figureColumn(page)).toBeVisible();
    const average = await page.getByTestId('dist-average').innerText();
    expect(await vividPixels(page)).toBeGreaterThan(500);

    await muteEverySource(wss);
    await wss.waitForUiSettled();
    await expectEmptyGraph(page, 'No sound in the audience');

    await muteEverySource(wss);
    await wss.waitForUiSettled();
    await expect(page.getByTestId('dist-average')).toHaveText(average);
    await expect(figureColumn(page)).not.toContainText('No sound');
    await expect.poll(() => vividPixels(page)).toBeGreaterThan(500);
  });

  // The next three were added after the review of the feature.
  test('Behaviour: a zone without a point of the map is not called missing', async ({ page }) => {
    const wss = await openDistribution(page);
    await expect(page.getByTestId('dist-average')).toBeVisible();
    await page.evaluate(() => {
      const app = document.querySelector('web-speaker-sim-app') as unknown as {
        store: { updateSurface(id: string, patch: { xStart: number; xEnd: number }): void };
      };
      // The venue ends at 20 m
      app.store.updateSurface('surf-floor', { xStart: 21, xEnd: 24 });
    });
    await wss.waitForUiSettled();
    await expectEmptyGraph(page, 'No point of the map in the audience zone');
  });

  test('Behaviour: one point outside the graph is not rounded away', async ({ page }) => {
    const wss = await openDistribution(page);
    await wss.goto('/?preset=theater-raked-balcony&band=16000');
    await wss.selectChartTab('histogram');
    await wss.waitForUiSettled();
    const map = await figuresOfTheMap(page);
    expect(map.below).toBeGreaterThan(0);
    expect(map.below).toBeLessThan(0.05);
    await expect(page.getByTestId('dist-included')).toHaveText('>99.9%');
    await expect(page.getByTestId('dist-outside')).toHaveText('above 0.0% · below <0.1%');
  });

  test('Behaviour: the microphones are listed on the other tabs only', async ({ page }) => {
    const wss = await openDistribution(page);
    const legend = page.locator('wss-chart-panel').locator('.legend-item');
    await expect(figureColumn(page)).toBeVisible();
    await expect(legend).toHaveCount(0);
    await wss.selectChartTab('magnitude');
    await expect(legend).toHaveCount(3);
  });
});
