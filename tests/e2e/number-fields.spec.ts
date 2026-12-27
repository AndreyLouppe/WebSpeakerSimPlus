// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Typing key by key in number fields: the text belongs to the user while the field has the focus. */

import type { Page } from '@playwright/test';
import { expect, test } from 'stagebus/doc-tools/e2e-coverage-fixture';
import type { WebSpeakerSimApp } from '../../src/ui/app-shell.js';
import { WssPageDriver } from './wss-page-driver.ts';

const MAIN = 'ps-main-l';

/** A value of the project, read by a path such as `pointSources.0.position.y`. */
const stored = (page: Page, path: string): Promise<unknown> =>
  page.evaluate((keys) => {
    const { store } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
    return keys.split('.').reduce<unknown>((value, key) => {
      const item = Array.isArray(value)
        ? (value.find((entry: { id: string }) => entry.id === key) ?? value[Number(key)])
        : (value as Record<string, unknown>)[key];
      return item;
    }, store.scene);
  }, path);

async function open(page: Page): Promise<WssPageDriver> {
  const wss = new WssPageDriver(page);
  await wss.goto('/?preset=club-cardioid-pa');
  await wss.waitForUiSettled();
  return wss;
}

/** Writes 2, then types `keys` over it, one key at a time. */
async function typeOverTwo(page: Page, testId: string, keys: string): Promise<void> {
  const field = page.getByTestId(testId);
  await field.fill('2');
  await field.blur();
  await field.focus();
  await page.keyboard.press('Control+A');
  await field.pressSequentially(keys, { delay: 30 });
}

async function check(
  page: Page,
  testId: string,
  path: string,
  expected: Record<string, number>,
): Promise<void> {
  for (const [keys, value] of Object.entries(expected)) {
    await typeOverTwo(page, testId, keys);
    await expect.poll(() => stored(page, path), `${testId} ${keys}`).toBe(value);
    await page.getByTestId(testId).press('Enter');
    await expect(page.getByTestId(testId)).toHaveValue(String(value));
    await page.getByTestId(testId).blur();
  }
}

const AS_TYPED = { '-0.5': -0.5, '-0.75': -0.75, '0.05': 0.05 };

test('a source: Y and azimuth take what is typed', async ({ page }) => {
  const wss = await open(page);
  await wss.selectPointSource(MAIN);
  await check(page, 'ps-pos-y', `pointSources.${MAIN}.position.y`, AS_TYPED);
  await check(page, 'ps-azimuth', `pointSources.${MAIN}.orientation.azimuthDeg`, {
    '-0.5': -0.5,
    '-12.5': -12.5,
  });
});

test('a processor group: gain and delay take what is typed', async ({ page }) => {
  const wss = await open(page);
  await wss.selectFirstDspGroup();
  await check(page, 'grp-gain-db', 'dspGroups.0.dsp.gainDb', AS_TYPED);
  // A delay is never negative: the text is left alone until the field is left
  await check(page, 'grp-delay-ms', 'dspGroups.0.dsp.delayMs', {
    '-0.5': 0,
    '-0.75': 0,
    '0.05': 0.05,
  });
});

test('the section: angle, Y and X take what is typed', async ({ page }) => {
  const wss = await open(page);
  await wss.selectEnvironment();
  await check(page, 'section-angle', 'sectionBounds.angleDeg', AS_TYPED);
  await check(page, 'section-y', 'sectionBounds.sliceYM', AS_TYPED);
  await check(page, 'section-x', 'sectionBounds.throughXM', AS_TYPED);
});

test('unfinished text stores nothing, and a change from elsewhere shows', async ({ page }) => {
  const wss = await open(page);
  await wss.selectPointSource(MAIN);
  const field = page.getByTestId('ps-pos-y');
  const path = `pointSources.${MAIN}.position.y`;

  await typeOverTwo(page, 'ps-pos-y', '-');
  expect(await stored(page, path)).toBe(2);
  await page.keyboard.press('Backspace');
  expect(await stored(page, path)).toBe(2);
  await field.pressSequentially('1.50');
  await expect(field).toHaveValue('1.50');
  expect(await stored(page, path)).toBe(1.5);

  // Undo and a move while the focus stays. No hand is as fast as a script, which can undo within the task of
  // the last key, when the field still keeps its text: that task ends first
  await page.evaluate(async () => {
    await new Promise((resolve) => setTimeout(resolve));
    document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!.store.undo();
  });
  await expect(field).not.toHaveValue('1.50');
  await expect(field).toHaveValue(String(await stored(page, path)));
  await page.evaluate((id) => {
    const { store } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
    store.updatePointSource(id, { position: { x: 1, y: 3.25, z: 4 } });
  }, MAIN);
  await expect(field).toHaveValue('3.25');

  // Another source selected while the focus stays, also one with the same value
  await page.keyboard.press('Control+A');
  await field.pressSequentially('-');
  await page.evaluate(() => {
    const { store } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
    const other = store.scene.pointSources[1];
    store.updatePointSource(other.id, { position: { ...other.position, y: 3.25 } });
    store.setSelection({ kind: 'point-source', id: other.id });
  });
  await page.mouse.click(5, 300);
  await expect(field).toHaveValue('3.25');
});

test('an EQ band, a field read once confirmed and the arrow keys behave', async ({ page }) => {
  const wss = await open(page);
  await wss.selectFirstDspGroup();
  // From the button, in the same shadow tree as the field: no focus event reaches the window
  await wss.addEqBand();
  const gain = page.locator('input[name^="eq-gain-"]').last();
  await gain.focus();
  await page.keyboard.press('Control+A');
  await gain.pressSequentially('-0.5');
  await expect(gain).toHaveValue('-0.5');
  await expect
    .poll(() =>
      page.evaluate(() => {
        const { store } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
        return store.scene.dspGroups[0].dsp.eqBands.at(-1)!.gainDb;
      }),
    )
    .toBe(-0.5);

  // Read on `change`: a press on the map, which may keep the focus, confirms it
  await wss.selectEnvironment();
  const xMin = page.getByTestId('env-bounds-xmin');
  await xMin.focus();
  await page.keyboard.press('Control+A');
  await xMin.pressSequentially('-7.5');
  await page.mouse.click(400, 300);
  await expect.poll(() => stored(page, 'planBounds.xMin')).toBe(-7.5);
  await wss.selectEnvironment();
  await expect(xMin).toHaveValue('-7.5');

  await wss.selectPointSource(MAIN);
  const tilt = page.getByTestId('ps-tilt');
  await tilt.fill('84');
  await tilt.press('ArrowUp');
  await tilt.press('ArrowUp');
  await expect.poll(() => stored(page, `pointSources.${MAIN}.orientation.tiltDeg`)).toBe(85);
  await expect(tilt).toHaveValue('85');
  await tilt.press('ArrowDown');
  await expect.poll(() => stored(page, `pointSources.${MAIN}.orientation.tiltDeg`)).toBe(84);
});
