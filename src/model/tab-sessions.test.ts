// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** F30, AC1: several tabs with their own memory, one autosave and one `Projects`, in every order. */

import * as fc from 'fast-check';
import type { StorageLike } from 'stagebus/state';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDemoPresetById } from '../library/demo-presets.js';
import { DEFAULT_COLORMAP_CONFIG } from './project-store.js';
import type { SavedProjectRecord } from './session-storage.js';
import { TabSessions, type TabLocks } from './tab-sessions.js';
import {
  WORKSPACE_STORAGE_KEY,
  parseWorkspaceSession,
  type WorkspaceContent,
} from './workspace-session.js';

const pause = (ms = 0): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const forever = new Promise<never>(() => undefined);

const PRESET_ID = 'club-cardioid-pa';
const content = (name: string): WorkspaceContent => ({
  activePresetId: PRESET_ID,
  scene: { ...getDemoPresetById(PRESET_ID).createScene(), name },
  colormap: DEFAULT_COLORMAP_CONFIG,
  layoutMode: 'split',
  chartDrawerExpanded: true,
});
const untouched = (): WorkspaceContent => ({
  ...content(''),
  scene: getDemoPresetById(PRESET_ID).createScene(),
});

/** One tab from a loading to the next. Once it is gone, nothing that it still does has an effect. */
class Page {
  isGone = false;
  readonly sessions: TabSessions;
  /** Name of the project on the screen. */
  shown: string | null;
  hasEdited = false;
  isSettled = false;

  constructor(
    readonly browser: Browser,
    readonly memory: Map<string, string>,
    startsAnew = false,
  ) {
    this.sessions = new TabSessions(
      {
        projects: {
          saveProject: (record) => {
            if (this.isGone) return forever;
            const isKept = browser.put(record);
            return this.reply(() => isKept);
          },
          deleteProject: (id) => {
            if (this.isGone) return forever;
            browser.projects.delete(id);
            return this.reply(() => undefined);
          },
          listProjects: () => this.reply(() => [...browser.projects.values()]),
        },
        local: this.storage(browser.local, () => browser.isLocalFull, true),
        session: this.storage(memory, () => false, false),
        locks: browser.hasLocks ? this.locks() : null,
      },
      startsAnew,
    );
    if (!this.sessions.start && !startsAnew) this.sessions.begin(untouched());
    this.shown = startsAnew ? null : (this.sessions.start ?? untouched()).scene.name;
  }

  /** IndexedDB does things in the order of the calls, and answers later. */
  private async reply<T>(read: () => T): Promise<T> {
    const answer = read();
    await pause();
    return this.isGone ? forever : answer;
  }

  private storage(map: Map<string, string>, isFull: () => boolean, isShared: boolean): StorageLike {
    return {
      getItem: (key) => map.get(key) ?? null,
      setItem: (key, value) => {
        if (this.isGone) return;
        if (isFull()) throw new DOMException('Full', 'QuotaExceededError');
        const oldValue = map.get(key) ?? null;
        if (isShared) this.browser.writes.push({ key, oldValue, at: Date.now() });
        map.set(key, value);
        if (isShared && oldValue !== value) this.browser.announce(this, oldValue);
      },
      removeItem: (key) => {
        if (this.isGone) return;
        const oldValue = map.get(key) ?? null;
        if (isShared) this.browser.writes.push({ key, oldValue, at: Date.now() });
        map.delete(key);
      },
    };
  }

  private locks(): TabLocks {
    const { held } = this.browser;
    return {
      request: async (
        name: string,
        options: LockOptions,
        run: (lock: Lock | null) => Promise<void> | undefined,
      ) => {
        await Promise.resolve();
        while (held.has(name) && !options.ifAvailable) {
          if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
          await pause(5);
        }
        if (this.isGone) return forever;
        if (held.has(name)) return run(null);
        held.set(name, this);
        await run({ name, mode: 'exclusive' });
        if (!this.isGone) held.delete(name);
      },
      query: () =>
        Promise.resolve({ held: [...held.keys()].map((name) => ({ name })), pending: [] }),
    } as unknown as TabLocks;
  }

  edit(): Promise<boolean> {
    const name = `v${++this.browser.edits}`;
    vi.setSystemTime(Date.now() + 1000);
    this.browser.parents.set(name, this.shown);
    this.shown = name;
    this.hasEdited = true;
    return this.sessions.save(content(name));
  }

  /** Without an event, as in a crash, when `isSudden`. */
  leave(isSudden = false): void {
    if (!isSudden) this.sessions.secure();
    this.isGone = true;
    for (const [name, page] of this.browser.held) {
      if (page === this) this.browser.held.delete(name);
    }
    this.browser.pages.splice(this.browser.pages.indexOf(this), 1);
  }

  reload(isSudden = false): Page {
    const { shown } = this;
    this.leave(isSudden);
    const page = this.browser.open(this.memory);
    expect(page.shown).toBe(shown);
    return page;
  }
}

class Browser {
  readonly local = new Map<string, string>();
  readonly projects = new Map<string, SavedProjectRecord>();
  /** Names of the locks, and who has them. */
  readonly held = new Map<string, Page>();
  readonly pages: Page[] = [];
  /** What each version was made from. */
  readonly parents = new Map<string, string | null>();
  /** Writings to `localStorage`, which reach the disk late. */
  readonly writes: { key: string; oldValue: string | null; at: number }[] = [];
  /** Newest work that each entry ever held. */
  readonly newest = new Map<string, string>();
  edits = 0;
  isLocalFull = false;
  isDatabaseFull = false;

  /** `isQuick`: with timers that do not wait. */
  constructor(
    readonly hasLocks = true,
    readonly isQuick = false,
  ) {}

  open(memory = new Map<string, string>(), startsAnew = false): Page {
    const page = new Page(this, memory, startsAnew);
    this.pages.push(page);
    return page;
  }

  duplicate(page: Page): Page {
    return this.open(new Map(page.memory));
  }

  put(record: SavedProjectRecord): boolean {
    if (this.isDatabaseFull) return false;
    this.projects.set(record.id, structuredClone(record));
    if (record.otherTab && record.updatedAtIso > (this.newest.get(record.id) ?? '')) {
      this.newest.set(record.id, record.updatedAtIso);
    }
    return true;
  }

  /**
   * The browser is killed. IndexedDB keeps what it has confirmed, the sessions are lost, and up to `count`
   * of the writings of the last minute never reach the disk.
   */
  crash(count = Infinity): void {
    for (const page of [...this.pages]) page.leave(true);
    for (let i = 0; i < count; i++) {
      const write = this.writes.at(-1);
      if (!write || write.at <= Date.now() - 60_000) break;
      this.writes.pop();
      if (write.oldValue === null) this.local.delete(write.key);
      else this.local.set(write.key, write.oldValue);
    }
    this.writes.length = 0;
  }

  /** Work that once stood in an entry is still there, or newer work of the same tab. */
  checkEntries(): void {
    // More than five: the limit may have taken the oldest
    if (this.newest.size > 5) return;
    const stored = parseWorkspaceSession(this.local.get(WORKSPACE_STORAGE_KEY) ?? null);
    for (const [id, updatedAtIso] of this.newest) {
      const autosaved = stored && `other-tab-${stored.tabId}` === id ? stored.savedAtIso : '';
      const entry = this.projects.get(id)?.updatedAtIso ?? '';
      const kept = autosaved > entry ? autosaved : entry;
      expect(kept >= updatedAtIso, `${id}: ${updatedAtIso}, kept ${kept || 'nothing'}`).toBe(true);
    }
  }

  announce(writer: Page, oldValue: string | null): void {
    for (const page of this.pages) {
      if (page === writer) continue;
      setTimeout(() => {
        if (!page.isGone)
          void page.sessions.handleStorage({ key: WORKSPACE_STORAGE_KEY, oldValue });
      });
    }
  }

  get autosaved(): string | undefined {
    return parseWorkspaceSession(this.local.get(WORKSPACE_STORAGE_KEY) ?? null)?.scene.name;
  }

  /** Names of the versions in `Projects` that are shown: not those with newer work in the autosave. */
  get asides(): string[] {
    const stored = parseWorkspaceSession(this.local.get(WORKSPACE_STORAGE_KEY) ?? null);
    return [...this.projects.values()]
      .filter(
        ({ id, updatedAtIso }) =>
          id !== `other-tab-${stored?.tabId}` || stored!.savedAtIso < updatedAtIso,
      )
      .map(({ scene }) => scene.name)
      .sort();
  }

  async settle(): Promise<void> {
    if (this.isQuick) await vi.advanceTimersByTimeAsync(1200);
    else {
      await Promise.all(this.pages.map(({ sessions }) => sessions.whenKnown));
      for (let i = 0; i < 12; i++) await pause();
    }
    for (const page of this.pages) page.isSettled = true;
  }

  /** Versions that nobody has edited further, and the last one of each tab that is open. */
  listNeeded(): string[] {
    const continued = new Set(this.parents.values());
    const leaves = [...this.parents.keys()].filter((name) => !continued.has(name));
    const shown = this.pages.filter(({ hasEdited }) => hasEdited).map((page) => page.shown!);
    return [...new Set([...leaves, ...shown])];
  }

  check(): void {
    const kept = [this.autosaved, ...[...this.projects.values()].map(({ scene }) => scene.name)];
    for (const name of this.listNeeded()) expect(kept).toContain(name);
    expect(this.projects.size).toBeLessThanOrEqual(5);
    for (const { memory, shown, sessions } of this.pages) {
      if (shown === null) continue;
      const own = parseWorkspaceSession(memory.get(WORKSPACE_STORAGE_KEY) ?? null);
      expect([own?.scene.name, own?.tabId]).toEqual([shown, sessions.id]);
    }
    // Without locks, twins part when both have edited
    if (!this.hasLocks) return;
    expect(new Set(this.pages.map(({ sessions }) => sessions.id)).size).toBe(this.pages.length);
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 26, 14, 5) });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('one tab after the other', () => {
  it('goes on with the last work, and puts nothing aside', async () => {
    const browser = new Browser();
    const first = browser.open();
    await first.edit();
    const second = first.reload();
    await second.edit();
    second.leave();
    const third = browser.open();
    expect(third.shown).toBe('v2');
    expect(await third.sessions.isBesideAnother).toBe(false);
    await third.edit();
    await browser.settle();
    expect([browser.autosaved, browser.asides]).toEqual(['v3', []]);
  });

  it('stores at once when no other work is in the way', async () => {
    const browser = new Browser();
    const page = browser.open();
    await browser.settle();
    void page.edit();
    expect(browser.autosaved).toBe('v1');
    void page.edit();
    page.leave();
    expect(browser.autosaved).toBe('v2');
  });

  it('takes over the work of an older version, which has no tab', async () => {
    const browser = new Browser();
    const old = JSON.stringify({
      version: 1,
      savedAtIso: '2026-12-01T10:00:00Z',
      ...content('old'),
    });
    browser.local.set(WORKSPACE_STORAGE_KEY, old);
    const page = browser.open();
    expect(page.shown).toBe('old');
    await page.edit();
    await browser.settle();
    expect([browser.autosaved, browser.asides]).toEqual(['v1', []]);
  });

  it('keeps the work that a preset in the address leaves behind, but no preset that nobody touched', async () => {
    const browser = new Browser();
    const page = browser.open();
    await page.edit();
    page.leave();
    const other = browser.open(page.memory, true);
    await other.edit();
    await browser.settle();
    expect([browser.autosaved, browser.asides]).toEqual(['v2', ['v1']]);

    const fresh = new Browser();
    const first = fresh.open();
    await first.sessions.save(untouched());
    const second = fresh.open(undefined, true);
    await second.edit();
    await fresh.settle();
    expect([fresh.autosaved, fresh.asides]).toEqual(['v1', []]);
  });
});

describe('two and three tabs', () => {
  it('puts the work of the other tab aside, and takes it back when that one stores again', async () => {
    const browser = new Browser();
    const first = browser.open();
    await first.edit();
    const second = browser.open();
    expect(second.shown).toBe('v1');
    expect(await first.sessions.isBesideAnother).toBe(false);
    expect(await second.sessions.isBesideAnother).toBe(true);
    for (let i = 0; i < 3; i++) await first.edit();
    await second.edit();
    await browser.settle();
    expect([browser.autosaved, browser.asides]).toEqual(['v5', ['v4']]);
    const [entry] = browser.projects.values();
    expect(entry).toMatchObject({
      id: `other-tab-${first.sessions.id}`,
      otherTab: true,
      name: 'Unsaved work of another tab: v4, 26 Dec, 14:05',
      scene: content('v4').scene,
    });

    await first.edit();
    await browser.settle();
    expect([browser.autosaved, browser.asides]).toEqual(['v6', ['v5']]);
    browser.check();
  });

  it('makes a tab of its own from a duplicated one', async () => {
    const browser = new Browser();
    const first = browser.open();
    await first.edit();
    const second = browser.duplicate(first);
    expect(await second.sessions.isBesideAnother).toBe(true);
    expect(second.sessions.id).not.toBe(first.sessions.id);
    await second.edit();
    await browser.settle();
    expect([browser.autosaved, browser.asides]).toEqual(['v2', ['v1']]);
    // Known by its new name from now on
    const again = second.reload();
    expect(await again.sessions.isBesideAnother).toBe(false);
    expect(again.sessions.id).toBe(second.sessions.id);
    browser.check();
  });

  it.each([0, 1])('tells twins apart without locks, when number %i edits first', async (first) => {
    const browser = new Browser(false);
    const page = browser.open();
    await page.edit();
    browser.duplicate(page);
    await browser.settle();
    for (const i of [first, 1 - first, first]) {
      await browser.pages[i].edit();
      await browser.settle();
      browser.check();
    }
    expect([browser.autosaved, browser.asides]).toEqual(['v4', ['v3']]);
  });

  it('keeps the work of a new tab when the closed one that it took over comes back', async () => {
    const browser = new Browser();
    const first = browser.open();
    await first.edit();
    first.leave();
    const second = browser.open();
    await second.edit();
    const third = browser.open();
    await third.edit();
    await browser.settle();
    second.leave();
    const again = browser.open(first.memory);
    expect(again.shown).toBe('v1');
    await again.edit();
    await browser.settle();
    expect([browser.autosaved, browser.asides]).toEqual(['v4', ['v2', 'v3']]);
    browser.check();
  });

  it('keeps the work of a tab that crashes while its copy opens', async () => {
    const browser = new Browser();
    const bystander = browser.open();
    const first = browser.open();
    await browser.settle();
    const copy = browser.duplicate(first);
    void first.edit();
    first.reload(true);
    void bystander.edit();
    await browser.settle();
    await copy.sessions.whenKnown;
    await copy.edit();
    await browser.settle();
    browser.check();
  });

  it('keeps the work of a tab whose copy takes its ID while it crashes', async () => {
    const browser = new Browser();
    const bystander = browser.open();
    await bystander.edit();
    const first = browser.open();
    await browser.settle();
    // In one go: the copy asks for the lock when the crash has just freed it
    const copy = browser.duplicate(first);
    void first.edit();
    const again = first.reload(true);
    await again.sessions.whenKnown;
    await copy.edit();
    await browser.settle();
    again.leave();
    expect(browser.autosaved).toBe('v3');
    expect(browser.asides).toContain('v2');
  });

  it('keeps an edit made right before the tab closes', async () => {
    const browser = new Browser();
    const first = browser.open();
    await first.edit();
    const second = browser.open();
    await browser.settle();
    void second.edit();
    second.leave();
    await browser.settle();
    browser.check();
  });

  it('gives the place in `Projects` of the oldest to a sixth tab', async () => {
    const browser = new Browser();
    for (let i = 0; i < 7; i++) {
      const page = browser.open();
      await page.edit();
      await browser.settle();
    }
    expect([browser.autosaved, browser.asides]).toEqual(['v7', ['v2', 'v3', 'v4', 'v5', 'v6']]);
  });

  it('puts its own work aside when an older version stores over it', async () => {
    const browser = new Browser();
    const page = browser.open();
    await page.edit();
    const text = browser.local.get(WORKSPACE_STORAGE_KEY)!;
    const old = { version: 1, savedAtIso: new Date().toISOString(), ...content('old') };
    browser.local.set(WORKSPACE_STORAGE_KEY, JSON.stringify(old));
    await page.sessions.handleStorage({ key: WORKSPACE_STORAGE_KEY, oldValue: text });
    expect(browser.asides).toEqual(['v1']);
    await page.edit();
    await browser.settle();
    expect([browser.autosaved, browser.asides]).toEqual(['v2', ['old']]);
  });

  it('forgets only its own work', async () => {
    const browser = new Browser();
    const first = browser.open();
    await first.edit();
    const second = browser.open();
    await browser.settle();
    second.sessions.clear();
    expect(browser.autosaved).toBe('v1');
    first.sessions.clear();
    expect(browser.autosaved).toBeUndefined();
  });
});

describe('a browser that is killed', () => {
  /** A, then B beside it, then A again: the autosave holds A, `Projects` the work of B and older work of A. */
  const twice = async (): Promise<Browser> => {
    const browser = new Browser();
    const first = browser.open();
    await first.edit();
    const second = browser.open();
    await second.edit();
    await browser.settle();
    await first.edit();
    await browser.settle();
    return browser;
  };

  it.each([0, 1, 2, 3, Infinity])('keeps the entries when %s writings are lost', async (count) => {
    const browser = await twice();
    browser.crash(count);
    browser.checkEntries();
    const page = browser.open();
    await page.edit();
    await browser.settle();
    browser.checkEntries();
  });

  it('keeps the newer entry when the autosave comes back older', async () => {
    const browser = new Browser();
    const first = browser.open();
    await first.edit();
    vi.setSystemTime(Date.now() + 600_000);
    await first.edit();
    const second = browser.open();
    await second.edit();
    await browser.settle();
    // The autosave is `v1` again, `Projects` holds `v2`
    browser.crash();
    browser.local.set(
      WORKSPACE_STORAGE_KEY,
      browser.local.get(WORKSPACE_STORAGE_KEY)!.replace('"v2"', '"v1"'),
    );
    const third = browser.open();
    await third.edit();
    const fourth = browser.open();
    await fourth.edit();
    await browser.settle();
    browser.checkEntries();
  });

  it('keeps the hidden entry when a computer slept between an edit and its storing', async () => {
    const browser = new Browser();
    const first = browser.open();
    await first.edit();
    const second = browser.open();
    await second.edit();
    await browser.settle();
    // Waits until the work of B is put aside
    void first.edit();
    vi.setSystemTime(Date.now() + 600_000);
    await browser.settle();
    first.reload();
    await browser.settle();
    // The edit is old, its storing is not
    browser.crash(1);
    browser.checkEntries();
  });

  it('keeps an entry out of sight for as long as the autosave holds newer work of its tab', async () => {
    const browser = await twice();
    vi.setSystemTime(Date.now() + 600_000);
    browser.crash(0);
    browser.open();
    await browser.settle();
    expect([browser.projects.size, browser.asides]).toEqual([2, ['v2']]);
  });
});

describe('only work is put aside', () => {
  const beside = async (first: WorkspaceContent, saved?: WorkspaceContent): Promise<string[]> => {
    const browser = new Browser();
    if (saved) {
      const { scene, colormap } = saved;
      browser.put({ id: scene.id, name: 'Gig', updatedAtIso: '2026-12-01', scene, colormap });
    }
    const page = browser.open();
    await page.sessions.save(first);
    const second = browser.open();
    await browser.settle();
    await second.edit();
    await browser.settle();
    return [...browser.projects.values()].filter((r) => r.otherTab).map((r) => r.scene.name);
  };
  const gig = (): WorkspaceContent => {
    const base = content('Gig');
    return { ...base, scene: { ...base.scene, id: 'proj-gig' } };
  };

  it('takes colours, layout and the band for none', async () => {
    const base = untouched();
    const looked: WorkspaceContent = {
      ...base,
      scene: { ...base.scene, bandSelection: { kind: 'single', frequencyHz: 1000 } },
      colormap: { ...base.colormap, isolineStepDb: 6 as const },
      layoutMode: 'plan',
    };
    expect(await beside(looked)).toEqual([]);
  });

  it('takes a saved project that nobody has changed for none', async () => {
    const loaded = gig();
    const looked = {
      ...loaded,
      colormap: { ...loaded.colormap, isolineStepDb: 6 as const },
    };
    expect(await beside(looked, loaded)).toEqual([]);
  });

  it('keeps a saved project that was changed, and a scene saved under another id', async () => {
    const changed = gig();
    const other = { ...changed, scene: { ...changed.scene, name: 'Gig, changed' } };
    expect(await beside(other, changed)).toEqual(['Gig, changed']);
    expect(await beside(content('Hall'), gig())).toEqual(['Hall']);
  });

  it('takes the hidden entry first when a sixth one comes', async () => {
    const browser = new Browser();
    for (let i = 0; i < 6; i++) {
      await browser.open().edit();
      await browser.settle();
    }
    // `v1` to `v5` are in `Projects`, the autosave holds `v6`. The tab of `v2` stores: its entry is hidden
    await browser.pages[1].edit();
    await browser.settle();
    expect(browser.asides).toEqual(['v1', 'v3', 'v4', 'v5', 'v6']);
  });
});

describe('a storage that fails', () => {
  it('leaves the work of the other tab when there is no room for a copy, and says so', async () => {
    const browser = new Browser();
    const first = browser.open();
    await first.edit();
    const second = browser.open();
    browser.isDatabaseFull = true;
    expect(await second.edit()).toBe(false);
    expect(browser.autosaved).toBe('v1');
    // Its own work is still there after a reload
    const again = second.reload();
    browser.isDatabaseFull = false;
    expect(await again.edit()).toBe(true);
    await browser.settle();
    browser.check();
  });

  it('answers false for a full autosave until it works again', async () => {
    const browser = new Browser();
    const page = browser.open();
    browser.isLocalFull = true;
    expect(await page.edit()).toBe(false);
    browser.isLocalFull = false;
    expect(await page.edit()).toBe(true);
  });

  it('counts an IndexedDB that never answers as failed, and leaves the other work', async () => {
    vi.useFakeTimers();
    const local = new Map<string, string>();
    const session = new Map<string, string>();
    const asStorage = (map: Map<string, string>): StorageLike => ({
      getItem: (key) => map.get(key) ?? null,
      setItem: (key, value) => void map.set(key, value),
      removeItem: (key) => void map.delete(key),
    });
    const sessions = new TabSessions({
      projects: {
        saveProject: () => forever,
        listProjects: () => forever,
        deleteProject: () => forever,
      },
      local: asStorage(local),
      session: asStorage(session),
      locks: null,
    });
    const other = { version: 1, savedAtIso: '2026-12-26T12:00:00Z', tabId: 'b', ...content('b') };
    local.set(WORKSPACE_STORAGE_KEY, JSON.stringify(other));
    let answer: boolean | undefined;
    void sessions.save(content('a')).then((isKept) => (answer = isKept));
    await vi.advanceTimersByTimeAsync(3000);
    expect(answer).toBe(false);
    expect(local.get(WORKSPACE_STORAGE_KEY)).toBe(JSON.stringify(other));
    expect(parseWorkspaceSession(session.get(WORKSPACE_STORAGE_KEY)!)?.scene.name).toBe('a');
  });

  it('works without any storage, and never says that something is kept', async () => {
    const saveProject = vi.fn(() => Promise.resolve(false));
    const sessions = new TabSessions({
      projects: {
        saveProject,
        listProjects: () => Promise.resolve([]),
        deleteProject: () => Promise.resolve(),
      },
      local: null,
      session: null,
      locks: null,
    });
    expect(sessions.start).toBeNull();
    expect(await sessions.save(content('a'))).toBe(false);
    expect(await sessions.isBesideAnother).toBe(false);
  });

  it('goes on when the browser never answers about locks', async () => {
    vi.useFakeTimers();
    const local = new Map<string, string>();
    const sessions = new TabSessions({
      projects: {
        saveProject: () => Promise.resolve(true),
        listProjects: () => Promise.resolve([]),
        deleteProject: () => Promise.resolve(),
      },
      local: {
        getItem: (key) => local.get(key) ?? null,
        setItem: (key, value) => void local.set(key, value),
        removeItem: (key) => void local.delete(key),
      },
      session: null,
      locks: { request: () => forever, query: () => forever } as unknown as TabLocks,
    });
    const saved = sessions.save(content('a'));
    await vi.advanceTimersByTimeAsync(3000);
    expect(await saved).toBe(true);
    expect(local.size).toBe(1);
  });
});

describe('every order', () => {
  const step = fc.record({
    what: fc.constantFrom(
      'edit',
      'edit',
      'edit',
      'open',
      'duplicate',
      'reload',
      'crash',
      'close',
      'reopen',
    ),
    who: fc.nat(2),
    waits: fc.boolean(),
  });

  it.each([
    ['with locks', true],
    ['without locks', false],
  ])('loses the latest state of no tab, %s', async (_name, hasLocks) => {
    vi.useFakeTimers();
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 3, maxLength: 14 }), async (steps) => {
        const browser = new Browser(hasLocks, true);
        browser.open();
        let tabs = 1;
        const closed: Map<string, string>[] = [];
        for (const { what, who, waits } of steps) {
          const page = browser.pages[who % browser.pages.length];
          if (what === 'edit' && page) void page.edit();
          // More than five would push the oldest out of `Projects`
          if ((what === 'open' || (what === 'duplicate' && !page)) && tabs < 5) {
            tabs++;
            browser.open();
          }
          // Without locks, only two twins are told apart: see the test above
          if (what === 'duplicate' && page && tabs < 5 && hasLocks) {
            tabs++;
            // Nobody duplicates a tab in the same millisecond that it opens
            await browser.settle();
            browser.duplicate(page);
          }
          if (what === 'reload') page?.reload();
          if (what === 'crash') page?.reload(true);
          if (what === 'close' && page) {
            // The user has seen it for a moment, though not since the last edit
            if (!page.isSettled) await browser.settle();
            page.leave();
            closed.push(page.memory);
          }
          // Like Ctrl/Cmd + Shift + T; it can need another ID than before
          const memory = what === 'reopen' && tabs < 5 ? closed.pop() : undefined;
          if (memory) {
            tabs++;
            browser.open(memory);
          }
          if (waits) await browser.settle();
        }
        await browser.settle();
        browser.check();
      }),
      { numRuns: Number(process.env.WSS_RANDOM_RUNS ?? 300) },
    );
  });
});

describe('every order with a browser that is killed', () => {
  const step = fc.record({
    what: fc.constantFrom('edit', 'edit', 'edit', 'open', 'close', 'reload', 'later', 'kill'),
    who: fc.nat(2),
    lost: fc.nat(4),
    waits: fc.boolean(),
  });

  it('loses no work that once stood in an entry', async () => {
    vi.useFakeTimers();
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 4, maxLength: 16 }), async (steps) => {
        const browser = new Browser(true, true);
        browser.open();
        for (const { what, who, lost, waits } of steps) {
          const page = browser.pages[who % browser.pages.length];
          if (what === 'edit' && page) void page.edit();
          if (what === 'open' && browser.pages.length < 3) browser.open();
          if (what === 'reload') page?.reload();
          if (what === 'close') page?.leave();
          if (what === 'later') vi.setSystemTime(Date.now() + 600_000);
          if (what === 'kill') {
            browser.crash(lost === 4 ? Infinity : lost);
            browser.open();
          }
          if (waits) await browser.settle();
          browser.checkEntries();
        }
        await browser.settle();
        browser.checkEntries();
      }),
      { numRuns: Number(process.env.WSS_RANDOM_RUNS ?? 1000) },
    );
  });
});
