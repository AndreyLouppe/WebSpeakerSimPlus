// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Browser tests of `docs/parity/features/F19-global-filter.md`: AC5. */

import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, test } from 'stagebus/doc-tools/e2e-coverage-fixture';
import type { WebSpeakerSimApp } from '../../src/ui/app-shell.js';
import { WSS_DYNAMIC_TEST_IDS as IDS } from '../../src/ui/test-ids.ts';
import { WSS_TEST_IDS, WssPageDriver } from './wss-page-driver.ts';

const CLUB = '/?preset=club-cardioid-pa';
const MAINS = 'grp-mains';

async function openClub(page: Page): Promise<WssPageDriver> {
  const wss = new WssPageDriver(page);
  await wss.goto(CLUB);
  return wss;
}

const readScene = (page: Page) =>
  page.evaluate(() => {
    const { scene } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!.store;
    const { globalFilter = null, solo = null } = scene;
    const muted = scene.dspGroups.filter(({ dsp }) => dsp.muted).map(({ id }) => id);
    return { globalFilter, solo, muted, groups: scene.dspGroups };
  });

/** Mean level of the audience in the top bar, of the map that stays. */
async function readMeanDb(wss: WssPageDriver, page: Page): Promise<number> {
  await wss.waitForSimulationReady();
  const text = await page.getByTestId(WSS_TEST_IDS.coverageMetrics).innerText();
  return Number(/Average\D*([\d.]+)/i.exec(text)?.[1]);
}

/** Middle of the first handle on the magnitudes, in the window. */
const findHandle = (page: Page) =>
  page.evaluate(() => {
    const app = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
    const panel = app.renderRoot.querySelector('wss-chart-panel')!;
    const chart = panel as unknown as {
      buildChartScene(): {
        axis: { bounds: { xMin: number; xMax: number; yMin: number; yMax: number } };
        eqOverlay?: {
          bands: { frequencyHz: number; gainDb: number; enabled: boolean }[];
          referenceZeroDbY: number;
        };
      };
    };
    const { axis, eqOverlay } = chart.buildChartScene();
    const band = eqOverlay?.bands.find(({ enabled }) => enabled);
    if (!eqOverlay || !band) return null;
    const { xMin, xMax, yMin, yMax } = axis.bounds;
    const box = panel.renderRoot.querySelector('canvas')!.getBoundingClientRect();
    const [left, right, top, bottom] = [52, 18, 12, 24];
    const share = Math.log(band.frequencyHz / xMin) / Math.log(xMax / xMin);
    const height = (eqOverlay.referenceZeroDbY + band.gainDb - yMin) / (yMax - yMin);
    return {
      x: box.left + left + share * (box.width - left - right),
      y: box.top + top + (1 - height) * (box.height - top - bottom),
    };
  });

test('AC5: the global filter by keyboard, with bypass, undo, reset and reload', async ({
  page,
}) => {
  const wss = await openClub(page);
  const before = await readMeanDb(wss, page);
  const row = page.getByTestId(WSS_TEST_IDS.sidebarGlobalFilter);
  await expect(row).toContainText('Flat');
  await row.getByRole('button').focus();
  await page.keyboard.press('Enter');
  const inspector = page.getByTestId(WSS_TEST_IDS.globalFilterInspector);
  await expect(inspector).toBeVisible();
  // On all loudspeakers at once, a delay and a polarity change no level: there are none
  await expect(inspector.getByText('Delay (ms)')).toBeHidden();
  await expect(inspector.getByText('Invert Polarity')).toBeHidden();
  await expect(inspector.getByLabel('Mute')).toBeHidden();

  const gain = page.getByTestId(WSS_TEST_IDS.globalGainDb);
  await gain.focus();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('-6.5');
  await page.keyboard.press('Enter');
  expect((await readScene(page)).globalFilter).toEqual({ gainDb: -6.5 });
  await expect.poll(() => readMeanDb(wss, page)).toBeCloseTo(before - 6.5, 0);

  await page.getByTestId(WSS_TEST_IDS.globalHpfTopology).selectOption('butterworth-24');
  const frequency = page.getByTestId(WSS_TEST_IDS.globalHpfFrequency);
  await frequency.focus();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('120');
  await page.keyboard.press('Tab');
  await page.getByTestId(WSS_TEST_IDS.globalAddEqBandBtn).click();
  await expect(page.getByTestId('global-eq-band-0')).toBeVisible();
  const { globalFilter } = await readScene(page);
  expect(globalFilter).toMatchObject({
    gainDb: -6.5,
    highPass: { topology: 'butterworth-24', frequencyHz: 120 },
    eqBands: [{ type: 'peaking', frequencyHz: 250, gainDb: -3 }],
  });
  await expect(row).toContainText('-6.5 dB · 2 filters');

  const line = page.getByTestId(WSS_TEST_IDS.filterStateLine);
  const bypass = page.getByTestId(WSS_TEST_IDS.globalBypassBtn);
  await expect(line).toBeHidden();
  await bypass.focus();
  await page.keyboard.press('Space');
  await expect(line).toHaveText('Bypassed: Global Filter');
  await expect(bypass).toHaveAttribute('aria-pressed', 'true');
  await expect(row).toContainText('Bypassed');
  await expect.poll(() => readMeanDb(wss, page)).toBeCloseTo(before, 1);

  await wss.waitForSimulationReady();
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('wss.workspace.v1') ?? ''))
    .toContain('"bypassed":true');
  await page.reload();
  await wss.waitForSimulationReady();
  await expect(line).toHaveText('Bypassed: Global Filter');

  await row.getByRole('button').click();
  await page.getByTestId(WSS_TEST_IDS.globalResetBtn).click();
  expect((await readScene(page)).globalFilter).toBeNull();
  await expect(page.getByTestId(WSS_TEST_IDS.globalResetBtn)).toBeDisabled();
  await page.keyboard.press('Control+z');
  await expect
    .poll(async () => (await readScene(page)).globalFilter)
    .toMatchObject({ gainDb: -6.5 });
});

test('AC5: a band of the global filter is dragged on the graph, in one undo step', async ({
  page,
}) => {
  const wss = await openClub(page);
  await page.getByTestId(WSS_TEST_IDS.sidebarGlobalFilter).getByRole('button').click();
  await page.getByTestId(WSS_TEST_IDS.globalAddEqBandBtn).click();
  await wss.waitForSimulationReady();
  const { groups } = await readScene(page);
  const from = (await findHandle(page))!;
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 5, { steps: 6 });
  await page.mouse.move(from.x + 90, from.y + 12, { steps: 6 });
  await page.mouse.up();
  const bandOf = async () => (await readScene(page)).globalFilter?.eqBands?.[0];
  const dragged = (await bandOf())!;
  expect(dragged.frequencyHz).toBeGreaterThan(400);
  expect(dragged.gainDb).toBeLessThan(-3);
  expect((await readScene(page)).groups).toEqual(groups);
  await page.keyboard.press('Control+z');
  await expect.poll(bandOf).toMatchObject({ frequencyHz: 250, gainDb: -3 });

  // Without effect, there is no handle to move by accident
  await page.getByTestId(WSS_TEST_IDS.globalBypassBtn).click();
  expect(await findHandle(page)).toBeNull();
});

test('AC5: solo and bypass of a group show in the map and are said', async ({ page }) => {
  const wss = await openClub(page);
  const { groups } = await readScene(page);
  const [mains, second, third] = groups;
  expect(mains.id).toBe(MAINS);
  const before = await readMeanDb(wss, page);
  const line = page.getByTestId(WSS_TEST_IDS.filterStateLine);
  const soloOf = (id: string) => page.getByTestId(IDS.groupSolo(id));

  // One that was muted by hand before
  await page.getByTestId(IDS.treeRow('grp', second.id)).locator('.sbus-tree-toggle-btn').click();
  await soloOf(third.id).focus();
  await page.keyboard.press('Space');
  await expect(soloOf(third.id)).toHaveAttribute('aria-pressed', 'true');
  await expect(line).toHaveText(`Solo: ${third.name}`);
  expect((await readScene(page)).muted).toEqual([mains.id, second.id]);
  expect(Math.abs((await readMeanDb(wss, page)) - before)).toBeGreaterThan(0.3);
  await soloOf(mains.id).click();
  await expect(line).toHaveText(`Solo: ${mains.name}, ${third.name}`);
  await soloOf(third.id).click();
  await soloOf(mains.id).click();
  await expect(line).toBeHidden();
  expect((await readScene(page)).muted).toEqual([second.id]);

  // A switch that is moved by hand ends it, and the others stay as they are
  await soloOf(third.id).click();
  await page.getByTestId(IDS.treeRow('grp', mains.id)).locator('.sbus-tree-toggle-btn').click();
  await expect(line).toBeHidden();
  expect((await readScene(page)).muted).toEqual([second.id]);

  await page.getByTestId(IDS.treeRow('grp', mains.id)).locator('.sbus-tree-row-select').click();
  await page.getByTestId(WSS_TEST_IDS.groupBypassBtn).click();
  await expect(line).toHaveText(`Bypassed: ${mains.name}`);
  await expect(page.getByTestId(IDS.treeRow('grp', mains.id))).toContainText('Bypassed');
  await soloOf(mains.id).click();
  await expect(line).toHaveText(`Solo: ${mains.name} · Bypassed: ${mains.name}`);
  await soloOf(mains.id).click();
  // The end of the solo, its start, and the bypass: a step each
  const bypassed = `Bypassed: ${mains.name}`;
  for (const text of [`Solo: ${mains.name} · ${bypassed}`, bypassed]) {
    await page.keyboard.press('Control+z');
    await expect(line).toHaveText(text);
  }
  await page.keyboard.press('Control+z');
  await expect(line).toBeHidden();
});

const REW = [
  'Filter Settings file',
  '',
  'Filter  1: ON  PK       Fc   63.0 Hz  Gain  -5.0 dB  Q  4.00',
  'Filter  2: ON  PK       Fc   1,250 Hz  Gain  -3.5 dB  Q  8.00',
  'Filter  3: ON  Modal    Fc   45.0 Hz  Gain  -6.0 dB  Q  5.0',
  'Filter  4: ON  None',
].join('\r\n');
const asFile = (name: string, text: string) => ({
  name,
  mimeType: 'text/plain',
  buffer: Buffer.from(text, 'utf8'),
});

test('AC5: a text of filters is announced, replaced, undone, and saved as three kinds of file', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openClub(page);
  await page.getByTestId(IDS.treeRow('grp', MAINS)).locator('.sbus-tree-row-select').click();
  const menu = page.getByTestId(WSS_TEST_IDS.filtersMenuBtn);
  const input = page.getByTestId(WSS_TEST_IDS.filtersFileInput);
  const message = page.getByTestId(WSS_TEST_IDS.filtersMessage);
  const before = (await readScene(page)).groups;

  await menu.click();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId(WSS_TEST_IDS.filtersImportBtn).click();
  await (await chooser).setFiles(asFile('left.txt', REW));
  const text = page.getByTestId(WSS_TEST_IDS.filtersImportText);
  await expect(text).toContainText('2 filters. 1 line left out: "Filter 3: ON Modal');
  await expect(text).toContainText('As they are: gain, delay, polarity, high-pass, low-pass.');
  expect((await readScene(page)).groups).toEqual(before);
  const replace = page.getByTestId(WSS_TEST_IDS.filtersReplaceBtn);
  await expect(replace).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(text).toBeHidden();
  await expect(menu).toBeFocused();

  await input.setInputFiles(asFile('left.txt', REW));
  await expect(replace).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(message).toContainText('Undo brings the old ones back');
  const [mains, ...others] = (await readScene(page)).groups;
  expect(mains.dsp.eqBands.map(({ frequencyHz, gainDb }) => [frequencyHz, gainDb])).toEqual([
    [63, -5],
    [1250, -3.5],
  ]);
  expect([mains.dsp.highPass, others]).toEqual([before[0].dsp.highPass, before.slice(1)]);

  await menu.click();
  await page.getByTestId(WSS_TEST_IDS.filtersCopyTextBtn).click();
  await expect(message).toContainText('Copied: ');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    'ON PK Fc 63.0 Hz Gain -5.0 dB Q 4.00',
  );
  await menu.click();
  let download = page.waitForEvent('download');
  await page.getByTestId(WSS_TEST_IDS.filtersExportFrdBtn).click();
  expect((await download).suggestedFilename()).toMatch(/-filters\.frd$/);
  await menu.click();
  download = page.waitForEvent('download');
  await page.getByTestId(WSS_TEST_IDS.filtersExportBtn).click();
  const saved = await download;
  expect(saved.suggestedFilename()).toMatch(/\.wss-filter\.json$/);
  const json = await readFile(await saved.path(), 'utf8');

  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await readScene(page)).groups).toEqual(before);

  // A file that cannot be read changes nothing
  for (const [name, content, reason] of [
    ['damaged.wss-filter.json', json.slice(0, 200), 'damaged'],
    ['tops.xgfb', 'anything', 'format is not public'],
    ['photo.jpg', '\u0000\u0001', 'No filter found'],
  ] as const) {
    await input.setInputFiles(asFile(name, content));
    await expect(message).toContainText(reason);
    await expect(message).toContainText('Nothing was changed');
  }
  expect((await readScene(page)).groups).toEqual(before);

  // Neither a message nor a file that waits for `Replace` goes over to another group
  const [, second] = before;
  const selectGroup = (id: string) =>
    page.getByTestId(IDS.treeRow('grp', id)).locator('.sbus-tree-row-select').click();
  await selectGroup(second.id);
  await expect(message).toBeHidden();
  await input.setInputFiles(asFile('left.txt', REW));
  await expect(text).toContainText(second.name);
  await selectGroup(MAINS);
  await expect(text).toBeHidden();

  // The file of the group, on the whole system
  await page.getByTestId(WSS_TEST_IDS.sidebarGlobalFilter).getByRole('button').click();
  await expect(message).toBeHidden();
  await input.setInputFiles(asFile('tops.wss-filter.json', json));
  await expect(text).toContainText('delay and polarity are left out');
  await page.getByTestId(IDS.treeRow('grp', MAINS)).locator('.sbus-tree-row-select').click();
  await expect(text).toBeHidden();
  await page.getByTestId(WSS_TEST_IDS.sidebarGlobalFilter).getByRole('button').click();
  await input.setInputFiles(asFile('tops.wss-filter.json', json));
  await replace.click();
  expect((await readScene(page)).globalFilter?.eqBands).toHaveLength(2);
});

for (const [width, height] of [
  [1280, 720],
  [800, 600],
]) {
  test(`everything can be reached at ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openClub(page);
    const isInside = async (testId: string): Promise<void> => {
      const target = page.getByTestId(testId);
      await target.scrollIntoViewIfNeeded();
      const box = (await target.boundingBox())!;
      expect(box.x, testId).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, testId).toBeLessThanOrEqual(width);
      expect(box.y + box.height, testId).toBeLessThanOrEqual(height);
    };
    await isInside(IDS.groupSolo(MAINS));
    await page.getByTestId(IDS.groupSolo(MAINS)).click();
    await isInside(WSS_TEST_IDS.sidebarGlobalFilter);
    await page.getByTestId(WSS_TEST_IDS.sidebarGlobalFilter).getByRole('button').click();
    await page.getByTestId(WSS_TEST_IDS.globalBypassBtn).click();
    await isInside(WSS_TEST_IDS.filterStateLine);
    await page.getByTestId(WSS_TEST_IDS.filtersMenuBtn).click();
    for (const id of [WSS_TEST_IDS.filtersExportBtn, WSS_TEST_IDS.filtersImportBtn]) {
      await isInside(id);
    }
  });
}
