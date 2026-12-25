// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Browser tests of `docs/parity/features/F07-object-sets.md`: AC5 and AC6. */

import type { Locator, Page } from '@playwright/test';
import { expect, test } from 'stagebus/doc-tools/e2e-coverage-fixture';
import type { WebSpeakerSimApp } from '../../src/ui/app-shell.js';
import { WSS_DYNAMIC_TEST_IDS as IDS } from '../../src/ui/test-ids.ts';
import { WSS_TEST_IDS, WssPageDriver } from './wss-page-driver.ts';

/** Two point sources, one sub array, two audience zones and a stage. */
const THEATER = '/?preset=theater-raked-balcony';

async function openTheater(page: Page): Promise<WssPageDriver> {
  const wss = new WssPageDriver(page);
  await wss.goto(THEATER);
  return wss;
}

/** What is on, in the order of the project: point sources, then sub arrays; and the zones. */
function readSwitches(page: Page): Promise<{ sources: boolean[]; zones: boolean[] }> {
  return page.evaluate(() => {
    const { scene } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!.store;
    return {
      sources: [...scene.pointSources, ...scene.subArrays].map(({ muted }) => !muted),
      zones: scene.surfaces.map(({ enabled }) => enabled),
    };
  });
}

const chosen = (list: Locator): Promise<string> =>
  list.evaluate((el: HTMLSelectElement) => el.selectedOptions[0].text.trim().replace(/\s+/g, ' '));

async function mutePointSources(page: Page): Promise<void> {
  const rows = page.locator('[data-testid^="tree-ps-"]');
  for (const row of await rows.all()) await row.locator('.sbus-tree-toggle-btn').click();
}

test('AC5: a set saved from the sidebar comes back with its switches and its map', async ({
  page,
}) => {
  const wss = await openTheater(page);
  const list = page.getByTestId(IDS.setSelect('source'));
  const figures = page.getByTestId(WSS_TEST_IDS.coverageMetrics);
  const save = page.getByTestId(IDS.saveSetBtn('source'));
  expect(await chosen(list)).toBe('All (3)');
  await expect(save).toBeDisabled();
  const figuresOfAll = await figures.innerText();

  await mutePointSources(page);
  await expect.poll(() => chosen(list)).toBe('Custom (1 of 3)');
  await save.click();
  const name = page.getByTestId(IDS.setName('source'));
  await expect(name).toHaveValue('Set 1');
  await expect(name).toBeFocused();
  // The proposed name is selected: typing replaces it
  await page.keyboard.type('Subs only');
  await page.keyboard.press('Enter');
  await expect.poll(() => chosen(list)).toBe('Subs only (1 of 3)');
  await expect(save).toBeDisabled();
  await wss.waitForSimulationReady();
  const figuresOfSubs = await figures.innerText();
  expect(figuresOfSubs).not.toBe(figuresOfAll);

  await list.selectOption({ label: 'All (3)' });
  expect((await readSwitches(page)).sources).toEqual([true, true, true]);
  await expect(figures).toHaveText(figuresOfAll, { useInnerText: true });

  await list.selectOption({ label: 'Subs only (1 of 3)' });
  expect((await readSwitches(page)).sources).toEqual([false, false, true]);
  await expect(figures).toHaveText(figuresOfSubs, { useInnerText: true });

  await page.keyboard.press('Control+z');
  expect((await readSwitches(page)).sources).toEqual([true, true, true]);
  await expect.poll(() => chosen(list)).toBe('All (3)');
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(() => chosen(list)).toBe('Subs only (1 of 3)');

  const areas = page.getByTestId(IDS.setSelect('area'));
  expect(await chosen(areas)).toBe('All (2)');
  await wss.waitForSimulationReady();
  await page.reload();
  await wss.waitForSimulationReady();
  await expect.poll(() => chosen(list)).toBe('Subs only (1 of 3)');
  expect((await readSwitches(page)).sources).toEqual([false, false, true]);

  const { fileName, png } = await wss.savePicture(WSS_TEST_IDS.viewportPlan);
  expect(fileName).toContain('-sources-subs-only-1-of-3.png');
  await test.info().attach(fileName, { body: png, contentType: 'image/png' });
});

test('AC6: replace, rename, refused name, delete and Escape', async ({ page }) => {
  await openTheater(page);
  const list = page.getByTestId(IDS.setSelect('area'));
  const name = page.getByTestId(IDS.setName('area'));
  const save = page.getByTestId(IDS.saveSetBtn('area'));
  const confirm = page.getByTestId(IDS.confirmSetBtn('area'));
  const zone = (index: number): Locator =>
    page.locator('[data-testid^="tree-surf-"]').nth(index).locator('.sbus-tree-toggle-btn');
  const entries = (): Promise<string[]> =>
    list.locator('option').evaluateAll((all) => all.map((o) => o.textContent!.trim()));

  await zone(0).click();
  await save.click();
  await name.fill('Balcony');
  await confirm.click();
  await expect.poll(() => chosen(list)).toBe('Balcony (1 of 2)');
  expect((await readSwitches(page)).zones).toEqual([false, true, true]);

  // Escape closes the list without renaming, and keeps the selected object
  const selected = page.getByTestId(WSS_TEST_IDS.pointSourceInspector);
  const edit = page.getByTestId(IDS.editSetsBtn('area'));
  const stored = (id: string): Locator => page.getByTestId(IDS.storedSetName('area', id));
  await expect(selected).toBeVisible();
  await edit.click();
  await stored('set-1').fill('Something else');
  await page.keyboard.press('Escape');
  await expect(stored('set-1')).toHaveCount(0);
  await expect(edit).toBeFocused();
  await expect(selected).toBeVisible();
  expect(await chosen(list)).toBe('Balcony (1 of 2)');

  await zone(0).click();
  await zone(1).click();
  await save.click();
  await expect(confirm).toHaveText('Save');
  await name.fill(' balcony ');
  await expect(confirm).toHaveText('Replace');
  await page.keyboard.press('Enter');
  expect(await entries()).toEqual(['All (2)', 'balcony (1 of 2)']);
  expect((await readSwitches(page)).zones).toEqual([true, false, true]);

  await edit.click();
  await expect(stored('set-1')).toHaveValue('balcony');
  await stored('set-1').fill('Orchestra');
  // Leaving the field stores the name
  await edit.click();
  await expect(stored('set-1')).toHaveCount(0);
  await expect.poll(entries).toEqual(['All (2)', 'Orchestra (1 of 2)']);

  await zone(0).click();
  await expect(save).toBeDisabled();
  await expect(save).toHaveAttribute('title', 'Nothing is on.');
  await zone(1).click();
  await save.click();
  await name.fill('Upstairs');
  await page.keyboard.press('Enter');
  await edit.click();
  for (const [typed, reason] of [
    ['ORCHESTRA', 'Another set is called "Orchestra".'],
    ['all', '"All" is already an entry of the list. Choose another name.'],
    [' ', 'A set needs a name.'],
  ]) {
    await stored('set-2').fill(typed);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('alert')).toHaveText(reason);
    await stored('set-1').focus();
    await expect(page.getByRole('alert')).toHaveText(reason);
  }
  await page.keyboard.press('Escape');
  expect(await entries()).toEqual(['All (2)', 'Orchestra (1 of 2)', 'Upstairs (1 of 2)']);

  await edit.click();
  await page.getByTestId(IDS.deleteSetBtn('area', 'set-2')).click();
  await expect.poll(() => chosen(list)).toBe('Custom (1 of 2)');
  expect((await readSwitches(page)).zones).toEqual([false, true, true]);
  await page.keyboard.press('Control+z');
  await expect.poll(() => chosen(list)).toBe('Upstairs (1 of 2)');
  await expect(stored('set-2')).toHaveValue('Upstairs');
});

/** Writes sets of sources into the scene, as a project file could bring them. */
async function writeSets(page: Page, sets: Readonly<Record<string, number[]>>): Promise<void> {
  await page.evaluate((entries) => {
    const { store } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
    store.updateScene((scene) => {
      const ids = [...scene.pointSources, ...scene.subArrays].map(({ id }) => id);
      const sourceSets = Object.entries(entries).map(([name, members], i) => ({
        id: `s${i + 1}`,
        name,
        memberIds: members.map((member) => ids[member] ?? 'gone'),
      }));
      return { ...scene, sourceSets };
    });
  }, sets);
}

test('the arrows go through the whole list and move no loudspeaker; a click gives the keys back', async ({
  page,
}) => {
  await openTheater(page);
  await writeSets(page, { Whole: [0, 1, 2], Subs: [2], 'Subs again': [2], Tops: [0, 1] });
  const list = page.getByTestId(IDS.setSelect('source'));
  const readSelected = (): Promise<string> =>
    page.evaluate(() => {
      const { store } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
      return JSON.stringify(store.scene.pointSources.map(({ position }) => position));
    });
  const positions = await readSelected();
  await list.focus();
  for (const entry of ['Whole (3 of 3)', 'Subs (1 of 3)', 'Subs again (1 of 3)', 'Tops (2 of 3)']) {
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => chosen(list)).toBe(entry);
    await expect(list).toBeFocused();
  }
  expect((await readSwitches(page)).sources).toEqual([true, true, false]);
  expect(await readSelected()).toBe(positions);
  // Away from the list, it shows the first of two sets that are the same
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Tab');
  await expect.poll(() => chosen(list)).toBe('Subs (1 of 3)');

  await list.dispatchEvent('pointerdown');
  await list.selectOption({ label: 'All (3)' });
  await expect(list).not.toBeFocused();
});

test('sets that the list never shows as chosen can be renamed and deleted', async ({ page }) => {
  await openTheater(page);
  const list = page.getByTestId(IDS.setSelect('source'));
  const edit = page.getByTestId(IDS.editSetsBtn('source'));
  await expect(edit).toHaveCount(0);
  await writeSets(page, { Old: [9], Whole: [0, 1, 2], 'Rig A': [0], 'Rig B': [0] });
  expect(await list.locator('option').allInnerTexts()).toEqual([
    'All (3)',
    'Old (0 of 3)',
    'Whole (3 of 3)',
    'Rig A (1 of 3)',
    'Rig B (1 of 3)',
  ]);
  await edit.click();
  await expect(edit).toHaveAttribute('aria-expanded', 'true');
  const stored = (id: string): Locator => page.getByTestId(IDS.storedSetName('source', id));
  await stored('s4').fill('Rig C');
  await page.keyboard.press('Enter');
  await stored('s1').fill('Older');
  await stored('s2').focus();
  await page.getByTestId(IDS.deleteSetBtn('source', 's2')).click();
  await expect
    .poll(() => list.locator('option').allInnerTexts())
    .toEqual(['All (3)', 'Older (0 of 3)', 'Rig A (1 of 3)', 'Rig C (1 of 3)']);
  for (const id of ['s1', 's3', 's4']) {
    await page.getByTestId(IDS.deleteSetBtn('source', id)).click();
  }
  await expect(edit).toHaveCount(0);
  await expect(stored('s4')).toHaveCount(0);
});

test('storing checks again that what is on has no name yet', async ({ page }) => {
  await openTheater(page);
  await writeSets(page, { Subs: [2] });
  const list = page.getByTestId(IDS.setSelect('source'));
  const name = page.getByTestId(IDS.setName('source'));
  const confirm = page.getByTestId(IDS.confirmSetBtn('source'));
  await page.locator('[data-testid^="tree-ps-"]').first().locator('.sbus-tree-toggle-btn').click();
  await page.getByTestId(IDS.saveSetBtn('source')).click();
  await name.fill('Low end');
  await expect(confirm).toBeEnabled();
  await page.locator('[data-testid^="tree-ps-"]').nth(1).locator('.sbus-tree-toggle-btn').click();
  await expect(page.getByRole('alert')).toHaveText('Already stored as "Subs".');
  await expect(confirm).toBeDisabled();
  await name.fill('Custom');
  await expect(page.getByRole('alert')).toContainText('"Custom" is already an entry of the list');
  await name.fill('SUBS');
  await confirm.click();
  await expect.poll(() => chosen(list)).toBe('SUBS (1 of 3)');
  await expect(list.locator('option')).toHaveCount(2);
});

for (const width of [1280, 390]) {
  test(`AC6: the rows stay on one line and inside the sidebar at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await openTheater(page);
    const list = page.getByTestId(IDS.setSelect('source'));
    const name = page.getByTestId(IDS.setName('source'));
    /** Every control beside `anchor` is on its line, and nothing leaves the sidebar. */
    const expectOneLine = async (anchor: Locator): Promise<void> => {
      const problems = await anchor.evaluate((el) => {
        const row = el.parentElement!;
        const root = row.getRootNode() as ShadowRoot;
        const sidebar = root.host.parentElement!;
        const line = el.getBoundingClientRect();
        const middle = (line.top + line.bottom) / 2;
        const { right } = sidebar.getBoundingClientRect();
        return [
          ...[...row.children].flatMap((child) => {
            const box = child.getBoundingClientRect();
            const isOnLine = Math.abs((box.top + box.bottom) / 2 - middle) < 2;
            const isWhole = child.scrollWidth <= child.clientWidth + 1 || child === el;
            return isOnLine && isWhole && box.right <= right ? [] : [child.outerHTML];
          }),
          ...(sidebar.scrollWidth > sidebar.clientWidth ? ['the sidebar scrolls sideways'] : []),
          ...(line.width < 60 ? [`only ${line.width} px`] : []),
        ];
      });
      expect(problems).toEqual([]);
    };

    await expectOneLine(list);
    await mutePointSources(page);
    await page.getByTestId(IDS.saveSetBtn('source')).click();
    await expectOneLine(name);
    await name.fill('W'.repeat(60));
    await page.keyboard.press('Enter');
    await expect(name).toHaveCount(0);
    await expectOneLine(list);
    await page.getByTestId(IDS.editSetsBtn('source')).click();
    await expectOneLine(page.getByTestId(IDS.storedSetName('source', 'set-1')));
    await expectOneLine(list);
  });
}
