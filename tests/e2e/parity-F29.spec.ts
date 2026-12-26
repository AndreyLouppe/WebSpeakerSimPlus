// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Browser tests of `docs/parity/features/F29-broadband-precision.md`: AC7, with several real workers. */

import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from 'stagebus/doc-tools/e2e-coverage-fixture';
import type { ProjectStore } from '../../src/model/project-store.js';
import type { SessionStorageRepository } from '../../src/model/session-storage.js';
import type { SimulationController, SimulationSnapshot } from '../../src/physics/sim-controller.js';
import { WSS_TEST_IDS as ID, WssPageDriver } from './wss-page-driver.ts';

interface App {
  readonly store: ProjectStore;
  readonly simController: SimulationController;
}

const SESSION_KEY = 'wss.workspace.v1';
const STANDARD_ERROR = 'Within 0.6 dB at 999 places of 1000, 0.15 dB as a rule (dBA)';
const OLD_ERROR = 'Within 3.3 dB at 999 places of 1000, 0.8 dB as a rule (dBA)';

// A machine with two cores has one worker
test.beforeEach(({ page }) =>
  page.addInitScript(() => {
    Object.defineProperty(navigator, 'hardwareConcurrency', { value: 4 });
  }),
);

async function openClub(page: Page): Promise<WssPageDriver> {
  const wss = new WssPageDriver(page);
  await wss.goto('/?preset=club-cardioid-pa');
  expect(page.workers().length).toBe(3);
  return wss;
}

const openAnalysis = async (page: Page): Promise<void> => {
  await page.getByTestId(ID.analysisPopoverBtn).click();
  await expect(page.getByTestId(ID.analysisSummationSelect)).toBeVisible();
};

const closePanel = async (page: Page): Promise<void> => {
  await page.keyboard.press('Escape');
  await expect(page.getByTestId(ID.analysisSummationSelect)).toBeHidden();
};

const readPrecision = (page: Page): Promise<number | undefined> =>
  page.evaluate(() => {
    const app = document.querySelector('web-speaker-sim-app') as unknown as App;
    return app.store.scene.broadbandPrecision;
  });

/** The fine map in force, once nothing is left to compute. */
async function readMap(page: Page) {
  await new WssPageDriver(page).waitForUiSettled();
  return page.evaluate(() => {
    const app = document.querySelector('web-speaker-sim-app') as unknown as App & {
      readonly snapshot: SimulationSnapshot;
    };
    const { splDb, stats } = app.snapshot.planGrid!;
    return {
      splDb: Array.from(splDb),
      meanDb: stats.meanAudienceSplDb,
      share: stats.homogeneityPlusMinus3DbPercent,
      sectionDb: Array.from(app.snapshot.sectionGrid!.splDb),
    };
  });
}

/** Turns the session into one that an older version has saved. */
const forgetMark = (page: Page): Promise<void> =>
  page.evaluate((key) => {
    const session = JSON.parse(localStorage.getItem(key)!) as Record<string, unknown>;
    delete session.finerBroadband;
    localStorage.setItem(key, JSON.stringify(session));
    // Older versions write no copy for the tab
    sessionStorage.removeItem(key);
  }, SESSION_KEY);

const readSession = (page: Page): Promise<Record<string, unknown> | null> =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null'), SESSION_KEY);

test('chooses, undoes and reloads a precision, for broadband only', async ({ page }) => {
  const wss = await openClub(page);
  const standard = await readMap(page);
  await openAnalysis(page);
  const select = page.getByTestId(ID.broadbandPrecisionSelect);
  const error = page.getByTestId(ID.broadbandPrecisionError);
  await expect(select).toHaveValue('8');
  await expect(select.locator('option')).toHaveText([
    'Draft (4 tones per 1/3 octave)',
    'Standard (8)',
    'High (16)',
    'Very high (32)',
    'As before (1)',
  ]);
  await expect(error).toHaveText(STANDARD_ERROR);
  await expect(page.getByTestId(ID.broadbandOldNote)).toHaveCount(0);

  await select.selectOption('1');
  await expect(error).toHaveText(OLD_ERROR);
  await closePanel(page);
  await expect(page.getByTestId(ID.analysisPopoverBtn)).toHaveText('Wide · As before');
  const before = await readMap(page);
  const largest = (a: readonly number[], b: readonly number[]): number =>
    Math.max(...a.map((level, i) => Math.abs(level - b[i])));
  expect(largest(before.splDb, standard.splDb)).toBeGreaterThan(1);
  expect(largest(before.sectionDb, standard.sectionDb)).toBeGreaterThan(1);

  // One step back and forward
  await page.keyboard.press('Control+z');
  expect(await readPrecision(page)).toBeUndefined();
  expect(await readMap(page)).toEqual(standard);
  await page.keyboard.press('Control+Shift+z');
  expect(await readPrecision(page)).toBe(1);

  await expect
    .poll(
      async () =>
        ((await readSession(page))?.scene as { broadbandPrecision?: number })?.broadbandPrecision,
    )
    .toBe(1);
  await wss.goto('/');
  expect(await readPrecision(page)).toBe(1);
  expect(await readMap(page)).toEqual(before);

  await wss.selectBand('hz-1000');
  await openAnalysis(page);
  await expect(select).toHaveCount(0);
  await expect(page.getByTestId(ID.analysisPopoverBtn)).not.toContainText('As before');
});

for (const [width, height] of [
  [1280, 720],
  [800, 600],
]) {
  test(`tells of an old project once, at ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const wss = await openClub(page);
    await page.evaluate(() => {
      const app = document.querySelector('web-speaker-sim-app') as unknown as App;
      app.store.setDriveOffsetDb(-5);
    });
    await expect.poll(async () => (await readSession(page))?.finerBroadband).toBe(true);
    await wss.goto('/');
    const note = page.getByTestId(ID.broadbandOldNote);
    await openAnalysis(page);
    await expect(note).toHaveCount(0);

    await forgetMark(page);
    await wss.goto('/');
    await expect(page.getByTestId(ID.toastBanner)).toHaveText(/Broadband levels are finer than/);
    const broadband = await page.evaluate(() => {
      const app = document.querySelector('web-speaker-sim-app') as unknown as App;
      return app.store.scene.bandSelection;
    });
    // Not shown with a single band, so closing the panel there does not count as read
    await wss.selectBand('hz-1000');
    await openAnalysis(page);
    await expect(note).toHaveCount(0);
    // Another band before the browser reports the closing: `toggle` comes a moment later
    await page.evaluate((selection) => {
      const app = document.querySelector('web-speaker-sim-app') as unknown as App;
      const find = (root: ParentNode): HTMLElement | null => {
        const found = root.querySelector<HTMLElement>('#wss-analysis-popover');
        if (found) return found;
        for (const { shadowRoot } of root.querySelectorAll('*')) {
          const inside = shadowRoot && find(shadowRoot);
          if (inside) return inside;
        }
        return null;
      };
      find(document)!.hidePopover();
      app.store.setBandSelection(selection);
    }, broadband);
    await expect(page.getByTestId(ID.analysisSummationSelect)).toBeHidden();
    // Marked on the button, before anything is opened
    const mark = page.getByTestId(ID.broadbandNoteMark);
    await expect(mark).toBeInViewport({ ratio: 1 });
    await openAnalysis(page);
    await expect(note).toBeInViewport({ ratio: 1 });
    await expect(note).toHaveText(
      /about the same on average, different at single places, by up to 4 dB in most cases.*up to 5 points.*"As before" gives the old figures\./,
    );
    await expect(page.getByTestId(ID.broadbandPrecisionError)).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId(ID.analysisTransitionHz)).toBeInViewport({ ratio: 1 });
    await closePanel(page);
    await expect(mark).toHaveCount(0);
    await openAnalysis(page);
    await expect(note).toHaveCount(0);

    // For good: also after a reload, and no undo step
    await expect.poll(async () => (await readSession(page))?.finerBroadband).toBe(true);
    await wss.goto('/');
    await expect(page.getByTestId(ID.toastBanner)).not.toContainText('Broadband levels');
    await openAnalysis(page);
    await expect(note).toHaveCount(0);
    expect(await readPrecision(page)).toBeUndefined();
    await expect(page.getByTestId(ID.undoBtn)).toBeDisabled();
  });
}

test('tells of an old file and of an old project of the browser', async ({ page }) => {
  const wss = await openClub(page);
  const old = path.resolve(import.meta.dirname, '../parity/fixtures/legacy.wss-project.json');
  const note = page.getByTestId(ID.broadbandOldNote);
  await page.getByTestId(ID.projectFileInput).setInputFiles(old);
  await expect(page.getByTestId(ID.toastBanner)).toBeVisible();
  await wss.selectBand('pink-A');
  await openAnalysis(page);
  await expect(note).toBeVisible();
  // The choice of a precision ends the note at once
  await page.getByTestId(ID.broadbandPrecisionSelect).selectOption('4');
  await expect(note).toHaveCount(0);
  await closePanel(page);

  const id = await page.evaluate(async () => {
    const app = document.querySelector('web-speaker-sim-app') as unknown as App & {
      readonly repository: SessionStorageRepository;
    };
    const { scene, colormap } = app.store;
    const { broadbandPrecision: _none, ...rest } = scene;
    const record = { id: 'proj-old', name: 'Old hall', updatedAtIso: '2026-10-01T10:00:00.000Z' };
    await app.repository.saveProject({ ...record, scene: { ...rest, id: record.id }, colormap });
    return record.id;
  });
  await wss.goto('/?preset=club-cardioid-pa');
  await page.getByTestId(ID.scenePopoverBtn).click();
  await page.getByTestId(ID.projectsBtn).click();
  await page.getByTestId(`btn-load-proj-${id}`).click();
  await openAnalysis(page);
  await expect(note).toBeVisible();
});

test('map, report and MCP server give the same figures', async ({ page }, info) => {
  await openClub(page);
  for (const precision of [8, 1, 16] as const) {
    const json = await page.evaluate(async (tones) => {
      const app = document.querySelector('web-speaker-sim-app') as unknown as App;
      app.store.setBroadbandPrecision(tones);
      const ioPath = '/src/model/project-io.ts';
      const { buildProjectBundleDownload } = await import(ioPath);
      return (buildProjectBundleDownload(app.store) as { json: string }).json;
    }, precision);
    const { meanDb, share } = await readMap(page);

    const file = info.outputPath(`club-${precision}.wss-project.json`);
    writeFileSync(file, json);
    const start = path.resolve(import.meta.dirname, '../../mcp/start.mjs');
    const args = JSON.stringify({ project: file, bands: ['A'] });
    const { results } = JSON.parse(
      execFileSync(process.execPath, [start, 'call', 'evaluate_coverage', args, '--json'], {
        encoding: 'utf8',
      }),
    ) as { results: { rows: { meanDb: number; within3DbPercent: number }[] }[] };
    const [row] = results[0].rows;
    // The tool rounds to hundredths of dB
    expect(Math.abs(row.meanDb - meanDb), `${precision}: mean`).toBeLessThan(0.05);
    expect(Math.abs(row.within3DbPercent - share), `${precision}: share`).toBeLessThan(0.05);

    await page.getByTestId(ID.scenePopoverBtn).click();
    await page.getByTestId(ID.openReportBtn).click();
    await expect(page.getByTestId(ID.printReportBtn)).toBeEnabled();
    const frame = page.frameLocator('[data-testid="report-preview"]');
    const cell = (name: string) =>
      frame
        .locator('tr', { has: frame.locator(`td:text-is("${name}")`) })
        .locator('td')
        .nth(1);
    await expect(cell('Mean level')).toHaveText(`${meanDb.toFixed(1)} dBA`);
    await expect(cell('Within ±3 dB of the mean')).toHaveText(`${Math.round(share)} %`);
    const { name, band } = {
      8: { name: 'Standard, 8 tones', band: '' },
      1: { name: 'As before, 1 tone', band: ', as before (1 tone)' },
      16: { name: 'High, 16 tones', band: ', high precision' },
    }[precision];
    await expect(cell('Precision')).toContainText(`${name} per 1/3 octave. Within `);
    await expect(cell('Analysed band')).toHaveText(`Broadband Pink (A-Weighted)${band}`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId(ID.reportModal)).toBeHidden();
  }
});

test('the fine map takes the place of the coarse one after a drag', async ({ page }) => {
  await openClub(page);
  await page.evaluate(() => {
    const app = document.querySelector('web-speaker-sim-app') as unknown as App;
    const seen: number[] = [];
    Object.assign(window, { seen });
    app.simController.subscribe(({ planGrid }) => seen.push(planGrid!.splDb.length));
  });
  const start = await page.getByTestId('viewport-plan').evaluate(async (panel) => {
    const coordsPath = '/src/viewport/viewport-coords.ts';
    const { worldToScreen } = await import(coordsPath);
    const app = document.querySelector('web-speaker-sim-app') as unknown as App;
    const { x, y } = app.store.scene.pointSources[0].position;
    const { camera } = panel as unknown as { camera: object };
    const box = panel.shadowRoot!.querySelector('.cad-canvas')!.getBoundingClientRect();
    const { px, py } = worldToScreen(camera, box.width, box.height, x, y);
    return { x: box.left + px, y: box.top + py };
  });
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) {
    await page.mouse.move(start.x + 3 * i, start.y + 2 * i);
    await page.waitForTimeout(20);
  }
  await page.mouse.up();
  await expect(page.getByTestId(ID.undoBtn)).toBeEnabled();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const { seen } = window as unknown as { seen: number[] };
        return [seen.length > 2, Math.min(...seen) < seen[0], seen.at(-1)! >= seen[0]];
      }),
    )
    .toEqual([true, true, true]);
  const afterDrag = await readMap(page);

  // The same scene, computed at once without a drag
  await page.keyboard.press('Control+z');
  expect(await readMap(page)).not.toEqual(afterDrag);
  await page.keyboard.press('Control+Shift+z');
  expect(await readMap(page)).toEqual(afterDrag);
});
