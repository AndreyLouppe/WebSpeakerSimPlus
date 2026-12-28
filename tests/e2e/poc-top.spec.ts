// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Proof of concept: a top made from a recipe is imported, sounds as calculated and stays. */

import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { computeAirAbsorptionTable } from 'stagebus/acoustics';
import type { WebSpeakerSimApp } from '../../src/ui/app-shell.js';
import { WssPageDriver } from './wss-page-driver.js';

/** Path of the speaker file and of its curve, without their endings. */
const top = process.env.POC_TOP ?? '';

test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });

interface SpeakerFile {
  readonly id: string;
  readonly name: string;
  readonly maxContinuousSpl1mDb: number;
  readonly soundOffsetM: { readonly x: number; readonly y: number; readonly z: number };
}

/** Project with a box at each place; the ground reflects or is gone. */
const project = (
  page: Page,
  speakerId: string,
  places: readonly { readonly y: number; readonly z: number }[],
  ground: boolean,
  mic: { readonly x: number; readonly y: number; readonly z: number },
): Promise<string> =>
  page.evaluate(
    ([id, at, enabled, position]) => {
      const { scene, colormap } =
        document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!.store;
      const [source] = scene.pointSources;
      return JSON.stringify({
        format: 'wss-project-v1',
        exportedAtIso: '2026-12-28T10:00:00.000Z',
        finerBroadband: true,
        colormap,
        customSpeakers: [],
        scene: {
          ...scene,
          name: 'Top from a recipe',
          driveOffsetDb: 0,
          subArrays: [],
          dspGroups: scene.dspGroups.map((group) => ({
            ...group,
            bypassed: true,
            dsp: { ...group.dsp, gainDb: 0, delayMs: 0 },
          })),
          reflectors: scene.reflectors.map((reflector) => ({ ...reflector, enabled })),
          bandSelection: { kind: 'single', frequencyHz: 2000, bandwidthOctaves: 1 },
          virtualMics: [{ ...scene.virtualMics[0], position, enabled: true }],
          pointSources: at.map(({ y, z }, i) => ({
            ...source,
            id: `top-${i}`,
            name: `Top ${i + 1}`,
            speakerId: id,
            position: { x: 0, y, z },
            orientation: { azimuthDeg: 0, tiltDeg: 0, rollDeg: 0 },
            mirrorLeftRight: false,
            trimGainDb: 0,
            trimDelayMs: 0,
            invertPolarity: false,
            muted: false,
          })),
        },
      });
    },
    [speakerId, places, ground, mic] as const,
  );

test('a top from a recipe imports, sounds as calculated and survives a reload', async ({
  page,
}) => {
  test.skip(top === '', 'needs a speaker file and its curve');
  const speaker = JSON.parse(readFileSync(`${top}.wss-speaker.json`, 'utf8')) as SpeakerFile;
  const { gridHz, onAxisDb, bandLevelDb } = JSON.parse(
    readFileSync(`${top}.curve.json`, 'utf8'),
  ) as { gridHz: number[]; onAxisDb: number[]; bandLevelDb: number };
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const wss = new WssPageDriver(page);
  await wss.goto('/?preset=club-cardioid-pa');
  await wss.openSpeakerLibraryModal();
  await page.getByTestId('tab-import-file').click();
  await page.getByTestId('speaker-file-input').setInputFiles(`${top}.wss-speaker.json`);
  await expect(page.getByTestId('catalog-speaker-list')).toContainText(speaker.name);
  await wss.closeSpeakerLibraryModal();
  const open = async (text: string): Promise<void> => {
    await page.getByTestId('project-file-input').setInputFiles({
      name: 'top.wss-project.json',
      mimeType: 'application/json',
      buffer: Buffer.from(text),
    });
    await wss.waitForSimulationReady();
    await wss.waitForUiSettled();
  };

  // Alone in free air, a microphone 10 m in front of the place where the sound starts
  const { x, y, z } = speaker.soundOffsetM;
  const mic = { x: x + 10, y, z: 20 + z };
  await open(await project(page, speaker.id, [{ y: 0, z: 20 }], false, mic));
  const heard = await page.evaluate(() => {
    const app = document.querySelector('web-speaker-sim-app') as unknown as {
      simController: {
        snapshot: {
          virtualMics: { frequenciesHz: Float32Array; magnitudeDbSpl: Float32Array }[];
        };
      };
    };
    const [{ frequenciesHz, magnitudeDbSpl }] = app.simController.snapshot.virtualMics;
    const { atmosphere } =
      document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!.store.scene;
    return { hz: [...frequenciesHz], level: [...magnitudeDbSpl], atmosphere };
  });
  // Air takes 1 dB per 10 m at 8 kHz, which the calculated curve does not contain
  const airDbPerM = computeAirAbsorptionTable(Float32Array.from(heard.hz), heard.atmosphere);
  const drive = speaker.maxContinuousSpl1mDb - bandLevelDb;
  const off = heard.hz
    .map((hz, i) => ({ hz, level: heard.level[i] + 10 * airDbPerM[i] }))
    .filter(({ hz }) => hz >= 80 && hz <= 16000)
    .map(({ hz, level }) => {
      const i = gridHz.findIndex((f) => f > hz) - 1;
      const t = Math.log(hz / gridHz[i]) / Math.log(gridHz[i + 1] / gridHz[i]);
      const there = onAxisDb[i] + (onAxisDb[i + 1] - onAxisDb[i]) * t;
      return { hz: Math.round(hz), off: level - (there + drive - 20) };
    });
  const worst = off.reduce((a, b) => (Math.abs(b.off) > Math.abs(a.off) ? b : a));
  console.log(`${off.length} frequencies, worst ${worst.off.toFixed(2)} dB at ${worst.hz} Hz`);
  expect(Math.abs(worst.off)).toBeLessThan(0.3);

  const pair = [
    { y: 5, z: 4 },
    { y: -5, z: 4 },
  ];
  await open(await project(page, speaker.id, pair, true, { x: 12, y: 0, z: 1.6 }));
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${top}.map.png` });
  await page.reload();
  await wss.waitForSimulationReady();
  const kept = await page.evaluate(() => {
    const { store } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
    return store.scene.pointSources.map((s) => store.getSpeakerById(s.speakerId)?.name);
  });
  expect(kept).toEqual([speaker.name, speaker.name]);
  expect(errors).toEqual([]);
});
