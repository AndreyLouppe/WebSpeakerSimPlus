// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** F35: a box is calculated from its plan, added, placed, and changed later. */

import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { WssPageDriver } from './wss-page-driver.js';

const SHOTS = process.env.F35_SHOTS;
const shoot = async (page: Page, name: string): Promise<void> => {
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};

const openPlan = async (page: Page): Promise<WssPageDriver> => {
  const wss = new WssPageDriver(page);
  await wss.goto('/');
  await wss.openSpeakerLibraryModal();
  await page.getByTestId('tab-plan').click();
  return wss;
};

/** Types key by key, as a person does. */
const type = async (page: Page, id: string, text: string): Promise<void> => {
  await page.getByTestId(id).click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type(text);
};

const SHEET = {
  'plan-model': '18 inch, 8 ohm',
  'plan-fsHz': '35',
  'plan-reOhm': '5',
  'plan-sdCm2': '1225',
  'plan-blTm': '25,8',
  'plan-mmsG': '210',
  'plan-leMh': '1,35',
};

const RECIPE = {
  format: 'wss-recipe-v1',
  name: 'Tapped horn',
  sizeCm: { width: 57.1, height: 101.6, depth: 72.4 },
  bandHz: [38, 110],
  driver: {
    model: '18 inch',
    ohm: 8,
    powerW: 1200,
    xmaxMm: 9.5,
    sdCm2: 1225,
    reOhm: 5,
    leMh: 1.35,
    fsHz: 35,
    blTm: 25.8,
    mmsG: 210,
    qms: 7.8,
  },
  box: {
    type: 'tapped-horn',
    horn: [
      { fromCm2: 267.5, toCm2: 460.1, lengthCm: 22.37 },
      { toCm2: 1277, lengthCm: 216.12 },
      { toCm2: 2188.5, lengthCm: 31.95 },
      { toCm2: 2717.8, lengthCm: 20.54 },
    ],
    coneAt: [1, 3],
    frontChamber: { volumeL: 6 },
  },
  assumed: ['Power and Xmax come from the data sheet of the driver.'],
};

test('a typed plan becomes a subwoofer, is placed, survives a reload and can be changed', async ({
  page,
}) => {
  const wss = await openPlan(page);
  const result = page.getByTestId('plan-result');
  await expect(result).toContainText('Still needed: Fs, Re, Sd, either Bl with Mms');
  await shoot(page, '1-empty');
  // Nothing is added while something is missing
  await page.getByTestId('btn-add-plan').click();
  await expect(page.getByTestId('plan-form')).toBeVisible();

  await type(page, 'plan-name', 'My reflex');
  for (const [id, text] of Object.entries(SHEET)) await type(page, id, text);
  await type(page, 'plan-volume', '180');
  await type(page, 'plan-portArea', '12 x 42');
  await type(page, 'plan-portLength', '2o');
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('plan-box-error')).toHaveText(/Length of a port: a number/);
  await type(page, 'plan-portLength', '25');
  await expect(page.getByTestId('plan-box-error')).toHaveCount(0);
  await expect(result).toContainText(/Up to about \d+ dB at 1 m in free air/);
  await type(page, 'plan-powerW', '1200');
  await type(page, 'plan-ohm', '8');
  await type(page, 'plan-xmaxMm', '9.5');
  await expect(result).toContainText(/Up to [\d.]+ dB at 1 m .* sets? the limit/);
  await type(page, 'plan-low-hz', '40');
  await type(page, 'plan-high-hz', '140');
  await expect(result).toContainText('from 40 to 140 Hz');
  const before = (await result.locator('p').first().textContent()) ?? '';
  await shoot(page, '2-typed-top');
  await page.getByTestId('btn-add-plan').scrollIntoViewIfNeeded();
  await shoot(page, '3-typed-end');
  await page.getByTestId('btn-add-plan').click();

  const list = page.getByTestId('catalog-speaker-list');
  const card = list.locator('.spk-card-wrap', { hasText: 'My reflex' });
  await expect(card).toContainText('Calculated');
  await expect(card).toContainText('Size not given');
  await expect(card).toContainText('Set a high-pass near 40 Hz');
  await shoot(page, '4-catalog');
  await wss.closeSpeakerLibraryModal();
  await page.reload();
  await wss.waitForSimulationReady();
  await page.getByTestId('btn-add-sub-array').click();
  await page.getByTestId('sa-speaker-select').selectOption({ label: 'My reflex' });
  await wss.waitForSimulationReady();

  // The plan is still there, and the change reaches the placed one
  await wss.openSpeakerLibraryModal();
  await card.getByRole('button', { name: 'Change' }).click();
  await expect(page.getByTestId('plan-portArea')).toHaveValue('504');
  await expect(page.getByTestId('plan-blTm')).toHaveValue('25.8');
  await expect(result.locator('p').first()).toHaveText(before.trim());
  await type(page, 'plan-powerW', '300');
  await type(page, 'plan-name', 'My weak reflex');
  await page.getByTestId('btn-add-plan').click();
  await expect(list.locator('.spk-card-wrap', { hasText: 'My weak reflex' })).toHaveCount(1);
  await expect(list.locator('.spk-card-wrap', { hasText: /^\s*My reflex/ })).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText('Changed “My weak reflex”');
  await wss.closeSpeakerLibraryModal();
  const chosen = page.getByTestId('sa-speaker-select').locator('option:checked');
  await expect(chosen).toHaveText('My weak reflex');
});

test('a pasted recipe fills in the form; a wrong one says where', async ({ page }) => {
  await openPlan(page);
  await page.getByTestId('plan-paste-open').click();
  const paste = async (text: string): Promise<void> => {
    await page.getByTestId('plan-paste').fill(text);
    await page.getByTestId('btn-read-plan').click();
  };
  await paste('Fs 35 Hz');
  await expect(page.getByTestId('plan-paste-error')).toContainText('neither a recipe');
  await paste(JSON.stringify({ ...RECIPE, driver: { ...RECIPE.driver, sdCm2: 0 } }));
  await expect(page.getByTestId('plan-paste-error')).toContainText('driver.sdCm2');
  await paste(JSON.stringify(RECIPE));
  await expect(page.getByTestId('plan-name')).toHaveValue('Tapped horn');
  await expect(page.getByTestId('plan-type')).toHaveValue('tapped-horn');
  await expect(page.getByTestId('plan-to-3')).toHaveValue('2717.8');
  await expect(page.getByTestId('plan-cone-rear-at')).toHaveValue('3');
  await expect(page.getByTestId('plan-result')).toContainText('from 38 to 110 Hz');
  await expect(page.getByTestId('plan-assumed')).toContainText('Power and Xmax come from');
  await page.getByTestId('plan-type').scrollIntoViewIfNeeded();
  await shoot(page, '5-horn');
  // A size that cannot be
  await type(page, 'plan-depth', '20');
  await expect(page.getByTestId('plan-warnings')).toContainText('litres of air');
  await page.getByTestId('btn-add-horn-piece').click();
  await expect(page.getByTestId('plan-result')).toContainText('Still needed: Piece 5');
  await page.getByRole('button', { name: 'Remove piece 5' }).click();
  await expect(page.getByTestId('plan-warnings')).toBeVisible();
  await page.getByTestId('btn-leave-plan').click();
  await expect(page.getByTestId('plan-name')).toHaveValue('');
});

test('an open change goes on, ends with its loudspeaker, and the lists show what counts', async ({
  page,
}) => {
  await openPlan(page);
  const paste = async (recipe: object): Promise<void> => {
    if (!(await page.getByTestId('plan-paste').isVisible())) {
      await page.getByTestId('plan-paste-open').click();
    }
    await page.getByTestId('plan-paste').fill(JSON.stringify(recipe));
    await page.getByTestId('btn-read-plan').click();
  };
  // A type that was picked by hand before does not stay on screen
  await page.getByTestId('plan-type').selectOption('tapped-horn');
  await page.getByTestId('btn-leave-plan').click();
  await expect(page.getByTestId('plan-type')).toHaveValue('reflex');
  await paste(RECIPE);
  await expect(page.getByTestId('plan-type')).toHaveValue('tapped-horn');
  await expect(page.getByTestId('plan-cone-at')).toHaveValue('1');
  await page.getByTestId('btn-add-plan').click();

  const list = page.getByTestId('catalog-speaker-list');
  const card = list.locator('.spk-card-wrap', { hasText: 'Tapped horn' });
  await card.getByRole('button', { name: 'Change' }).click();
  await type(page, 'plan-xmaxMm', '12');
  await page.getByTestId('tab-catalog').click();
  await card.getByRole('button', { name: 'Change' }).click();
  await expect(page.getByTestId('plan-xmaxMm')).toHaveValue('12');
  await expect(page.getByTestId('btn-add-plan')).toHaveText('Save the change');
  await page.getByTestId('tab-catalog').click();
  await card.getByRole('button', { name: 'Delete' }).click();
  await page.getByTestId('tab-plan').click();
  await expect(page.getByTestId('plan-name')).toHaveValue('');
  // Add with nothing typed: the keyboard goes to what is missing
  await page.getByTestId('btn-add-plan').click();
  await expect(page.getByTestId('plan-result')).toBeFocused();
});

test('dropped plans open one after the other, and what was typed waits', async ({ page }) => {
  await openPlan(page);
  await type(page, 'plan-name', 'Half typed');
  await page.getByTestId('tab-import-file').click();
  const file = (name: string, content: string) => ({
    name,
    mimeType: 'text/plain',
    buffer: Buffer.from(content),
  });
  const design = [
    'ID = 55.30',
    'Comment = Closed ten',
    'Ang = 2.0 x Pi',
    'Eg = 2.83',
    ...['S1 = 0.00', 'S2 = 0.00', 'L12 = 0.00', 'F12 = 0.00'],
    ...['Sd = 211.20', 'Bl = 10.65', 'Cms = 5.91E-04', 'Rms = 4.11', 'Mmd = 31.43'],
    ...[
      'Le = 1.00',
      'Re = 5.90',
      'Nd = 1',
      'Vrc = 10.40',
      'Lrc = 21.83',
      'Pmax = 100',
      'Xmax = 5.0',
    ],
  ].join('\r\n');
  await page
    .getByTestId('speaker-file-input')
    .setInputFiles([
      file('ten.txt', design),
      file('horn.json', JSON.stringify(RECIPE)),
      file('band.txt', design.replace('S1 =', 'Vc1 =')),
    ]);
  await expect(page.getByTestId('plan-name')).toHaveValue('Closed ten');
  await expect(page.getByTestId('plan-mmdG')).toHaveValue('31.43');
  await expect(page.getByTestId('plan-result')).toContainText('cautious guess');
  await expect(page.getByRole('status')).toContainText('band-pass');
  await expect(page.getByTestId('btn-add-plan')).toHaveText(/2 more to go/);
  await page.getByTestId('btn-add-plan').click();
  await expect(page.getByTestId('plan-name')).toHaveValue('Tapped horn');
  await page.getByTestId('btn-leave-plan').click();
  await expect(page.getByTestId('plan-name')).toHaveValue('Half typed');
  await page.getByTestId('tab-catalog').click();
  await expect(page.getByTestId('catalog-speaker-list')).toContainText('Closed ten');
  await expect(page.getByTestId('catalog-speaker-list')).not.toContainText('Tapped horn');
});

test('the form fits a phone, and works without a mouse', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openPlan(page);
  await page.getByTestId('plan-type').selectOption('front-horn');
  const overflow = await page
    .getByTestId('plan-form')
    .evaluate((form) => form.scrollWidth - form.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.getByTestId('plan-type').scrollIntoViewIfNeeded();
  await shoot(page, '6-phone');
  // A phone shows letters where sizes such as 15 x 40 can be typed
  await expect(page.getByTestId('plan-from-0')).toHaveAttribute('inputmode', 'text');
  await expect(page.getByTestId('plan-length-0')).toHaveAttribute('inputmode', 'decimal');

  await page.getByTestId('plan-from-0').focus();
  await page.keyboard.type('15 x 40');
  await page.keyboard.press('Tab');
  await page.keyboard.type('40 x 80');
  await page.keyboard.press('Tab');
  await page.keyboard.type('120');
  await page.getByTestId('plan-rearVolume').focus();
  await page.keyboard.type('90');
  for (const [id, text] of Object.entries(SHEET)) {
    await page.getByTestId(id).focus();
    await page.keyboard.type(text);
  }
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('catalog-speaker-list')).toContainText('My box');
});
