// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** F39: a top with several ways is typed, added, placed, and changed later. */

import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { WssPageDriver } from './wss-page-driver.js';

const SHOTS = process.env.F39_SHOTS;
const shoot = async (page: Page, name: string, testId?: string): Promise<void> => {
  if (!SHOTS) return;
  if (testId) await page.getByTestId(testId).scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};

const openTop = async (page: Page): Promise<WssPageDriver> => {
  const wss = new WssPageDriver(page);
  await wss.goto('/');
  await wss.openSpeakerLibraryModal();
  await page.getByTestId('tab-plan').click();
  await page.getByTestId('plan-kind').selectOption('top');
  return wss;
};

/** Types key by key, as a person does. */
const type = async (page: Page, id: string, text: string): Promise<void> => {
  await page.getByTestId(id).click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type(text);
};
const typeAll = async (page: Page, fields: Readonly<Record<string, string>>): Promise<void> => {
  for (const [id, text] of Object.entries(fields)) await type(page, id, text);
};

const TWO_WAY = {
  'plan-name': 'Small top',
  'way0-model': '12 inch',
  'way0-db': '97',
  'way0-from': '60',
  'way0-to': '3000',
  'way0-powerW': '300',
  'way0-ohm': '8',
  'way1-model': '1 inch on a horn',
  'way1-db': '108',
  'way1-from': '1000',
  'way1-to': '18000',
  'way1-powerW': '60',
  'way1-ohm': '8',
  'way1-across': '90',
  'way1-up-down': '60',
  'plan-crossover-0': '1800',
  'plan-width': '35',
  'plan-height': '60',
  'plan-depth': '35',
};

test('a typed top is added, placed, survives a reload and can be changed', async ({ page }) => {
  const wss = await openTop(page);
  const result = page.getByTestId('plan-result');
  await expect(result).toContainText('Still needed: Low: Level');
  await shoot(page, 'empty');

  // An empty form says what it needs instead of adding something
  await page.getByTestId('btn-add-plan').click();
  await expect(result).toBeFocused();

  await typeAll(page, TWO_WAY);
  await expect(result).toContainText(/Up to [\d.]+ dB at 1 m in free air/);
  await expect(result).toContainText('“Low” sets the limit');
  await expect(page.getByTestId('plan-notes')).toContainText('the app lined the ways up');
  await shoot(page, 'result', 'plan-result');

  await page.getByTestId('btn-add-plan').click();
  const list = page.getByTestId('catalog-speaker-list');
  const card = list.locator('.spk-card-wrap', { hasText: 'Small top' });
  await expect(card).toContainText('12 inch');
  await expect(card).toContainText('Heights of the openings not given');
  await shoot(page, 'catalog');
  await wss.closeSpeakerLibraryModal();
  await page.reload();
  await wss.waitForSimulationReady();
  await page.getByTestId('btn-add-point-source').click();
  const select = page.getByTestId('ps-speaker-select');
  const id = await select.locator('option', { hasText: 'Small top' }).getAttribute('value');
  await select.selectOption(id);
  await wss.waitForSimulationReady();
  await shoot(page, 'placed');

  await wss.openSpeakerLibraryModal();
  await card.getByRole('button', { name: 'Change' }).click();
  await expect(page.getByTestId('way1-db')).toHaveValue('108');
  await expect(page.getByTestId('plan-crossover-0')).toHaveValue('1800');

  // Settings of a processor: the app no longer lines the ways up
  await page.getByTestId('plan-settings').selectOption('known');
  await type(page, 'way1-delay', '0,25');
  await expect(result).toContainText('Delays not given for Low');
  await type(page, 'way0-delay', '0');
  await page.getByTestId('way1-polarity').selectOption('inverted');
  await expect(result).not.toContainText('lined the ways up');
  await shoot(page, 'settings', 'plan-settings');
  await page.getByTestId('btn-add-plan').click();
  await expect(card).toHaveCount(1);
  await expect(card).not.toContainText('lined the ways up');
  await wss.closeSpeakerLibraryModal();
  await expect(select.locator('option:checked')).toContainText('Small top');
});

test('three ways: a calculated bass, a curve out of a file, a way more and a way less', async ({
  page,
}) => {
  await openTop(page);
  await page.getByTestId('btn-add-way').click();
  await expect(page.getByTestId('way2')).toBeVisible();
  await typeAll(page, {
    'way2-db': '108',
    'way2-from': '1000',
    'way2-to': '18000',
    'plan-crossover-0': '300',
    'plan-crossover-1': '1600',
    'plan-width': '44',
    'plan-height': '86',
    'plan-depth': '46',
  });

  await page.getByTestId('way0-source').selectOption('box');
  await typeAll(page, {
    'way0-fsHz': '48',
    'way0-reOhm': '5.8',
    'way0-sdCm2': '530',
    'way0-qes': '0.3',
    'way0-vasL': '60',
    'way0-volume': '45',
    'way0-portArea': '12 x 15',
    'way0-portLength': '13',
  });
  await shoot(page, 'calculated-way', 'way0');

  await page.getByTestId('way1-source').selectOption('curve');
  const file = page.getByTestId('way1-curve');
  await file.setInputFiles({
    name: 'photo.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('hello'),
  });
  await expect(page.getByTestId('way1-curve-error')).toBeVisible();
  await expect(page.getByTestId('plan-result')).toContainText('marked fields');
  const curve = '200 98\n400 101\n1000 104\n2000 104\n4000 97\n';
  await file.setInputFiles({ name: 'mid.frd', mimeType: 'text/plain', buffer: Buffer.from(curve) });
  await expect(page.getByTestId('way1-curve-name')).toContainText(
    'mid.frd: 5 points from 200 to 4000 Hz',
  );
  await expect(page.getByTestId('plan-result')).toContainText('Up to about');

  await page.getByTestId('btn-remove-way1').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('way1-name')).toBeFocused();
  await expect(page.getByTestId('way1-db')).toHaveValue('108');
  await expect(page.getByTestId('way2')).toHaveCount(0);
});

test('wrong answers are named beside their way, and both kinds keep what was typed', async ({
  page,
}) => {
  await openTop(page);
  await typeAll(page, TWO_WAY);
  await type(page, 'way0-powerW', '1,200');
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('way0-error')).toContainText('is this 1200?');
  await expect(page.getByTestId('way0-powerW')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByTestId('way1-error')).toHaveCount(0);
  await page.getByTestId('btn-add-plan').click();
  await expect(page.getByTestId('way0-powerW')).toBeFocused();

  await page.getByTestId('plan-kind').selectOption('box');
  await type(page, 'plan-fsHz', '33');
  await page.getByTestId('plan-kind').selectOption('top');
  await expect(page.getByTestId('way1-db')).toHaveValue('108');

  // The bass box that was begun waits, also when the top is done
  await type(page, 'way0-powerW', '1200');
  await page.getByTestId('btn-add-plan').click();
  await expect(page.getByTestId('tab-catalog')).toHaveAttribute('aria-selected', 'true');
  await page.getByTestId('tab-plan').click();
  await expect(page.getByTestId('plan-fsHz')).toHaveValue('33');
  await page.getByTestId('btn-leave-plan').click();
  await expect(page.getByTestId('plan-fsHz')).toHaveValue('');
  await expect(page.getByTestId('plan-kind')).toHaveValue('box');
});

test('a pasted recipe fills the form of a top; the whole form fits a phone and needs no mouse', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await openTop(page);
  const recipe = {
    format: 'wss-recipe-v1',
    name: 'Pasted top',
    sizeCm: { width: 40, height: 60, depth: 40 },
    anglesDeg: [90, 50],
    ways: [
      {
        name: 'Low',
        level: { db: 97, fromHz: 60, toHz: 3000 },
        lowpass: { hz: 1500, type: 'butterworth-12' },
      },
      {
        name: 'High',
        level: { db: 107, fromHz: 1000, toHz: 18000 },
        eq: [{ hz: 6000, q: 1, db: 3 }],
        highpass: { hz: 1700, type: 'butterworth-18' },
      },
    ],
    assumed: ['The filter was read off a picture.'],
  };
  await page.getByTestId('plan-paste-open').click();
  await page.getByTestId('plan-paste').fill(JSON.stringify(recipe));
  await page.getByTestId('btn-read-plan').click();
  await expect(page.getByTestId('plan-name')).toHaveValue('Pasted top');
  await expect(page.getByTestId('plan-angles-of')).toHaveValue('box');
  await expect(page.getByTestId('plan-upper-0')).toHaveValue('1700');
  await expect(page.getByTestId('way1-kept')).toContainText('one equaliser filter');
  await expect(page.getByTestId('plan-assumed')).toContainText('read off a picture');
  await shoot(page, 'phone', 'way1');
  const { scroll, width } = await page
    .getByTestId('plan-form')
    .evaluate((form) => ({ scroll: form.scrollWidth, width: form.clientWidth }));
  expect(scroll).toBeLessThanOrEqual(width);

  await page.getByTestId('plan-crossover-0').focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('1600');
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('plan-slope-0')).toBeFocused();
  await page.getByTestId('plan-crossover-0').press('Enter');
  await expect(
    page.getByTestId('catalog-speaker-list').locator('.spk-card-wrap', { hasText: 'Pasted top' }),
  ).toBeVisible();
});
