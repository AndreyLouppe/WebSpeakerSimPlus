// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Browser tests of `docs/parity/features/F14-line-arrays.md`: AC6 (a line array made with the inspector and
 * the pointer, saved and opened again), AC7 (levels and aims that are shown against those computed another way).
 */

import type { Locator, Page } from '@playwright/test';
import { expect, test } from 'stagebus/doc-tools/e2e-coverage-fixture';
import type { LineArrayInstance, ProjectScene } from '../../src/model/project-types.js';
import type { SectionPlane } from '../../src/model/section-plane.js';
import type { WebSpeakerSimApp } from '../../src/ui/app-shell.js';
import type { ViewportCamera2D } from '../../src/viewport/viewport-coords.js';
import { WSS_TEST_IDS as IDS, WssPageDriver } from './wss-page-driver.ts';

test.use({ viewport: { width: 1280, height: 800 } });

type View = 'plan' | 'section';
type Point = readonly [x: number, y: number];
type Stroke = readonly (readonly [number, number])[];

const viewOf = (page: Page, view: View): Locator =>
  page.getByTestId(view === 'plan' ? IDS.viewportPlan : IDS.viewportSection);

/** Opens the club, and keeps the strokes of the last picture on each canvas. */
async function openClub(page: Page): Promise<WssPageDriver> {
  await page.addInitScript(() => {
    // Without it, a project file is saved as a download
    Object.assign(window, { showSaveFilePicker: undefined });
    const proto = CanvasRenderingContext2D.prototype;
    const { beginPath, clearRect, moveTo, lineTo, stroke } = proto;
    const paths = new WeakMap<CanvasRenderingContext2D, [number, number][]>();
    const strokes = new WeakMap<HTMLCanvasElement, [number, number][][]>();
    Object.assign(window, { strokesOf: (canvas: HTMLCanvasElement) => strokes.get(canvas) });
    proto.clearRect = function (...rect) {
      strokes.set(this.canvas, []);
      clearRect.call(this, ...rect);
    };
    proto.beginPath = function () {
      paths.set(this, []);
      beginPath.call(this);
    };
    proto.moveTo = function (x, y) {
      paths.get(this)?.push([x, y]);
      moveTo.call(this, x, y);
    };
    proto.lineTo = function (x, y) {
      paths.get(this)?.push([x, y]);
      lineTo.call(this, x, y);
    };
    proto.stroke = function (path?: Path2D) {
      strokes.get(this.canvas)?.push([...(paths.get(this) ?? [])]);
      if (path) stroke.call(this, path);
      else (stroke as () => void).call(this);
    };
  });
  const wss = new WssPageDriver(page);
  await wss.goto('/?preset=club-cardioid-pa');
  await wss.waitForUiSettled();
  return wss;
}

const readScene = (page: Page): Promise<ProjectScene> =>
  page.evaluate(() => document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!.store.scene);
const readLines = async (page: Page): Promise<readonly LineArrayInstance[]> =>
  (await readScene(page)).lineArrays ?? [];

/** Types key by key and leaves the field. */
async function type(page: Page, testId: string, text: string): Promise<void> {
  await page.getByTestId(testId).click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type(text);
  await page.keyboard.press('Tab');
}

/** Where the view shows line array `index`: its reference point, its handle and its boxes, in pixels of the page. */
async function layOut(page: Page, view: View, index = 0) {
  return viewOf(page, view).evaluate(
    async (panel, { mode, at }) => {
      const [layoutPath, planePath] = [
        '/src/viewport/line-array-layout.ts',
        '/src/model/section-plane.ts',
      ];
      const { layOutLineArray } = await import(layoutPath);
      const { resolveSectionPlane } = await import(planePath);
      const { store } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
      const { camera } = panel as unknown as { camera: ViewportCamera2D };
      const canvas = panel.shadowRoot!.querySelector('.cad-canvas')!;
      const { x, y, width: cssWidth, height: cssHeight } = canvas.getBoundingClientRect();
      const { boxes, reference, handle } = layOutLineArray(store.scene.lineArrays![at], {
        mode,
        plane: resolveSectionPlane(store.scene),
        speakerMap: store.getSpeakerMap(),
        camera,
        cssWidth,
        cssHeight,
      });
      const onPage = ([px, py]: Point): Point => [x + px, y + py];
      type Outline = { readonly outline: readonly Point[] };
      return {
        reference: onPage(reference),
        handle: onPage(handle.to),
        boxes: (boxes as Outline[]).map(({ outline }) => {
          const mean = (axis: 0 | 1): number =>
            outline.reduce((sum, point) => sum + point[axis], 0) / outline.length;
          return onPage([mean(0), mean(1)]);
        }),
        pixelsPerMeter: camera.pixelsPerMeter,
      };
    },
    { mode: view, at: index },
  );
}

async function drag(page: Page, from: Point, dx: number, dy: number): Promise<void> {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(from[0] + dx / 2, from[1] + dy / 2, { steps: 4 });
  await page.mouse.move(from[0] + dx, from[1] + dy, { steps: 4 });
  await page.mouse.up();
}

test('AC6: a line array from the list to a saved file and back', async ({ page }) => {
  const wss = await openClub(page);
  const before = await readScene(page);
  await page.getByTestId('btn-add-line-array').click();
  await type(page, 'la-tilt', '-2.5');
  await type(page, 'la-splay-2', '1.5');
  expect((await readLines(page))[0]).toMatchObject({ tiltDeg: -2.5 });
  expect((await readLines(page))[0].boxes[1].splayDeg).toBe(1.5);
  await page.getByTestId('la-preset').selectOption('J');
  await type(page, 'la-preset-angle', '12.5');
  const [made] = await readLines(page);
  expect(made.boxes.map(({ splayDeg }) => splayDeg)).toEqual([0, 0, 0, 0, 4, 8.5]);

  await test.step('a click on the lowest box selects the array, and moves nothing', async () => {
    await wss.selectSurface('surf-floor');
    const { boxes } = await layOut(page, 'section');
    await page.mouse.click(...boxes[5]);
    await expect(page.getByTestId('inspector-line-array')).toBeVisible();
    expect(await readLines(page)).toEqual([made]);
  });

  await test.step('a drag in the plan, one undo step', async () => {
    const { reference, pixelsPerMeter } = await layOut(page, 'plan');
    await drag(page, reference, 1.5 * pixelsPerMeter, -1 * pixelsPerMeter);
    const [{ position, ...rest }] = await readLines(page);
    expect(position.x).toBeCloseTo(made.position.x + 1.5, 1);
    expect(position.y).toBeCloseTo(made.position.y + 1, 1);
    expect(position.z).toBe(made.position.z);
    expect({ ...rest, position: made.position }).toEqual(made);
    await page.keyboard.press('ControlOrMeta+z');
    expect(await readLines(page)).toEqual([made]);
  });

  await test.step('the handles turn the direction and the whole tilt', async () => {
    const plan = await layOut(page, 'plan');
    await drag(page, plan.handle, 0, 1 * plan.pixelsPerMeter);
    const [turned] = await readLines(page);
    expect(turned.azimuthDeg).toBeLessThan(-15);
    await expect(page.getByTestId('la-azimuth')).toHaveValue(String(turned.azimuthDeg));
    await page.keyboard.press('ControlOrMeta+z');

    const section = await layOut(page, 'section');
    await drag(page, section.handle, 0, 0.5 * section.pixelsPerMeter);
    const [tilted] = await readLines(page);
    expect(tilted.tiltDeg).toBeLessThan(-8);
    expect({ ...tilted, tiltDeg: made.tiltDeg }).toEqual(made);
    const lowest = Number(await page.getByTestId('la-box-tilt-6').textContent());
    expect(lowest).toBeCloseTo(tilted.tiltDeg - 12.5, 6);
    await page.keyboard.press('ControlOrMeta+z');
    expect(await readLines(page)).toEqual([made]);
  });

  await test.step('its setup goes to another array, which the Delete key removes', async () => {
    await page.getByTestId('btn-add-line-array').click();
    const { id } = (await readLines(page))[1];
    await page.getByTestId(`tree-la-${made.id}`).click();
    await page.getByTestId('la-copy-setup').locator('summary').click();
    await page.getByTestId(`copy-setup-${id}`).check();
    await page.getByTestId('btn-la-copy-setup').click();
    const [first, second] = await readLines(page);
    expect(first).toEqual(made);
    expect(second).toMatchObject({ tiltDeg: -2.5, boxes: made.boxes });
    await page.getByTestId(`tree-la-${id}`).click();
    await page.keyboard.press('Delete');
    expect(await readLines(page)).toEqual([made]);
    await page.keyboard.press('ControlOrMeta+z');
    expect(await readLines(page)).toHaveLength(2);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    expect(await readLines(page)).toEqual([made]);
  });

  await test.step('it is in the saved file and after a reload', async () => {
    const download = page.waitForEvent('download');
    await page.getByTestId(IDS.scenePopoverBtn).click();
    await page.getByTestId(IDS.saveProjectFileBtn).click();
    const file = await (await download).path();
    await page.reload();
    await wss.waitForUiSettled();
    expect(await readLines(page)).toEqual([made]);

    await page.getByTestId(`tree-la-${made.id}`).click();
    await page.keyboard.press('Delete');
    expect(await readLines(page)).toEqual([]);
    expect('lineArrays' in (await readScene(page))).toBe('lineArrays' in before);
    await page.getByTestId(IDS.projectFileInput).setInputFiles({
      name: 'saved.wss-project.json',
      mimeType: 'application/json',
      buffer: await import('node:fs').then(({ readFileSync }) => readFileSync(file)),
    });
    await expect.poll(() => readLines(page)).toEqual([made]);
  });
});

test('AC6: "Copy to other side" and a group with a microphone', async ({ page }) => {
  await openClub(page);
  await page.getByTestId('btn-add-line-array').click();
  await type(page, 'la-azimuth', '-10');
  const [pair] = await readLines(page);
  expect(pair.mirrorLeftRight).toBe(true);
  await page.getByTestId('arrange-section').locator('summary').click();
  await expect(page.getByTestId('arrange-pair-note')).toBeVisible();
  await page.getByTestId('btn-other-side').click();
  const [left, right] = await readLines(page);
  expect(left).toEqual({ ...pair, mirrorLeftRight: false });
  expect(right).toMatchObject({ azimuthDeg: 10, position: { x: 0, y: -3, z: 6 } });

  await page.getByTestId(`tree-la-${left.id}`).click({ modifiers: ['ControlOrMeta'] });
  await expect(page.getByTestId('inspector-group')).toContainText('2 objects');
  const { reference, pixelsPerMeter } = await layOut(page, 'plan');
  await drag(page, reference, pixelsPerMeter, 0);
  const moved = await readLines(page);
  expect(moved[0].position.x).toBeCloseTo(1, 1);
  expect(moved[1].position.x).toBeCloseTo(moved[0].position.x, 6);
  expect(moved.map(({ position }) => position.y)).toEqual([3, -3]);
});

/** The mean level of a microphone in a band, from its response at 400 frequencies. */
const levelOfMic = (page: Page, micId: string, frequencyHz: number): Promise<number> =>
  page.evaluate(
    async ([id, centre]) => {
      const modulePath = '/src/physics/virtual-mic-solver.ts';
      const { evaluateVirtualMic } = await import(modulePath);
      const { store } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
      const mic = store.scene.virtualMics.find((m) => m.id === id);
      const frequencies = Float32Array.from(
        { length: 400 },
        (_, i) => centre * 2 ** (((i + 0.5) / 400 - 0.5) / 3),
      );
      const response = evaluateVirtualMic(mic, store.scene, store.getSpeakerMap(), frequencies);
      const levels = [...(response.complexMagnitudeDbSpl as Float32Array)];
      const energy = levels.reduce((sum, db) => sum + 10 ** (db / 10), 0) / levels.length;
      return 10 * Math.log10(energy);
    },
    [micId, frequencyHz] as const,
  );

test('AC7: the level under the pointer is that of a microphone there, far and near', async ({
  page,
}) => {
  const wss = await openClub(page);
  await page.getByTestId('btn-add-line-array').click();
  const [{ id }] = await readLines(page);
  await page.evaluate((lineId) => {
    const { store } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
    // The line array alone
    store.updateScene((s) => ({ ...s, pointSources: [], subArrays: [] }));
    store.setSelection({ kind: 'line-array', id: lineId });
  }, id);
  await type(page, 'la-tilt', '-4');
  await type(page, 'la-z', '4.5');
  await page.getByTestId('la-preset').selectOption('J');
  await type(page, 'la-preset-angle', '20');

  for (const key of ['hz-1000', 'hz-4000'] as const) {
    await wss.selectBand(key);
    await wss.setAnalysisBandwidth('third');
    for (const [where, x, y] of [
      ['far', 17, 2],
      ['near', 5, 3],
    ] as const) {
      const { micId, at } = await viewOf(page, 'plan').evaluate(
        async (panel, [wantedX, wantedY]) => {
          const coordsPath = '/src/viewport/viewport-coords.ts';
          const { worldToScreen } = await import(coordsPath);
          const app = document.querySelector('web-speaker-sim-app') as unknown as {
            store: WebSpeakerSimApp['store'];
            snapshot: {
              planGrid: { cols: number; rows: number; bounds: ProjectScene['planBounds'] };
            };
          };
          const { store, snapshot } = app;
          const { cols, rows, bounds } = snapshot.planGrid;
          // A point that the map computes: between two of them, it draws a mean
          const nearest = (value: number, min: number, max: number, count: number): number => {
            const step = (max - min) / (count - 1);
            return min + Math.round((value - min) / step) * step;
          };
          const u = nearest(wantedX, bounds.xMin, bounds.xMax, cols);
          const v = nearest(wantedY, bounds.yMin, bounds.yMax, rows);
          const zone = store.scene.surfaces.find((s) => s.id === 'surf-floor')!;
          const mic = store.addVirtualMic({
            position: { x: u, y: v, z: zone.zStart + zone.earHeightM },
          });
          const { camera } = panel as unknown as { camera: ViewportCamera2D };
          const canvas = panel.shadowRoot!.querySelector('.cad-canvas')!;
          const { x: left, y: top, width, height } = canvas.getBoundingClientRect();
          const { px, py } = worldToScreen(camera, width, height, u, v);
          return { micId: mic.id, at: [left + px, top + py] as const };
        },
        [x, y] as const,
      );
      const expected = await levelOfMic(page, micId, Number(key.slice(3)));
      const shown = viewOf(page, 'plan').locator('.cursor-spl');
      // Again until the fine map is there
      await expect(async () => {
        await page.mouse.move(at[0] + 1, at[1]);
        await page.mouse.move(...at);
        const readout = Number.parseFloat((await shown.textContent())!);
        expect(Math.abs(readout - expected), `${readout} for ${expected}`).toBeLessThan(0.3);
      }, `${key}, ${where}`).toPass({ timeout: 6000 });
    }
  }
});

test('AC7: the aims of the inspector are those drawn in the section along the array', async ({
  page,
}) => {
  await openClub(page);
  await page.getByTestId('btn-add-line-array').click();
  await type(page, 'la-azimuth', '-8');
  await type(page, 'la-z', '5');
  await type(page, 'la-tilt', '3');
  await type(page, 'la-preset-angle', '25');
  await page.getByTestId('btn-section-through').click();
  await page.mouse.move(5, 5);

  const rows = page.locator('[data-testid^="la-aim-"]');
  await expect(rows).toHaveCount(6);
  const aims = await rows.allTextContents();
  expect(aims.map((text) => text.trim())[0]).toBe('over');
  const distances = aims.map(Number).filter(Number.isFinite);
  expect(distances.length).toBeGreaterThanOrEqual(3);

  // Lengths of the lines that start in the middle of a front, in meters
  const drawn = await viewOf(page, 'section').evaluate(async (panel) => {
    const [linePath, planePath, coordsPath] = [
      '/src/physics/line-array.ts',
      '/src/model/section-plane.ts',
      '/src/viewport/viewport-coords.ts',
    ];
    const { placeLineArrayBoxes } = await import(linePath);
    const { placeInView, resolveSectionPlane } = await import(planePath);
    const { worldToScreen } = await import(coordsPath);
    const { store } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
    const { camera } = panel as unknown as { camera: ViewportCamera2D };
    const canvas = panel.shadowRoot!.querySelector<HTMLCanvasElement>('.cad-canvas')!;
    const { width, height } = canvas.getBoundingClientRect();
    const { strokesOf } = window as unknown as {
      strokesOf: (canvas: HTMLCanvasElement) => Stroke[];
    };
    const plane: SectionPlane = resolveSectionPlane(store.scene);
    const lines = strokesOf(canvas).filter((stroke) => stroke.length === 2);
    type Placed = { readonly position: { x: number; y: number; z: number } };
    const boxes = placeLineArrayBoxes(store.scene.lineArrays![0], store.getSpeakerMap());
    return (boxes as Placed[]).map(({ position }) => {
      const { u, v } = placeInView('section', plane, position);
      const { px, py } = worldToScreen(camera, width, height, u, v);
      const own = lines.find(([[x, y]]) => Math.hypot(x - px, y - py) < 0.01);
      const [from, to] = own!;
      return Math.hypot(to[0] - from[0], to[1] - from[1]) / camera.pixelsPerMeter;
    });
  });
  const hits = drawn.slice(-distances.length);
  distances.forEach((distance, i) => expect(hits[i]).toBeCloseTo(distance, 1));
});

test('a chosen preset stays while its angle is typed, until the array is changed by hand', async ({
  page,
}) => {
  await openClub(page);
  await page.getByTestId('btn-add-line-array').click();
  for (let i = 0; i < 6; i++) await page.getByTestId('btn-la-add-box').click();
  const preset = page.getByTestId('la-preset');
  const splays = async () => (await readLines(page))[0].boxes.map(({ splayDeg }) => splayDeg);

  await preset.selectOption('J');
  // With 12 boxes, curved and J give the same angles for the 1° that is typed first
  await type(page, 'la-preset-angle', '18');
  await expect(preset).toHaveValue('J');
  expect(await splays()).toEqual([0, 0, 0, 0, 0, 0, 0, 1, 2, 3.5, 5, 6.5]);

  await type(page, 'la-preset-angle', '1');
  await expect(preset).toHaveValue('J');
  await type(page, 'la-gain-3', '-2');
  await expect(preset).toHaveValue('J');

  await test.step('another array does not take it over', async () => {
    await page.getByTestId('btn-add-line-array').click();
    for (let i = 0; i < 6; i++) await page.getByTestId('btn-la-add-box').click();
    await type(page, 'la-preset-angle', '1');
    await expect(preset).toHaveValue('curved');
  });
});

test('a waveguide height in centimetres is refused at the field', async ({ page }) => {
  await openClub(page);
  await page.getByTestId(IDS.speakerLibraryBtn).click();
  await page.getByTestId(IDS.tabSpecBuilder).click();
  const field = page.getByTestId('spec-waveguide');
  const error = page.getByTestId('spec-waveguide-error');
  const custom = () =>
    page.evaluate(
      () =>
        document
          .querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!
          .store.getAllSpeakers()
          .filter(({ origin }) => origin === 'spec-builder').length,
    );
  for (const typed of ['25', '2.5', '0', '-0.3']) {
    await type(page, 'spec-waveguide', typed);
    await expect(field).toHaveValue(typed);
    await expect(error).toHaveText('Height in metres, 0.05 to 1: 25 cm is 0.25');
    await page.getByTestId(IDS.createSpecSpeakerBtn).click();
    expect(await custom()).toBe(0);
  }
  await type(page, 'spec-waveguide', '0.25');
  await expect(field).toHaveValue('0.25');
  await expect(error).toHaveCount(0);
  await page.getByTestId(IDS.createSpecSpeakerBtn).click();
  expect(await custom()).toBe(1);
});

test('the inspector says what a file or a loudspeaker leaves open', async ({ page }) => {
  await openClub(page);
  await page.getByTestId('btn-add-line-array').click();
  await expect(page.getByTestId('la-exact')).toHaveText(
    'Levels are exact from about 15 m at 8 kHz, 4 m at 2 kHz',
  );
  await expect(page.getByTestId('la-generic')).toHaveText('Generic model, not a product');
  await expect(page.getByTestId('la-cut')).toHaveCount(0);

  await page.evaluate(() => {
    const { store } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
    const [array] = store.scene.lineArrays!;
    const boxes = Array.from({ length: 100 }, () => array.boxes[0]);
    store.replaceProject({ ...store.scene, lineArrays: [{ ...array, boxes }] });
    store.setSelection({ kind: 'line-array', id: array.id });
  });
  await expect(page.getByTestId('la-box-row')).toHaveCount(24);
  await expect(page.getByTestId('la-cut')).toHaveText(
    'The file holds 100 boxes: only the first 24 are used.',
  );
});
