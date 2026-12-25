// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Browser tests of `docs/parity/features/F27-stack-and-space.md`: AC4 and the main path. */

import type { Page } from '@playwright/test';
import { expect, test } from 'stagebus/doc-tools/e2e-coverage-fixture';
import type { ProjectStore } from '../../src/model/project-store.js';
import type { PointSourceInstance } from '../../src/model/project-types.js';
import { WSS_TEST_IDS as ID, WssPageDriver } from './wss-page-driver.ts';

const MAIN = 'ps-main-l';
const SUBS = 'sa-center-cardioid';

function readSources(page: Page): Promise<readonly PointSourceInstance[]> {
  return page.evaluate(() => {
    const app = document.querySelector('web-speaker-sim-app') as unknown as { store: ProjectStore };
    return app.store.scene.pointSources;
  });
}

async function openArrange(page: Page): Promise<WssPageDriver> {
  const wss = new WssPageDriver(page);
  await wss.goto('/?preset=club-cardioid-pa');
  await wss.selectPointSource(MAIN);
  await page.getByTestId(ID.arrangeSection).locator('summary').click();
  return wss;
}

for (const width of [1280, 960]) {
  test(`stacks boxes on the ground, on top and on the other side at ${width} px (AC4)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 720 });
    await openArrange(page);
    const start = await readSources(page);
    const pane = page.getByTestId(ID.inspectorPane);
    expect(await pane.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);

    await page.getByTestId(ID.placeGroundBtn).click();
    const [ground] = await readSources(page);
    expect(ground.position.z).toBeLessThan(start[0].position.z);
    await expect(page.getByTestId(ID.placeGroundBtn)).toBeDisabled();

    // The copy starts with the box it comes from
    await page.getByTestId(ID.duplicateBtn).click();
    await expect(page.getByTestId(ID.placeTarget)).toHaveValue(`point-source:${MAIN}`);
    await expect(page.getByTestId(ID.placeBelowBtn)).toBeDisabled();
    await page.getByTestId(ID.placeOnTopBtn).click();
    const copy = (await readSources(page)).at(-1)!;
    expect(copy.position.x).toBeCloseTo(ground.position.x, 6);
    expect(copy.position.y).toBeCloseTo(ground.position.y, 6);
    expect(copy.position.z).toBeGreaterThan(ground.position.z + 0.5);

    await page.getByTestId(ID.placeTarget).selectOption(`sub-array:${SUBS}`);
    await page.getByTestId(ID.placeLeftBtn).click();
    await expect(page.getByTestId(ID.placeTarget)).toHaveValue(`sub-array:${SUBS}`);
    expect((await readSources(page)).at(-1)!.position.y).not.toBeCloseTo(copy.position.y, 2);

    // Ground, copy, on top, left: four steps
    for (let i = 0; i < 4; i++) await page.keyboard.press('Control+z');
    expect(await readSources(page)).toEqual(start);
  });
}

test('spreads three objects and copies them to the other side', async ({ page }) => {
  await openArrange(page);
  const start = await readSources(page);
  await expect(page.getByTestId(ID.spreadBtn)).toBeDisabled();
  await page.getByTestId(ID.otherSideBtn).click();
  const [left, ...others] = await readSources(page);
  const right = others.at(-1)!;
  expect(left.mirrorLeftRight).toBe(false);
  expect(right).toMatchObject({ name: 'Main R', mirrorLeftRight: false });
  expect(right.position).toEqual({ ...left.position, y: -left.position.y });
  await page.keyboard.press('Control+z');
  expect(await readSources(page)).toEqual(start);
});
