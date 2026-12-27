// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it, vi } from 'vitest';
import { readLineArrays } from '../model/line-arrays.js';
import { ProjectStore } from '../model/project-store.js';
import type { LineArrayInstance, ProjectScene } from '../model/project-types.js';
import { AutoSplayRunner } from '../physics/auto-splay-runner.js';
import { AutoSplaySession, type SplayPhase } from './auto-splay-session.js';

vi.setConfig({ testTimeout: 30_000 });

const EMPTY = 'Calculate';

/** The club with one line array of four boxes, its panel open. */
function setUp() {
  const store = new ProjectStore();
  store.addLineArray();
  const { id, boxes } = readLineArrays(store.scene)[0];
  store.updateLineArray(id, {
    position: { x: 0, y: 0, z: 6 },
    boxes: boxes.slice(0, 4).map((box, i) => ({ ...box, splayDeg: i === 0 ? 0 : 1 })),
  });
  const shown: SplayPhase[] = [];
  const session: AutoSplaySession = new AutoSplaySession(
    store,
    () => shown.push(session.phase),
    new AutoSplayRunner(false),
  );
  store.subscribe(() => session.check());
  session.open(id);
  const read = (): LineArrayInstance => readLineArrays(store.scene)[0];
  const noteOf = (): string =>
    session.phase.kind === 'ready' ? session.phase.note || EMPTY : session.phase.kind;
  return { store, session, id, read, noteOf, shown };
}

/** As an import under the same id does. */
function replaceSpeaker(store: ProjectStore, id: string): void {
  const speaker = store.getSpeakerMap().get(id);
  if (speaker) store.upsertCustomSpeaker({ ...speaker, maxContinuousSpl1mDb: 120 });
}

const anglesOf = ({ tiltDeg, boxes }: LineArrayInstance): number[] => [
  tiltDeg,
  ...boxes.slice(1).map(({ splayDeg }) => splayDeg),
];

describe('auto splay in the inspector', () => {
  it('changes nothing before Apply, then tilt and angles in one undo step', async () => {
    const { store, session, id, read, noteOf, shown } = setUp();
    const before = store.scene;
    await session.calculate();
    expect(store.scene).toBe(before);
    const { phase } = session;
    if (phase.kind !== 'done') throw new Error(noteOf());
    const percents = shown.flatMap((p) => (p.kind === 'running' ? [p.percent] : []));
    expect(percents).toEqual([...new Set(percents)].sort((a, b) => a - b));

    // What does not concern the figures may change meanwhile, and stays
    store.updateLineArray(id, {
      name: 'Left',
      muted: true,
      trimDelayMs: 3,
      mirrorLeftRight: false,
    });
    expect(session.phase).toBe(phase);
    const muted = store.scene;
    session.apply();
    expect(anglesOf(read())).toEqual(anglesOf(phase.proposal.array));
    expect(anglesOf(read())).not.toEqual([0, 1, 1, 1]);
    expect(read()).toMatchObject({ name: 'Left', muted: true, trimDelayMs: 3 });
    expect(noteOf()).toMatch(/^Applied.*100 to 500 Hz, each in 1\/3 octave/);
    store.undo();
    expect(store.scene).toEqual(muted);
    expect(noteOf(), 'nothing is applied any more').toBe(EMPTY);
  });

  it('drops a result, with a word, when what it is based on changes', async () => {
    const { store, session, id, read, noteOf } = setUp();
    const [zone] = store.scene.surfaces.filter(({ role }) => role === 'audience');
    const cases: readonly (readonly [string, () => void])[] = [
      ['The array', () => store.updateLineArray(id, { position: { ...read().position, z: 7 } })],
      ['The array', () => store.updateLineArray(id, { azimuthDeg: 4 })],
      ['The array', () => store.updateLineArray(id, { boxes: read().boxes.slice(0, 3) })],
      ['An audience zone', () => store.updateSurface(zone.id, { zEnd: 1 })],
      ['An audience zone', () => store.updateSurface(zone.id, { enabled: false })],
      ['An audience zone', () => store.updateSurface(zone.id, { enabled: true, xEnd: 15 })],
      ['The DSP group', () => store.updateDspGroup(read().dspGroupId, { dsp: { gainDb: 2 } })],
      ['The global filter', () => store.updateGlobalFilter({ gainDb: -4 })],
      ['The global filter', () => store.updateGlobalFilter({ bypassed: true })],
      ['The DSP group', () => store.setGroupBypassed(read().dspGroupId, true)],
      ['The air or the drive level', () => store.setAtmosphere({ temperatureCelsius: 35 })],
      ['The air or the drive level', () => store.setDriveOffsetDb(-3)],
      ['A loudspeaker', () => replaceSpeaker(store, read().boxes[0].speakerId)],
    ];
    for (const [name, change] of cases) {
      if (!store.scene.surfaces.some(({ id: s, enabled }) => s === zone.id && enabled)) {
        change();
        continue;
      }
      await session.calculate();
      expect(session.phase.kind, name).toBe('done');
      change();
      expect(noteOf()).toBe(`${name} changed: calculate again.`);
      const now = read();
      session.apply();
      expect(read()).toBe(now);
    }
  });

  it('keeps a result while another object is looked at, and through a rename or a stage', async () => {
    const { store, session, noteOf } = setUp();
    await session.calculate();
    const stage = store.scene.surfaces.find(({ role }) => role === 'stage');
    store.setSelection(null);
    store.updateSurface(stage?.id ?? '', { zStart: 0.4 });
    const [zone] = store.scene.surfaces.filter(({ role }) => role === 'audience');
    store.updateSurface(zone.id, { name: 'Rows' });
    store.updateScene((scene: ProjectScene) => ({
      ...scene,
      bandSelection: { kind: 'single', frequencyHz: 4000 },
    }));
    expect(noteOf()).toBe('done');
  });

  it('stops a run on Stop, on a change, on another selection, on another choice and on closing', async () => {
    const { store, session, id, read, noteOf } = setUp();
    const run = async (act: () => void): Promise<string> => {
      store.setSelection({ kind: 'line-array', id });
      const end = session.calculate();
      expect(session.phase.kind).toBe('running');
      act();
      const after = session.phase;
      await end;
      // A run that was stopped says nothing more
      expect(session.phase).toBe(after);
      return noteOf();
    };
    expect(await run(() => session.stop())).toBe('Stopped. Nothing is changed.');
    expect(await run(() => store.updateLineArray(id, { tiltDeg: -3 }))).toMatch(
      /^The array changed/,
    );
    expect(await run(() => store.setSelection(null))).toMatch(/^Stopped: something else/);
    expect(await run(() => session.choose({ keepTilt: true }))).toBe(EMPTY);
    expect(await run(() => session.close())).toBe(EMPTY);
    expect(session.isOpenFor(id)).toBe(false);
    session.open(id);
    expect(await run(() => store.removeLineArray(id))).toBe(EMPTY);
    expect(session.isOpenFor(id)).toBe(false);
    expect(readLineArrays(store.scene)).toEqual([]);
    expect(read()).toBeUndefined();
  });

  it('works out what was chosen, and drops a result of another choice', async () => {
    const { session, id, read, noteOf } = setUp();
    session.choose({ strategy: 'arcuate', keepTilt: true });
    await session.calculate();
    if (session.phase.kind !== 'done') throw new Error(noteOf());
    const [tilt, ...gaps] = anglesOf(session.phase.proposal.array);
    expect(tilt).toBe(read().tiltDeg);
    expect(new Set(gaps).size).toBe(1);
    session.choose({ strategy: 'spiral' });
    expect(noteOf()).toBe('Changed: calculate again.');

    const zoneIds = session.listZones(read()).map((zone) => zone.id);
    expect(zoneIds.length).toBeGreaterThan(0);
    session.choose({ leftOutZoneIds: zoneIds });
    expect(session.findObstacle(read())).toBe('Tick a zone');
    await session.calculate();
    expect(session.phase.kind).toBe('ready');
    expect(session.isOpenFor(id)).toBe(true);
  });

  it('names an axis that crosses no zone', () => {
    const { store, session, id, read } = setUp();
    store.updateLineArray(id, { azimuthDeg: 180 });
    expect(session.listZones(read())).toEqual([]);
    expect(session.findObstacle(read())).toBe('No audience zone on the axis of this array');
  });

  it('has all areas on again when it opens for another array or project', () => {
    const { store, session, id } = setUp();
    const leaveOut = (): void => session.choose({ leftOutZoneIds: ['surf-floor'] });

    // The same array keeps the choice
    leaveOut();
    session.close();
    session.open(id);
    expect(session.choice.leftOutZoneIds).toEqual(['surf-floor']);

    store.addLineArray();
    const [, other] = readLineArrays(store.scene);
    session.open(other.id);
    expect(session.choice.leftOutZoneIds).toEqual([]);

    leaveOut();
    session.close();
    store.replaceProject(store.scene);
    session.open(other.id);
    expect(session.choice.leftOutZoneIds).toEqual([]);

    // Also when the panel stays open while the project is replaced
    leaveOut();
    store.replaceProject(store.scene);
    session.check();
    expect(session.choice.leftOutZoneIds).toEqual([]);
  });
});
