// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Browser tests of `docs/parity/features/F05-sub-array-parity.md`, written from the spec alone.
 * Covers AC8, AC9 but for its unit part, and what "Behaviour" says about the inspector.
 * AC1 to AC7 and the unit part of AC9 are in `tests/parity/F05-sub-array-parity.test.ts`.
 *
 * Every test uses the array of the club venue: cardioid, four 18-inch subs (0.56 m wide, 0.69 high,
 * 0.70 deep), 1.4 m apart, depth 0.85 m, in a DSP group with 3 dB of gain and a low-pass of 90 Hz.
 * It was made before this feature, so it has no `boxesPerColumn`.
 */

import type { Locator, Page } from '@playwright/test';
import { computeSpeedOfSoundMpS } from 'stagebus/acoustics';
import { expect, test } from 'stagebus/doc-tools/e2e-coverage-fixture';
import type { SubArrayInstance } from '../../src/model/project-types.js';
import { WssPageDriver } from './wss-page-driver.ts';

const ARRAY_ID = 'sa-center-cardioid';
const GROUP_ID = 'grp-subs';
/** Speed of sound in the club, 343.83 m/s: its limits are a little above those of the spec. */
const C = computeSpeedOfSoundMpS();

/** What a script in the page can reach. */
interface App {
  readonly store: {
    readonly scene: { readonly subArrays: readonly SubArrayInstance[] };
    updateSubArray(id: string, patch: Partial<SubArrayInstance>): void;
    updateDspGroup(id: string, patch: object): void;
  };
}

/** Opens the club with its array selected. One frequency only, so that the map is quick. */
async function openArray(page: Page): Promise<WssPageDriver> {
  const wss = new WssPageDriver(page);
  await wss.goto('/?preset=club-cardioid-pa');
  await wss.selectBand('hz-63');
  await wss.selectSubArray(ARRAY_ID);
  await expect(page.getByTestId('sa-layer-count')).toBeVisible();
  return wss;
}

/** Changes the array without the inspector, for what this feature does not touch. */
async function edit(page: Page, patch: Partial<SubArrayInstance>): Promise<void> {
  await page.evaluate(
    ([id, change]) => {
      const app = document.querySelector('web-speaker-sim-app') as unknown as App;
      app.store.updateSubArray(id, change);
    },
    [ARRAY_ID, patch] as const,
  );
}

async function editGroup(page: Page, dsp: object): Promise<void> {
  await page.evaluate(
    ([id, change]) => {
      const app = document.querySelector('web-speaker-sim-app') as unknown as App;
      app.store.updateDspGroup(id, { dsp: change });
    },
    [GROUP_ID, dsp] as const,
  );
}

/** The array as the project holds it. */
async function arrayNow(page: Page): Promise<string> {
  return page.evaluate(() => {
    const app = document.querySelector('web-speaker-sim-app') as unknown as App;
    return JSON.stringify(app.store.scene.subArrays);
  });
}

/** Cells of the table, row by row. Units are left out, a minus sign is a hyphen. */
async function tableOf(wss: WssPageDriver, page: Page): Promise<string[][]> {
  await wss.waitForUiSettled();
  const rows = await page
    .getByTestId('sa-schedule-row')
    .evaluateAll((list) =>
      list.map((row) => Array.from(row.children, (cell) => cell.textContent ?? '')),
    );
  return rows.map((cells) =>
    cells.map((text) => /-?\d+(\.\d+)?/.exec(text.replace('−', '-'))?.[0] ?? text.trim()),
  );
}

/** What scrolls or is cut off in the inspector, apart from the pane going up and down. */
async function scrollFaults(page: Page): Promise<string[]> {
  return page.getByTestId('inspector-pane').evaluate((pane) => {
    const faults: string[] = [];
    const report = (el: Element, what: string): void => {
      const name = el.getAttribute('data-testid') ?? `${el.tagName} ${el.className}`;
      faults.push(`${name}: ${what}, ${el.scrollWidth} px of content in ${el.clientWidth}`);
    };
    for (const el of [pane, ...pane.querySelectorAll('*')]) {
      const { overflowX, overflowY } = getComputedStyle(el);
      if (/auto|scroll/.test(overflowX) && el.scrollWidth > el.clientWidth) {
        report(el, 'scrolls sideways');
      }
      if (el !== pane && /auto|scroll/.test(overflowY) && el.scrollHeight > el.clientHeight + 1) {
        report(el, 'has its own scroll bar');
      }
    }
    const edge = pane.getBoundingClientRect().left + pane.clientLeft + pane.clientWidth;
    for (const cell of pane.querySelectorAll('[data-testid="sa-schedule-row"] > *, th')) {
      const cut = cell.scrollWidth > cell.clientWidth + 1;
      if (cut || cell.getBoundingClientRect().right > edge + 0.5) report(cell, 'cut off');
    }
    return faults;
  });
}

/** Colours of the texts of an element: 'red', 'amber' or 'other'. */
async function coloursOf(locator: Locator): Promise<string[]> {
  return locator.evaluate((root) => {
    const ctx = document.createElement('canvas').getContext('2d')!;
    const hasText = (el: Element): boolean =>
      Array.from(el.childNodes).some((node) => node.nodeType === 3 && node.textContent?.trim());
    return [root, ...root.querySelectorAll('*')].filter(hasText).map((el) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = getComputedStyle(el).color;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      if (r < Math.max(g, b) || r - Math.min(g, b) < 50) return 'other';
      const hueDeg = (60 * (g - b)) / (r - Math.min(g, b));
      return Math.abs(hueDeg) <= 20 ? 'red' : hueDeg > 22 && hueDeg < 60 ? 'amber' : 'other';
    });
  });
}

/** One of the two linked fields shows this distance, as typed or worked out from the other one. */
async function expectDistance(
  field: Locator,
  metres: number,
  origin: 'typed' | 'derived',
): Promise<void> {
  await expect(field).toBeEditable();
  await expect.poll(async () => Number(await field.inputValue())).toBeCloseTo(metres, 2);
  if (origin === 'derived') await expect(field).toHaveAttribute('data-derived', 'true');
  else await expect(field).not.toHaveAttribute('data-derived', 'true');
}

test.describe('F05 sub array parity', () => {
  test('AC8: 24 × 1 and 8 × 3 fill 24 rows, the same for every direction', async ({ page }) => {
    const wss = await openArray(page);
    // The underside is 3 mm below Z = 0: plain rounding would show "−0.00".
    await edit(page, { mode: 'broadside', origin: { x: 3, y: -2, z: 0.342 } });
    for (const [perLayer, layers] of [
      [24, 1],
      [8, 3],
    ]) {
      await page.getByTestId('sa-box-count').fill(String(perLayer));
      await page.getByTestId('sa-layer-count').fill(String(layers));
      const places = Array.from({ length: 24 }, (_, i) => [
        String(i + 1),
        '0.00',
        ((Math.floor(i / layers) - (perLayer - 1) / 2) * 1.4).toFixed(2),
        ((i % layers) * 0.69).toFixed(2),
      ]);
      for (const azimuthDeg of [0, 37, -160]) {
        await edit(page, { azimuthDeg });
        const rows = await tableOf(wss, page);
        const name = `${perLayer} × ${layers} towards ${azimuthDeg}°`;
        expect(
          rows.map((row) => row.slice(0, 4)),
          name,
        ).toEqual(places);
        const text = await page.getByTestId('inspector-sub-array').innerText();
        expect(text, name).not.toMatch(/[-−]0\.00(?!\d)/);
      }
    }
  });

  test('AC8: nothing scrolls sideways or is cut off in the inspector, at 1280 and 960 px', async ({
    page,
  }) => {
    const wss = await openArray(page);
    await page.getByTestId('sa-box-count').fill('24');
    await page.getByTestId('sa-layer-count').fill('6');
    // Playwright hides scroll bars. On Windows and Linux the one of this pane takes 15 px.
    await page.getByTestId('inspector-pane').evaluate((pane) => (pane.style.marginRight = '15px'));
    for (const width of [1280, 960]) {
      await page.setViewportSize({ width, height: 720 });
      for (const mode of ['broadside', 'cardioid-csa', 'end-fire', 'delay-arc'] as const) {
        await edit(page, { mode });
        await wss.waitForUiSettled();
        await expect(page.getByTestId('sa-schedule-row')).toHaveCount(144);
        expect(await scrollFaults(page), `${mode} at ${width} px`).toEqual([]);
      }
    }
    const last = page.getByTestId('sa-schedule-row').last();
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
  });

  test('Behaviour: the table gives place, side, delay, polarity and gain of every box', async ({
    page,
  }) => {
    const wss = await openArray(page);
    const inspector = page.getByTestId('inspector-sub-array');
    // 0.86 m and not 0.85, because half of it has two decimals.
    await edit(page, { origin: { x: 0.5, y: 0, z: 0.345 }, cardioidDepthOffsetM: 0.86 });
    await page.getByTestId('sa-layer-count').fill('2');
    const delay = (860 / C).toFixed(2);
    const boxes = ['-0.70', '0.70']
      .flatMap((left) => [
        ['0.43', left, '0.00', 'Front', '0.00', '+', '0.0'],
        ['0.43', left, '0.69', 'Front', '0.00', '+', '0.0'],
        ['-0.43', left, '0.00', 'Rear', delay, 'Ø', '-1.0'],
        ['-0.43', left, '0.69', 'Rear', delay, 'Ø', '-1.0'],
      ])
      .map((row, i) => [String(i + 1), ...row]);
    expect(await tableOf(wss, page)).toEqual(boxes);
    await expect(page.getByTestId('sa-schedule')).toContainText(
      /#.*Fwd.*Left.*Base.*Faces.*Delay.*Pol.*Gain/s,
    );

    // What the DSP group adds stands above the table, with the direction, and not in the rows.
    await editGroup(page, { delayMs: 7.5 });
    await edit(page, { azimuthDeg: 37 });
    await expect(inspector).toContainText(/7\.50?\s*ms/);
    await expect(inspector).toContainText(/3(\.0)?\s*dB/);
    await expect(inspector).toContainText(/37(\.0)?\s*°/);
    expect(await tableOf(wss, page)).toEqual(boxes);

    // Heights and note follow the chosen loudspeaker, here 0.58 m high and 0.78 m deep.
    await expect(inspector).toContainText('at least 1.40 m apart; stacked, 0.70 m');
    await page.getByTestId('sa-speaker-select').selectOption('builtin-sub-218-reflex');
    await page.getByTestId('sa-ground-btn').click();
    const bases = (await tableOf(wss, page)).map((row) => row[3]);
    expect(bases).toEqual(['0.00', '0.58', '0.00', '0.58', '0.00', '0.58', '0.00', '0.58']);
    await expect(inspector).toContainText('at least 1.56 m apart; stacked, 0.78 m');
    await edit(page, { mode: 'broadside' });
    await expect(inspector).not.toContainText('Back to back');
  });

  test('AC9: the summary, the tree badge and both drawings count the layers', async ({ page }) => {
    // Notes which canvases write which text.
    await page.addInitScript(() => {
      const written = new Map<string, Set<HTMLCanvasElement>>();
      Object.assign(window, { written });
      const { fillText } = CanvasRenderingContext2D.prototype;
      CanvasRenderingContext2D.prototype.fillText = function (text, ...place) {
        written.set(text, (written.get(text) ?? new Set()).add(this.canvas));
        fillText.call(this, text, ...place);
      };
    });
    const canvasesWith = (label: string): Promise<number> =>
      page.evaluate(
        (text) =>
          (window as unknown as { written: Map<string, Set<unknown>> }).written.get(text)?.size ??
          0,
        label,
      );

    const wss = await openArray(page);
    const perLayer = page.getByTestId('sa-box-count');
    const layers = page.getByTestId('sa-layer-count');
    const summary = page.getByTestId('sa-layout-summary');
    const treeRow = wss.treeRow('sa', ARRAY_ID);
    await expect(perLayer).toHaveAccessibleName('Per layer (1–24)');
    await expect(layers).toHaveAccessibleName('Layers (1–6)');
    await expect(layers).toHaveValue('1');
    await expect(treeRow).toContainText('4× cardioid-csa');
    await expect.poll(() => canvasesWith('Center Cardioid Subs [4× CSA]')).toBe(2);

    await layers.fill('2');
    await expect(summary).toHaveText('2 front/rear pairs × 2 high = 8 boxes');
    await expect(treeRow).toContainText('4×2 cardioid-csa');
    // Plan and section.
    await expect.poll(() => canvasesWith('Center Cardioid Subs [4×2 CSA]')).toBe(2);

    await layers.fill('1');
    await perLayer.fill('6');
    await expect(summary).toHaveText('2 stacks of three = 6 boxes');
    await wss.setSubArrayMode('broadside');
    await perLayer.fill('4');
    await layers.fill('3');
    await expect(summary).toHaveText('4 columns × 3 high = 12 boxes');
    await layers.fill('9');
    await expect(summary).toHaveText('4 columns × 6 high = 24 boxes');
  });

  test('AC9: the row goes to one side of the reference, except in end-fire', async ({ page }) => {
    const wss = await openArray(page);
    const row = page.getByTestId('sa-row-select');
    await edit(page, { mode: 'broadside' });
    const lefts = async (): Promise<string[]> => (await tableOf(wss, page)).map((r) => r[2]);
    const options = await row.locator('option').allTextContents();
    expect(options.map((text) => text.trim())).toEqual(['Centred', 'To the left', 'To the right']);
    expect(await lefts()).toEqual(['-2.10', '-0.70', '0.70', '2.10']);
    await row.selectOption({ label: 'To the left' });
    expect(await lefts()).toEqual(['0.00', '1.40', '2.80', '4.20']);
    await row.selectOption({ label: 'To the right' });
    expect(await lefts()).toEqual(['0.00', '-1.40', '-2.80', '-4.20']);
    await row.selectOption({ label: 'Centred' });
    expect(await lefts()).toEqual(['-2.10', '-0.70', '0.70', '2.10']);
    await wss.setSubArrayMode('end-fire');
    await expect(row).toBeHidden();
  });

  test('AC9: of spacing and width, the one typed last stays and the other follows', async ({
    page,
  }) => {
    const wss = await openArray(page);
    const perLayer = page.getByTestId('sa-box-count');
    const spacing = page.getByTestId('sa-spacing-m');
    const width = page.getByTestId('sa-array-width');
    // Grey may come from the colour of the field, or from the opacity of what is around it.
    const look = (field: Locator): Promise<string> =>
      field.evaluate((el) => {
        let opacity = 1;
        for (let e: Element | null = el; e; e = e.parentElement) {
          opacity *= Number(getComputedStyle(e).opacity);
        }
        return `${getComputedStyle(el).color} ${opacity.toFixed(2)}`;
      });
    await edit(page, { mode: 'broadside', boxCount: 6 });
    await expectDistance(spacing, 1.4, 'typed');
    await expectDistance(width, 7, 'derived');
    expect(await look(width), 'in grey').not.toBe(await look(spacing));

    // Typed, but neither confirmed nor left.
    await width.fill('8');
    await wss.waitForUiSettled();
    await expectDistance(spacing, 1.4, 'typed');
    await width.press('Enter');
    await expectDistance(spacing, 1.6, 'derived');
    await expectDistance(width, 8, 'typed');
    expect(await look(spacing), 'in grey').not.toBe(await look(width));
    await perLayer.fill('5');
    await expectDistance(spacing, 2, 'derived');
    await expectDistance(width, 8, 'typed');
    await width.fill('10');
    await width.blur();
    await expectDistance(spacing, 2.5, 'derived');
    await wss.setSubArrayMode('end-fire');
    await expectDistance(spacing, 2.5, 'derived');
    await expectDistance(width, 10, 'typed');

    await spacing.fill('1.2');
    await expectDistance(spacing, 1.2, 'typed');
    await expectDistance(width, 4.8, 'derived');
    await perLayer.fill('3');
    await wss.setSubArrayMode('delay-arc');
    await expectDistance(spacing, 1.2, 'typed');
    await expectDistance(width, 2.4, 'derived');

    // A quarter of a wavelength at 63 Hz, to the centimetre, counts as a typed spacing.
    const quarterWave = Number((C / (4 * 63)).toFixed(2));
    await width.fill('9');
    await width.press('Enter');
    await expectDistance(spacing, 4.5, 'derived');
    await wss.applyQuarterWaveSpacing();
    await expectDistance(spacing, quarterWave, 'typed');
    await expectDistance(width, 2 * quarterWave, 'derived');

    await perLayer.fill('1');
    await expect(width).toBeDisabled();
    await wss.setSubArrayMode('cardioid-csa');
    await perLayer.fill('2');
    await expect(width).toBeDisabled();
    await perLayer.fill('4');
    await expect(width).toBeEnabled();
  });

  test('AC9: the clearance line turns red, and its two buttons put things right', async ({
    page,
  }) => {
    const wss = await openArray(page);
    const fit = page.getByTestId('sa-fit-readout');
    const boxHeight = page.getByTestId('sa-box-height-btn');
    const bases = async (): Promise<string[]> => (await tableOf(wss, page)).map((r) => r[3]);
    const expectState = async (state: 'ok' | 'warning'): Promise<void> => {
      await expect(fit).toHaveAttribute('data-state', state);
      const colours = expect.poll(() => coloursOf(fit));
      await (state === 'ok' ? colours.not : colours).toContain('red');
    };
    await edit(page, { origin: { x: 0.5, y: 0, z: 0.365 } });
    await expect(fit).toContainText(
      'Gap 0.84 m · front/rear 0.15 m · underside 0.02 m above ground',
    );
    await expectState('ok');
    await expect(boxHeight).toBeHidden();

    await page.getByTestId('sa-spacing-m').fill('0.3');
    await expect(fit).toContainText('Boxes overlap by 0.26 m');
    await expectState('warning');
    await page.getByTestId('sa-spacing-m').fill('1.4');
    await expect(fit).not.toContainText('overlap');
    await expectState('ok');

    await edit(page, { origin: { x: 0.5, y: 0, z: 0.2 } });
    await expectState('warning');
    await page.getByTestId('sa-ground-btn').click();
    await expectState('ok');
    expect(await bases()).toEqual(['0.00', '0.00', '0.00', '0.00']);

    // Two stacks of three, as an old project has them: 0.60 m from box to box, 0.09 m too little.
    await edit(page, { boxCount: 6 });
    await expect(fit).toContainText(/0\.60|0\.09/);
    await expectState('warning');
    expect(await bases()).toEqual(['0.00', '0.60', '1.20', '0.00', '0.60', '1.20']);
    await boxHeight.click();
    await expectState('ok');
    expect(await bases()).toEqual(['0.00', '0.69', '1.38', '0.00', '0.69', '1.38']);
    await expect(boxHeight).toBeHidden();
  });

  test('AC9: the limit line turns amber when the low-pass of the group is higher', async ({
    page,
  }) => {
    const wss = await openArray(page);
    const limit = page.getByTestId('sa-limit-readout');
    const spacing = page.getByTestId('sa-spacing-m');
    const expectState = async (state: 'ok' | 'warning'): Promise<void> => {
      await expect(limit).toHaveAttribute('data-state', state);
      const colours = expect.poll(() => coloursOf(limit));
      await (state === 'ok' ? colours.not : colours).toContain('amber');
    };
    await edit(page, { mode: 'broadside' });
    await expect(limit).toContainText(
      `Pattern held up to ${((2 * C) / (3 * 1.4)).toFixed(0)} Hz (spacing, ⅔ of a wavelength)`,
    );
    await expectState('ok');
    const tooltip = await limit.evaluate((el) =>
      [el.closest('[title]'), ...el.querySelectorAll('[title]')]
        .map((e) => e?.getAttribute('title') ?? '')
        .join(' '),
    );
    expect(tooltip).toContain(`${(C / (2 * 1.4)).toFixed(0)} Hz`);

    // The example of the spec. In the club it is 2.292 m: the same rounded or cut, and it works.
    await editGroup(page, { lowPass: { frequencyHz: 100 } });
    await spacing.fill('3');
    await expect(limit).toContainText('below the 100 Hz low-pass: 2.29 m at most');
    await expectState('warning');
    await spacing.fill('2.29');
    await expect(limit).not.toContainText('at most');
    await expectState('ok');

    // One pair: only the distance between front and rear counts, whatever the spacing.
    await wss.setSubArrayMode('cardioid-csa');
    await page.getByTestId('sa-box-count').fill('2');
    await expect(limit).toContainText(`${(C / (3 * 0.85)).toFixed(0)} Hz`);
    await expectState('ok');
    await editGroup(page, { lowPass: { frequencyHz: 150 } });
    await expect(limit).toContainText('below the 150 Hz low-pass: 0.76 m at most');
    await expectState('warning');

    // A single box has no limit, and a group without a low-pass has nothing to compare.
    await wss.setSubArrayMode('broadside');
    await page.getByTestId('sa-box-count').fill('1');
    await wss.waitForUiSettled();
    const nonsense = /null|undefined|NaN|Infinity/;
    await expect(page.getByTestId('inspector-sub-array')).not.toContainText(nonsense);
    await page.getByTestId('sa-box-count').fill('4');
    await editGroup(page, { lowPass: { topology: 'off' } });
    await wss.waitForUiSettled();
    await expect(limit).not.toContainText(nonsense);
  });

  test('AC9: every change is one undo step, and a reload keeps the array', async ({ page }) => {
    const wss = await openArray(page);
    await edit(page, { boxCount: 6, origin: { x: 0.5, y: 0, z: 0.5 } });
    const width = page.getByTestId('sa-array-width');
    // Two edits of the same quantity never follow each other: the store may join them.
    const changes: readonly (readonly [name: string, change: () => Promise<unknown>])[] = [
      ['Use box height', () => page.getByTestId('sa-box-height-btn').click()],
      ['Layers', () => page.getByTestId('sa-layer-count').fill('2')],
      ['Row', () => page.getByTestId('sa-row-select').selectOption({ label: 'To the left' })],
      [
        // Leaving the field after Enter is not a second change.
        'Width',
        async () => {
          await width.fill('2.5');
          await width.press('Enter');
          await width.blur();
        },
      ],
      ['On ground', () => page.getByTestId('sa-ground-btn').click()],
      ['Spacing', () => page.getByTestId('sa-spacing-m').fill('1.25')],
      ['Per layer', () => page.getByTestId('sa-box-count').fill('4')],
      ['Set λ/4', () => wss.applyQuarterWaveSpacing()],
    ];
    for (const [name, change] of changes) {
      const before = await arrayNow(page);
      await change();
      await wss.waitForUiSettled();
      const after = await arrayNow(page);
      expect(after, name).not.toBe(before);
      await page.getByTestId('btn-undo').click();
      expect(await arrayNow(page), `${name}, undone`).toBe(before);
      await page.getByTestId('btn-redo').click();
      expect(await arrayNow(page), `${name}, redone`).toBe(after);
      await wss.waitForUiSettled();
    }

    await width.fill('3.5');
    await width.press('Enter');
    const array = await arrayNow(page);
    const rows = await tableOf(wss, page);
    const coverage = (await page.getByTestId('coverage-metrics').textContent()) ?? '';
    // The page saves itself after a quarter of a second without a change.
    await page.waitForTimeout(600);
    await page.reload();
    await wss.waitForSimulationReady();
    expect(await arrayNow(page)).toBe(array);
    await wss.selectSubArray(ARRAY_ID);
    expect(await tableOf(wss, page)).toEqual(rows);
    await expectDistance(width, 3.5, 'typed');
    await expect(page.getByTestId('coverage-metrics')).toHaveText(coverage);
  });
});
