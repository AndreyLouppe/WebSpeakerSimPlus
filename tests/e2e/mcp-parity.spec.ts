// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * F26 · MCP server (docs/parity/features/F26-mcp-server.md), compared with the app in a browser.
 *
 * AC2: a project made only with the tools opens in the app and shows there the figures of the tools.
 * AC7: the map drawn without a GPU is the picture of the app's own WebGL2 canvas.
 */

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from 'stagebus/doc-tools/e2e-coverage-fixture';
import type { ColormapConfig } from '../../src/model/colormap-config.js';
import { resolveEffectiveSplRange } from '../../src/model/colormap-config.ts';
import type { CoverageStatistics } from '../../src/physics/coverage-stats.js';
import { renderHeatmapPixels, type HeatmapPixels } from '../../src/viewport/software-heatmap.ts';
import type { ViewportCamera2D } from '../../src/viewport/viewport-coords.js';
import { WSS_TEST_IDS, WssPageDriver } from './wss-page-driver.ts';

/** What one viewport of the app shows, with everything its picture is computed from. */
interface ViewCapture {
  readonly usesWebGl: boolean;
  readonly camera: ViewportCamera2D;
  readonly cssWidth: number;
  readonly cssHeight: number;
  readonly dpr: number;
  readonly colormap: ColormapConfig;
  readonly stats: CoverageStatistics;
  readonly cols: number;
  readonly rows: number;
  readonly uMin: number;
  readonly uMax: number;
  readonly vMin: number;
  readonly vMax: number;
  readonly splDb: number[];
  readonly surfaceMask: number[] | null;
  readonly width: number;
  readonly height: number;
  /** RGBA bytes in base64, row by row from the bottom, as WebGL gives them. */
  readonly pixelsBase64: string;
}

async function captureView(page: Page, view: 'plan' | 'section'): Promise<ViewCapture> {
  return page.getByTestId(`viewport-${view}`).evaluate((element, mode) => {
    /* eslint-disable @typescript-eslint/no-explicit-any -- private fields of the running app */
    const panel = element as any;
    const canvas: HTMLCanvasElement = panel.shadowRoot.querySelector('canvas.gl-canvas');
    const gl = canvas.getContext('webgl2');
    const bytes = new Uint8Array(canvas.width * canvas.height * 4);
    gl?.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    }
    const { cssWidth, cssHeight, dpr } = panel.stageController.dimensions;
    const plan = panel.snapshot.planGrid;
    const grid = mode === 'plan' ? plan : panel.snapshot.sectionGrid;
    return {
      usesWebGl: gl !== null,
      camera: { ...panel.camera },
      cssWidth,
      cssHeight,
      dpr,
      colormap: { ...panel.store.colormap },
      stats: { ...plan.stats },
      cols: grid.cols,
      rows: grid.rows,
      uMin: grid.bounds.xMin,
      uMax: grid.bounds.xMax,
      vMin: mode === 'plan' ? grid.bounds.yMin : grid.bounds.zMin,
      vMax: mode === 'plan' ? grid.bounds.yMax : grid.bounds.zMax,
      splDb: Array.from(grid.splDb as Float32Array),
      surfaceMask: mode === 'plan' ? Array.from(grid.surfaceMask as Uint8Array) : null,
      width: canvas.width,
      height: canvas.height,
      pixelsBase64: btoa(binary),
    };
    /* eslint-enable @typescript-eslint/no-explicit-any */
  }, view);
}

/** Draws the captured view without a GPU, its colour range moved by `shiftDb`. */
function drawWithoutGpu(view: ViewCapture, shiftDb = 0): HeatmapPixels {
  const range = resolveEffectiveSplRange(view.colormap, view.stats);
  return renderHeatmapPixels(
    {
      cols: view.cols,
      rows: view.rows,
      uMin: view.uMin,
      uMax: view.uMax,
      vMin: view.vMin,
      vMax: view.vMax,
      splDb: Float32Array.from(view.splDb),
      surfaceMask: view.surfaceMask ? Uint8Array.from(view.surfaceMask) : undefined,
    },
    view.camera,
    view.colormap,
    { minSplDb: range.minSplDb + shiftDb, maxSplDb: range.maxSplDb + shiftDb },
    view.cssWidth,
    view.cssHeight,
    view.dpr,
  );
}

/** Share of the pixels inside the computed grid whose three colours differ by less than 3 of 255. */
function shareOfEqualPixels(
  view: ViewCapture,
  drawn: HeatmapPixels,
): { share: number; mapPixels: number; worst: number } {
  expect([drawn.width, drawn.height]).toEqual([view.width, view.height]);
  const app = Buffer.from(view.pixelsBase64, 'base64');
  let mapPixels = 0;
  let equal = 0;
  let worst = 0;
  for (let y = 0; y < view.height; y++) {
    const cssY = ((y + 0.5) * view.cssHeight) / view.height - view.cssHeight / 2;
    const v = view.camera.centerV - cssY / view.camera.pixelsPerMeter;
    if (v < view.vMin || v > view.vMax) continue;
    for (let x = 0; x < view.width; x++) {
      const cssX = ((x + 0.5) * view.cssWidth) / view.width - view.cssWidth / 2;
      const u = view.camera.centerX + cssX / view.camera.pixelsPerMeter;
      if (u < view.uMin || u > view.uMax) continue;
      const mine = (y * view.width + x) * 4;
      const theirs = ((view.height - 1 - y) * view.width + x) * 4;
      let difference = 0;
      for (let c = 0; c < 3; c++) {
        difference = Math.max(difference, Math.abs(drawn.data[mine + c] - app[theirs + c]));
      }
      mapPixels++;
      if (difference < 3) equal++;
      worst = Math.max(worst, difference);
    }
  }
  return { share: equal / mapPixels, mapPixels, worst };
}

test.describe('F26 AC7: map without a GPU', () => {
  for (const { preset, deviceScaleFactor } of [
    { preset: 'club-cardioid-pa', deviceScaleFactor: 1 },
    { preset: 'theater-raked-balcony', deviceScaleFactor: 2 },
  ] as const) {
    test.describe(`${preset} at ${deviceScaleFactor} device pixel(s) per CSS pixel`, () => {
      test.use({ deviceScaleFactor });

      test('is the picture of the app, in plan and section, with isolines and without', async ({
        page,
      }) => {
        const wss = new WssPageDriver(page);
        await wss.goto(`/?preset=${preset}`);
        for (const isolineStep of [3, 0] as const) {
          await wss.setIsolineStep(isolineStep);
          await wss.waitForUiSettled();
          for (const view of ['plan', 'section'] as const) {
            const capture = await captureView(page, view);
            // Without WebGL2 the app itself uses the module under test: nothing would be compared.
            expect(capture.usesWebGl).toBe(true);
            expect(capture.dpr).toBe(deviceScaleFactor);
            expect(capture.colormap.isolineStepDb).toBe(isolineStep);

            const result = shareOfEqualPixels(capture, drawWithoutGpu(capture));
            console.log(
              `${preset} ${view}, isolines ${isolineStep} dB: ` +
                `${(result.share * 100).toFixed(3)} % of ${result.mapPixels} pixels within 2 levels, ` +
                `worst ${result.worst}`,
            );
            expect(result.mapPixels).toBeGreaterThan(20_000);
            expect.soft(result.share).toBeGreaterThanOrEqual(0.99);
            // The comparison can fail: colours moved by 1 dB are seen.
            expect(shareOfEqualPixels(capture, drawWithoutGpu(capture, 1)).share).toBeLessThan(0.9);
          }
        }
      });
    });
  }
});

/** Runs one tool from the command line on the project `file`, and gives its data. */
function runTool<T>(file: string, name: string, args: object = {}): T {
  const start = path.resolve(import.meta.dirname, '../../mcp/start.mjs');
  const json = JSON.stringify({ project: file, ...args });
  const output = execFileSync(process.execPath, [start, 'call', name, json, '--json'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(output) as T;
}

test.describe('F26 AC2: a project made only with the tools', () => {
  test('opens in the app and shows there the figures of the tools', async ({ page }, testInfo) => {
    const file = testInfo.outputPath('hall.wss-project.json');
    runTool(file, 'create_project', { name: 'Hall by tools' });
    runTool(file, 'edit_project', {
      add: {
        speakers: [
          {
            spec: {
              id: 'own-top',
              name: 'Own top',
              category: 'point-source',
              horizontalDispersionDeg: 80,
              low3dBHz: 60,
              high3dBHz: 18000,
              maxContinuousSpl1mDb: 128,
            },
          },
        ],
        groups: [
          { id: 'subs', dsp: { lowPass: { topology: 'linkwitz-riley-24', frequencyHz: 90 } } },
        ],
        sources: [
          {
            id: 'tops',
            speakerId: 'own-top',
            dspGroupId: 'main',
            position: { x: 0, y: 4, z: 3 },
            orientation: { azimuthDeg: -10, tiltDeg: -8, rollDeg: 0 },
            mirrorLeftRight: true,
          },
        ],
        subArrays: [
          {
            id: 'sub-row',
            speakerId: 'builtin-sub-18-reflex',
            dspGroupId: 'subs',
            mode: 'broadside',
            boxCount: 4,
            origin: { x: 0.5, y: 0, z: 0.35 },
          },
        ],
        zones: [{ id: 'hall-floor', xStart: 2, xEnd: 18, widthStart: 12 }],
        mics: [
          { id: 'hall-foh', position: { x: 12, y: 0 } },
          { id: 'hall-side', position: { x: 6, y: 5 } },
        ],
      },
      set: { 'scene.bandSelection': 'A' },
    });
    const { set } = runTool<{ set: object }>(file, 'align_groups', {
      at: 'hall-foh',
      crossoverHz: 90,
    });
    runTool(file, 'edit_project', { set });
    const { results } = runTool<{
      results: { rows: { meanDb: number; within3DbPercent: number }[] }[];
    }>(file, 'evaluate_coverage', { bands: ['A'] });
    const { points } = runTool<{ points: { levels: Record<string, number> }[] }>(
      file,
      'evaluate_points',
      { bands: ['A', 'C'] },
    );

    const wss = new WssPageDriver(page);
    await wss.goto('/');
    await page.getByTestId(WSS_TEST_IDS.projectFileInput).setInputFiles(file);
    await expect(page.getByTestId(WSS_TEST_IDS.toastBanner)).toContainText('Hall by tools');
    await wss.waitForSimulationReady();

    // The app shows tenths of dB and whole percents: half a digit, and the rounding of the tools.
    const shown = async (testId: string, pattern: RegExp): Promise<number> => {
      // Not `innerText`, where the style sheet turns the labels into capitals.
      const text = (await page.getByTestId(testId).textContent()) ?? '';
      const match = pattern.exec(text);
      if (!match) throw new Error(`${pattern} is not in "${text}"`);
      return Number(match[1]);
    };
    const metrics = WSS_TEST_IDS.coverageMetrics;
    const [{ meanDb, within3DbPercent }] = results[0].rows;
    const mean = await shown(metrics, /Average\s*(-?[\d.]+) dB/);
    expect(Math.abs(mean - meanDb)).toBeLessThan(0.06);
    const share = await shown(metrics, /±3 dB\s*(\d+)%/);
    expect(Math.abs(share - within3DbPercent)).toBeLessThan(0.6);
    for (const [i, id] of ['hall-foh', 'hall-side'].entries()) {
      await wss.treeRow('mic', id).click();
      const readout = WSS_TEST_IDS.micPredictedReadout;
      const dBA = await shown(readout, /([\d.]+)\s*dBA/);
      const dBC = await shown(readout, /([\d.]+)\s*dBC/);
      expect(Math.abs(dBA - points[i].levels.dBA)).toBeLessThan(0.06);
      expect(Math.abs(dBC - points[i].levels.dBC)).toBeLessThan(0.06);
    }
  });
});
