// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Browser tests of `docs/parity/features/F10-zone-shapes.md`: AC5 (a ring sector made with the inspector) and
 * AC6 (handles in the plan), AC7 (flat ground, then a slope), AC9 (time of a map), and what the inspector does to the zone and to the others.
 */

import type { Locator, Page } from '@playwright/test';
import { expect, test } from 'stagebus/doc-tools/e2e-coverage-fixture';
import type { AudienceSurface, ProjectScene } from '../../src/model/project-types.js';
import type { WebSpeakerSimApp } from '../../src/ui/app-shell.js';
import type { ViewportCamera2D } from '../../src/viewport/viewport-coords.js';
import type { ViewportGestureController } from '../../src/viewport/viewport-interaction.js';
import { WSS_TEST_IDS as IDS, WssPageDriver } from './wss-page-driver.ts';

test.use({ viewport: { width: 1280, height: 800 } });

const FLOOR = 'surf-floor';
type View = 'plan' | 'section';
type Path = [number, number][][];

const viewOf = (page: Page, view: View): Locator =>
  page.getByTestId(view === 'plan' ? IDS.viewportPlan : IDS.viewportSection);

/** Opens the club with its floor selected, and keeps the last stroke of each line width on each canvas. */
async function openFloor(page: Page): Promise<WssPageDriver> {
  await page.addInitScript(() => {
    const proto = CanvasRenderingContext2D.prototype;
    const { beginPath, moveTo, lineTo, stroke } = proto;
    const current = new WeakMap<CanvasRenderingContext2D, [number, number][][]>();
    let strokes = new WeakMap<HTMLCanvasElement, Record<string, [number, number][][]>>();
    Object.assign(window, {
      strokesOf: (canvas: HTMLCanvasElement) => strokes.get(canvas),
      forgetStrokes: () => (strokes = new WeakMap()),
    });
    proto.beginPath = function () {
      current.set(this, []);
      beginPath.call(this);
    };
    proto.moveTo = function (x, y) {
      current.get(this)?.push([[x, y]]);
      moveTo.call(this, x, y);
    };
    proto.lineTo = function (x, y) {
      current.get(this)?.at(-1)?.push([x, y]);
      lineTo.call(this, x, y);
    };
    proto.stroke = function (path?: Path2D) {
      const all = strokes.get(this.canvas) ?? {};
      all[`${this.lineWidth.toFixed(1)} ${this.strokeStyle as string}`] = current.get(this) ?? [];
      strokes.set(this.canvas, all);
      if (path) stroke.call(this, path);
      else (stroke as () => void).call(this);
    };
  });
  const wss = new WssPageDriver(page);
  await wss.goto('/?preset=club-cardioid-pa');
  await wss.selectSurface(FLOOR);
  await wss.waitForUiSettled();
  return wss;
}

/** The line drawn around the selected zone in the plan, or its floor in the section, in meters. */
async function drawnZone(page: Page, view: View): Promise<Path> {
  return viewOf(page, view).evaluate(
    async (panel, lineWidth) => {
      const coordsPath = '/src/viewport/viewport-coords.ts';
      const { screenToWorld } = await import(coordsPath);
      const canvas = panel.shadowRoot!.querySelector<HTMLCanvasElement>('.cad-canvas')!;
      const { camera } = panel as unknown as { camera: ViewportCamera2D };
      const { width, height } = canvas.getBoundingClientRect();
      const { strokesOf } = window as unknown as {
        strokesOf: (canvas: HTMLCanvasElement) => Record<string, [number, number][][]> | undefined;
      };
      return (strokesOf(canvas)?.[lineWidth] ?? []).map((run) =>
        run.map(([px, py]): [number, number] => {
          const { u, v } = screenToWorld(camera, width, height, px, py);
          return [u, v];
        }),
      );
    },
    view === 'plan' ? '2.4 #ffffff' : '3.0 #ffffff',
  );
}

const readScene = (page: Page): Promise<ProjectScene> =>
  page.evaluate(() => document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!.store.scene);

const readZone = async (page: Page) =>
  (await readScene(page)).surfaces.find(({ id }) => id === FLOOR)!;

/** Types a number key by key and leaves the field. */
async function type(page: Page, name: string, text: string): Promise<void> {
  const field = page.getByTestId(name);
  await field.click();
  await field.press('ControlOrMeta+a');
  await page.keyboard.type(text);
  await field.press('Tab');
}

/** What the map says at the point nearest to a place. */
const maskAt = (page: Page, x: number, y: number): Promise<number> =>
  page.evaluate(
    ([atX, atY]) => {
      const app = document.querySelector('web-speaker-sim-app') as unknown as {
        snapshot: {
          planGrid: {
            cols: number;
            rows: number;
            bounds: ProjectScene['planBounds'];
            surfaceMask: Uint8Array;
          };
        };
      };
      const { cols, rows, bounds, surfaceMask } = app.snapshot.planGrid;
      const { xMin, xMax, yMin, yMax } = bounds;
      const col = Math.round(((atX - xMin) / (xMax - xMin)) * (cols - 1));
      const row = Math.round(((atY - yMin) / (yMax - yMin)) * (rows - 1));
      return surfaceMask[row * cols + col];
    },
    [x, y],
  );

function isInPolygon([outline]: Path, x: number, y: number): boolean {
  let isInside = false;
  outline.forEach(([x1, y1], i) => {
    const [x2, y2] = outline[(i + 1) % outline.length];
    if (y1 > y !== y2 > y && x < x1 + ((y - y1) * (x2 - x1)) / (y2 - y1)) isInside = !isInside;
  });
  return isInside;
}

/** Height of a drawn line at `d`, null beside it. */
function heightOf(lines: Path, d: number): number | null {
  for (const run of lines) {
    for (let i = 1; i < run.length; i++) {
      const [[d1, z1], [d2, z2]] = [run[i - 1], run[i]];
      if (d2 > d1 && d >= d1 && d <= d2) return z1 + ((z2 - z1) * (d - d1)) / (d2 - d1);
    }
  }
  return null;
}

test('AC5: a ring sector from the inspector is the same in map, outline and section', async ({
  page,
}) => {
  const wss = await openFloor(page);
  await page.getByTestId(IDS.surfaceShape).selectOption('ring-left');
  // The same place and about the same size: 12 m wide and 17 m deep
  const made = await readZone(page);
  expect(made).toMatchObject({ shape: 'ring', xStart: 1.5, xEnd: 18.5, yCenter: 0 });
  await type(page, 'surf-direction', '-10');
  await type(page, 'surf-depth', '12');
  // The front moves the whole zone, there and back
  await type(page, 'surf-front-x', '3');
  await type(page, 'surf-front-y', '-2');
  expect(await readZone(page)).toMatchObject({ xStart: 3, xEnd: 15, yCenter: -2 });
  await type(page, 'surf-front-x', '1.5');
  await type(page, 'surf-front-y', '0');
  await type(page, 'surf-sweep', '70');
  await type(page, 'surf-inner-radius', '4');
  await type(page, 'surf-z-end', '1.2');
  expect(await readZone(page)).toMatchObject({
    orientationDeg: -10,
    xEnd: 13.5,
    sweepDeg: 70,
    innerRadiusM: 4,
    zEnd: 1.2,
  });
  await wss.waitForUiSettled();

  const outline = await drawnZone(page, 'plan');
  const angle = (-10 * Math.PI) / 180;
  const center = [1.5 - 4 * Math.cos(angle), -4 * Math.sin(angle)];
  // [d, angle from the direction, in the zone]
  for (const [d, side, isInside] of [
    [1, 0, true],
    [6, 25, true],
    [10, -20, true],
    [-1, 0, false],
    [3, 45, false],
  ] as const) {
    const what = `d = ${d}, ${side}°`;
    const to = angle + (side * Math.PI) / 180;
    const x = center[0] + (4 + d) * Math.cos(to);
    const y = center[1] + (4 + d) * Math.sin(to);
    expect(isInPolygon(outline, x, y), what).toBe(isInside);
    expect(await maskAt(page, x, y), what).toBe(isInside ? 1 : 0);
    // A section through the place, across the zone: D is 0 there
    await page.evaluate(
      ([throughXM, sliceYM]) => {
        (window as unknown as { forgetStrokes: () => void }).forgetStrokes();
        document
          .querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!
          .store.setSectionPlane({ throughXM, sliceYM, angleDeg: 80 });
      },
      [x, y],
    );
    await wss.waitForUiSettled();
    const height = heightOf(await drawnZone(page, 'section'), 0);
    if (isInside) expect(Math.abs(height! - d / 10), what).toBeLessThan(0.02);
    else expect(height, what).toBeNull();
  }
});

/** The handles of the zone in the plan, in pixels of the page, and where the zone is under a place there. */
async function readPlan(page: Page) {
  return viewOf(page, 'plan').evaluate((panel) => {
    const { camera, gestures } = panel as unknown as {
      camera: ViewportCamera2D;
      gestures: ViewportGestureController;
    };
    const canvas = panel.shadowRoot!.querySelector('.cad-canvas')!;
    const { x, y, width, height } = canvas.getBoundingClientRect();
    const layout = gestures.layOutZoneHandles(camera, width, height);
    const handles = (layout?.handles ?? []).map(({ part, at }) => [part, [x + at.px, y + at.py]]);
    return {
      handles: Object.fromEntries(handles) as Record<string, [number, number]>,
      camera,
      middle: [x + width / 2, y + height / 2] as const,
    };
  });
}

/** Points of the map whose zone is not the one that the outline shows. */
async function countStrayPoints(page: Page): Promise<{ stray: number; inside: number }> {
  const outline = await drawnZone(page, 'plan');
  const { cols, rows, bounds, mask } = await page.evaluate(() => {
    const { snapshot } = document.querySelector('web-speaker-sim-app') as unknown as {
      snapshot: {
        planGrid: {
          cols: number;
          rows: number;
          bounds: ProjectScene['planBounds'];
          surfaceMask: Uint8Array;
        };
      };
    };
    const { surfaceMask, ...grid } = snapshot.planGrid;
    return { ...grid, mask: [...surfaceMask] };
  });
  const { xMin, xMax, yMin, yMax } = bounds;
  const isInside = mask.map((_, i) =>
    isInPolygon(
      outline,
      xMin + ((xMax - xMin) * (i % cols)) / (cols - 1),
      yMin + ((yMax - yMin) * Math.floor(i / cols)) / (rows - 1),
    ),
  );
  return {
    stray: mask.filter((zone, i) => (zone === 1) !== isInside[i]).length,
    inside: isInside.filter(Boolean).length,
  };
}

type Turn = (place: readonly [number, number], angleDeg: number) => [number, number];
const turnAround =
  ([x, y]: readonly [number, number]): Turn =>
  ([atX, atY], angleDeg) => {
    const [cos, sin] = [Math.cos, Math.sin].map((of) => of((angleDeg * Math.PI) / 180));
    return [x + (atX - x) * cos - (atY - y) * sin, y + (atX - x) * sin + (atY - y) * cos];
  };
const by =
  (length: number, angleDeg: number) =>
  ([x, y]: readonly [number, number]): [number, number] => [
    x + length * Math.cos((angleDeg * Math.PI) / 180),
    y + length * Math.sin((angleDeg * Math.PI) / 180),
  ];

/** Where each handle goes, in meters, what the zone is then, and what the plan says of it. */
const HANDLE_DRAGS: {
  name: string;
  zone: Partial<AudienceSurface>;
  drags: [
    part: string,
    to: (from: readonly [number, number]) => [number, number],
    Partial<AudienceSurface>,
    RegExp,
  ][];
}[] = [
  {
    name: 'a trapezoid at an angle',
    zone: { xStart: 3, xEnd: 13, yCenter: -1, widthStart: 6, widthEnd: 8, orientationDeg: 20 },
    drags: [
      [
        'move',
        ([x, y]) => [x + 2, y + 1],
        { xStart: 5, xEnd: 15, yCenter: 0 },
        /^Front X 5\.\d\d m, Y -?0\.\d\d m$/,
      ],
      [
        'turn',
        (from) => turnAround([3, -1])(from, -35),
        { orientationDeg: -15 },
        /^Direction -1[456]°$/,
      ],
      ['depth', by(2, 20), { xEnd: 15 }, /^Depth 1[12]\.\d\d m$/],
      ['size', by(1, 110), { widthEnd: 10 }, /^Back width (9\.9|10\.)\d+ m$/],
    ],
  },
  {
    name: 'a ring',
    zone: {
      ...{ xStart: 5, xEnd: 13, yCenter: 0, shape: 'ring', innerRadiusM: 4, sweepDeg: 70 },
      orientationDeg: -90,
    },
    drags: [
      [
        'move',
        ([x, y]) => [x + 2, y + 5],
        { xStart: 7, xEnd: 15, yCenter: 5 },
        /^Front X [67]\.\d\d m, Y [45]\.\d\d m$/,
      ],
      [
        'turn',
        (from) => turnAround([5, 0])(from, 60),
        { orientationDeg: -30 },
        /^Direction -\d\d°$/,
      ],
      ['depth', by(-3, -90), { xEnd: 10 }, /^Depth [45]\.\d\d m$/],
      // The center of the arcs is 4 m in front of the zone
      ['size', (from) => turnAround([5, 4])(from, 15), { sweepDeg: 100 }, /^Sweep angle \d+°$/],
    ],
  },
];

for (const { name, zone, drags } of HANDLE_DRAGS) {
  test(`AC6: each handle of ${name}, map and outline together, one undo step`, async ({ page }) => {
    await page.addInitScript(() => {
      const texts: string[] = [];
      Object.assign(window, { drawnTexts: texts });
      const { fillText } = CanvasRenderingContext2D.prototype;
      CanvasRenderingContext2D.prototype.fillText = function (text, ...place) {
        texts.push(text);
        fillText.call(this, text, ...place);
      };
    });
    const wss = await openFloor(page);
    await page.evaluate(
      ([id, patch]) =>
        document
          .querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!
          .store.updateSurface(id, patch),
      [FLOOR, zone] as const,
    );
    // Without the microphones, every handle stands at its first place
    await page.evaluate(() =>
      document
        .querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!
        .store.updateScene((scene) => ({ ...scene, virtualMics: [] })),
    );
    await wss.waitForSimulationReady();
    await wss.waitForUiSettled();
    const before = await readZone(page);
    const { camera, middle } = await readPlan(page);
    const scale = camera.pixelsPerMeter;
    const colsOf = (): Promise<number> =>
      page.evaluate(
        () =>
          (
            document.querySelector('web-speaker-sim-app') as unknown as {
              snapshot: { planGrid: { cols: number } };
            }
          ).snapshot.planGrid.cols,
      );
    const fineCols = await colsOf();

    for (const [part, to, change, readout] of drags) {
      await wss.waitForUiSettled();
      const from = (await readPlan(page)).handles[part];
      const [u, v] = to([
        camera.centerX + (from[0] - middle[0]) / scale,
        camera.centerV - (from[1] - middle[1]) / scale,
      ]);
      const target = [
        middle[0] + (u - camera.centerX) * scale,
        middle[1] - (v - camera.centerV) * scale,
      ];
      await page.mouse.move(...from);
      await page.mouse.down();
      await page.evaluate(() => {
        const app = document.querySelector('web-speaker-sim-app') as unknown as {
          snapshot: { planGrid: { cols: number } };
        };
        const seen = new Set<number>();
        const look = (): unknown =>
          seen.add(app.snapshot.planGrid.cols) && requestAnimationFrame(look);
        look();
        Object.assign(window, { seenCols: seen });
      });
      for (let step = 1; step <= 6; step++) {
        const share = step / 6;
        await page.mouse.move(
          from[0] + (target[0] - from[0]) * share,
          from[1] + (target[1] - from[1]) * share,
        );
        await page.waitForTimeout(40);
      }
      const texts = await page.evaluate(() =>
        (window as unknown as { drawnTexts: string[] }).drawnTexts.splice(0),
      );
      expect(texts.filter((text) => readout.test(text)).length, part).toBeGreaterThan(0);
      // The button is still down
      await expect(async () => {
        const { stray, inside } = await countStrayPoints(page);
        expect(inside, part).toBeGreaterThan(20);
        // Points on the border, which the pixels of the outline do not decide
        expect(stray, part).toBeLessThanOrEqual(4);
      }).toPass({ timeout: 5000 });
      const seenCols = await page.evaluate(() => [
        ...(window as unknown as { seenCols: Set<number> }).seenCols,
      ]);
      expect(Math.min(...seenCols), part).toBeLessThan(fineCols);
      await page.mouse.up();
      await wss.waitForSimulationReady();
      await expect.poll(colsOf).toBe(fineCols);
      expect((await countStrayPoints(page)).stray, part).toBeLessThanOrEqual(4);

      const after = await readZone(page);
      const expected: Record<string, unknown> = { ...before, ...change };
      expect(Object.keys(after).sort()).toEqual(Object.keys(expected).sort());
      for (const [key, value] of Object.entries(after)) {
        if (typeof value !== 'number') expect(value, `${part} ${key}`).toEqual(expected[key]);
        else {
          // One step of the pointer, or 1°
          const within = key.endsWith('Deg') ? 1.001 : 0.101;
          expect(Math.abs(value - Number(expected[key])), `${part} ${key}`).toBeLessThan(within);
        }
      }
      await page.keyboard.press('Control+z');
      expect(await readZone(page)).toEqual(before);
    }
  });
}

test('AC6: beside its handles, a drag of a selected zone moves the view alone', async ({
  page,
}) => {
  const wss = await openFloor(page);
  const [zone, { handles, camera }] = [await readZone(page), await readPlan(page)];
  await wss.waitForUiSettled();
  const [x, y] = handles.move;
  await page.mouse.move(x, y);
  await expect
    .poll(() => viewOf(page, 'plan').locator('.cad-canvas').getAttribute('style'))
    .toContain('cursor: move');
  await page.mouse.move(x, y + 40);
  await page.mouse.down();
  await page.mouse.move(x + 60, y + 70, { steps: 4 });
  await page.mouse.up();
  expect(await readZone(page)).toEqual(zone);
  expect((await readPlan(page)).camera.centerX).toBeLessThan(camera.centerX - 1);
});

test('AC7: level for 6 m, then 8 % up: section, ear heights and levels agree', async ({ page }) => {
  const wss = await openFloor(page);
  await wss.setSummation('power');
  // The bounds below are for one tone per 1/3 octave: with eight, the slope makes 0.14 dB only at 15 m
  await page.evaluate(() =>
    document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!.store.setBroadbandPrecision(1),
  );
  // 11 m at 8 %
  await type(page, 'surf-z-end', '0.88');
  await page.getByTestId(IDS.addBreakBtn).click();
  await type(page, 'surf-break-d-0', '6');
  await type(page, 'surf-break-z-0', '0');
  await expect(page.getByTestId(IDS.surfaceFloorText)).toHaveText(
    /From the front: level for 6 m, then 8 % up for 11 m/,
  );
  await wss.waitForUiSettled();
  const floor = await drawnZone(page, 'section');
  const readout = viewOf(page, 'plan').locator('.cursor-readout');
  for (const [x, z] of [
    [4, 0],
    [7.4, 0],
    [10, 0.2],
    [15, 0.6],
  ]) {
    expect(heightOf(floor, x)).toBeCloseTo(z, 2);
    const at = await viewOf(page, 'plan').evaluate(async (panel, place) => {
      const coordsPath = '/src/viewport/viewport-coords.ts';
      const { worldToScreen } = await import(coordsPath);
      const { camera } = panel as unknown as { camera: ViewportCamera2D };
      const box = panel.shadowRoot!.querySelector('.cad-canvas')!.getBoundingClientRect();
      const { px, py } = worldToScreen(camera, box.width, box.height, place, 1.5);
      return [box.x + px, box.y + py] as const;
    }, x);
    await page.mouse.move(...at);
    await expect(readout).toHaveText(/dB$/);
    const shown = Number(/(\S+) dB$/.exec((await readout.innerText()).trim())![1]);
    // At the ears of someone there, and on level ground, where the levels differ by up to 0.6 dB
    const [heard, level] = await page.evaluate(
      async (places) => {
        const app = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
        const modulePath = '/src/physics/summation-solver.ts';
        const { evaluatePointLevels } = await import(modulePath);
        return Array.from(
          evaluatePointLevels(app.store.scene, app.store.getSpeakerMap(), places) as Float32Array,
        );
      },
      [z, 0].map((floor) => ({ x, y: 1.5, z: floor + 1.65 })),
    );
    expect(Math.abs(shown - heard), `at ${x} m`).toBeLessThan(0.25);
    if (x === 15) expect(Math.abs(shown - level)).toBeGreaterThan(0.4);
  }
});

test('each action of the inspector is one undo step, and a break keeps the focus while it passes another', async ({
  page,
}) => {
  await openFloor(page);
  const before = await readScene(page);
  const undoTo = async (expected: ProjectScene): Promise<void> => {
    await page.evaluate(() =>
      document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!.store.undo(),
    );
    expect(await readScene(page)).toEqual(expected);
  };
  await page.getByTestId(IDS.surfaceShape).selectOption('sector-left');
  // A sector has neither widths nor an inner radius
  await expect(page.getByTestId('surf-width-start')).toHaveCount(0);
  await expect(page.getByTestId('surf-inner-radius')).toHaveCount(0);
  await undoTo(before);

  await page.getByTestId(IDS.continueZoneBtn).click();
  const { surfaces } = await readScene(page);
  expect(surfaces.at(-1)).toMatchObject({
    xStart: 18.5,
    widthStart: 12,
    name: 'Main Standing Floor (2)',
  });
  await expect(page.getByTestId('inspector-surface').locator('#surf-name-input')).toHaveValue(
    'Main Standing Floor (2)',
  );
  await undoTo(before);
  await page.getByTestId(`tree-surf-${FLOOR}`).click();

  await page.evaluate(() => {
    const { store } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
    store.addSurface({ id: 'surf-other', xStart: 18.6, xEnd: 20 });
  });
  await page.getByTestId(`tree-surf-${FLOOR}`).click();
  await page.getByTestId(IDS.addBreakBtn).click();
  await page.getByTestId(IDS.addBreakBtn).click();
  await type(page, 'surf-break-d-0', '4');
  await type(page, 'surf-break-d-1', '8');
  // On its way to 12, the first break passes the second one
  await type(page, 'surf-break-d-0', '12.5');
  await type(page, 'surf-break-z-0', '-0.5');
  expect((await readZone(page)).breaks).toEqual([
    { d: 12.5, z: -0.5 },
    { d: 8, z: 0 },
  ]);
  const topOf = async (name: string) => (await page.getByTestId(name).boundingBox())!.y;
  expect(await topOf('surf-break-d-0')).toBeGreaterThan(await topOf('surf-break-d-1'));

  await page.getByTestId('surf-break-remove-0').click();
  expect((await readZone(page)).breaks).toEqual([{ d: 8, z: 0 }]);
  await page.evaluate(() =>
    document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!.store.undo(),
  );

  const typed = await readScene(page);
  await page.getByTestId(IDS.copySlope).locator('summary').click();
  await page.getByTestId('copy-slope-surf-stage').check();
  await page.getByTestId(IDS.copySlopeBtn).click();
  const copied = (await readScene(page)).surfaces;
  const stage = copied.find(({ id }) => id === 'surf-stage')!;
  // The zone that was not chosen stays
  expect(copied.find(({ id }) => id === 'surf-other')).toEqual(
    typed.surfaces.find(({ id }) => id === 'surf-other'),
  );
  // 17 m to 3.4 m
  expect(stage.breaks?.map(({ d }) => Number(d.toFixed(6)))).toEqual([1.6, 2.5]);
  expect(stage).toMatchObject({ zStart: 0, zEnd: 0, earHeightM: 1.65 });
  await undoTo(typed);
});

test('a step is made with two breaks typed to one distance, the second one behind', async ({
  page,
}) => {
  await openFloor(page);
  await type(page, 'surf-z-end', '0.88');
  await page.getByTestId(IDS.addBreakBtn).click();
  await type(page, 'surf-break-d-0', '6');
  await type(page, 'surf-break-z-0', '0');
  await page.getByTestId(IDS.addBreakBtn).click();
  // Behind the first one, on the floor
  expect((await readZone(page)).breaks?.[1]).toEqual({ d: 11.5, z: 0.44 });
  await type(page, 'surf-break-d-1', '6');
  await type(page, 'surf-break-z-1', '0.5');
  await expect(page.getByTestId(IDS.surfaceFloorText)).toContainText(
    'level for 6 m, then a step of 0.5 m up, then',
  );
});

test('a depth pulled in past a break says the new slope of the last part', async ({ page }) => {
  await page.addInitScript(() => {
    const texts: string[] = [];
    Object.assign(window, { drawnTexts: texts });
    const { fillText } = CanvasRenderingContext2D.prototype;
    CanvasRenderingContext2D.prototype.fillText = function (text, ...place) {
      texts.push(text);
      fillText.call(this, text, ...place);
    };
  });
  const wss = await openFloor(page);
  await type(page, 'surf-z-end', '0.88');
  await page.getByTestId(IDS.addBreakBtn).click();
  await type(page, 'surf-break-d-0', '6');
  await type(page, 'surf-break-z-0', '0');
  await wss.waitForUiSettled();
  const {
    handles: { depth },
    camera,
  } = await readPlan(page);
  await page.mouse.move(...depth);
  await page.mouse.down();
  // From 17 m to 5 m, in front of the break
  await page.mouse.move(depth[0] - 12 * camera.pixelsPerMeter, depth[1], { steps: 4 });
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { drawnTexts: string[] }).drawnTexts))
    .toContainEqual(expect.stringMatching(/^Depth [45]\.\d\d m · last part \d+(\.\d)? % up$/));
  await page.mouse.up();
});

test('a ring goes on beside itself, and says so where that leaves the venue', async ({ page }) => {
  await openFloor(page);
  const ring = page.getByTestId('btn-continue-beside');
  await expect(ring).toHaveCount(0);
  await page.getByTestId(IDS.surfaceShape).selectOption('ring-left');
  await type(page, 'surf-sweep', '60');
  await type(page, 'surf-inner-radius', '8');
  const before = await readScene(page);
  await ring.click();
  await ring.click();
  const { surfaces } = await readScene(page);
  const [first, second] = surfaces.slice(-2);
  expect(first).toMatchObject({ orientationDeg: 60, name: 'Main Standing Floor (2)' });
  expect(second).toMatchObject({ orientationDeg: 120, name: 'Main Standing Floor (3)' });
  await expect(page.getByTestId('inspector-surface').locator('#surf-name-input')).toHaveValue(
    'Main Standing Floor (3)',
  );
  await expect(page.getByTestId('surf-venue-cut')).toContainText(
    /(Only \d+ % of this zone is inside|This zone is outside) the venue/,
  );
  await page.evaluate(() => {
    const { store } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
    store.undo();
    store.undo();
  });
  expect(await readScene(page)).toEqual(before);
});

test('Tab follows the picture once the focus has left the breaks', async ({ page }) => {
  await openFloor(page);
  await page.getByTestId(IDS.addBreakBtn).click();
  await type(page, 'surf-break-d-0', '4');
  await page.getByTestId(IDS.addBreakBtn).click();
  await type(page, 'surf-break-d-1', '8');
  await type(page, 'surf-break-d-0', '12');
  const typed = await readScene(page);
  // A press on another field of the list leaves it as it is
  await page.getByTestId('surf-break-d-1').click();
  expect(await readScene(page)).toEqual(typed);
  await page.locator('#surf-name-input').click();
  await expect.poll(async () => (await readZone(page)).breaks?.map(({ d }) => d)).toEqual([8, 12]);
  await page.getByTestId('surf-break-d-0').click();
  for (const name of ['surf-break-z-0', 'surf-break-remove-0', 'surf-break-d-1']) {
    await page.keyboard.press('Tab');
    await expect(page.getByTestId(name)).toBeFocused();
  }
  // Putting them in order is no undo step of its own: one undo takes back the last value typed
  await page.evaluate(() =>
    document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!.store.undo(),
  );
  expect((await readZone(page)).breaks?.map(({ d }) => d)).toEqual([4, 8]);
  expect(typed.surfaces).toHaveLength((await readScene(page)).surfaces.length);
  // With the focus in a field, the button beside another break removes that one
  await page.getByTestId('surf-break-d-1').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('2');
  await page.getByTestId('surf-break-remove-1').click();
  expect((await readZone(page)).breaks?.map(({ d }) => d)).toEqual([4]);
});

test('a zone typed backwards says what does not count, and keeps its breaks', async ({ page }) => {
  await openFloor(page);
  const note = page.getByTestId('surf-backwards');
  await page.getByTestId(IDS.addBreakBtn).click();
  await expect(note).toHaveCount(0);
  await type(page, 'surf-x-start', '30');
  await expect(note).toContainText('Breaks, shape and direction do not count');
  await expect(page.getByTestId('surf-break')).toHaveAttribute('data-unused', '');
  await type(page, 'surf-direction', '10');
  await expect(note).toHaveCount(0);
  expect((await readZone(page)).breaks).toEqual([{ d: 3, z: 0 }]);
});

test('a second zone on the same ground is named in the inspector', async ({ page }) => {
  await openFloor(page);
  await expect(page.getByTestId(IDS.surfaceOverlap)).toHaveCount(0);
  await type(page, 'surf-x-start', '-2.8');
  // 2 m of the stage deck, 9 m wide
  await expect(page.getByTestId(IDS.surfaceOverlap)).toHaveText(/Shares 18\.0 m² with Stage Deck/);
});

test('AC9: a map with ten ring sectors takes at most 1.3 times as long as with ten trapezoids', async ({
  page,
}) => {
  page.on('console', (message) => {
    if (message.text().startsWith('map: ')) console.info(message.text());
  });
  await openFloor(page);
  const ratio = await page.evaluate(async () => {
    const modulePath = '/src/physics/summation-solver.ts';
    const { evaluatePlanGrid } = await import(modulePath);
    const { store } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
    const { scene } = store;
    const speakers = store.getSpeakerMap();
    const [floor] = scene.surfaces;
    const tenOf = (patch: object) => ({
      ...scene,
      surfaces: Array.from({ length: 10 }, (_, i) => ({
        ...floor,
        ...patch,
        id: `zone-${i}`,
        xStart: 1 + i,
        xEnd: 9 + i,
        zEnd: 1,
      })),
    });
    const scenes = [tenOf({}), tenOf({ shape: 'ring', orientationDeg: 10, innerRadiusM: 8 })];
    const times: number[][] = [[], []];
    // In turn, so that a slow moment of the machine meets both; the first rounds warm up
    for (let round = 0; round < 12; round++) {
      for (const which of round % 2 === 0 ? [0, 1] : [1, 0]) {
        const start = performance.now();
        evaluatePlanGrid(scenes[which], speakers, 0.25);
        if (round >= 3) times[which].push(performance.now() - start);
      }
    }
    const [plain, rings] = times.map((list) => list.sort((a, b) => a - b)[4]);
    console.info(`map: ${plain.toFixed(1)} ms with trapezoids, ${rings.toFixed(1)} ms with rings`);
    return rings / plain;
  });
  test.info().annotations.push({ type: 'ratio', description: ratio.toFixed(3) });
  expect(ratio).toBeLessThan(1.3);
});
