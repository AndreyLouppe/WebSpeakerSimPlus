// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Browser tests of `docs/parity/features/F33-interface.md`: AC1 to AC4. */

import type { Locator } from '@playwright/test';
import { expect, test } from 'stagebus/doc-tools/e2e-coverage-fixture';
import type { WebSpeakerSimApp } from '../../src/ui/app-shell.js';
import { WSS_TEST_IDS as IDS, WssPageDriver } from './wss-page-driver.ts';

const CLUB = '/?preset=club-cardioid-pa';

const boxOf = async (locator: Locator) => (await locator.boundingBox())!;

const readFontSize = (locator: Locator): Promise<number> =>
  locator.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize));

test('AC1: on a wide screen the objects are left, the maps in the middle, the properties right', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await new WssPageDriver(page).goto(CLUB);
  const list = await boxOf(page.getByTestId('scene-sidebar'));
  const plan = await boxOf(page.getByTestId(IDS.viewportPlan));
  const section = await boxOf(page.getByTestId(IDS.viewportSection));
  const properties = await boxOf(page.locator('.inspector-pane'));
  expect(list.x + list.width).toBeLessThanOrEqual(plan.x);
  expect(plan.x + plan.width).toBeLessThanOrEqual(properties.x);
  // One above the other, the maps are as wide as the middle
  expect(section.y).toBeGreaterThanOrEqual(plan.y + plan.height);
  expect(section.width).toBeCloseTo(plan.width, 0);
});

test('AC2: on a phone everything is reached by scrolling down, nothing sideways', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await new WssPageDriver(page).goto(CLUB);
  // The three figures of the result are in sight without scrolling the bar
  for (const name of ['Average', 'Within ±3 dB', 'Quieter on stage']) {
    await expect(page.getByTestId(IDS.coverageMetrics).getByText(name)).toBeInViewport({
      ratio: 1,
    });
  }
  const plan = await boxOf(page.getByTestId(IDS.viewportPlan));
  expect(plan.width).toBeGreaterThan(350);
  expect((await boxOf(page.getByTestId(IDS.viewportSection))).y).toBeGreaterThan(plan.y);
  const properties = page.locator('.inspector-pane');
  await properties.scrollIntoViewIfNeeded();
  await expect(properties).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const bar = page.locator('wss-topbar header').first();
  const zones = await bar
    .locator(':scope > *')
    .evaluateAll((parts) =>
      parts.map((part) => part.getBoundingClientRect()).map(({ left, right }) => ({ left, right })),
    );
  const visible = zones.filter(({ left, right }) => right > left);
  for (const [i, { left }] of visible.slice(1).entries()) {
    expect(left, `part ${i + 1} of the bar`).toBeGreaterThanOrEqual(visible[i].right - 1);
  }
});

test('AC3: the result is the largest text of the bar, the name the largest of the panel', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await new WssPageDriver(page).goto(CLUB);
  const metrics = page.getByTestId(IDS.coverageMetrics);
  await expect(metrics).toContainText(/Average\s+-?\d+\.\d dB\s+Within ±3 dB\s+\d+%/);
  const result = await readFontSize(metrics.locator('.result-value').first());
  expect(result).toBeGreaterThan(await readFontSize(page.getByTestId(IDS.analysisPopoverBtn)));
  await page.getByTestId('tree-mic-mic-foh').getByRole('button').first().click();
  const title = page.locator('.inspector-pane .sbus-insp-header').first();
  await expect(title).toContainText('FOH Mix Position');
  await expect(page.locator('.mic-figures')).toContainText(/\d+\.\d\s*dBA/);
});

test('AC4: the list has four parts, with all loudspeakers in the first', async ({ page }) => {
  await new WssPageDriver(page).goto(CLUB);
  const list = page.getByTestId('scene-sidebar');
  const text = await list.innerText();
  const places = [
    'Loudspeakers',
    'Main L',
    'Center Cardioid Subs',
    'Processing',
    'Microphones',
    'Venue',
  ].map((part) => text.indexOf(part));
  expect(places).not.toContain(-1);
  expect([...places].sort((a, b) => a - b)).toEqual(places);
});

test.describe('with a finger on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('AC2: a swipe over the map scrolls the page, a tap selects, only the selected object moves', async ({
    page,
  }) => {
    const wss = new WssPageDriver(page);
    await wss.goto(CLUB);
    const finger = await page.context().newCDPSession(page);
    const swipe = async (x: number, y: number, dx: number, dy: number): Promise<void> => {
      const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', at: number) =>
        finger.send('Input.dispatchTouchEvent', {
          type,
          touchPoints: type === 'touchEnd' ? [] : [{ x: x + dx * at, y: y + dy * at }],
        });
      await touch('touchStart', 0);
      for (let i = 1; i <= 10; i++) await touch('touchMove', i / 10);
      await touch('touchEnd', 1);
      await wss.waitForUiSettled();
    };
    const read = () =>
      page.evaluate(() => {
        const app = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
        const { scene, selectedEntity } = app.store;
        const front = scene.virtualMics.find(({ id }) => id === 'mic-front')!;
        return {
          scene: JSON.stringify(scene),
          selected: selectedEntity && 'id' in selectedEntity ? selectedEntity.id : null,
          x: front.position.x,
          scrolled: app.shadowRoot!.querySelector('.workspace')!.scrollTop,
        };
      });
    /** Where the microphone in the first row is on the screen. */
    const placeOfMic = () =>
      page.evaluate(() => {
        const app = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
        const panel = app.shadowRoot!.querySelector('[data-testid="viewport-plan"]')!;
        const { camera } = panel as unknown as {
          camera: { centerX: number; centerV: number; pixelsPerMeter: number };
        };
        const box = panel.shadowRoot!.querySelector('.canvas-stage')!.getBoundingClientRect();
        const { x, y } = app.store.scene.virtualMics.find(({ id }) => id === 'mic-front')!.position;
        return {
          x: box.x + box.width / 2 + (x - camera.centerX) * camera.pixelsPerMeter,
          y: box.y + box.height / 2 - (y - camera.centerV) * camera.pixelsPerMeter,
        };
      });

    const before = await read();
    const mic = await placeOfMic();
    await swipe(mic.x, mic.y, 0, -90);
    const swiped = await read();
    expect(swiped.scene).toBe(before.scene);
    expect(swiped.selected).toBe(before.selected);
    expect(swiped.scrolled).toBeGreaterThan(40);

    // The page glides on for a moment
    let last = -1;
    await expect
      .poll(async () => {
        const { scrolled } = await read();
        const isStill = scrolled === last;
        last = scrolled;
        return isStill;
      })
      .toBe(true);
    const now = await placeOfMic();
    await page.touchscreen.tap(now.x, now.y);
    await expect.poll(async () => (await read()).selected).toBe('mic-front');
    expect((await read()).scene).toBe(before.scene);

    await swipe(now.x, now.y, 60, 0);
    expect((await read()).x).toBeGreaterThan(before.x + 1);
    expect((await read()).scrolled).toBe(last);
  });
});
