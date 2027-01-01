// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** F36: from a plan over an AI of one's own into the form, and back when the recipe is wrong. */

import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { WssPageDriver } from './wss-page-driver.js';

const SHOTS = process.env.F36_SHOTS;
const shoot = async (page: Page, name: string): Promise<void> => {
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};

const readExample = (name: string): string =>
  fs.readFileSync(path.resolve(`skills/speaker-recipe/examples/${name}.json`), 'utf8');
const own = (name: string, title: string): string =>
  readExample(name).replace(/"name": "Example [^"]+"/, `"name": "${title}"`);

const openPaste = async (page: Page): Promise<void> => {
  const wss = new WssPageDriver(page);
  await wss.goto('/');
  await wss.openSpeakerLibraryModal();
  await page.getByTestId('tab-plan').click();
  await page.getByTestId('plan-paste-open').click();
};
const readAnswer = async (page: Page, text: string): Promise<void> => {
  await page.getByTestId('plan-paste').fill(text);
  await page.getByTestId('btn-read-plan').click();
};

test.describe('with a clipboard', () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

  test('the instructions go out, a wrong answer goes back, a right one fills in the form', async ({
    page,
  }) => {
    await openPaste(page);
    const clipboard = (): Promise<string> => page.evaluate(() => navigator.clipboard.readText());
    await page.getByTestId('btn-copy-ai-instructions').click();
    await expect(page.getByTestId('ai-instructions-status')).toHaveText('Copied.');
    const instructions = await clipboard();
    expect(instructions).toContain('# Write a loudspeaker recipe');
    expect(instructions).toContain('"type": "tapped-horn"');
    await shoot(page, '1-copied');

    // The first mistake that everybody makes
    await readAnswer(page, instructions);
    await expect(page.getByTestId('plan-paste-error')).toContainText('the instructions themselves');
    await expect(page.getByTestId('btn-copy-refusal')).toHaveCount(0);

    await readAnswer(page, `Here you go:\n${own('reflex', 'My box').replace('"reOhm"', '"re"')}`);
    await expect(page.getByTestId('plan-paste-error')).toContainText('no field “re”');
    await page.getByTestId('btn-copy-refusal').click();
    await expect(page.getByTestId('copy-refusal-status')).toContainText('into the same chat');
    expect(await clipboard()).toMatch(/refused this recipe: “driver” has no field “re”.*again/s);
    await shoot(page, '2-refused');

    // The whole chat, with the instructions and their examples
    const answer = `Here you go:\n\n\`\`\`json\n${own('reflex', 'My box')}\n\`\`\`\n\nCopy this answer.`;
    await readAnswer(page, `${instructions}\n\n${answer}`);
    await expect(page.getByTestId('plan-name')).toHaveValue('My box');
    await expect(page.getByTestId('plan-paste')).toBeHidden();
    await expect(page.getByTestId('plan-result')).toContainText('Up to 1');
    await expect(page.getByTestId('plan-assumed')).toContainText('Port length: 30 cm');
    await expect(page.getByTestId('btn-add-plan')).toHaveText('Add to my library');
  });
});

test('two recipes of one answer come one after the other', async ({ page }) => {
  await openPaste(page);
  await readAnswer(
    page,
    `${own('tapped-horn', 'My sub')}\nand\n${own('top-three-ways', 'My top')}`,
  );
  await expect(page.getByTestId('plan-name')).toHaveValue('My sub');
  await expect(page.getByTestId('btn-add-plan')).toContainText('1 more to go');
  await page.getByTestId('btn-add-plan').click();
  await expect(page.getByTestId('plan-name')).toHaveValue('My top');
  await expect(page.getByTestId('plan-kind')).toHaveValue('top');
  await expect(page.getByTestId('plan-result')).toContainText('sets the limit');
});

test('a recipe that cannot be calculated fills in the form and says what to ask for', async ({
  page,
}) => {
  await openPaste(page);
  const recipe = JSON.parse(own('reflex', 'My box')) as { driver: Record<string, unknown> };
  delete recipe.driver.fsHz;
  delete recipe.driver.qes;
  await readAnswer(page, JSON.stringify(recipe));
  await expect(page.getByTestId('plan-paste-error')).toContainText('“My box”: The driver needs Fs');
  await expect(page.getByTestId('btn-copy-refusal')).toBeVisible();
  await expect(page.getByTestId('plan-name')).toHaveValue('My box');
  await expect(page.getByTestId('plan-blTm')).toHaveValue('25');

  // The corrected answer takes its place: nothing broken waits behind it
  await page.getByTestId('btn-read-plan').click();
  await expect(page.getByTestId('btn-add-plan')).toHaveText('Add to my library');
  await readAnswer(page, own('reflex', 'My box'));
  await expect(page.getByTestId('plan-result')).toContainText('Up to 1');
  await expect(page.getByTestId('btn-add-plan')).toHaveText('Add to my library');
  await page.getByTestId('btn-add-plan').click();
  await expect(page.getByTestId('plan-name')).toBeHidden();
  await expect(page.getByText('“My box”').first()).toBeVisible();
});

test('a corrected recipe is taken in place of the old one, and the app says so', async ({
  page,
}) => {
  await openPaste(page);
  const old = { ...(JSON.parse(own('reflex', 'My box')) as object), maker: 'Old' };
  await readAnswer(page, `${JSON.stringify(old)}\nCorrected:\n${own('reflex', 'My box')}`);
  await expect(page.getByTestId('btn-add-plan')).toHaveText('Add to my library');
  await expect(page.locator('.status')).toContainText('more than one version of “My box”');
});

test('without a clipboard the text can be selected by hand, also on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined });
  });
  await openPaste(page);
  await page.getByTestId('btn-copy-ai-instructions').focus();
  await page.keyboard.press('Enter');
  const text = page.getByTestId('ai-instructions-text');
  await expect(text).toBeVisible();
  await text.focus();
  const selected = await text.evaluate((field: HTMLTextAreaElement) =>
    field.value.slice(field.selectionStart, field.selectionEnd),
  );
  expect(selected).toContain('# Write a loudspeaker recipe');
  expect(selected.trimEnd().endsWith('```')).toBe(true);
  await shoot(page, '3-phone');
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});
