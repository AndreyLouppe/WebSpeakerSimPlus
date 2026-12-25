// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Browser tests of `docs/parity/features/F02-summation-mode.md`: AC10, the controls of the Analysis
 * popover, and what the magnitude tab says. The levels are checked in
 * `tests/parity/F02-summation-mode.test.ts`.
 */

import type { Locator, Page } from '@playwright/test';
import { expect, test } from 'stagebus/doc-tools/e2e-coverage-fixture';
import { WssPageDriver } from './wss-page-driver.ts';

const analysisButton = (page: Page): Locator => page.getByTestId('btn-analysis-popover');
const summationSelect = (page: Page): Locator => page.getByTestId('analysis-summation-select');
const transitionInput = (page: Page): Locator => page.getByTestId('analysis-transition-hz');
const metrics = (page: Page): Locator => page.getByTestId('coverage-metrics');
const chartNote = (page: Page): Locator => page.getByTestId('chart-summation-note');

async function openClub(page: Page): Promise<WssPageDriver> {
  const wss = new WssPageDriver(page);
  await wss.goto('/?preset=club-cardioid-pa');
  await wss.waitForUiSettled();
  return wss;
}

test('chooses the summation between sources, with undo, redo and a reload', async ({ page }) => {
  const wss = await openClub(page);
  await wss.selectBand('hz-1000');
  await wss.setAnalysisBandwidth('third');
  await wss.waitForUiSettled();
  const button = analysisButton(page);
  await expect(button).toHaveText('1/3 oct');
  await expect(chartNote(page)).toHaveCount(0);
  const coherentMetrics = (await metrics(page).textContent()) ?? '';

  await button.click();
  await expect(summationSelect(page)).toHaveValue('coherent');
  await expect(transitionInput(page)).toBeDisabled();
  await expect(transitionInput(page)).toHaveValue('250');

  await summationSelect(page).selectOption('power');
  await expect(button).toHaveText('1/3 oct · Power');
  await expect(transitionInput(page)).toBeDisabled();
  await expect(metrics(page)).not.toHaveText(coherentMetrics);

  await summationSelect(page).selectOption('hybrid');
  await expect(button).toHaveText('1/3 oct · Hybrid');
  await expect(transitionInput(page)).toBeEnabled();
  await expect(chartNote(page)).toContainText('Hybrid');
  await transitionInput(page).fill('8000');
  await transitionInput(page).press('Enter');
  // One octave is far below 8 kHz: the band adds with phase again
  await expect(metrics(page)).toHaveText(coherentMetrics);
  await button.click();
  await expect(summationSelect(page)).not.toBeVisible();

  const undo = page.getByTestId('btn-undo');
  await undo.click();
  await expect(transitionInput(page)).toHaveValue('250');
  await undo.click();
  await expect(button).toHaveText('1/3 oct · Power');
  await undo.click();
  await expect(button).toHaveText('1/3 oct');
  await expect(metrics(page)).toHaveText(coherentMetrics);
  for (const _ of [1, 2, 3]) await page.getByTestId('btn-redo').click();
  await expect(button).toHaveText('1/3 oct · Hybrid');

  // The autosave waits 220 ms
  await page.waitForTimeout(350);
  await page.reload();
  await wss.waitForSimulationReady();
  await expect(button).toHaveText('1/3 oct · Hybrid');
  await expect(transitionInput(page)).toHaveValue('8000');
  await expect(chartNote(page)).toContainText('Hybrid');
});

test('keeps the transition within 20 Hz to 20 kHz and ignores an empty field', async ({ page }) => {
  const wss = await openClub(page);
  await wss.setSummation('hybrid');
  await analysisButton(page).click();
  const input = transitionInput(page);
  for (const [typed, kept] of [
    ['400', '400'],
    ['5', '20'],
    ['3', '20'],
    ['', '20'],
    ['99999', '20000'],
  ]) {
    await input.fill(typed);
    await input.press('Tab');
    await expect(input).toHaveValue(kept);
  }
});

for (const [width, height] of [
  [1440, 900],
  [1280, 720],
]) {
  test(`stays on one line of 40 px at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const wss = await openClub(page);
    await wss.selectBand('hz-12500');
    await wss.setAnalysisBandwidth('third');
    for (const mode of ['coherent', 'hybrid', 'power'] as const) {
      await wss.setSummation(mode);
      const text = analysisButton(page).locator('.sbus-pill-val');
      expect(
        await text.evaluate((el) => el.scrollWidth - el.clientWidth),
        `${mode}: the button shows its whole text`,
      ).toBeLessThanOrEqual(0);
      const row = await page.getByTestId('app-topbar').evaluate((bar) => {
        const shown = [...bar.querySelectorAll('button, select')]
          .filter((item) => !item.closest('[popover]'))
          .map((item) => item.getBoundingClientRect())
          .filter((box) => box.width > 0);
        const middles = shown.map((box) => box.top + box.height / 2);
        return {
          count: shown.length,
          height: bar.getBoundingClientRect().height,
          overflowPx: bar.scrollWidth - bar.clientWidth,
          right: Math.max(...shown.map((box) => box.right)),
          spreadPx: Math.max(...middles) - Math.min(...middles),
        };
      });
      expect(row.count).toBeGreaterThan(8);
      expect(row.height).toBe(40);
      expect(row.overflowPx).toBeLessThanOrEqual(0);
      expect(row.right).toBeLessThanOrEqual(width);
      expect(row.spreadPx).toBeLessThan(3);
    }
  });
}
