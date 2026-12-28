// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Proof of concept: speakers made from recipes are imported, placed, heard and kept after a reload. */

import { expect, test } from '@playwright/test';
import type { WebSpeakerSimApp } from '../../src/ui/app-shell.js';
import { WssPageDriver } from './wss-page-driver.js';

const folder = process.env.POC_OUT ?? '';

test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });

test('recipe speakers import, play on the map and survive a reload', async ({ page }) => {
  test.skip(folder === '', 'needs the folder with the speaker files');
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const wss = new WssPageDriver(page);
  await wss.goto('/?preset=club-cardioid-pa');
  await wss.openSpeakerLibraryModal();
  await page.getByTestId('tab-import-file').click();
  await page
    .getByTestId('speaker-file-input')
    .setInputFiles([`${folder}/th18.wss-speaker.json`, `${folder}/front-horn-18.wss-speaker.json`]);
  const list = page.getByTestId('catalog-speaker-list');
  await expect(list).toContainText('TH18 with 18LW2400');
  await expect(list).toContainText('Front-loaded horn, 18 inch');
  await list.getByText('TH18 with 18LW2400').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${folder}/shot-library.png` });
  await wss.closeSpeakerLibraryModal();

  const place = async (): Promise<string> => {
    const project = await page.evaluate(() => {
      const { scene, colormap } =
        document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!.store;
      const [source] = scene.pointSources;
      const at = (id: string, name: string, speakerId: string, y: number, z: number) => ({
        ...source,
        id,
        name,
        speakerId,
        position: { x: 0, y, z },
        orientation: { azimuthDeg: 0, tiltDeg: 0, rollDeg: 0 },
        mirrorLeftRight: false,
        trimGainDb: 0,
        trimDelayMs: 0,
        invertPolarity: false,
        muted: false,
      });
      return JSON.stringify({
        format: 'wss-project-v1',
        exportedAtIso: '2026-12-28T10:00:00.000Z',
        finerBroadband: true,
        colormap,
        customSpeakers: [],
        scene: {
          ...scene,
          name: 'Recipe speakers',
          driveOffsetDb: 0,
          subArrays: [],
          dspGroups: scene.dspGroups.map((g) => ({
            ...g,
            bypassed: true,
            dsp: { ...g.dsp, gainDb: 0, delayMs: 0 },
          })),
          reflectors: scene.reflectors.map((r) => ({ ...r, enabled: true })),
          bandSelection: { kind: 'single', frequencyHz: 63, bandwidthOctaves: 1 },
          pointSources: [
            at('th-l', 'TH18 left', 'recipe-th18-with-18lw2400', 0.3, 0.508),
            at('th-r', 'TH18 right', 'recipe-th18-with-18lw2400', -0.3, 0.508),
            at('es-l', 'Front horn left', 'recipe-front-loaded-horn-18-inch', 0.31, 1.351),
            at('es-r', 'Front horn right', 'recipe-front-loaded-horn-18-inch', -0.31, 1.351),
          ],
        },
      });
    });
    return project;
  };
  await page.getByTestId('project-file-input').setInputFiles({
    name: 'recipes.wss-project.json',
    mimeType: 'application/json',
    buffer: Buffer.from(await place()),
  });
  await wss.waitForSimulationReady();
  await wss.waitForUiSettled();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${folder}/shot-map.png` });
  await page.reload();
  await wss.waitForSimulationReady();
  const kept = await page.evaluate(() => {
    const { store } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
    return store.scene.pointSources.map((s) => store.getSpeakerById(s.speakerId)?.name);
  });
  expect(kept).toHaveLength(4);
  expect(kept).toContain('Front-loaded horn, 18 inch');
  expect(errors).toEqual([]);
});
