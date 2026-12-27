// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Browser tests of `docs/parity/features/F12-report.md`: AC5 to AC10. The texts of the report are
 * checked in `src/report/*.test.ts`.
 */

import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import type { Browser, Locator, Page, TestInfo } from '@playwright/test';
import { expect, test } from 'stagebus/doc-tools/e2e-coverage-fixture';
import { WSS_DYNAMIC_TEST_IDS } from '../../src/ui/test-ids.ts';
import { WSS_TEST_IDS, WssPageDriver } from './wss-page-driver.ts';

const { scenePopoverBtn, openReportBtn, reportModal, printReportBtn, downloadReportBtn } =
  WSS_TEST_IDS;
/** Printable widths of landscape paper with margins of 10 mm, in CSS pixels. */
const LETTER_WIDTH = 980;
const CLUB_NAME = 'Live Club — 12" Mains + Cardioid Subs + Front Fills';

const report = (page: Page) => page.frameLocator('[data-testid="report-preview"]');

async function openClub(page: Page): Promise<WssPageDriver> {
  const wss = new WssPageDriver(page);
  await wss.goto('/?preset=club-cardioid-pa');
  return wss;
}

async function openReport(page: Page): Promise<void> {
  await page.getByTestId(scenePopoverBtn).click();
  await page.getByTestId(openReportBtn).click();
  // Enabled once the preview is a frame: a frame locator fails at once on the text shown before
  await expect(page.getByTestId(printReportBtn)).toBeEnabled();
  await expect(report(page).locator('h1')).toBeVisible();
}

async function closeReport(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(page.getByTestId(reportModal)).toBeHidden();
}

/** Saves the report and returns the path of the file, with the name the browser proposed. */
async function download(page: Page, info: TestInfo): Promise<{ path: string; name: string }> {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId(downloadReportBtn).click(),
  ]);
  const path = info.outputPath('report.html');
  await file.saveAs(path);
  return { path, name: file.suggestedFilename() };
}

/** Opens the downloaded file by itself, without any network. */
async function openFile(browser: Browser, path: string) {
  const context = await browser.newContext({
    offline: true,
    viewport: { width: LETTER_WIDTH, height: 700 },
  });
  const page = await context.newPage();
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  await page.goto(pathToFileURL(path).href);
  return { context, page, requests };
}

const cellsOfRow = (scope: Locator | ReturnType<typeof report>, name: string) =>
  scope.locator('tr', { has: scope.locator(`td:text-is("${name}")`) }).locator('td');

test('opens from the Scene menu, keeps the ticked sections, disables with none', async ({
  page,
}) => {
  await openClub(page);
  await openReport(page);
  const sections = report(page).locator('section');
  await expect(sections).toHaveCount(9);
  await expect(report(page).locator('img')).toHaveCount(3);

  const tick = (id: string) => page.getByTestId(WSS_DYNAMIC_TEST_IDS.reportInclude(id));
  await expect(page.locator('wss-report-modal').getByRole('checkbox')).toHaveCount(9);
  await tick('pictures').uncheck();
  await expect(sections).toHaveCount(8);
  await closeReport(page);
  await openReport(page);
  await expect(tick('pictures')).not.toBeChecked();
  await expect(sections).toHaveCount(8);

  for (const box of await page.locator('wss-report-modal').getByRole('checkbox').all()) {
    await box.uncheck();
  }
  await expect(page.getByTestId(printReportBtn)).toBeDisabled();
  await expect(page.getByTestId(downloadReportBtn)).toBeDisabled();
});

test('Escape closes it from inside the preview too, and the focus goes back', async ({ page }) => {
  await openClub(page);
  await openReport(page);
  await report(page).locator('h1').click();
  await closeReport(page);
  await expect(page.getByTestId(scenePopoverBtn)).toBeFocused();
  await openReport(page);
  await page.getByTestId(WSS_DYNAMIC_TEST_IDS.reportInclude('zones')).focus();
  await closeReport(page);
  await expect(page.getByTestId(scenePopoverBtn)).toBeFocused();
});

test('AC5: names with markup stay text and run nothing', async ({ page, browser }, info) => {
  await openClub(page);
  const name = '"><script>window.top.pwned=1</script><img src="/pwned" onerror="alert(1)">';
  await page.evaluate((hostile) => {
    const app = document.querySelector('web-speaker-sim-app') as unknown as {
      store: {
        scene: { pointSources: { name: string }[] };
        replaceProject: (scene: unknown, isUndoable: boolean) => void;
      };
    };
    const { scene } = app.store;
    const pointSources = scene.pointSources.map((s) => ({ ...s, name: hostile }));
    app.store.replaceProject({ ...scene, name: hostile, pointSources }, true);
  }, name);
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  page.on('dialog', () => requests.push('dialog'));

  await openReport(page);
  await expect(report(page).locator('h1')).toContainText(name);
  await expect(report(page).locator('script')).toHaveCount(0);
  await expect(report(page).locator('img')).toHaveCount(3);
  const { path } = await download(page, info);
  const file = await openFile(browser, path);
  await expect(file.page.locator('h1')).toContainText(name);
  await expect(file.page.locator('script')).toHaveCount(0);
  expect(await page.evaluate(() => 'pwned' in window)).toBe(false);
  expect(requests.filter((url) => url === 'dialog' || url.includes('pwned'))).toEqual([]);
  expect(
    file.requests.filter((url) => !url.startsWith('file:') && !url.startsWith('data:')),
  ).toEqual([]);
  await file.context.close();
});

test('AC6, AC8, AC10: the file stands alone and prints on landscape pages', async ({
  page,
  browser,
}, info) => {
  await openClub(page);
  const start = Date.now();
  await openReport(page);
  expect(Date.now() - start).toBeLessThan(2000);
  const { path, name } = await download(page, info);
  expect(name).toBe('live-club-12-mains-cardioid-subs-front-fills-report.html');
  expect((await readFile(path)).length).toBeLessThan(10_000_000);

  const file = await openFile(browser, path);
  const images = file.page.locator('img');
  await expect(images).toHaveCount(3);
  expect(
    await images.evaluateAll((all) => all.map((i) => (i as HTMLImageElement).naturalWidth)),
  ).toEqual([1800, 1800, 1800]);

  await file.page.emulateMedia({ media: 'print' });
  const widest = await file.page
    .locator('table')
    .evaluateAll((tables) => Math.max(...tables.map((t) => t.getBoundingClientRect().right)));
  expect(widest).toBeLessThanOrEqual(LETTER_WIDTH);
  const styles = await file.page.evaluate(() => ({
    head: getComputedStyle(document.querySelector('thead')!).display,
    row: getComputedStyle(document.querySelector('tr')!).breakInside,
    figure: getComputedStyle(document.querySelector('figure')!).breakInside,
  }));
  expect(styles).toEqual({ head: 'table-header-group', row: 'avoid', figure: 'avoid' });

  const pdf = await file.page.pdf({
    preferCSSPageSize: true,
    path: info.outputPath('report.pdf'),
  });
  const boxes = [...pdf.toString('latin1').matchAll(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/g)];
  expect(boxes.length).toBeGreaterThan(0);
  for (const [, width, height] of boxes) expect(Number(width)).toBeGreaterThan(Number(height));
  await file.context.close();
});

/** Replaces `print` of the preview, and notes the title of the page at each call. */
async function stubPrint(page: Page, fails: boolean): Promise<void> {
  await page.getByTestId(WSS_TEST_IDS.reportPreview).evaluate((frame, isFailing) => {
    const calls: string[] = [];
    Object.assign(window, { printCalls: calls });
    (frame as HTMLIFrameElement).contentWindow!.print = () => {
      calls.push(document.title);
      if (isFailing) throw new Error('no printer');
    };
  }, fails);
}

const printCalls = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { printCalls: string[] }).printCalls);

for (const fails of [false, true]) {
  test(`AC7: prints the preview once under its title${fails ? ', also on failure' : ''}`, async ({
    page,
  }) => {
    await openClub(page);
    await openReport(page);
    await expect(report(page).locator('img')).toHaveCount(3);
    const pageTitle = await page.title();
    await stubPrint(page, fails);
    await page.getByTestId(printReportBtn).click();

    const [title, ...rest] = await printCalls(page);
    expect(rest).toEqual([]);
    expect(title).toContain(`${CLUB_NAME} - report `);
    await expect(page).toHaveTitle(pageTitle);
    const alert = page.locator('wss-report-modal').getByRole('alert');
    await expect(alert).toHaveText(
      fails ? 'Printing is not available here. Download the .html and print it from there.' : '',
    );
  });
}

test('AC9: the figures are those of the top bar and the inspectors', async ({ page }) => {
  const wss = await openClub(page);
  const metrics = await page.getByTestId(WSS_TEST_IDS.coverageMetrics).innerText();
  const [, mean] = /Average\s*([\d.]+)/i.exec(metrics)!;
  const [, share] = /±3 dB\s*(\d+)%/i.exec(metrics)!;
  await wss.selectVirtualMic('mic-foh');
  const readout = await page.getByTestId('mic-predicted-readout').innerText();
  const levels = [/([\d.]+)\s*dBA/, /([\d.]+)\s*dBC/, /([\d.]+)\s*ms/].map(
    (pattern) => pattern.exec(readout)![1],
  );
  await wss.selectSubArray('sa-center-cardioid');
  const delays = await page
    .getByTestId('sa-schedule-row')
    .locator('td:nth-child(6)')
    .allInnerTexts();

  await openReport(page);
  const doc = report(page);
  await expect(cellsOfRow(doc, 'Mean level').nth(1)).toHaveText(`${mean} dBA`);
  await expect(cellsOfRow(doc, 'Within ±3 dB of the mean').nth(1)).toHaveText(`${share} %`);
  expect((await cellsOfRow(doc, 'FOH Mix Position').allInnerTexts()).slice(4)).toEqual(levels);
  expect(
    await doc.locator('section[data-section="sub-arrays"] tbody td:nth-child(9)').allInnerTexts(),
  ).toEqual(delays);
});
