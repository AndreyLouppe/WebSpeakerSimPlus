// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Browser tests of `docs/parity/features/F28-time-alignment.md`: AC6, AC7 and the states of the panel. */

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from 'stagebus/doc-tools/e2e-coverage-fixture';
import type { ProjectStore } from '../../src/model/project-store.js';
import type { ProjectScene } from '../../src/model/project-types.js';
import { WSS_TEST_IDS as ID, WssPageDriver } from './wss-page-driver.ts';

type Settings = Record<string, { delayMs: number; invertPolarity: boolean }>;

function readSettings(page: Page): Promise<Settings> {
  return page.evaluate(() => {
    const app = document.querySelector('web-speaker-sim-app') as unknown as { store: ProjectStore };
    return Object.fromEntries(
      app.store.scene.dspGroups.map(({ id, dsp }) => [
        id,
        { delayMs: dsp.delayMs, invertPolarity: dsp.invertPolarity },
      ]),
    );
  });
}

async function openMic(
  page: Page,
  preset: string,
  mic: 'mic-foh' | 'mic-balcony',
): Promise<WssPageDriver> {
  const wss = new WssPageDriver(page);
  await wss.goto(`/?preset=${preset}`);
  await wss.selectVirtualMic(mic);
  return wss;
}

for (const width of [1280, 960]) {
  test(`shows both groups before and after, and changes them in one step at ${width} px (AC7)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 720 });
    await openMic(page, 'club-cardioid-pa', 'mic-foh');
    const start = await readSettings(page);
    await page.getByTestId(ID.alignRefSelect).selectOption('grp-subs');
    await page.getByTestId(ID.alignTargetSelect).selectOption('grp-mains');

    // The mains are farther than the subwoofers, so these have to wait
    const readout = page.getByTestId(ID.alignBeforeAfter);
    await expect(page.getByTestId(ID.alignFreqInput)).toHaveAttribute('placeholder', '90');
    await expect(readout).toContainText(/Delay\s+1\.80\s+→\s+0\.00 ms/);
    await expect(readout).toContainText(/Polarity\s+Normal \(\+\)\s+→\s+Normal \(\+\)/);
    await expect(readout).toContainText(/Delay of the reference\s+0\.00\s+→\s+1\.83 ms/);
    await expect(readout).toContainText(/waits 1\.83 ms more/);
    await expect(page.getByTestId(ID.alignLoss)).toHaveText(
      /^\s*Loss around 90 Hz: 1\.7\s+→\s+0\.1 dB\s*$/,
    );
    await expect(page.getByTestId(ID.alignObstacle)).toHaveCount(0);

    const panel = page.getByTestId(ID.autoTimeAlignPanel);
    await panel.scrollIntoViewIfNeeded();
    const cut = await panel.evaluate((element) =>
      [element, ...element.querySelectorAll('*')]
        .filter(
          (el) =>
            el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 && el.tagName !== 'OPTION',
        )
        .map((el) => el.outerHTML.slice(0, 80)),
    );
    expect(cut).toEqual([]);
    const pane = page.getByTestId(ID.inspectorPane);
    expect(await pane.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);

    await page.getByTestId(ID.applyAlignmentBtn).click();
    const toast = page.getByTestId('toast-banner');
    await expect(toast).toContainText('0.00 ms, Normal (+)');
    await expect(toast).toContainText('waits: 1.83 ms');
    const applied = await readSettings(page);
    expect(applied).toEqual({
      ...start,
      'grp-subs': { delayMs: 1.83, invertPolarity: false },
      'grp-mains': { delayMs: 0, invertPolarity: false },
    });
    await expect(page.getByTestId(ID.alignObstacle)).toHaveText(/Already aligned/);
    await expect(page.getByTestId(ID.applyAlignmentBtn)).toBeDisabled();

    await page.keyboard.press('ControlOrMeta+z');
    expect(await readSettings(page)).toEqual(start);
    await expect(page.getByTestId(ID.applyAlignmentBtn)).toBeEnabled();
    await page.keyboard.press('ControlOrMeta+Shift+z');
    expect(await readSettings(page)).toEqual(applied);
  });
}

test('takes a typed frequency until it is emptied or the groups change', async ({ page }) => {
  await openMic(page, 'club-cardioid-pa', 'mic-foh');
  const frequency = page.getByTestId(ID.alignFreqInput);
  const loss = page.getByTestId(ID.alignLoss);
  await expect(frequency).toHaveValue('');
  await expect(frequency).toHaveAttribute('placeholder', 'none: first arrivals');
  const lowest = await loss.innerText();
  expect(lowest).not.toContain('125 Hz');

  await frequency.click();
  await page.keyboard.type('125');
  await expect(frequency).toHaveValue('125');
  await expect(loss).toContainText('Loss around 125 Hz');
  await frequency.fill('');
  await expect(loss).toHaveText(lowest);

  await frequency.fill('5');
  await frequency.blur();
  await expect(frequency).toHaveValue('20');
  await frequency.fill('50000');
  await frequency.blur();
  await expect(frequency).toHaveValue('20000');

  await page.getByTestId(ID.alignTargetSelect).selectOption('grp-subs');
  await expect(frequency).toHaveValue('');
  await expect(frequency).toHaveAttribute('placeholder', '90');
  await expect(loss).toContainText('Loss around 90 Hz');

  // The same group on both sides: the lists show the two that are used
  await page.getByTestId(ID.alignTargetSelect).selectOption('grp-fills');
  await page.getByTestId(ID.alignTargetSelect).selectOption('grp-mains');
  await expect(page.getByTestId(ID.alignRefSelect)).toHaveValue('grp-mains');
  await expect(page.getByTestId(ID.alignTargetSelect)).not.toHaveValue('grp-mains');
});

test('moves both halves of a cardioid, and undoes it in one step', async ({ page }) => {
  await openMic(page, 'club-cardioid-pa', 'mic-foh');
  // The fills become the backward half of the subwoofers
  await page.evaluate(() => {
    const app = document.querySelector('web-speaker-sim-app') as unknown as { store: ProjectStore };
    app.store.updateScene((scene: ProjectScene) => {
      const subs = scene.dspGroups.find(({ id }) => id === 'grp-subs')!;
      const [array] = scene.subArrays;
      return {
        ...scene,
        pointSources: scene.pointSources.map((source) =>
          source.dspGroupId === 'grp-fills'
            ? {
                ...source,
                speakerId: 'builtin-sub-18-reflex',
                position: { x: array.origin.x - 1, y: source.position.y, z: 0.35 },
                orientation: { azimuthDeg: 180, tiltDeg: 0, rollDeg: 0 },
              }
            : source,
        ),
        subArrays: [{ ...array, mode: 'broadside' as const }],
        dspGroups: scene.dspGroups.map((group) =>
          group.id === 'grp-fills'
            ? { ...group, dsp: { ...subs.dsp, delayMs: 3.5, invertPolarity: true } }
            : group,
        ),
      };
    });
  });
  const start = await readSettings(page);
  await page.getByTestId(ID.alignRefSelect).selectOption('grp-mains');
  await page.getByTestId(ID.alignTargetSelect).selectOption('grp-subs');
  const change = page.getByTestId(ID.alignBeforeAfter);
  await expect(change).toContainText('other half of a cardioid');
  await expect(change).not.toContainText('(muted)');
  // Out of a set of sources, that half moves along all the same (F07)
  const setFillsMuted = (muted: boolean): Promise<void> =>
    page.evaluate((isMuted) => {
      const app = document.querySelector('web-speaker-sim-app') as unknown as {
        store: ProjectStore;
      };
      app.store.updateScene((scene: ProjectScene) => ({
        ...scene,
        pointSources: scene.pointSources.map((source) =>
          source.dspGroupId === 'grp-fills' ? { ...source, muted: isMuted } : source,
        ),
      }));
    }, muted);
  await setFillsMuted(true);
  await expect(change).toContainText('” (muted) moves along');
  await setFillsMuted(false);
  await expect(change).not.toContainText('(muted)');
  await page.getByTestId(ID.applyAlignmentBtn).click();
  const applied = await readSettings(page);
  expect(applied['grp-subs']).not.toEqual(start['grp-subs']);
  const between = (s: Settings): number => s['grp-fills'].delayMs - s['grp-subs'].delayMs;
  expect(between(applied)).toBeCloseTo(between(start), 1);
  expect(applied['grp-fills'].invertPolarity).not.toBe(applied['grp-subs'].invertPolarity);
  await expect(page.getByTestId(ID.alignObstacle)).toHaveText(/Already aligned/);
  await page.keyboard.press('ControlOrMeta+z');
  expect(await readSettings(page)).toEqual(start);
});

test('says why there is nothing to apply', async ({ page }) => {
  await openMic(page, 'club-cardioid-pa', 'mic-foh');
  const obstacle = page.getByTestId(ID.alignObstacle);
  const button = page.getByTestId(ID.applyAlignmentBtn);
  await expect(button).toBeEnabled();
  const start = await readSettings(page);

  const changeFills = (change: { azimuthDeg?: number; muted?: boolean }): Promise<void> =>
    page.evaluate(({ azimuthDeg = 0, muted = false }) => {
      const app = document.querySelector('web-speaker-sim-app') as unknown as {
        store: ProjectStore;
      };
      app.store.updateScene((scene: ProjectScene) => ({
        ...scene,
        // Subwoofers: tops that face away from each other are no cardioid
        pointSources: scene.pointSources
          .map((source) => ({ ...source, speakerId: 'builtin-sub-18-reflex' }))
          .map((source) =>
            source.dspGroupId === 'grp-fills'
              ? { ...source, muted, orientation: { ...source.orientation, azimuthDeg } }
              : source,
          ),
      }));
    }, change);

  await changeFills({ azimuthDeg: 180 });
  await expect(obstacle).toContainText('These groups are turned away from each other.');
  await expect(button).toBeDisabled();
  await expect(page.getByTestId(ID.alignBeforeAfter)).toHaveCount(0);
  await page.getByTestId(ID.alignFreqInput).fill('200');
  await expect(obstacle).toContainText('would undo a cardioid setting');
  await expect(button).toBeDisabled();

  await changeFills({ muted: true });
  await expect(obstacle).toContainText('makes no sound');
  await expect(button).toBeDisabled();
  expect(await readSettings(page)).toEqual(start);
});

for (const [preset, mic, reference, target] of [
  ['club-cardioid-pa', 'mic-foh', 'grp-mains', 'grp-subs'],
  ['festival-endfire-delays', 'mic-foh', 'grp-mains', 'grp-subs'],
  ['theater-raked-balcony', 'mic-balcony', 'grp-balcony-fills', 'grp-arc-subs'],
] as const) {
  test(`the button gives what align_groups gives in ${preset} (AC6)`, async ({
    page,
  }, testInfo) => {
    const callTool = (tool: string, args: object): string =>
      execFileSync(
        process.execPath,
        [path.resolve('mcp/start.mjs'), 'call', tool, JSON.stringify(args), '--json'],
        { encoding: 'utf8' },
      );
    const project = testInfo.outputPath('venue.wss-project.json');
    callTool('create_project', { project, from: preset });
    const { set } = JSON.parse(
      callTool('align_groups', { project, at: mic, groups: [reference, target] }),
    ) as { set: Record<string, number | boolean> };

    const wss = await openMic(page, preset, mic);
    await wss.applyAutoTimeAlignment({ referenceGroupId: reference, targetGroupId: target });
    const after = await readSettings(page);
    const gapMs = after[target].delayMs - after[reference].delayMs;
    const toolGapMs =
      Number(set[`${target}.dsp.delayMs`]) - Number(set[`${reference}.dsp.delayMs`]);
    expect(Math.abs(gapMs - toolGapMs)).toBeLessThan(0.021); // two delays rounded to 0.01 ms
    expect(after[target].invertPolarity !== after[reference].invertPolarity).toBe(
      set[`${target}.dsp.invertPolarity`] !== set[`${reference}.dsp.invertPolarity`],
    );
  });
}
