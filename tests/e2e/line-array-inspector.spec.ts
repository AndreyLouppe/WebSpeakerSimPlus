// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** The list and the inspector of line arrays: every field writes what it says, and one undo takes it back. */

import type { Page } from '@playwright/test';
import { expect, test } from 'stagebus/doc-tools/e2e-coverage-fixture';
import type { LineArrayInstance } from '../../src/model/project-types.js';
import type { WebSpeakerSimApp } from '../../src/ui/app-shell.js';
import { WSS_TEST_IDS } from '../../src/ui/test-ids.js';
import { WssPageDriver } from './wss-page-driver.ts';

const arrays = (page: Page): Promise<readonly LineArrayInstance[]> =>
  page.evaluate(
    () =>
      document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!.store.scene.lineArrays ?? [],
  );

async function openWithLine(page: Page): Promise<void> {
  const wss = new WssPageDriver(page);
  await wss.goto('/?preset=club-cardioid-pa');
  await wss.waitForUiSettled();
  await page.getByTestId('btn-add-line-array').click();
  await expect(page.getByTestId('inspector-line-array')).toBeVisible();
}

/** Types key by key, as a user does. */
async function type(page: Page, testId: string, keys: string): Promise<void> {
  const field = page.getByTestId(testId);
  await field.focus();
  await page.keyboard.press('Control+A');
  await field.pressSequentially(keys, { delay: 20 });
  await field.blur();
}

const splays = async (page: Page, index = 0): Promise<number[]> =>
  (await arrays(page))[index].boxes.map(({ splayDeg }) => splayDeg);

test('every field writes its own value', async ({ page }) => {
  await openWithLine(page);
  const fields = {
    'la-x': ['-0.5', 'position.x'],
    'la-y': ['4.25', 'position.y'],
    'la-z': ['7.5', 'position.z'],
    'la-azimuth': ['-12.5', 'azimuthDeg'],
    'la-tilt': ['-9.5', 'tiltDeg'],
    'la-splay-3': ['4.5', 'boxes.2.splayDeg'],
    'la-gain-2': ['-1.5', 'boxes.1.gainDb'],
    'la-trim-gain': ['-2.5', 'trimGainDb'],
    'la-trim-delay': ['3.5', 'trimDelayMs'],
  } as const;
  let expected = structuredClone((await arrays(page))[0]) as unknown as Record<string, unknown>;
  for (const [testId, [keys, path]] of Object.entries(fields)) {
    await type(page, testId, keys);
    const next = structuredClone(expected);
    const names = path.split('.');
    let owner = next;
    for (const name of names.slice(0, -1)) owner = owner[name] as Record<string, unknown>;
    owner[names.at(-1)!] = Number(keys);
    await expect.poll(async () => (await arrays(page))[0], testId).toEqual(next);
    expected = next;
  }
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await arrays(page))[0].trimDelayMs).toBe(0);
});

test('presets, boxes and aims', async ({ page }) => {
  await openWithLine(page);
  await page.getByTestId('btn-la-add-box').click();
  await page.getByTestId('btn-la-add-box').click();
  await page.getByTestId('la-preset').selectOption('J');
  await type(page, 'la-preset-angle', '18');
  expect(await splays(page)).toEqual([0, 0, 0, 0, 0, 3, 6, 9]);
  await type(page, 'la-tilt', '-9.5');
  await expect(page.getByTestId('la-box-tilt-1')).toHaveText('-9.5');
  await expect(page.getByTestId('la-box-tilt-8')).toHaveText('-27.5');
  await expect(page.getByTestId('la-size')).toContainText('18.0° in all');

  await type(page, 'la-tilt', '20');
  await expect(page.getByTestId('la-aim-1')).toHaveText('over');
  await type(page, 'la-all-splay', '2');
  expect(await splays(page)).toEqual([0, 2, 2, 2, 2, 2, 2, 2]);
  await expect(page.getByTestId('la-warning')).toHaveCount(0);
  await type(page, 'la-splay-4', '12');
  await expect(page.getByTestId('la-warning')).toContainText('box 4 (12°, at most 10°)');
  await page.getByTestId('la-remove-4').click();
  await expect(page.getByTestId('la-warning')).toHaveCount(0);
  await expect(page.getByTestId('la-box-row')).toHaveCount(7);

  await page.getByTestId('la-setup').selectOption('stacked');
  const [stack] = await arrays(page);
  expect(stack).toMatchObject({ setup: 'stacked', position: { z: 0 }, tiltDeg: 8 });
  await page.keyboard.press('Control+z');
  expect((await arrays(page))[0]).toMatchObject({ setup: 'flown', tiltDeg: 20 });
});

test('a setup is copied to the arrays that are ticked for it, not to those of before', async ({
  page,
}) => {
  await openWithLine(page);
  await type(page, 'la-name', 'First');
  await page.getByTestId('btn-add-line-array').click();
  await page.getByTestId('btn-add-line-array').click();
  const [first, second, third] = (await arrays(page)).map(({ id }) => id);

  await page.getByTestId(`tree-la-${first}`).click();
  await type(page, 'la-tilt', '-6');
  await page.getByTestId('la-copy-setup').locator('summary').click();
  await page.getByTestId(`copy-setup-${second}`).check();
  // Another array: nothing is ticked for it yet
  await page.getByTestId(`tree-la-${third}`).click();
  await expect(page.locator('input[data-testid^="copy-setup-"]:checked')).toHaveCount(0);

  await page.getByTestId(`tree-la-${first}`).click();
  await page.getByTestId('la-copy-setup').locator('summary').click();
  await page.getByTestId(`copy-setup-${second}`).check();
  await page.getByTestId('btn-la-copy-setup').click();
  await expect.poll(async () => (await arrays(page)).map((la) => la.tiltDeg)).toEqual([-6, -6, 0]);
});

test('24 boxes fit the inspector at 1280 × 800', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openWithLine(page);
  for (let i = 6; i < 24; i++) await page.getByTestId('btn-la-add-box').click();
  await expect(page.getByTestId('la-box-row')).toHaveCount(24);
  await expect(page.getByTestId('btn-la-add-box')).toBeDisabled();
  const overflow = await page
    .getByTestId('la-boxes')
    .evaluate((table) => table.scrollWidth - table.parentElement!.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const last = page.getByTestId('la-remove-24');
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport({ ratio: 1 });
});

test('the report has the angles, with its own check box, only when there is a line array', async ({
  page,
}) => {
  await openWithLine(page);
  const wss = new WssPageDriver(page);
  await wss.waitForSimulationReady();
  await page.getByTestId(WSS_TEST_IDS.scenePopoverBtn).click();
  await page.getByTestId(WSS_TEST_IDS.openReportBtn).click();
  await expect(page.getByTestId(WSS_TEST_IDS.printReportBtn)).toBeEnabled();
  const box = page.getByTestId('report-include-line-arrays');
  await expect(box).toBeChecked();
  const heading = page.frameLocator('iframe').getByRole('heading', { name: 'Line arrays' });
  await expect(heading).toBeVisible();
  await box.uncheck();
  await expect(heading).toHaveCount(0);
});
