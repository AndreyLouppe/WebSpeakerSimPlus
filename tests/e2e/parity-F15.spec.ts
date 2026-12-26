// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Browser tests of `docs/parity/features/F15-auto-splay.md`: AC6 (calculate, stop, apply, undo, and the levels of the
 * panel in the graph) and AC7 (from the angle to the section and the graph and back).
 */

import type { Locator, Page } from '@playwright/test';
import { expect, test } from 'stagebus/doc-tools/e2e-coverage-fixture';
import type { LineArrayInstance, ProjectScene } from '../../src/model/project-types.js';
import type { SimulationSnapshot } from '../../src/physics/sim-controller.js';
import type { WebSpeakerSimApp } from '../../src/ui/app-shell.js';
import type { SplayRegionShape } from '../../src/viewport/splay-region-overlay.js';
import type { ViewportCamera2D } from '../../src/viewport/viewport-coords.js';
import { WSS_TEST_IDS as IDS, WssPageDriver } from './wss-page-driver.ts';

test.use({ viewport: { width: 1280, height: 800 } });

type Point = readonly [x: number, y: number];
interface Watched {
  /** Texts of the last picture on the canvas over the section. */
  readonly texts: (canvas: HTMLCanvasElement) => readonly string[];
  /** All texts on canvases that are not in the page, as those of a saved picture. */
  readonly saved: readonly string[];
  /** Maps asked from the worker. */
  readonly maps: () => number;
}

/** Opens the club with a line array of `boxCount` boxes at 6 m, all angles at 1°. */
async function openWithArray(page: Page, boxCount: number): Promise<WssPageDriver> {
  await page.addInitScript(() => {
    const proto = CanvasRenderingContext2D.prototype;
    const { clearRect, fillText } = proto;
    const texts = new WeakMap<HTMLCanvasElement, string[]>();
    const saved: string[] = [];
    let maps = 0;
    proto.clearRect = function (...rect) {
      texts.set(this.canvas, []);
      clearRect.call(this, ...rect);
    };
    proto.fillText = function (text, ...rest) {
      texts.get(this.canvas)?.push(text);
      if (!this.canvas.isConnected) saved.push(text);
      fillText.call(this, text, ...rest);
    };
    const send = Worker.prototype.postMessage as (message: { type?: string }) => void;
    Worker.prototype.postMessage = function (this: Worker, message: { type?: string }) {
      if (message.type === 'EVALUATE_SCENE') maps++;
      send.call(this, message);
    };
    const watched = {
      texts: (canvas: HTMLCanvasElement) => texts.get(canvas) ?? [],
      saved,
      maps: () => maps,
    };
    Object.assign(window, { watched });
  });
  const wss = new WssPageDriver(page);
  await wss.goto('/?preset=club-cardioid-pa');
  await page.getByTestId(IDS.addLineArrayBtn).click();
  await page.evaluate((count) => {
    const { store } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
    const [{ id, boxes }] = store.scene.lineArrays!;
    store.updateLineArray(id, {
      position: { x: 0, y: 0, z: 6 },
      mirrorLeftRight: false,
      boxes: Array.from({ length: count }, (_, i) => ({ ...boxes[0], splayDeg: i === 0 ? 0 : 1 })),
    });
  }, boxCount);
  await wss.waitForUiSettled();
  return wss;
}

const readScene = (page: Page): Promise<ProjectScene> =>
  page.evaluate(() => document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!.store.scene);
const readArray = async (page: Page): Promise<LineArrayInstance> =>
  (await readScene(page)).lineArrays![0];
const anglesOf = ({ tiltDeg, boxes }: LineArrayInstance): number[] => [
  tiltDeg,
  ...boxes.slice(1).map(({ splayDeg }) => splayDeg),
];

/** Types key by key and leaves the field. */
async function type(page: Page, testId: string, text: string): Promise<void> {
  await page.getByTestId(testId).click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type(text);
  await page.keyboard.press('Tab');
}

/** Row `now` or `new` of a band: mean, spread, weakest place against the mean, its distance. */
async function readBand(page: Page, centerHz: number, row: 0 | 1): Promise<number[]> {
  const cells = page.getByTestId(`as-band-${centerHz}`).locator('tr').nth(row).locator('td');
  return (await cells.allTextContents()).slice(1).map((text) => Number(text.replace('✓', '')));
}

test('AC6: calculate, stop, apply and undo; the graph shows the levels of the panel', async ({
  page,
}) => {
  const wss = await openWithArray(page, 24);
  const before = await readScene(page);
  const panel = page.getByTestId(IDS.autoSplayPanel);
  const note = page.getByTestId(IDS.autoSplayNote);
  const result = page.getByTestId(IDS.autoSplayResult);

  await test.step('stop leaves everything as it is', async () => {
    // Deep enough to take longer than the way to the button
    await page.evaluate(() => {
      const { store } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
      store.updateSurface('surf-floor', { xEnd: 200 });
    });
    const deep = await readScene(page);
    await page.getByTestId(IDS.autoSplayBtn).click();
    await expect(panel.getByRole('checkbox', { name: 'Main Standing Floor' })).toBeChecked();
    await page.getByTestId(IDS.runAutoSplayBtn).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId(IDS.stopAutoSplayBtn)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(note).toHaveText('Stopped. Nothing is changed.');
    await expect(page.getByTestId(IDS.runAutoSplayBtn)).toBeFocused();
    await expect(result).toHaveCount(0);
    expect(await readScene(page)).toEqual(deep);
    await page.keyboard.press('ControlOrMeta+z');
    expect(await readScene(page)).toEqual(before);
  });

  await test.step('a change drops the result, with a word', async () => {
    await page.getByTestId(IDS.runAutoSplayBtn).click();
    await expect(result).toBeFocused();
    await type(page, 'la-z', '5.5');
    await expect(note).toHaveText('The array changed: calculate again.');
    await expect(result).toHaveCount(0);
  });

  await test.step('the tilt stays when asked, and one angle is one', async () => {
    await page.getByTestId(IDS.autoSplayKeepTilt).check();
    await page.getByTestId(IDS.autoSplayStrategy).selectOption('One angle');
    await page.getByTestId(IDS.runAutoSplayBtn).click();
    await expect(page.getByTestId(IDS.autoSplayTilt)).toHaveText('Tilt 0°. Splay by box:');
    const angles = await page.getByTestId(IDS.autoSplayAngles).locator('li').allTextContents();
    expect(angles).toHaveLength(23);
    expect(new Set(angles.map((text) => text.trim().replace(/^\d+\s+/, ''))).size).toBe(1);
    await page.getByTestId(IDS.autoSplayKeepTilt).uncheck();
    await page.getByTestId(IDS.autoSplayStrategy).selectOption('Free angles');
  });

  const present = await readScene(page);
  await page.getByTestId(IDS.runAutoSplayBtn).click();
  await expect(result).toBeVisible();
  expect(await readScene(page)).toEqual(present);
  await expect(page.getByTestId(IDS.autoSplaySummary)).toHaveText(
    /^Spread \d+\.\d → \d+\.\d dB, (as loud|\d+\.\d dB (louder|quieter)) on average$/,
  );
  await test.step('the ticks and the first line say what the figures say', async () => {
    const means = [0, 0];
    const spreads = [0, 0];
    for (const centerHz of [1000, 2000, 4000, 8000]) {
      const [was, is] = [await readBand(page, centerHz, 0), await readBand(page, centerHz, 1)];
      const rows = page.getByTestId(`as-band-${centerHz}`).locator('tr');
      const ticks = await rows.evaluateAll((all) =>
        all.map((row) => [...row.querySelectorAll('td')].map((c) => c.textContent.includes('✓'))),
      );
      // More level, less spread, a weakest place less far under the mean
      [1, -1, 1].forEach((sign, i) => {
        const gain = sign * (is[i] - was[i]);
        expect([ticks[0][i + 1], ticks[1][i + 1]], `${centerHz} Hz, ${i}`).toEqual([
          gain < 0,
          gain > 0,
        ]);
      });
      [was, is].forEach(([mean, spread], i) => {
        means[i] += mean / 4;
        spreads[i] += spread / 4;
      });
    }
    const text = (await page.getByTestId(IDS.autoSplaySummary).textContent())!;
    const [from, to, change] = text.match(/\d+\.\d/g)!.map(Number);
    expect(Math.abs(from - spreads[0])).toBeLessThan(0.11);
    expect(Math.abs(to - spreads[1])).toBeLessThan(0.11);
    expect(
      Math.abs((text.includes('quieter') ? -change : change) - (means[1] - means[0])),
    ).toBeLessThan(0.15);
  });
  await expect(page.getByTestId(IDS.autoSplayLows)).toContainText('100 to 500 Hz, in 1/3 octave');
  await expect(page.getByTestId(IDS.applyAutoSplayBtn)).toBeInViewport({ ratio: 1 });
  const shown = await page.getByTestId(IDS.autoSplayAngles).locator('li').allTextContents();
  const [now, next] = [await readBand(page, 4000, 0), await readBand(page, 4000, 1)];

  /** Mean, and weakest place against it, of the graph at every half meter from the array. */
  const readGraph = (): Promise<{ mean: number; weakest: number; atM: number }> =>
    page.evaluate(() => {
      const app = document.querySelector('web-speaker-sim-app') as unknown as {
        snapshot: SimulationSnapshot;
      };
      const [{ xM, allDb }] = app.snapshot.levelProfile!.areas;
      const levels: { x: number; db: number }[] = [];
      for (let x = Math.ceil(2 * xM[0]) / 2; x <= xM[xM.length - 1] + 1e-4; x += 0.5) {
        const next = Math.max(
          1,
          [...xM].findIndex((place) => place >= x - 1e-4),
        );
        const t = (x - xM[next - 1]) / (xM[next] - xM[next - 1]);
        levels.push({ x, db: allDb[next - 1] + t * (allDb[next] - allDb[next - 1]) });
      }
      const mean = levels.reduce((sum, { db }) => sum + db, 0) / levels.length;
      const low = levels.reduce((a, b) => (b.db < a.db ? b : a));
      return { mean, weakest: low.db - mean, atM: low.x };
    });
  const expectGraph = async ([mean, , weakest, atM]: readonly number[]): Promise<void> => {
    await wss.waitForUiSettled();
    const graph = await readGraph();
    expect(Math.abs(graph.mean - mean), `mean ${graph.mean} for ${mean}`).toBeLessThan(0.5);
    expect(Math.abs(graph.weakest - weakest)).toBeLessThan(0.5);
    expect(Math.abs(graph.atM - atM)).toBeLessThan(1.1);
  };

  await test.step('this array alone, in 1/3 octave around 4 kHz, before', async () => {
    await page.evaluate(() => {
      const { store } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
      const mute = <T>(sources: readonly T[]): T[] => sources.map((s) => ({ ...s, muted: true }));
      store.updateScene((s) => ({
        ...s,
        pointSources: mute(s.pointSources),
        subArrays: mute(s.subArrays),
      }));
      store.setGroundReflection(false);
    });
    await wss.selectBand('hz-4000');
    await wss.setAnalysisBandwidth('third');
    await wss.selectChartTab('level-distance');
    await expectGraph(now);
    // None of this concerns the array: its result is still there
    await expect(result).toBeVisible();
  });

  await test.step('apply: the angles and the levels of the panel, then one undo', async () => {
    const old = await readArray(page);
    await page.getByTestId(IDS.applyAutoSplayBtn).click();
    await expect(note).toContainText('Applied, one step to undo.');
    const applied = await readArray(page);
    expect(applied.boxes.slice(1).map(({ splayDeg }, i) => `${i + 2} ${splayDeg}°`)).toEqual(
      shown.map((text) =>
        text
          .trim()
          .replace(/\s+/g, ' ')
          .replace(/ [\d.]+ →/, ''),
      ),
    );
    expect(anglesOf(applied)).not.toEqual(anglesOf(old));
    expect(next[1]).toBeLessThan(now[1]);
    await expectGraph(next);
    await page.keyboard.press('ControlOrMeta+z');
    expect(await readArray(page)).toEqual(old);
    await expect(note).toHaveCount(0);
    await expectGraph(now);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    expect(await readArray(page)).toEqual(applied);
  });

  await test.step('from there, nothing is better', async () => {
    await page.getByTestId(IDS.runAutoSplayBtn).click();
    await expect(page.getByTestId(IDS.autoSplaySummary)).toHaveText(
      'The present angles are already as even',
    );
    await expect(page.getByTestId(IDS.applyAutoSplayBtn)).toHaveCount(0);
  });
});

test('AC6: a turned array says that it has no audience, and a selected microphone stops a run', async ({
  page,
}) => {
  await openWithArray(page, 24);
  await page.getByTestId(IDS.autoSplayBtn).click();
  await type(page, 'la-azimuth', '180');
  await expect(page.getByTestId(IDS.autoSplayObstacle)).toHaveText(
    'No audience zone on the axis of this array',
  );
  await expect(page.getByTestId(IDS.runAutoSplayBtn)).toBeDisabled();
  await type(page, 'la-azimuth', '0');
  await expect(page.getByTestId(IDS.autoSplayObstacle)).toHaveCount(0);

  await page.evaluate(() => {
    const { store } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
    store.updateSurface('surf-floor', { xEnd: 200 });
  });
  await page.getByTestId(IDS.runAutoSplayBtn).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId(IDS.stopAutoSplayBtn)).toBeVisible();
  const { id } = await readArray(page);
  await page.evaluate(() => {
    const { store } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
    store.setSelection({ kind: 'virtual-mic', id: store.scene.virtualMics[0].id });
  });
  await page.getByTestId(`tree-la-${id}`).click();
  await expect(page.getByTestId(IDS.autoSplayNote)).toHaveText(
    'Stopped: something else was selected.',
  );
});

const field = (page: Page, box: number): Locator => page.getByTestId(`la-splay-${box}`);
const litField = (page: Page): Locator => page.locator('.la-lit input');

/** What the canvas over the section says about the boxes, null for nothing. */
const readSection = (page: Page): Promise<string | null> =>
  page.getByTestId(IDS.viewportSection).evaluate((panel) => {
    const { watched } = window as unknown as { watched: Watched };
    const canvas = panel.shadowRoot!.querySelector<HTMLCanvasElement>('.cad-canvas')!;
    return watched.texts(canvas).find((text) => text.startsWith('Boxes ')) ?? null;
  });
const countMaps = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as { watched: Watched }).watched.maps());

/** A place between the two aims of `gap` in the section, and above its audience in the graph. */
const findPlaces = (page: Page, gap: number): Promise<{ section: Point; graph: Point }> =>
  page.evaluate(async (wanted) => {
    const coordsPath = '/src/viewport/viewport-coords.ts';
    const { worldToScreen } = await import(coordsPath);
    const app = document.querySelector('web-speaker-sim-app')!;
    const view = app.shadowRoot!.querySelector('wss-viewport-panel[mode="section"]')!;
    const { camera, splayRegions } = view as unknown as {
      camera: ViewportCamera2D;
      splayRegions: readonly SplayRegionShape[];
    };
    const { corners, reach } = splayRegions[wanted];
    const canvas = view.shadowRoot!.querySelector('.cad-canvas')!.getBoundingClientRect();
    // Halfway along the two aims
    const middle = (axis: 'u' | 'v'): number => corners.reduce((sum, c) => sum + c[axis] / 4, 0);
    const { px, py } = worldToScreen(camera, canvas.width, canvas.height, middle('u'), middle('v'));
    const chart = app.shadowRoot!.querySelector('wss-chart-panel')! as unknown as {
      shadowRoot: ShadowRoot;
      chartPadding: { left: number; right: number };
      buildChartScene: () => { axis: { bounds: { xMin: number; xMax: number } } };
    };
    const { xMin, xMax } = chart.buildChartScene().axis.bounds;
    const { left, right } = chart.chartPadding;
    const stage = chart.shadowRoot.querySelector('.stage')!.getBoundingClientRect();
    const share = ((reach[0].from + reach[0].to) / 2 - xMin) / (xMax - xMin);
    return {
      section: [canvas.x + px, canvas.y + py] as const,
      graph: [
        stage.x + left + share * (stage.width - left - right),
        stage.y + stage.height / 2,
      ] as const,
    };
  }, gap);

/** Eight boxes that all aim at the floor of the club, in the graph too. */
async function openRegions(page: Page): Promise<WssPageDriver> {
  const wss = await openWithArray(page, 8);
  await page.evaluate(() => {
    const { store } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
    const [{ id, boxes }] = store.scene.lineArrays!;
    store.updateLineArray(id, {
      tiltDeg: -16,
      boxes: boxes.map((box, i) => ({ ...box, splayDeg: i === 0 ? 0 : 5 })),
    });
  });
  await wss.selectChartTab('level-distance');
  await wss.waitForUiSettled();
  return wss;
}

test('AC7: from the angle to the section and the graph and back, without a new map', async ({
  page,
}) => {
  const wss = await openRegions(page);
  const band = page.getByTestId(IDS.chartSplayRegion);
  const expectShown = async (gap: number | null): Promise<void> => {
    const name = gap === null ? null : `Boxes ${gap + 1} and ${gap + 2}`;
    await expect.poll(() => readSection(page)).toBe(name);
    if (name === null) {
      await expect(band).toHaveCount(0);
      await expect(litField(page)).toHaveCount(0);
      return;
    }
    await expect(band).toHaveText(name);
    await expect(litField(page)).toHaveAttribute('data-testid', `la-splay-${gap! + 2}`);
  };
  const maps = await countMaps(page);
  await expectShown(null);

  await test.step('keyboard: the field with the focus', async () => {
    await field(page, 3).focus();
    await expectShown(1);
    // Past the gain, the button that removes the box, and the loudspeaker of the next one
    for (let i = 0; i < 4; i++) await page.keyboard.press('Tab');
    await expect(field(page, 4)).toBeFocused();
    await expectShown(2);
    await page.keyboard.press('Tab');
    await expectShown(null);
  });

  await test.step('pointer: the field, the section, the graph', async () => {
    await field(page, 5).hover();
    await expectShown(3);
    const third = await findPlaces(page, 2);
    await page.mouse.move(...third.section);
    await expectShown(2);
    const fifth = await findPlaces(page, 4);
    await page.mouse.move(...fifth.graph);
    await expectShown(4);
    // At rest, the field comes into view
    await expect(litField(page)).toBeInViewport({ ratio: 1 });
    await page.mouse.move(640, 20);
    await expectShown(null);
  });

  await test.step('the pointer goes before the focus, which comes back', async () => {
    await field(page, 2).focus();
    await page.mouse.move(...(await findPlaces(page, 3)).graph);
    await expectShown(3);
    await page.mouse.move(640, 20);
    await expectShown(0);
  });
  expect(await countMaps(page)).toBe(maps);

  await test.step('the band in the graph is where the two aims meet the ears', async () => {
    const { x: left, width } = (await band.boundingBox())!;
    const [from, to] = await page.evaluate(() => {
      const chart = document
        .querySelector('web-speaker-sim-app')!
        .shadowRoot!.querySelector('wss-chart-panel')! as unknown as {
        splayRegions: readonly SplayRegionShape[];
      };
      return [chart.splayRegions[0].reach[0].from, chart.splayRegions[0].reach[0].to];
    });
    const middle = (await findPlaces(page, 0)).graph[0];
    expect(left + width / 2).toBeCloseTo(middle, 0);
    // At 0° of the section the distance is X; an aim goes down from the front of its box
    const { boxes } = await readArray(page);
    expect(boxes).toHaveLength(8);
    const [far, near] = [1, 2].map((n) => page.getByTestId(`la-aim-${n}`));
    const tilts = [1, 2].map((n) => page.getByTestId(`la-box-tilt-${n}`));
    for (const [aim, tilt, d] of [
      [far, tilts[0], to],
      [near, tilts[1], from],
    ] as const) {
      const [length, angle] = [Number(await aim.textContent()), Number(await tilt.textContent())];
      expect(Math.abs(length * Math.cos((angle * Math.PI) / 180) - d)).toBeLessThan(0.3);
    }
  });

  await test.step('typing the angle moves the region along', async () => {
    const narrow = (await band.boundingBox())!.width;
    await field(page, 2).click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('9');
    await expectShown(0);
    await expect.poll(async () => (await band.boundingBox())!.width).toBeGreaterThan(narrow + 5);
  });

  await test.step('saved pictures are without it', async () => {
    await wss.waitForUiSettled();
    await wss.savePicture(IDS.viewportSection);
    await wss.savePicture(IDS.chartDrawer);
    const saved = await page.evaluate(
      () => (window as unknown as { watched: Watched }).watched.saved,
    );
    expect(saved.some((text) => text.includes('Line Array 1'))).toBe(true);
    expect(saved.filter((text) => text.startsWith('Boxes '))).toEqual([]);
  });
});

test.describe('with a finger', () => {
  test.use({ hasTouch: true });

  test('AC7: a tap in the section or on the graph stays highlighted, and one elsewhere ends it', async ({
    page,
  }) => {
    await openRegions(page);
    const tap = (point: Point): Promise<void> => page.touchscreen.tap(...point);
    // Further down, a tap would select a loudspeaker of the club
    await tap((await findPlaces(page, 0)).section);
    await expect(litField(page)).toHaveAttribute('data-testid', 'la-splay-2');
    await tap((await findPlaces(page, 4)).graph);
    await expect(litField(page)).toHaveAttribute('data-testid', 'la-splay-6');
    await expect(page.getByTestId(IDS.chartSplayRegion)).toHaveText('Boxes 5 and 6');
    // The field that is tapped takes over, and a tap where it was before counts again
    await field(page, 3).tap();
    await expect(litField(page)).toHaveAttribute('data-testid', 'la-splay-3');
    await tap((await findPlaces(page, 4)).graph);
    await expect(litField(page)).toHaveAttribute('data-testid', 'la-splay-6');
    const { section } = await findPlaces(page, 0);
    await field(page, 3).blur();
    await tap([section[0], section[1] - 120]);
    await expect(litField(page)).toHaveCount(0);
    // The array is still selected
    await expect(page.getByTestId(IDS.lineArrayInspector)).toBeVisible();
  });
});

for (const count of [8, 24]) {
  test(`the panel says what Spread and the choices mean, and Apply stays in view (${count} boxes)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await openWithArray(page, count);
    await page.getByTestId(IDS.autoSplayBtn).click();
    const panel = page.getByTestId('as-panel');
    await expect(panel).toContainText(
      'Free: each angle for itself, none smaller than the one above. One angle: all alike. Growing: each larger by the same step.',
    );
    await page.getByTestId(IDS.runAutoSplayBtn).click();
    await expect(panel).toContainText('Spread: how far the level differs from place to place');
    await expect(page.getByTestId(IDS.applyAutoSplayBtn)).toBeInViewport({ ratio: 1 });
  });
}
