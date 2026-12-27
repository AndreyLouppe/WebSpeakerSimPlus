// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Browser tests of `docs/parity/features/F30-upstream-safety.md`: AC2, AC3, AC4 and AC7. */

import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from 'stagebus/doc-tools/e2e-coverage-fixture';
import type { WebSpeakerSimApp } from '../../src/ui/app-shell.js';
import { WSS_TEST_IDS as ID, WssPageDriver } from './wss-page-driver.ts';

const KEY = 'wss.workspace.v1';
const BESIDE = 'Also open in another tab. Each tab keeps its own work.';
const NOT_KEPT = 'The browser could not keep your work. Save it as a file.';
const DAMAGED = 'This file is damaged, or not a project of WebSpeakerSim.';

const toast = (page: Page) => page.getByTestId(ID.toastBanner);
const banner = (page: Page) => page.getByTestId(ID.simErrorBanner);

async function openTab(context: BrowserContext, path = '/'): Promise<Page> {
  const page = await context.newPage();
  await new WssPageDriver(page).goto(path);
  return page;
}

const readName = (page: Page): Promise<string> =>
  page.evaluate(
    () => document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!.store.scene.name,
  );

const rename = (page: Page, name: string): Promise<void> =>
  page.evaluate((to) => {
    const { store } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
    store.updateScene((s) => ({ ...s, name: to }));
  }, name);

const readAutosaved = (page: Page): Promise<string | undefined> =>
  page.evaluate(
    (key) =>
      (JSON.parse(localStorage.getItem(key) ?? 'null') as { scene: { name: string } } | null)?.scene
        .name,
    KEY,
  );

/** Changes the name and waits until the autosave holds it. */
async function edit(page: Page, name: string): Promise<void> {
  await rename(page, name);
  await expect.poll(() => readAutosaved(page)).toBe(name);
}

async function reload(page: Page): Promise<void> {
  await page.reload();
  await new WssPageDriver(page).waitForSimulationReady();
}

const openProjects = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const app = document.querySelector('web-speaker-sim-app')!;
    const topbar = app.shadowRoot!.querySelector('wss-topbar')!;
    topbar.onOpenProjectsModal!();
  });

/** Names in `Projects`, as the user reads them. */
async function listProjects(page: Page): Promise<string[]> {
  await openProjects(page);
  await expect(page.getByTestId('btn-save-project-db')).toBeVisible();
  const names = await page.locator('wss-projects-modal .proj-card strong').allTextContents();
  await page.keyboard.press('Escape');
  // The browser tells the app of the closing in a later task, which would also close a list opened before it
  await page.waitForFunction(() => {
    const app = document.querySelector('web-speaker-sim-app')!;
    return !app.shadowRoot!.querySelector('wss-projects-modal')!.open;
  });
  return names;
}

test.describe('several tabs', () => {
  test('AC2: an hour of work in one tab outlives an edit in another', async ({ context }) => {
    const first = await openTab(context);
    await edit(first, 'Hall');
    const second = await openTab(context);
    await expect(toast(second)).toContainText(BESIDE);
    expect(await readName(second)).toBe('Hall');
    await expect(toast(first)).not.toContainText('another tab');

    for (const name of ['Hall 2', 'Hall 3']) await edit(first, name);
    await edit(second, 'Tent');
    await expect
      .poll(() => listProjects(second))
      .toEqual([
        expect.stringMatching(/^Unsaved work of another tab: Hall 3, \d+ \w+, \d\d:\d\d$/),
      ]);

    await reload(first);
    expect(await readName(first)).toBe('Hall 3');
    await expect(toast(first)).not.toContainText('another tab');
    await reload(second);
    expect(await readName(second)).toBe('Tent');

    // Its entry goes when the first tab stores again, and the one of the second comes
    await edit(first, 'Hall 4');
    await expect.poll(() => listProjects(second)).toEqual([]);
    await expect
      .poll(() => listProjects(first))
      .toEqual([expect.stringContaining('another tab: Tent, ')]);

    // A crash: no event, no last word
    await edit(second, 'Tent 2');
    await second.close({ runBeforeUnload: false });
    const third = await openTab(context);
    expect(await readName(third)).toBe('Tent 2');
    await openProjects(third);
    await third.getByRole('button', { name: 'Load', exact: true }).click();
    await expect.poll(() => readName(third)).toBe('Hall 4');
    await expect(toast(third)).toContainText('Loaded "Unsaved work of another tab: Hall 4');
  });

  test('AC2: a duplicated tab becomes a tab of its own', async ({ context }) => {
    const first = await openTab(context);
    await edit(first, 'Hall');
    // With a copy of the session storage, like `Duplicate` in the menu of the tab
    const [copy] = await Promise.all([
      context.waitForEvent('page'),
      first.evaluate(() => void window.open('/')),
    ]);
    await new WssPageDriver(copy).waitForSimulationReady();
    await expect(toast(copy)).toContainText(BESIDE);
    await edit(copy, 'Copy');
    await expect
      .poll(() => listProjects(copy))
      .toEqual([expect.stringContaining('another tab: Hall, ')]);
    await reload(first);
    expect(await readName(first)).toBe('Hall');
    await reload(copy);
    expect(await readName(copy)).toBe('Copy');
  });

  test('AC2: an edit right before the tab closes, with the pictures and loudspeakers of the work', async ({
    context,
  }) => {
    const first = await openTab(context);
    await edit(first, 'Hall');
    const second = await openTab(context);
    await second.evaluate(async () => {
      const app = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
      const canvas = new OffscreenCanvas(40, 20);
      canvas.getContext('2d')!.fillRect(0, 0, 40, 20);
      const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
      const image = {
        id: 'img-0123456789abcdef0123456789abcdef',
        mimeType: 'image/png' as const,
        widthPx: 40,
        heightPx: 20,
        bytes,
      };
      if (!(await app.repository.saveLayoutImage(image))) throw new Error('Not kept');
      const own = { ...app.store.getSpeakerById('builtin-top-12-90x60')!, id: 'own-top' };
      if (!(await app.repository.saveSpeaker(own))) throw new Error('Not kept');
      app.store.upsertCustomSpeaker(own);
      app.store.addLayoutImage(image);
      app.store.setLayoutPicture('plan', {
        name: 'site.png',
        imageId: image.id,
        widthPx: 40,
        heightPx: 20,
        anchorPx: { x: 20, y: 10 },
        anchorWorldM: { u: 5, v: 0 },
        metersPerPixel: 0.5,
        rotationDeg: 0,
        opacity: 0.5,
        mapOpacity: 1,
        visible: true,
        locked: false,
      });
      app.store.updateScene((s) => ({
        ...s,
        name: 'With a picture',
        pointSources: s.pointSources.map((ps) => ({ ...ps, speakerId: 'own-top' })),
      }));
    });
    await second.close({ runBeforeUnload: true });
    await expect.poll(() => context.pages().length).toBe(2);

    await edit(first, 'Hall 2');
    await expect
      .poll(() => listProjects(first))
      .toEqual([expect.stringContaining('another tab: With a picture, ')]);
    await openProjects(first);
    await first.getByRole('button', { name: 'Load', exact: true }).click();
    await expect.poll(() => readName(first)).toBe('With a picture');
    await expect
      .poll(() =>
        first.evaluate(() => {
          const { store } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
          return [
            store.getLayoutImage('img-0123456789abcdef0123456789abcdef')?.widthPx,
            store.getSpeakerById('own-top')?.id,
          ];
        }),
      )
      .toEqual([40, 'own-top']);
    // Undo brings back what was open
    await first.keyboard.press('ControlOrMeta+z');
    expect(await readName(first)).toBe('Hall 2');
  });

  test('AC2: a preset in the address wins, and the work it covers is kept', async ({ context }) => {
    const page = await openTab(context);
    await edit(page, 'Hall');
    await new WssPageDriver(page).goto('/?preset=theater-raked-balcony');
    expect(await readName(page)).not.toBe('Hall');
    await edit(page, 'Festival');
    await expect
      .poll(() => listProjects(page))
      .toEqual([expect.stringContaining('another tab: Hall, ')]);
  });
});

test.describe('only work is put aside', () => {
  const look = (page: Page, isolineStepDb: 3 | 6): Promise<void> =>
    page.evaluate((step) => {
      const { store } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
      store.setColormap({ palette: 'viridis', isolineStepDb: step });
    }, isolineStepDb);

  const autosavedStep = (page: Page): Promise<number | undefined> =>
    page.evaluate(
      (key) =>
        (JSON.parse(localStorage.getItem(key) ?? 'null') as { colormap: { isolineStepDb: number } })
          ?.colormap.isolineStepDb,
      KEY,
    );

  test('AC2: a preset with other colours, reloaded again and again, pushes nothing out', async ({
    context,
  }) => {
    // Starts the application nine times
    test.slow();
    const first = await openTab(context);
    await edit(first, 'REAL WORK');
    const second = await openTab(context);
    await edit(second, 'Other');
    await first.close();
    await new WssPageDriver(second).goto('/?preset=theater-raked-balcony');
    for (let i = 0; i < 6; i++) {
      const step = i % 2 ? 3 : 6;
      await look(second, step);
      await expect.poll(() => autosavedStep(second)).toBe(step);
      await reload(second);
    }
    await expect
      .poll(() => listProjects(second))
      .toEqual([
        expect.stringContaining('another tab: Other, '),
        expect.stringContaining('another tab: REAL WORK, '),
      ]);
  });

  test('AC2: a saved project that two tabs only look at makes no entry', async ({ context }) => {
    /** In the open list of projects. */
    const load = async (page: Page): Promise<void> => {
      await page.getByRole('button', { name: 'Load', exact: true }).click();
      await expect(toast(page)).toContainText('Loaded "Gig".');
    };
    const first = await openTab(context);
    await edit(first, 'Gig');
    await openProjects(first);
    await first.getByTestId('btn-save-project-db').click();
    await expect(first.getByText('Saved "')).toBeVisible();
    await load(first);
    const second = await openTab(context);
    await openProjects(second);
    await load(second);
    for (const [page, step] of [
      [second, 6],
      [first, 3],
      [second, 6],
    ] as const) {
      await look(page, step);
      await expect.poll(() => autosavedStep(page)).toBe(step);
    }
    await expect.poll(() => listProjects(second)).toEqual(['Gig']);
  });
});

type WorkerMode = 'works' | 'hangs' | 'dies' | 'slow';
type TestWindow = Window & { workerMode?: WorkerMode };

/** Real workers whose messages get lost, or whose requests wait. */
const spoilWorkers = async (page: Page): Promise<void> => {
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage as (message: { type?: string }) => void;
    Worker.prototype.postMessage = function (this: Worker, message: { type?: string }) {
      const mode = (window as TestWindow).workerMode ?? 'works';
      if (message.type !== 'EVALUATE_SCENE' || mode === 'works') send.call(this, message);
      else if (mode === 'dies') setTimeout(() => this.onerror?.(new ErrorEvent('error')));
      else if (mode === 'slow') setTimeout(() => send.call(this, message), 7000);
    };
  });
};

const setWorkers = (page: Page, mode: WorkerMode): Promise<void> =>
  page.evaluate((to) => void ((window as TestWindow).workerMode = to), mode);

/** Mean level in the audience, or null without a map. */
const readMean = (page: Page): Promise<number | null> =>
  page.evaluate(
    () =>
      document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!.simController.snapshot
        .planGrid?.stats.meanAudienceSplDb ?? null,
  );

const louder = (page: Page, byDb: number): Promise<void> =>
  page.evaluate((db) => {
    const { store } = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
    store.updateScene((s) => ({ ...s, driveOffsetDb: s.driveOffsetDb + db }));
  }, byDb);

test.describe('the calculation', () => {
  test.setTimeout(60_000);

  test('AC3: says that it hangs, and Retry brings the right map', async ({ page }) => {
    await spoilWorkers(page);
    const wss = new WssPageDriver(page);
    await wss.goto('/?preset=club-cardioid-pa');
    await wss.waitForUiSettled();
    const before = (await readMean(page))!;
    await expect(banner(page)).toHaveCount(0);

    await setWorkers(page, 'hangs');
    await louder(page, 6);
    await expect(banner(page)).toContainText('No answer from the calculation for 10 seconds.', {
      timeout: 15_000,
    });
    expect(await readMean(page)).toBeNull();
    // Nor a report whose maps would show silence
    await page.evaluate(() => {
      const app = document.querySelector('web-speaker-sim-app')!;
      app.shadowRoot!.querySelector('wss-topbar')!.onOpenReport!();
    });
    await expect(
      page.getByText('The report failed: The maps could not be calculated.'),
    ).toBeVisible();
    await page.keyboard.press('Escape');

    // It still hangs: the button shows that it was pressed, until the next 10 s are over
    const retry = page.getByTestId(ID.simRetryBtn);
    await retry.click();
    await expect(retry).toHaveText('Starting again…');
    await expect(retry).toBeDisabled();
    await expect(retry).toHaveText('Retry', { timeout: 15_000 });

    await setWorkers(page, 'works');
    await retry.click();
    await wss.waitForUiSettled();
    await expect(banner(page)).toHaveCount(0);
    expect(await readMean(page)).toBeCloseTo(before + 6, 3);
    await page.keyboard.press('ControlOrMeta+z');
    await wss.waitForUiSettled();
    expect(await readMean(page)).toBeCloseTo(before, 3);
  });

  test('AC3: goes on without workers that die, and says when nothing can calculate', async ({
    page,
  }) => {
    await spoilWorkers(page);
    const wss = new WssPageDriver(page);
    await wss.goto('/?preset=club-cardioid-pa');
    await wss.waitForUiSettled();
    const before = (await readMean(page))!;
    await setWorkers(page, 'dies');
    await louder(page, 3);
    await expect.poll(() => readMean(page)).toBeCloseTo(before + 3, 3);
    await expect(banner(page)).toHaveCount(0);

    // No room for a map on the page either
    await page.evaluate(() => {
      const { Float32Array: whole } = window;
      Object.assign(window, {
        restore: () => Object.assign(window, { Float32Array: whole }),
        Float32Array: new Proxy(whole, {
          construct: () => {
            throw new RangeError('Array buffer allocation failed');
          },
        }),
      });
    });
    await louder(page, 2);
    await expect(banner(page)).toContainText('The maps could not be calculated.');
    await page.evaluate(() => (window as unknown as { restore: () => void }).restore());
    await setWorkers(page, 'works');
    await page.getByTestId(ID.simRetryBtn).click();
    await expect.poll(() => readMean(page)).toBeCloseTo(before + 5, 3);
    await expect(banner(page)).toHaveCount(0);
  });

  test('AC3: is silent when it is only slow', async ({ page }) => {
    await spoilWorkers(page);
    const wss = new WssPageDriver(page);
    await wss.goto('/?preset=club-cardioid-pa');
    await wss.waitForUiSettled();
    const before = (await readMean(page))!;
    await setWorkers(page, 'slow');
    await page.evaluate(() => {
      const app = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
      Object.assign(window, { failures: 0 });
      app.simController.subscribe(({ failure }) => {
        if (failure) (window as unknown as { failures: number }).failures++;
      });
    });
    await louder(page, 2);
    // Waits for the first, and takes as long again
    await louder(page, 2);
    await expect.poll(() => readMean(page), { timeout: 25_000 }).toBeCloseTo(before + 4, 3);
    expect(await page.evaluate(() => (window as unknown as { failures: number }).failures)).toBe(0);
  });
});

test.describe('a browser that keeps nothing', () => {
  /** What Chromium does when the disk is full: `setItem` throws, a transaction is aborted. */
  const setFull = (page: Page, isFull: boolean): Promise<void> =>
    page.evaluate((full) => {
      const w = window as unknown as { setItem?: Storage['setItem']; put?: IDBObjectStore['put'] };
      w.setItem ??= Storage.prototype.setItem;
      w.put ??= IDBObjectStore.prototype.put;
      const { setItem, put } = w;
      Storage.prototype.setItem = full
        ? () => {
            throw new DOMException('Full', 'QuotaExceededError');
          }
        : setItem;
      IDBObjectStore.prototype.put = full
        ? function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
            const request = put.apply(this, args);
            this.transaction.abort();
            return request;
          }
        : put;
    }, isFull);

  const countToasts = (page: Page): Promise<number> =>
    page.evaluate(
      () =>
        (document.querySelector('web-speaker-sim-app') as unknown as { readonly toastSeq: number })
          .toastSeq,
    );

  test('AC4: says it once for the autosave, until it works again', async ({ page }) => {
    await new WssPageDriver(page).goto('/?preset=club-cardioid-pa');
    await setFull(page, true);
    await rename(page, 'A');
    await expect(toast(page)).toContainText(NOT_KEPT);
    const said = await countToasts(page);
    await rename(page, 'B');
    await page.waitForTimeout(500);
    expect(await countToasts(page)).toBe(said);

    await setFull(page, false);
    await edit(page, 'C');
    expect(await countToasts(page)).toBe(said);
    await setFull(page, true);
    await rename(page, 'D');
    await expect.poll(() => countToasts(page)).toBe(said + 1);
  });

  test('AC4: says it when the storing of an opened file fails first', async ({ page }) => {
    await new WssPageDriver(page).goto('/?preset=club-cardioid-pa');
    await setFull(page, true);
    await page.evaluate(() => {
      const app = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
      const { scene, colormap } = app.store;
      const text = JSON.stringify({
        format: 'wss-project-v1',
        exportedAtIso: '2026-12-26T10:00:00.000Z',
        scene: { ...scene, name: 'Opened' },
        colormap,
        customSpeakers: [],
      });
      const handle = {
        name: 'pick.json',
        getFile: () => Promise.resolve(new File([text], 'pick.json')),
      };
      Object.assign(window, { showOpenFilePicker: () => Promise.resolve([handle]) });
      app.shadowRoot!.querySelector('wss-topbar')!.onTriggerImportProjectJson!();
    });
    await expect.poll(() => readName(page)).toBe('Opened');
    await expect(toast(page)).toContainText(NOT_KEPT);
    await page.waitForTimeout(500);
    await expect(toast(page)).toContainText(NOT_KEPT);
  });

  test('AC4: calls neither a project nor a loudspeaker saved', async ({ page }) => {
    const wss = new WssPageDriver(page);
    await wss.goto('/?preset=club-cardioid-pa');
    await openProjects(page);
    await setFull(page, true);
    // With a dialog open, the message stands in the dialog
    await page.getByTestId('btn-save-project-db').click();
    await expect(page.getByText(NOT_KEPT)).toBeVisible();
    await setFull(page, false);
    await page.getByTestId('btn-save-project-db').click();
    await expect(page.getByText('Saved "')).toBeVisible();
    await expect(page.locator('wss-projects-modal .proj-card')).toHaveCount(1);
    await page.keyboard.press('Escape');

    const addSpeaker = (): Promise<unknown> =>
      page.evaluate(() => {
        const app = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
        const modal = app.shadowRoot!.querySelector('wss-speaker-library-modal')!;
        const top = app.store.getSpeakerById('builtin-top-12-90x60')!;
        return modal.onSaveCustomSpeaker!({ ...top, id: 'own' });
      });
    await setFull(page, true);
    expect(await addSpeaker()).toBe(false);
    await expect(toast(page)).toContainText(NOT_KEPT);
    await setFull(page, false);
    expect(await addSpeaker()).toBe(true);
  });
});

test('AC5: a damaged file leaves the project alone', async ({ page }) => {
  await new WssPageDriver(page).goto('/?preset=club-cardioid-pa');
  const name = await readName(page);
  await page.getByTestId(ID.projectFileInput).setInputFiles({
    name: 'half.wss-project.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"format":"wss-project-v1","sce'),
  });
  await expect(toast(page)).toContainText(DAMAGED);
  expect(await readName(page)).toBe(name);
});

test('AC7: a new project from a file has no note for old ones after a reload', async ({ page }) => {
  const wss = new WssPageDriver(page);
  await wss.goto('/?preset=club-cardioid-pa');
  // Opened through the dialog of the browser, which stores the session at once
  await page.evaluate(() => {
    const app = document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!;
    const { scene, colormap } = app.store;
    const text = JSON.stringify({
      format: 'wss-project-v1',
      exportedAtIso: '2026-12-26T10:00:00.000Z',
      finerBroadband: true,
      scene: { ...scene, name: 'New' },
      colormap,
      customSpeakers: [],
    });
    const handle = {
      name: 'new.json',
      getFile: () => Promise.resolve(new File([text], 'new.json')),
    };
    Object.assign(window, { showOpenFilePicker: () => Promise.resolve([handle]) });
    const topbar = app.shadowRoot!.querySelector('wss-topbar')!;
    topbar.onTriggerImportProjectJson!();
  });
  await expect(toast(page)).toContainText('Opened "new.json".');
  await page.goto('/');
  await wss.waitForSimulationReady();
  expect(await readName(page)).toBe('New');
  const isNoteDue = await page.evaluate(
    () => document.querySelector<WebSpeakerSimApp>('web-speaker-sim-app')!.store.isBroadbandNoteDue,
  );
  expect(isNoteDue).toBe(false);
  await expect(toast(page)).not.toContainText('Your last project');
});

test('AC6: the zoom keeps the names of the microphones and says once what is above it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await new WssPageDriver(page).goto('/?preset=club-cardioid-pa');
  const names = page.locator('wss-chart-panel .legend-item');
  const note = page.getByTestId('chart-above-note');
  await expect(names).toHaveCount(3);
  const before = await names.allTextContents();
  await expect(note).toHaveCount(0);
  await page.getByTestId('chart-mag-span-select').selectOption('auto-30');
  await expect(note).toHaveText(/^Above the window: up to 1\d\d\.\d dB at \d+ Hz\s*$/);
  await expect(note).toBeInViewport({ ratio: 1 });
  expect(await names.allTextContents()).toEqual(before);
});
