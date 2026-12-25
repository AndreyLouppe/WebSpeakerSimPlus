// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Browser tests of `docs/parity/features/F06-group-editing.md`: AC7, AC9, AC10 and the main path. */

import type { CDPSession, Locator, Page } from '@playwright/test';
import { expect, test } from 'stagebus/doc-tools/e2e-coverage-fixture';
import type { ProjectStore } from '../../src/model/project-store.js';
import type { ViewportCamera2D } from '../../src/viewport/viewport-coords.js';
import { WSS_TEST_IDS as ID, WssPageDriver } from './wss-page-driver.ts';

const MAIN = 'ps-main-l';
const FILL = 'ps-fill-l';
const SUBS = 'sa-center-cardioid';
const SELECTED = '.sbus-tree-row[data-selected="true"]';

interface AppElement extends Element {
  readonly store: ProjectStore;
}

async function openClub(page: Page): Promise<WssPageDriver> {
  const wss = new WssPageDriver(page);
  await wss.goto('/?preset=club-cardioid-pa');
  return wss;
}

/** What the project holds: `[x, y]` of each source and array, and how many microphones. */
function readScene(page: Page): Promise<{ places: Record<string, number[]>; mics: number }> {
  return page.evaluate(() => {
    const { scene } = (document.querySelector('web-speaker-sim-app') as unknown as AppElement)
      .store;
    const round = (value: number): number => Math.round(value * 1e4) / 1e4;
    const places = [
      ...scene.pointSources.map(({ id, position: p }) => [id, [round(p.x), round(p.y)]]),
      ...scene.subArrays.map(({ id, origin: o }) => [id, [round(o.x), round(o.y)]]),
    ];
    return {
      places: Object.fromEntries(places) as Record<string, number[]>,
      mics: scene.virtualMics.length,
    };
  });
}

/** Where a point of the plan is in the window, and how many pixels make one metre. */
async function onPlan(page: Page, [x, y]: number[]): Promise<{ x: number; y: number; k: number }> {
  const view = page.getByTestId(ID.viewportPlan);
  const camera = await view.evaluate(
    (element) => (element as unknown as { camera: ViewportCamera2D }).camera,
  );
  const box = (await view.locator('.canvas-stage').boundingBox())!;
  const k = camera.pixelsPerMeter;
  return {
    x: box.x + box.width / 2 + (x - camera.centerX) * k,
    y: box.y + box.height / 2 - (y - camera.centerV) * k,
    k,
  };
}

/** Clicks the edge of a row, 2 px inside: around the button, not on it. */
async function ctrlClickEdge(row: Locator): Promise<void> {
  await row.click({ position: { x: 3, y: 2 }, modifiers: ['Control'] });
}

test('selects in the tree, moves, turns and copies in one step each (AC10)', async ({ page }) => {
  const wss = await openClub(page);
  const start = await readScene(page);
  await wss.selectPointSource(MAIN);
  await expect(page.getByTestId(ID.arrangeSection)).not.toHaveAttribute('open');
  await ctrlClickEdge(wss.treeRow('ps', FILL));
  await ctrlClickEdge(wss.treeRow('sa', SUBS));
  await expect(page.locator(SELECTED)).toHaveCount(3);

  const group = page.getByTestId(ID.groupInspector);
  await expect(group).toContainText('3 objects');
  await expect(group).toContainText('Main');
  await expect(page.getByTestId(ID.arrangeSection)).toHaveAttribute('open');

  await page.getByTestId(ID.arrangeStepX).fill('1.25');
  await page.getByTestId(ID.moveXPlusBtn).click();
  const moved = await readScene(page);
  for (const id of [MAIN, FILL, SUBS]) {
    expect(moved.places[id][0], id).toBeCloseTo(start.places[id][0] + 1.25, 3);
  }
  await page.keyboard.press('Control+z');
  expect(await readScene(page)).toEqual(start);

  await page.getByTestId(ID.duplicateBtn).click();
  await expect(group).toContainText('(2)');
  await expect(page.locator(SELECTED)).toHaveCount(3);
  await page.getByTestId(ID.deleteEntityBtn).click();
  expect(await readScene(page)).toEqual(start);
  await expect(page.getByTestId(ID.environmentInspector)).toBeVisible();
});

for (const width of [1280, 960]) {
  test(`shows the section in full at ${width} px (AC10)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 720 });
    const wss = await openClub(page);
    await wss.selectPointSource(MAIN);
    await ctrlClickEdge(wss.treeRow('sa', SUBS));
    await page.getByTestId(ID.arrangeStepX).fill('100');
    await page.getByTestId(ID.arrangeStepX).press('Enter');
    await page.getByTestId(ID.arrangeStepAngle).fill('179.55');
    await page.getByTestId(ID.arrangeStepAngle).press('Enter');
    await expect(page.getByTestId(ID.arrangeStepX)).toHaveValue('100.00');

    const pane = page.getByTestId(ID.inspectorPane);
    expect(await pane.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    for (const id of [ID.arrangeStepX, ID.arrangeStepY, ID.arrangeStepZ, ID.arrangeStepAngle]) {
      const hidden = await page
        .getByTestId(id)
        .evaluate((el) => (el as HTMLInputElement).scrollWidth - el.clientWidth);
      expect(hidden, id).toBeLessThanOrEqual(0);
    }
  });
}

test('keys act on the selection, but not behind a dialog or a menu (AC7)', async ({ page }) => {
  const wss = await openClub(page);
  await wss.selectPointSource(MAIN);
  const start = await readScene(page);
  const all = ['ArrowRight', 'PageUp', 'r', 'Control+c', 'Control+v', 'Control+d', 'Delete'];
  const existing = ['p', 's', 'm', 'g', 'Control+z'];
  const pressAll = async (keys: readonly string[]): Promise<void> => {
    for (const key of keys) await page.keyboard.press(key);
  };

  await page.keyboard.press('?');
  const help = page.getByTestId('help-modal');
  await expect(help).toBeVisible();
  await pressAll([...all, ...existing]);
  await page.keyboard.press('Escape');
  await expect(help).toBeHidden();
  expect(await readScene(page)).toEqual(start);

  await wss.openSpeakerLibraryModal();
  await pressAll([...all, ...existing]);
  await wss.closeSpeakerLibraryModal();
  expect(await readScene(page)).toEqual(start);

  await page.getByTestId(ID.heatmapPopoverBtn).click();
  await expect(page.getByTestId(ID.colormapRangeSelect)).toBeVisible();
  await pressAll(all);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId(ID.colormapRangeSelect)).toBeHidden();
  expect(await readScene(page)).toEqual(start);

  // The arrows of a chart tab choose a chart
  await wss.selectChartTab('magnitude');
  await page.keyboard.press('ArrowRight');
  expect(await readScene(page)).toEqual(start);

  await wss.selectPointSource(MAIN);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowUp');
  const [x, y] = start.places[MAIN];
  const { places } = await readScene(page);
  expect(places[MAIN][0]).toBeCloseTo(x + 0.5, 3);
  expect(places[MAIN][1]).toBeCloseTo(y + 0.5, 3);
});

test('a key deletes only what was picked, and says it (AC7)', async ({ page }) => {
  const wss = await openClub(page);
  const start = await readScene(page);
  await page.keyboard.press('Backspace');
  expect(await readScene(page)).toEqual(start);
  await wss.selectPointSource(MAIN);
  await page.keyboard.press('Delete');
  expect((await readScene(page)).places).not.toHaveProperty(MAIN);
  await expect(page.getByTestId('toast-banner')).toContainText('Deleted 1 object.');
  await page.keyboard.press('Control+z');
  expect(await readScene(page)).toEqual(start);
});

test.describe('with touch only (AC9)', () => {
  test.use({ hasTouch: true });

  /** Slides a finger in 12 moves, through the browser, which may take it for a scroll. */
  async function slide(cdp: CDPSession, from: Point, dx: number, dy: number): Promise<void> {
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: Point[]) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
    await touch('touchStart', [{ x: from.x, y: from.y }]);
    for (let i = 1; i <= 12; i++) {
      await touch('touchMove', [{ x: from.x + (dx * i) / 12, y: from.y + (dy * i) / 12 }]);
    }
    // Lifted at full speed, the finger starts a fling, and the browser takes a tap within the next
    // 70 ms for the end of it: no click. No hand is that fast, so the finger stops first.
    await new Promise((resolve) => setTimeout(resolve, 100));
    await touch('touchEnd', []);
  }

  test('a drag follows the finger, taps build a group, a drag moves it', async ({ page }) => {
    const wss = await openClub(page);
    const cdp = await page.context().newCDPSession(page);
    const start = await readScene(page);
    const main = await onPlan(page, start.places[MAIN]);

    await slide(cdp, main, 4 * main.k, 2 * main.k);
    const first = await readScene(page);
    expect(first.places[MAIN][0]).toBeCloseTo(start.places[MAIN][0] + 4, 1);
    expect(first.places[MAIN][1]).toBeCloseTo(start.places[MAIN][1] - 2, 1);

    await page.getByTestId(ID.arrangeSection).locator('summary').tap();
    await page.getByTestId(ID.selectSeveralBtn).tap();
    const subs = await onPlan(page, first.places[SUBS]);
    await page.touchscreen.tap(subs.x, subs.y);
    await wss.treeRow('ps', FILL).tap();
    await expect(page.locator(SELECTED)).toHaveCount(3);
    await page.getByTestId(ID.selectSeveralBtn).tap();
    expect(await readScene(page)).toEqual(first);

    await slide(cdp, subs, 3 * subs.k, 0);
    const second = await readScene(page);
    const dx = second.places[SUBS][0] - first.places[SUBS][0];
    expect(dx).toBeCloseTo(3, 1);
    for (const id of [MAIN, FILL]) {
      expect(second.places[id][0] - first.places[id][0], id).toBeCloseTo(dx, 3);
    }
    await expect(page.locator(SELECTED)).toHaveCount(3);
  });
});

interface Point {
  readonly x: number;
  readonly y: number;
}
