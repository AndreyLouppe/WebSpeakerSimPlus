// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Browser tests of `docs/parity/features/F09-section-plane.md`: AC5 (through a turned loudspeaker), AC6
 * (drags in both views), AC7 (graph, caption and report) and what AC9 says about a section at 0°.
 */

import type { Locator, Page } from '@playwright/test';
import { expect, test } from 'stagebus/doc-tools/e2e-coverage-fixture';
import type { ProjectScene } from '../../src/model/project-types.js';
import type { SectionPlane } from '../../src/model/section-plane.js';
import type { WebSpeakerSimApp } from '../../src/ui/app-shell.js';
import type { ViewportCamera2D } from '../../src/viewport/viewport-coords.js';
import { WSS_TEST_IDS as IDS, WssPageDriver } from './wss-page-driver.ts';

test.use({ viewport: { width: 1280, height: 800 } });

const MAIN = 'ps-main-l';
type View = 'plan' | 'section';
type Point = readonly [x: number, y: number];
interface Place {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

const viewOf = (page: Page, view: View): Locator =>
  page.getByTestId(view === 'plan' ? IDS.viewportPlan : IDS.viewportSection);

async function openClub(page: Page): Promise<WssPageDriver> {
  // Keeps every text drawn on a canvas: those of saved pictures are on no screen
  await page.addInitScript(() => {
    const painted: string[] = [];
    Object.assign(window, { painted });
    const { fillText } = CanvasRenderingContext2D.prototype;
    CanvasRenderingContext2D.prototype.fillText = function (text, ...place) {
      painted.push(text);
      fillText.call(this, text, ...place);
    };
  });
  const wss = new WssPageDriver(page);
  await wss.goto('/?preset=club-cardioid-pa');
  await wss.waitForUiSettled();
  return wss;
}

/** Texts drawn on any canvas while `action` runs. */
async function textsDuring(page: Page, action: () => Promise<unknown>): Promise<string[]> {
  type Painted = { painted: string[] };
  await page.evaluate(() => void ((window as unknown as Painted).painted.length = 0));
  await action();
  return page.evaluate(() => [...new Set((window as unknown as Painted).painted)]);
}

const readScene = (page: Page): Promise<ProjectScene> =>
  page.evaluate(() => document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!.store.scene);

const readPlane = (page: Page): Promise<SectionPlane> =>
  page.evaluate(async () => {
    const modulePath = '/src/model/section-plane.ts';
    const { resolveSectionPlane } = await import(modulePath);
    const app = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
    return resolveSectionPlane(app.store.scene);
  });

/** Where a view draws a place, and where the plan draws the parts of the line: in pixels of the page. */
async function locate(page: Page, view: View, place: Place = { x: 0, y: 0, z: 0 }) {
  return viewOf(page, view).evaluate(
    async (panel, { view: mode, place: at }) => {
      const [planePath, linePath, coordsPath] = [
        '/src/model/section-plane.ts',
        '/src/viewport/section-line.ts',
        '/src/viewport/viewport-coords.ts',
      ];
      const { placeInView, resolveSectionPlane } = await import(planePath);
      const { layOutSectionLine } = await import(linePath);
      const { worldToScreen, screenToWorld } = await import(coordsPath);
      const { scene } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!.store;
      const { camera } = panel as unknown as { camera: ViewportCamera2D };
      const canvas = panel.shadowRoot!.querySelector('.cad-canvas')!;
      const { x, y, width, height } = canvas.getBoundingClientRect();
      const { u, v } = placeInView(mode, resolveSectionPlane(scene), at);
      const { px, py } = worldToScreen(camera, width, height, u, v);
      const { start, end, pill, handle } = layOutSectionLine(scene, camera, width, height);
      const worldOf = (p: { px: number; py: number }) => {
        const world = screenToWorld(camera, width, height, p.px, p.py);
        return [world.u, world.v];
      };
      return {
        point: [x + px, y + py] as const,
        label: [x + pill.x + pill.w / 2, y + pill.y + pill.h / 2] as const,
        handle: [x + handle.px, y + handle.py] as const,
        ends: [worldOf(start), worldOf(end)],
        pixelsPerMeter: camera.pixelsPerMeter,
      };
    },
    { view, place },
  );
}

async function drag(page: Page, from: Point, to: Point): Promise<void> {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 4 });
  await page.mouse.move(...to, { steps: 4 });
  await page.mouse.up();
}

/** How far `place` is from the plane, positive to the left of its direction. */
function offPlane({ xM, yM, angleDeg }: SectionPlane, { x, y }: Place): number {
  const angle = (angleDeg * Math.PI) / 180;
  return (y - yM) * Math.cos(angle) - (x - xM) * Math.sin(angle);
}

const mainOf = (scene: ProjectScene) => scene.pointSources.find(({ id }) => id === MAIN)!;

async function goThroughMain(wss: WssPageDriver, page: Page): Promise<void> {
  await wss.selectPointSource(MAIN);
  await page.getByTestId(IDS.sectionThroughBtn).click();
  await wss.waitForSimulationReady();
  await wss.waitForUiSettled();
}

test('AC5: through a turned top, the line lies on its aim and follows it', async ({ page }) => {
  const wss = await openClub(page);
  await goThroughMain(wss, page);
  await expect(page.getByTestId(IDS.sectionThroughBtn)).toBeDisabled();
  await expect(viewOf(page, 'section')).toContainText('−12° through Main L');

  await page.evaluate((id) => {
    const { store } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
    const orientation = { azimuthDeg: -25, tiltDeg: -11, rollDeg: 0 };
    store.updatePointSource(id, { position: { x: 1, y: 4, z: 3.8 }, orientation });
  }, MAIN);
  await wss.waitForUiSettled();
  const { ends } = await locate(page, 'plan');
  const [[x0, y0], [x1, y1]] = ends;
  expect((Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI).toBeCloseTo(-25, 3);
  const plane = await readPlane(page);
  for (const [x, y] of ends)
    expect(offPlane({ ...plane, xM: 1, yM: 4 }, { x, y, z: 0 })).toBeCloseTo(0, 3);
  await expect(viewOf(page, 'section')).toContainText('−25° through Main L');
});

test('AC5: the level under the pointer is that of a microphone at the place it reads', async ({
  page,
}) => {
  const wss = await openClub(page);
  // Without fine patterns, which a map can only show between its points
  await wss.setSummation('power');
  await goThroughMain(wss, page);
  const readout = viewOf(page, 'section').locator('.cursor-readout');
  const levels: number[] = [];
  for (const [x, y, z] of [
    [4, 3.735, 2.5],
    [9, 2.672, 1.2],
    [-2, 5.01, 3],
  ]) {
    await page.mouse.move(...(await locate(page, 'section', { x, y, z })).point);
    await expect(readout).toHaveText(/^D .*X .*Y .*Z .* dB$/s);
    const text = (await readout.innerText()).replace(/\s+/g, ' ');
    const [, atX, atY, atZ, shown] = /X (\S+)m\s+Y (\S+)m\s+Z (\S+)m.* (\S+) dB$/
      .exec(text)!
      .map(Number);
    expect(
      [atX, atY, atZ].map((value, i) => Math.abs(value - [x, y, z][i])).every((d) => d < 0.1),
    ).toBe(true);
    const micLevel = await page.evaluate(
      async (position) => {
        const app = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
        const modulePath = '/src/physics/virtual-mic-solver.ts';
        const { evaluateVirtualMic } = await import(modulePath);
        const { scene } = app.store;
        const mic = { ...scene.virtualMics[0], position };
        return evaluateVirtualMic(mic, scene, app.store.getSpeakerMap()).broadbandSplADb as number;
      },
      { x: atX, y: atY, z: atZ },
    );
    expect(Math.abs(shown - micLevel)).toBeLessThan(0.5);
    levels.push(shown);
  }
  // Three places that differ, so that a wrong one would show
  expect(Math.max(...levels) - Math.min(...levels)).toBeGreaterThan(5);
});

test('AC6: the label moves the line and the handle turns it, one step of undo each', async ({
  page,
}) => {
  const wss = await openClub(page);
  await goThroughMain(wss, page);
  const attached = await readPlane(page);
  const { label, pixelsPerMeter } = await locate(page, 'plan');
  const [n, metres] = [(78 * Math.PI) / 180, 2];
  const [dx, dy] = [Math.cos(n), -Math.sin(n)].map((part) => part * metres * pixelsPerMeter);
  await drag(page, label, [label[0] - dx, label[1] - dy]);
  const moved = await readPlane(page);
  expect(moved.attachedTo).toBeNull();
  expect(moved.angleDeg).toBe(-12);
  expect(offPlane(attached, { x: moved.xM, y: moved.yM, z: 0 })).toBeCloseTo(-2, 0);
  await expect(page.getByTestId(IDS.sectionThroughBtn)).toBeEnabled();

  const { handle } = await locate(page, 'plan');
  const through = (await locate(page, 'plan', { x: moved.xM, y: moved.yM, z: 0 })).point;
  // Around its point, by a quarter turn counter-clockwise
  const target: Point = [
    through[0] + (handle[1] - through[1]) * 0.6,
    through[1] - (handle[0] - through[0]) * 0.6,
  ];
  await drag(page, handle, target);
  const turned = await readPlane(page);
  expect(turned.angleDeg).toBeCloseTo(78, 0);
  expect([turned.xM, turned.yM]).toEqual([moved.xM, moved.yM]);

  await page.keyboard.press('Control+z');
  expect(await readPlane(page)).toEqual(moved);
  await page.keyboard.press('Control+z');
  expect(await readPlane(page)).toEqual(attached);
  await wss.waitForSimulationReady();
  await expect(viewOf(page, 'section')).toContainText('−12° through Main L');
});

test('AC6: a source dragged in an angled section keeps its distance to it', async ({ page }) => {
  const wss = await openClub(page);
  const fillOf = (scene: ProjectScene) =>
    scene.pointSources.find(({ id }) => id !== MAIN)!.position;
  await goThroughMain(wss, page);
  const [plane, before] = [await readPlane(page), fillOf(await readScene(page))];
  const { point, pixelsPerMeter } = await locate(page, 'section', before);
  await drag(page, point, [point[0] + 3 * pixelsPerMeter, point[1] - 2 * pixelsPerMeter]);
  const after = fillOf(await readScene(page));
  expect(offPlane(plane, after)).toBeCloseTo(offPlane(plane, before), 6);
  expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeCloseTo(3, 0);
  expect(after.z - before.z).toBeCloseTo(2, 0);
  await page.keyboard.press('Control+z');
  expect(fillOf(await readScene(page))).toEqual(before);
});

test('AC6: the followed source stays under the pointer when it is dragged in the section', async ({
  page,
}) => {
  const wss = await openClub(page);
  await goThroughMain(wss, page);
  const before = mainOf(await readScene(page)).position;
  const { point, pixelsPerMeter } = await locate(page, 'section', before);
  const to: Point = [point[0] + 2 * pixelsPerMeter, point[1] - pixelsPerMeter];
  const readout = viewOf(page, 'section').locator('.cursor-readout');
  await page.mouse.move(...point);
  await page.mouse.down();
  // In many steps: the plane moves along at each one, and the view with it
  await page.mouse.move(...to, { steps: 12 });
  await expect(readout).toContainText(/moved 2\.00 m along, (0\.9|1\.0)\d m up/);
  await expect(readout).not.toContainText('-0.0 ');
  await page.mouse.up();
  await expect(readout).not.toContainText('moved');
  const after = mainOf(await readScene(page)).position;
  expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeCloseTo(2, 0);
  expect((await readPlane(page)).attachedTo?.id).toBe(MAIN);
  const { point: drawn } = await locate(page, 'section', after);
  expect(Math.hypot(drawn[0] - to[0], drawn[1] - to[1])).toBeLessThan(3);
});

test('AC7: graph, captions and report name the angle and the object, and no X', async ({
  page,
}) => {
  const wss = await openClub(page);
  await goThroughMain(wss, page);
  await wss.selectChartTab('level-distance');
  await expect(page.getByTestId('chart-axis-name')).toHaveText('Distance along the section (m)');
  await expect(page.getByTestId(IDS.chartLevelFigures)).toContainText('Start (dB)');
  const chart = (await page.locator('wss-chart-panel .stage').boundingBox())!;
  const hovered = await textsDuring(page, async () => {
    await page.mouse.move(chart.x + chart.width / 2, chart.y + chart.height / 2);
    await wss.waitForUiSettled();
  });
  expect(hovered.some((text) => /^D = [\d.]+ m$/.test(text))).toBe(true);
  expect(hovered.some((text) => text.startsWith('x ='))).toBe(false);

  const inChart = (await textsDuring(page, () => wss.savePicture(IDS.chartDrawer))).join('\n');
  expect(inChart).toContain('Level along the section at −12° through Main L');
  expect(inChart).not.toContain('distance X');
  const inView = (await textsDuring(page, () => wss.savePicture(IDS.viewportSection))).join('\n');
  expect(inView).toContain('Side section at −12° through Main L');
  expect(inView).toContain('D 5m');

  await page.getByTestId(IDS.scenePopoverBtn).click();
  await page.getByTestId(IDS.openReportBtn).click();
  const report = page.frameLocator('[data-testid="report-preview"]').locator('body');
  await expect(report).toContainText('−12° through Main L, X = 0.4 m, Y = 4.5 m');
  await expect(report).toContainText('Side section at −12° through Main L');
});

test('AC9: at 0° the section is drawn as ever', async ({ page }) => {
  const wss = await openClub(page);
  await expect(viewOf(page, 'section')).toContainText('Side Section (X–Z @ Y = 0.0 m)');
  const texts = await textsDuring(page, async () => {
    await wss.selectVirtualMic('mic-foh');
    await wss.waitForUiSettled();
  });
  expect(texts).toContain('Section Y = 0.0 m');
  expect(texts).toContain('10m');
  expect(texts.some((text) => text.startsWith('D '))).toBe(false);
  await wss.selectChartTab('level-distance');
  await expect(page.getByTestId(IDS.chartLevelFigures)).toContainText('Front (dB)');
  await expect(page.getByTestId('chart-axis-name')).toHaveCount(0);
});

test('the venue settings: a list, a free point and an angle', async ({ page }) => {
  const wss = await openClub(page);
  await wss.selectEnvironment();
  const list = page.getByTestId(IDS.sectionThrough);
  const angle = page.getByTestId(IDS.sectionAngle);
  // By keyboard, the list keeps the focus for the next arrow; by mouse, the shortcuts get it back
  await list.focus();
  await list.press('ArrowDown');
  await expect(list).toBeFocused();
  await expect(angle).toHaveValue('-12');
  await expect(angle).toBeDisabled();
  await list.selectOption({ label: 'Free position' });
  await expect(angle).toBeEnabled();
  await angle.fill('30');
  await page.getByTestId(IDS.sectionX).fill('5');
  await page.getByTestId(IDS.sectionY).fill('-1');
  expect(await readPlane(page)).toMatchObject({ xM: 5, yM: -1, angleDeg: 30, attachedTo: null });
  await expect(viewOf(page, 'section')).toContainText('30°');
});

test('at another angle, the list keeps the name of the section picture and says why it is gone', async ({
  page,
}) => {
  const wss = await openClub(page);
  await page.evaluate(() => {
    const { store } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
    const layoutPictures = {
      section: {
        imageId: `img-${'0'.repeat(32)}`,
        name: 'side.png',
        widthPx: 100,
        heightPx: 50,
        anchorPx: { x: 0, y: 0 },
        anchorWorldM: { u: 0, v: 0 },
        metersPerPixel: 0.1,
      },
    };
    store.updateScene((scene) => ({ ...scene, layoutPictures }) as typeof scene);
  });
  await wss.waitForUiSettled();
  const row = page.getByTestId('tree-layout-section');
  await expect(row).toContainText('side.png');
  await expect(page.getByTestId('lp-angle-hint')).toHaveCount(0);
  await goThroughMain(wss, page);
  await expect(row).toContainText('side.png');
  await expect(page.getByTestId('lp-angle-hint')).toHaveText('Section picture: 0° only');
});
