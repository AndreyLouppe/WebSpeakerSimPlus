// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Keeps the work of each tab. Every tab stores its session twice, under one name: in `sessionStorage`, where its
 * reload finds it, and in `localStorage`, the autosave that all tabs share and a new tab starts with. Before a
 * tab stores over the work of another one there, that work goes to `Projects`.
 *
 * `localStorage` reaches the disk late, so an entry is not deleted when its tab stores again: it is hidden while
 * the autosave holds newer work of that tab, and goes at a later start that reads that work back.
 *
 * A tab is known by its `tabId`, which it proves with a Web Lock as long as it is open: a duplicated tab finds
 * the lock taken and becomes a tab of its own. Nothing here needs an event at the end of a tab.
 */

import type { StorageLike } from 'stagebus/state';
import { createId } from 'stagebus/utils';
import { DEMO_VENUE_PRESETS } from '../library/demo-presets.js';
import type { ProjectScene } from './project-types.js';
import type { SavedProjectRecord } from './session-storage.js';
import {
  WORKSPACE_STORAGE_KEY,
  parseWorkspaceSession,
  type WorkspaceContent,
  type WorkspaceSessionSnapshot,
} from './workspace-session.js';

const LOCK_PREFIX = 'wss-tab-';
/** Held by the tab that reads an entry, and writes or deletes it. */
const ENTRIES_LOCK = 'wss-other-tab-entries';
const ENTRY_PREFIX = 'other-tab-';
/** Stands for all tabs that run an older version, which does not write a `tabId`. */
const OLDER_VERSION_TAB_ID = 'older-version';
const MAX_ENTRIES = 5;
/** A page that reloads may find the lock of its former self for a moment. */
const RELOAD_WAIT_MS = 1000;
/** A browser that does not answer about locks or projects may not keep the work from being stored. */
const ANSWER_MS = 3000;
/** What the autosave has held this long is taken to be on the disk. */
const ON_DISK_AFTER_MS = 5 * 60_000;
/** Other tabs can store while their work is put aside; they do so once in a while, not all the time. */
const MAX_TRIES = 8;

/** Shown in a new tab while another one is open. */
export const ALSO_OPEN_IN_ANOTHER_TAB = 'Also open in another tab. Each tab keeps its own work.';

/** What is needed of `navigator.locks`. */
export type TabLocks = Pick<LockManager, 'request' | 'query'>;

/** Where the work of other tabs goes. */
export interface TabProjects {
  /** True once the record has been read back. The writing starts before the call returns. */
  saveProject(record: SavedProjectRecord): Promise<boolean>;
  listProjects(): Promise<SavedProjectRecord[]>;
  deleteProject(projectId: string): Promise<void>;
}

/** Settings of `TabSessions`; null where the browser has none. */
export interface TabSessionsOptions {
  readonly projects: TabProjects;
  readonly local: StorageLike | null;
  readonly session: StorageLike | null;
  readonly locks: TabLocks | null;
}

/** Text and time of a stored session. */
interface StoredWork {
  readonly text: string;
  readonly savedAtIso: string;
}

/** The work of this tab, as it was last handed over. */
interface OwnWork extends StoredWork {
  readonly content: WorkspaceContent;
}

type LockOutcome = 'held' | 'taken' | 'unknown';

/** ID of the entry in the `projects` store with the work of a tab. */
export function otherTabEntryId(tabId: string): string {
  return ENTRY_PREFIX + tabId;
}

/** `26 Dec, 14:05`, in the time of the computer. */
function formatTime(date: Date): string {
  const day = date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return `${day}, ${time}`;
}

/** The work of another tab, as an entry of `Projects`. */
export function toOtherTabRecord(work: WorkspaceSessionSnapshot): SavedProjectRecord {
  const { tabId = OLDER_VERSION_TAB_ID, savedAtIso, scene, colormap, finerBroadband } = work;
  const date = Number.isNaN(Date.parse(savedAtIso)) ? new Date() : new Date(savedAtIso);
  return {
    id: otherTabEntryId(tabId),
    name: `Unsaved work of another tab: ${scene.name}, ${formatTime(date)}`,
    updatedAtIso: date.toISOString(),
    otherTab: true,
    ...(finerBroadband && { finerBroadband }),
    scene,
    colormap,
  };
}

/** The scene as text, without the choice of the band: that alone is no work. */
function describeWork(scene: ProjectScene): string {
  return JSON.stringify({ ...scene, bandSelection: undefined });
}

/**
 * False when nothing would be lost with it: the scene of a preset as delivered, or of the saved project of the
 * same `id`. Colours, isolines and layout stand beside the scene.
 */
function isWork(
  { scene }: WorkspaceSessionSnapshot,
  saved: readonly SavedProjectRecord[] = [],
): boolean {
  const text = describeWork(scene);
  const preset = DEMO_VENUE_PRESETS.find(({ id }) => id === scene.id);
  if (preset && describeWork(preset.createScene()) === text) return false;
  return !saved.some(
    (record) => !record.otherTab && record.id === scene.id && describeWork(record.scene) === text,
  );
}

/** The autosave has newer work of the tab of this entry: nothing to show. */
function isSuperseded(
  { id, updatedAtIso }: SavedProjectRecord,
  autosaved: WorkspaceSessionSnapshot | null,
): boolean {
  return (
    autosaved?.tabId !== undefined &&
    id === otherTabEntryId(autosaved.tabId) &&
    autosaved.savedAtIso >= updatedAtIso
  );
}

/** `fallback` when the browser rejects, or does not answer in time: IndexedDB can hang. */
async function awaitAnswer<T, F>(asked: Promise<T>, fallback: F): Promise<T | F> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<F>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ANSWER_MS);
  });
  try {
    return await Promise.race([asked.catch(() => fallback), limit]);
  } finally {
    clearTimeout(timer);
  }
}

function readText(storage: StorageLike | null): string | null {
  try {
    return storage?.getItem(WORKSPACE_STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

/** True once `text` stands there. */
function writeText(storage: StorageLike | null, text: string): boolean {
  try {
    storage?.setItem(WORKSPACE_STORAGE_KEY, text);
  } catch {
    return false;
  }
  return readText(storage) === text;
}

function removeText(storage: StorageLike | null): void {
  try {
    storage?.removeItem(WORKSPACE_STORAGE_KEY);
  } catch {
    // No storage, nothing in it
  }
}

/** The session of this tab among those of the others. */
export class TabSessions {
  /** Ends once this tab has its ID. */
  public readonly whenKnown: Promise<void>;
  /** True for a tab that has just been opened, or duplicated, while another one is open. */
  public readonly isBesideAnother: Promise<boolean>;
  /** What the tab starts with: its own work after a reload, otherwise the last work of any tab. */
  public readonly start: WorkspaceSessionSnapshot | null;

  private readonly projects: TabProjects;
  private readonly local: StorageLike | null;
  private readonly session: StorageLike | null;
  private readonly locks: TabLocks | null;
  /** Provisional until `isKnown`. */
  private tabId: string;
  /** For this tab when the other ID is taken, and for what it stores before that is known. */
  private spareId = createId('tab');
  private isKnown = false;
  private readonly releases = new Map<string, () => void>();
  /** Text and time of what this tab last stored in the autosave, or took over from there. */
  private last: StoredWork | null = null;
  private work: OwnWork | null = null;
  private running: Promise<boolean> | null = null;
  /** The projects as last read, for `secure`, which cannot wait. */
  private saved: readonly SavedProjectRecord[] = [];

  /** `startsAnew`: something else than the stored work opens, as with `?preset=` in the address. */
  constructor({ projects, local, session, locks }: TabSessionsOptions, startsAnew = false) {
    this.projects = projects;
    this.local = local;
    this.session = session;
    this.locks = locks;

    const ownText = readText(session);
    const own = parseWorkspaceSession(ownText);
    const text = own ? ownText : readText(local);
    this.start = own ?? parseWorkspaceSession(text);
    const isLeftBehind = startsAnew && this.start !== null && isWork(this.start);
    if (this.start && text && !isLeftBehind) {
      this.last = { text, savedAtIso: this.start.savedAtIso };
    }
    const candidate = isLeftBehind ? undefined : this.start?.tabId;
    this.tabId = candidate ?? this.spareId;
    // At once: another tab may store before the ID is known
    if (this.start && !own && !startsAnew) {
      this.writeSession(JSON.stringify({ ...this.start, tabId: this.spareId }));
    }
    const identity = this.identify(candidate, own !== null, !startsAnew);
    this.whenKnown = identity.then(() => undefined);
    this.isBesideAnother = identity.then((isNew) => isNew && this.isAnotherOpen());
    const autosaved = readText(local);
    void this.whenKnown.then(() => this.dropReadBack(autosaved));
  }

  /** ID of this tab. Can change until `whenKnown`, and when a twin shows up in a browser without locks. */
  public get id(): string {
    return this.tabId;
  }

  /** Those of `projects` to show: not the entry of this tab, and none with newer work in the autosave. */
  public listed(projects: readonly SavedProjectRecord[]): SavedProjectRecord[] {
    const autosaved = parseWorkspaceSession(readText(this.local));
    const own = otherTabEntryId(this.tabId);
    return projects.filter(
      (record) => !record.otherTab || (record.id !== own && !isSuperseded(record, autosaved)),
    );
  }

  /** What a tab shows that found nothing to start with: its reload may not bring the work of another one. */
  public begin(content: WorkspaceContent): void {
    this.setWork(content, new Date().toISOString());
  }

  /**
   * Stores the work of this tab. False when the autosave could not keep it, or would have had to destroy
   * the work of another tab. At once, unless there is such work.
   */
  public save(content: WorkspaceContent): Promise<boolean> {
    this.setWork(content, new Date().toISOString());
    // The one that runs stores the latest work
    if (this.running) return this.running;
    if (this.isKnown) {
      const isKept = this.storeUnlessTaken(null);
      if (isKept !== null) return Promise.resolve(isKept);
    }
    this.running = this.storeAfterOthers();
    return this.running;
  }

  /**
   * Call it when the page may be gone in a moment. Work that waits for another tab to be put aside goes to
   * `Projects` itself: one writing, which the browser ends without the page.
   */
  public secure(): void {
    if (this.running && this.work) this.keepOwnWork();
  }

  /** Forgets the work of this tab, and only that. */
  public clear(): void {
    removeText(this.session);
    if (this.last && readText(this.local) === this.last.text) removeText(this.local);
    this.last = null;
  }

  /**
   * For the `storage` event: an older version stores over the work of this tab without a copy, and so does a
   * twin in a browser without locks, which takes it for its own.
   */
  public async handleStorage(event: Pick<StorageEvent, 'key' | 'oldValue'>): Promise<void> {
    if (event.key !== WORKSPACE_STORAGE_KEY || !this.last) return;
    const { text } = this.last;
    if (event.oldValue !== text) return;
    const own = parseWorkspaceSession(text);
    if (!own) return;
    if (parseWorkspaceSession(readText(this.local))?.tabId === this.tabId) {
      this.takeNewId();
      void this.hold(LOCK_PREFIX + this.tabId, 0);
      if (this.work) this.setWork(this.work.content, this.work.savedAtIso);
      else this.writeSession(JSON.stringify({ ...own, tabId: this.tabId }));
    }
    await this.makeSure({ text, savedAtIso: own.savedAtIso });
  }

  /** The last work of this tab stands in the autosave, or in `Projects`: puts it there if it does not. */
  private async makeSure({ text, savedAtIso }: StoredWork): Promise<void> {
    const own = parseWorkspaceSession(text);
    if (!own || !isWork(own, (await this.readSaved()) ?? [])) return;
    const found = readText(this.local);
    if (found === text) return;
    if (found === null || this.isOwn(found)) {
      if (writeText(this.local, text)) this.last = { text, savedAtIso };
      return;
    }
    const record = toOtherTabRecord({ ...own, tabId: this.tabId });
    const known = this.saved.find(({ id }) => id === record.id);
    if (known && known.updatedAtIso >= record.updatedAtIso) return;
    // Stored again in the meantime: nothing is missing
    if (this.last && this.last.text !== text) return;
    await this.putAside(record);
  }

  /** True when this is a new tab, not the one that was there before a reload. */
  private async identify(
    candidate: string | undefined,
    isReload: boolean,
    keepsStart: boolean,
  ): Promise<boolean> {
    let isNew = !isReload;
    if (candidate !== undefined) {
      const outcome = await this.hold(LOCK_PREFIX + candidate, isReload ? RELOAD_WAIT_MS : 0);
      // Whoever cannot prove that the other tab is closed is another one. So is whoever brings back older work
      // than `Projects` holds under the ID, as a browser that was killed does.
      const isOther =
        outcome === 'taken' ||
        (!isReload && outcome === 'unknown') ||
        (await this.hasLaterWork(candidate));
      if (isOther) this.takeNewId();
    }
    if (this.tabId !== candidate) {
      isNew = true;
      await this.hold(LOCK_PREFIX + this.tabId, 0);
    }
    this.isKnown = true;
    const { start } = this;
    // From now on, a reload brings back what is on the screen, whatever other tabs store
    if (this.work) this.setWork(this.work.content, this.work.savedAtIso);
    else if (start && keepsStart && start.tabId !== this.tabId) {
      this.writeSession(JSON.stringify({ ...start, tabId: this.tabId }));
      if (isReload) void this.keepStart(start);
    } else if (this.last && keepsStart) {
      if (!isReload) this.writeSession(this.last.text);
      // A crash can have come between the two storages
      else void this.makeSure(this.last);
    }
    return isNew;
  }

  /**
   * Somebody else went on under this ID: a new tab that took it over while this one was closed, or the original
   * of this copy, which crashed. Its work must not pass for an older state of this tab.
   */
  private async hasLaterWork(tabId: string): Promise<boolean> {
    const since = this.start?.savedAtIso ?? '';
    const stored = parseWorkspaceSession(readText(this.local));
    if (stored?.tabId === tabId && stored.savedAtIso > since) return true;
    const entries = (await this.readSaved()) ?? [];
    const id = otherTabEntryId(tabId);
    return entries.some((entry) => entry.id === id && entry.updatedAtIso > since);
  }

  /**
   * For a tab that comes back under a new ID: when it is the original, whose ID a copy took in a crash, its work
   * may stand nowhere else.
   */
  private async keepStart(start: WorkspaceSessionSnapshot): Promise<void> {
    const entries = (await this.readSaved()) ?? [];
    if (!start.tabId || !isWork(start, entries)) return;
    const stored = parseWorkspaceSession(readText(this.local));
    if (stored?.tabId === start.tabId && stored.savedAtIso === start.savedAtIso) return;
    const id = otherTabEntryId(start.tabId);
    if (entries.some((entry) => entry.id === id && entry.updatedAtIso === start.savedAtIso)) return;
    // Edited in the meantime: `save` has it
    if (this.work) return;
    await this.putAside(toOtherTabRecord({ ...start, tabId: this.tabId }));
  }

  /** The new one owns nothing yet: what the autosave holds belongs to the tab with the old ID. */
  private takeNewId(): void {
    this.release(LOCK_PREFIX + this.tabId);
    this.tabId = this.spareId;
    this.spareId = createId('tab');
    this.last = null;
  }

  private release(name: string): void {
    this.releases.get(name)?.();
    this.releases.delete(name);
  }

  private hold(name: string, waitMs: number): Promise<LockOutcome> {
    const { locks } = this;
    if (!locks) return Promise.resolve('unknown');
    return new Promise((resolve) => {
      let isOver = false;
      const waiting = new AbortController();
      const timers = [
        setTimeout(() => end('unknown'), waitMs + ANSWER_MS),
        ...(waitMs ? [setTimeout(() => waiting.abort(), waitMs)] : []),
      ];
      const end = (outcome: LockOutcome): void => {
        isOver = true;
        for (const timer of timers) clearTimeout(timer);
        resolve(outcome);
      };
      const options = waitMs ? { signal: waiting.signal } : { ifAvailable: true };
      const handle = (lock: Lock | null): Promise<void> | undefined => {
        if (isOver) return undefined;
        end(lock ? 'held' : 'taken');
        return lock ? new Promise((release) => this.releases.set(name, release)) : undefined;
      };
      const fail = (): void => {
        if (!isOver) end(waiting.signal.aborted ? 'taken' : 'unknown');
      };
      try {
        locks.request(name, options, handle).catch(fail);
      } catch {
        fail();
      }
    });
  }

  private async isAnotherOpen(): Promise<boolean> {
    try {
      const { held = [] } = (await this.locks?.query()) ?? {};
      return held.some(
        ({ name = '' }) => name.startsWith(LOCK_PREFIX) && name !== LOCK_PREFIX + this.tabId,
      );
    } catch {
      return false;
    }
  }

  private setWork(content: WorkspaceContent, savedAtIso: string): void {
    // The ID early: a person who looks into the storage finds it
    const snapshot: WorkspaceSessionSnapshot = {
      version: 1,
      savedAtIso,
      tabId: this.isKnown ? this.tabId : this.spareId,
      ...content,
    };
    this.work = { content, savedAtIso, text: JSON.stringify(snapshot) };
    this.writeSession(this.work.text);
  }

  private writeSession(text: string): void {
    try {
      this.session?.setItem(WORKSPACE_STORAGE_KEY, text);
    } catch {
      // Better none than an old one, which would win over the autosave
      removeText(this.session);
    }
  }

  /**
   * Stores in the autosave, if that destroys nothing but `aside`, whose copy is safe. Null when there is work
   * of another tab.
   */
  private storeUnlessTaken(aside: string | null): boolean | null {
    const { work } = this;
    if (!work) return true;
    const found = readText(this.local);
    if (found !== null && found !== aside && !this.isOwn(found)) {
      const other = parseWorkspaceSession(found);
      // Whether it is a saved project takes a reading: see `putOthersAsideAndStore`
      if (other && isWork(other)) {
        if (other.tabId === this.tabId) this.leaveIdToTwin(work);
        return null;
      }
    }
    // `leaveIdToTwin` may have changed it
    const { text, savedAtIso } = this.work ?? work;
    if (!writeText(this.local, text)) return false;
    this.last = { text, savedAtIso };
    return true;
  }

  private isOwn(text: string): boolean {
    if (!this.last) return false;
    if (text === this.last.text) return true;
    const found = parseWorkspaceSession(text);
    // Older than what a reload brought back: this tab was closed before it could store
    return found?.tabId === this.tabId && found.savedAtIso < this.last.savedAtIso;
  }

  /** Two tabs with one ID, in a browser without locks: this one becomes another. */
  private leaveIdToTwin({ content, savedAtIso }: OwnWork): void {
    this.takeNewId();
    void this.hold(LOCK_PREFIX + this.tabId, 0);
    this.setWork(content, savedAtIso);
  }

  private async storeAfterOthers(): Promise<boolean> {
    try {
      if (!this.isKnown) await this.whenKnown;
      return await this.putOthersAsideAndStore();
    } finally {
      this.running = null;
    }
  }

  private async putOthersAsideAndStore(): Promise<boolean> {
    let aside: string | null = null;
    for (let i = 0; i < MAX_TRIES; i++) {
      const isKept = this.storeUnlessTaken(aside);
      if (isKept !== null) return isKept;
      const found = readText(this.local);
      const other = parseWorkspaceSession(found);
      const saved = await this.readSaved();
      if (!saved) return false;
      if (other && isWork(other, saved) && !(await this.putAside(toOtherTabRecord(other)))) {
        return false;
      }
      aside = found;
    }
    return false;
  }

  /** The projects, or null when they cannot be read. */
  private async readSaved(): Promise<readonly SavedProjectRecord[] | null> {
    const saved = await awaitAnswer(this.projects.listProjects(), null);
    this.saved = saved ?? this.saved;
    return saved;
  }

  /** True once the work of the record, or newer work of the same tab, is in `Projects`. */
  private async putAside(record: SavedProjectRecord): Promise<boolean> {
    // Without the lock too: better a double writing than none
    await this.hold(ENTRIES_LOCK, ANSWER_MS);
    try {
      return await this.writeEntry(record);
    } finally {
      this.release(ENTRIES_LOCK);
    }
  }

  private async writeEntry(record: SavedProjectRecord): Promise<boolean> {
    const entries = await awaitAnswer(this.projects.listProjects(), null);
    if (!entries) return false;
    // After a browser was killed, the autosave can be older than the entry
    const isOlder = entries.some(
      ({ id, updatedAtIso }) => id === record.id && updatedAtIso > record.updatedAtIso,
    );
    if (isOlder) return true;
    if (!(await awaitAnswer(this.projects.saveProject(record), false))) return false;
    await this.limitEntries(record.id);
    return true;
  }

  /** Makes room: hidden entries go first, then the oldest. */
  private async limitEntries(keptId: string): Promise<void> {
    const projects = await awaitAnswer(this.projects.listProjects(), []);
    const autosaved = parseWorkspaceSession(readText(this.local));
    const own = otherTabEntryId(this.tabId);
    const since = this.work?.savedAtIso ?? '';
    // That of this tab is about to be hidden
    const isHidden = (entry: SavedProjectRecord): boolean =>
      isSuperseded(entry, autosaved) || (entry.id === own && entry.updatedAtIso < since);
    const entries = projects
      .filter(({ id, otherTab }) => otherTab && id !== keptId)
      .sort(
        (a, b) =>
          Number(isHidden(a)) - Number(isHidden(b)) || b.updatedAtIso.localeCompare(a.updatedAtIso),
      );
    for (const { id } of entries.slice(MAX_ENTRIES - 1)) void this.projects.deleteProject(id);
  }

  /** For `secure`: the writing has to start at once. */
  private keepOwnWork(): void {
    const own = parseWorkspaceSession(this.work?.text ?? null);
    if (!own || !isWork(own, this.saved)) return;
    const record = toOtherTabRecord(own);
    void awaitAnswer(this.projects.saveProject(record), false).then((isKept) => {
      if (isKept) void this.limitEntries(record.id);
    });
  }

  /** Removes the entry that is older than what a start has read back from the autosave. */
  private async dropReadBack(text: string | null): Promise<void> {
    const read = parseWorkspaceSession(text);
    if (!read?.tabId || !(Date.now() - Date.parse(read.savedAtIso) >= ON_DISK_AFTER_MS)) return;
    const id = otherTabEntryId(read.tabId);
    // Without locks, another tab could write the entry between the reading and the deleting: it stays
    if ((await this.hold(ENTRIES_LOCK, ANSWER_MS)) !== 'held') return;
    try {
      const entries = (await this.readSaved()) ?? [];
      if (entries.some((entry) => entry.id === id && entry.updatedAtIso < read.savedAtIso)) {
        await awaitAnswer(this.projects.deleteProject(id), undefined);
      }
    } finally {
      this.release(ENTRIES_LOCK);
    }
  }
}
