// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** F34: a curve of an own box becomes a loudspeaker that says what of it can be trusted. */

import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { WssPageDriver } from './wss-page-driver.js';

const FIXTURES = path.resolve(import.meta.dirname, '../fixtures/hornresp');
const SHOTS = process.env.F34_SHOTS;

const shoot = async (page: Page, name: string): Promise<void> => {
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};

const openImport = async (page: Page): Promise<WssPageDriver> => {
  const wss = new WssPageDriver(page);
  await wss.goto('/');
  await wss.openSpeakerLibraryModal();
  await page.getByTestId('tab-import-file').click();
  return wss;
};

const drop = (page: Page, ...names: string[]): Promise<void> =>
  page
    .getByTestId('speaker-file-input')
    .setInputFiles(names.map((name) => path.join(FIXTURES, name)));

test('a Hornresp file becomes a loudspeaker without an answer, labelled, also after a reload', async ({
  page,
}) => {
  const wss = await openImport(page);
  await shoot(page, '1-drop');
  await drop(page, 'sealed-floor-all.txt');

  const form = page.getByTestId('curve-form');
  await expect(form).toBeVisible();
  await expect(page.getByTestId('curve-name')).toHaveValue('sealed-floor-all');
  await expect(page.getByTestId('curve-category')).toHaveValue('subwoofer');
  await expect(page.getByTestId('curve-origin')).toHaveValue('simulated');
  await expect(page.getByTestId('curve-place')).toHaveValue('floor');
  await expect(page.getByTestId('curve-result')).toContainText(/Up to about [\d.]+ dB at 1 m/);
  await shoot(page, '2-form-sub');
  await page.getByTestId('btn-add-curve').scrollIntoViewIfNeeded();
  await shoot(page, '3-form-sub-end');
  await page.getByTestId('btn-add-curve').click();

  const list = page.getByTestId('catalog-speaker-list');
  const card = list.locator('.spk-card-wrap', { hasText: 'sealed-floor-all' });
  await expect(card).toContainText('Estimated: loudest level');
  await expect(card).toContainText('≈');
  // It opens by itself, with what the labels mean
  await expect(card).toContainText('Simulated');
  await expect(card).toContainText('not to read decibels');
  await expect(card).toContainText('Size not given');
  await card.scrollIntoViewIfNeeded();
  await shoot(page, '4-catalog');

  await wss.closeSpeakerLibraryModal();
  await page.reload();
  await wss.waitForSimulationReady();
  await page.getByTestId('btn-add-sub-array').click();
  await page.getByTestId('sa-speaker-select').selectOption({ label: 'sealed-floor-all' });
  await expect(page.getByTestId('speaker-estimates')).toHaveText('Estimated: loudest level');
  await wss.waitForSimulationReady();
  await shoot(page, '5-placed');
});

test('every question answered leaves nothing estimated, and several curves come one by one', async ({
  page,
}) => {
  await openImport(page);
  await drop(page, 'sealed-free-all.txt', 'bandpass-spl-phase.txt');
  const type = async (id: string, text: string): Promise<void> => {
    await page.getByTestId(id).click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type(text);
  };
  await expect(page.getByTestId('btn-add-curve')).toHaveText(/1 more to go/);
  await type('curve-name', 'Kick');
  await page.getByTestId('curve-category').selectOption('point-source');
  await page.getByTestId('curve-place').selectOption('free');
  await type('curve-width', '57,5');
  await type('curve-height', '60');
  // Half an answer is named, and nothing is added
  await page.getByTestId('btn-add-curve').click();
  await expect(page.getByTestId('curve-size-error')).toHaveText('All three, or none');
  await expect(page.getByTestId('curve-form')).toBeVisible();
  await type('curve-depth', '70');
  await type('curve-h-deg', '90');
  await type('curve-v-deg', '60');
  await page.getByTestId('curve-level-from').selectOption('power');
  await page.getByTestId('btn-add-curve').click();
  await expect(page.getByTestId('curve-level-error')).toHaveText(/Type both/);
  await type('curve-watts', '500');
  await type('curve-low-hz', '45');
  await type('curve-high-hz', '180');
  await expect(page.getByTestId('curve-size-error')).toHaveCount(0);
  await expect(page.getByTestId('curve-result')).toContainText('from 45 to 180 Hz');
  await expect(page.getByTestId('curve-result')).not.toContainText('about');
  await shoot(page, '6-form-top');
  await page.getByTestId('btn-add-curve').click();

  // The next one starts with open questions
  await expect(page.getByTestId('curve-name')).toHaveValue('bandpass-spl-phase');
  await expect(page.getByTestId('curve-width')).toHaveValue('');
  await page.getByTestId('btn-skip-curve').click();
  await expect(page.getByTestId('curve-form')).toHaveCount(0);
  await page.getByTestId('tab-catalog').click();
  const list = page.getByTestId('catalog-speaker-list');
  const card = list.locator('.spk-card-wrap', { hasText: 'Kick' });
  await expect(card).toContainText('90° × 60°');
  await expect(card).not.toContainText('Estimated');
  await expect(list).not.toContainText('bandpass-spl-phase');
});

test('the form fits a phone', async ({ page }) => {
  await openImport(page);
  await page.setViewportSize({ width: 390, height: 780 });
  await drop(page, 'sealed-floor-all.txt');
  const form = page.getByTestId('curve-form');
  await expect(form).toBeVisible();
  expect(await form.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await shoot(page, '8-phone');
  await page.getByTestId('curve-result').scrollIntoViewIfNeeded();
  await shoot(page, '8b-phone-end');
  await page.getByTestId('btn-add-curve').click();
  await expect(page.getByTestId('catalog-speaker-list')).toContainText('sealed-floor-all');
  await shoot(page, '9-phone-catalog');
});

test('a file that is no curve says what to do instead', async ({ page }) => {
  await openImport(page);
  await drop(page, 'bandpass-impedance.txt');
  await expect(page.getByRole('status').filter({ hasText: 'Hornresp' })).toContainText(
    'File > Export > SPL + Phase',
  );
  await page.getByTestId('speaker-file-input').setInputFiles({
    name: 'letter.txt',
    mimeType: 'text/plain',
    buffer: fs.readFileSync(path.join(FIXTURES, 'README.md')),
  });
  await expect(page.getByText('No response curve in this file')).toBeVisible();
});

test('a loudspeaker from a data sheet asks for size and level instead of making them up', async ({
  page,
}) => {
  await openImport(page);
  await page.getByTestId('tab-spec-builder').click();
  await page.getByTestId('spec-name-input').fill('Sheet sub');
  await page.getByTestId('spec-category-select').selectOption('subwoofer');
  await page.getByTestId('spec-level-from').selectOption('continuous');
  await page.getByTestId('btn-create-spec-speaker').click();
  await expect(page.getByTestId('spec-level-error')).toBeVisible();
  await page.getByTestId('spec-level-db').click();
  await page.keyboard.type('136');
  await page.getByTestId('spec-place').selectOption('floor');
  await shoot(page, '7-builder');
  await page.getByTestId('btn-create-spec-speaker').click();
  const card = page
    .getByTestId('catalog-speaker-list')
    .locator('.spk-card-wrap', { hasText: 'Sheet sub' });
  await expect(card).toContainText('130 dB at 1 m');
  await expect(card).toContainText('Range not given in full');
  await expect(card).toBeInViewport();
  await expect(page.getByRole('status')).toContainText('press “+ Sub”');

  // Angles that nobody typed are no figures of a data sheet
  await page.getByTestId('tab-spec-builder').click();
  await page.getByTestId('spec-name-input').fill('Sheet top');
  await page.getByTestId('spec-category-select').selectOption('point-source');
  await page.getByTestId('spec-level-from').selectOption('unknown');
  await page.getByTestId('spec-h-deg').fill('75');
  await page.getByTestId('btn-create-spec-speaker').click();
  await expect(page.getByTestId('spec-coverage-error')).toHaveText('Both, or none');
  await page.getByTestId('spec-h-deg').fill('');
  await page.getByTestId('btn-create-spec-speaker').click();
  await expect(
    page.getByTestId('catalog-speaker-list').locator('.spk-card-wrap', { hasText: 'Sheet top' }),
  ).toContainText('Estimated: response, coverage, loudest level');
});
