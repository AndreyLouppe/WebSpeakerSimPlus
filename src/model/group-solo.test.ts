// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { getDemoPresetById } from '../library/demo-presets.js';
import { listFilterStateTexts, readSolo, toggleSolo, withSolo } from './group-solo.js';
import { activateMembers, listMemberIds } from './object-sets.js';
import { ProjectStore } from './project-store.js';
import { deserializeProjectBundle, serializeProjectBundle } from './session-storage.js';

/** The club with four groups, of which the third is muted. */
function setUp(): ProjectStore {
  const scene = getDemoPresetById('club-cardioid-pa').createScene();
  const [group] = scene.dspGroups;
  return new ProjectStore({
    ...scene,
    dspGroups: ['a', 'b', 'c', 'd'].map((id) => ({
      ...group,
      id,
      name: id.toUpperCase(),
      dsp: { ...group.dsp, muted: id === 'c' },
    })),
    pointSources: scene.pointSources.map((source) => ({ ...source, dspGroupId: 'a' })),
    subArrays: scene.subArrays.map((array) => ({ ...array, dspGroupId: 'c' })),
  });
}
const mutedOf = ({ scene }: ProjectStore): string =>
  scene.dspGroups.flatMap(({ id, dsp }) => (dsp.muted ? [id] : [])).join('');
const soloOf = ({ scene }: ProjectStore): string => readSolo(scene)?.groupIds.join('') ?? '-';
const press = (store: ProjectStore, id: string): void =>
  store.updateScene((scene) => toggleSolo(scene, id));

describe('solo of a group', () => {
  it('mutes the others, takes several, and gives every switch back at its end', () => {
    const store = setUp();
    press(store, 'c');
    expect([mutedOf(store), soloOf(store)]).toEqual(['abd', 'c']);
    press(store, 'a');
    expect([mutedOf(store), soloOf(store)]).toEqual(['bd', 'ac']);
    expect(listFilterStateTexts(store.scene)).toEqual(['Solo: A, C']);
    press(store, 'c');
    expect([mutedOf(store), soloOf(store)]).toEqual(['bcd', 'a']);
    press(store, 'a');
    expect([mutedOf(store), soloOf(store)]).toEqual(['c', '-']);
    expect('solo' in store.scene).toBe(false);
  });

  it('ends with a switch that is moved by hand, and does not come back with it', () => {
    const store = setUp();
    press(store, 'a');
    store.updateDspGroup('b', { dsp: { muted: false } });
    expect([mutedOf(store), soloOf(store)]).toEqual(['cd', '-']);
    store.updateDspGroup('b', { dsp: { muted: true } });
    expect([mutedOf(store), soloOf(store)]).toEqual(['bcd', '-']);
    store.undo();
    store.undo();
    expect([mutedOf(store), soloOf(store)]).toEqual(['bcd', 'a']);
    press(store, 'a');
    expect(mutedOf(store)).toBe('c');
  });

  it('outlives the deletion of another group and ends with its last one; a new group is muted', () => {
    const other = setUp();
    press(other, 'a');
    other.removeDspGroup('b');
    expect([mutedOf(other), soloOf(other)]).toEqual(['cd', 'a']);
    const last = setUp();
    press(last, 'a');
    last.removeDspGroup('a');
    expect([mutedOf(last), 'solo' in last.scene]).toEqual(['c', false]);
    const store = setUp();
    press(store, 'a');
    const { id } = store.addDspGroup();
    expect([mutedOf(store), soloOf(store)]).toEqual([`bcd${id}`, 'a']);
    press(store, 'a');
    expect(mutedOf(store)).toBe('c');
  });

  it('lasts while anything else is edited, and with a set that leaves the groups as they are', () => {
    const store = setUp();
    press(store, 'a');
    store.updateDspGroup('b', { dsp: { gainDb: 3, delayMs: 2 } });
    store.setGroupBypassed('b', true);
    const [first, second] = store.scene.pointSources;
    store.updateScene((scene) => activateMembers(scene, 'source', [first.id]));
    expect([soloOf(store), store.scene.pointSources[1]?.muted]).toEqual(['a', Boolean(second)]);
    expect(listFilterStateTexts(store.scene)).toEqual(['Solo: A', 'Bypassed: B']);
    // `All` unmutes the group of the subwoofers: that is a hand on its switch
    store.updateScene((scene) => activateMembers(scene, 'source', listMemberIds(scene, 'source')));
    expect([mutedOf(store), soloOf(store)]).toEqual(['bd', '-']);
  });

  it('counts for nothing in a file whose switches say something else, or that is damaged', () => {
    const { scene } = setUp();
    const inSolo = toggleSolo(scene, 'a');
    for (const solo of [
      null,
      'a',
      [],
      {},
      { groupIds: ['a'] },
      { groupIds: 'a', mutedBefore: [] },
    ]) {
      expect(readSolo({ ...inSolo, solo } as never)).toBeNull();
    }
    expect(readSolo({ ...inSolo, solo: { groupIds: ['b'], mutedBefore: [] } })).toBeNull();
    expect(
      readSolo({ ...inSolo, solo: { groupIds: ['gone', 'a'], mutedBefore: ['x', 'c'] } }),
    ).toEqual({ groupIds: ['a'], mutedBefore: ['c'] });
    expect(withSolo(scene, ['gone'])).toBe(scene);
  });

  it('gives the switches back in every order of solo, undo, redo, edits and reloads', async () => {
    const anyStep = fc.oneof(
      fc.record({ do: fc.constant('solo' as const), id: fc.constantFrom('a', 'b', 'c', 'd') }),
      fc.record({ do: fc.constant('mute' as const), id: fc.constantFrom('a', 'b', 'c', 'd') }),
      fc.record({ do: fc.constant('delete' as const), id: fc.constantFrom('b', 'c', 'd') }),
      fc.record({ do: fc.constantFrom('undo', 'redo', 'reload', 'gain'), id: fc.constant('') }),
    );
    await fc.assert(
      fc.property(fc.array(anyStep, { maxLength: 25 }), (steps) => {
        let store = setUp();
        // An own model: what is muted when no solo is on, or was before it, and what is in solo
        type State = { groups: string; own: string; solo: string };
        let past: State[] = [];
        let now: State = { groups: 'abcd', own: 'c', solo: '' };
        let future: State[] = [];
        const go = (next: State): void => {
          past.push(now);
          future = [];
          now = next;
        };
        const heard = ({ groups, own, solo }: State): string =>
          [...groups].filter((g) => (solo === '' ? !own.includes(g) : solo.includes(g))).join('');
        for (const { do: action, id } of steps) {
          const has = now.groups.includes(id);
          if (action === 'solo' && has) {
            press(store, id);
            const solo = now.solo.includes(id)
              ? now.solo.replace(id, '')
              : [...now.solo, id].sort().join('');
            go({ ...now, solo });
          } else if (action === 'mute' && has) {
            const isHeard = heard(now).includes(id);
            store.updateDspGroup(id, { dsp: { muted: isHeard } });
            const own = [...now.groups]
              .filter((g) => (g === id ? isHeard : !heard(now).includes(g)))
              .join('');
            go({ ...now, own, solo: '' });
          } else if (action === 'delete' && has) {
            store.removeDspGroup(id);
            const groups = now.groups.replace(id, '');
            go({ groups, own: now.own.replace(id, ''), solo: now.solo.replace(id, '') });
          } else if (action === 'gain') {
            store.updateDspGroup('a', { dsp: { gainDb: store.scene.dspGroups[0].dsp.gainDb + 1 } });
            go(now);
          } else if (action === 'undo' && past.length > 0) {
            store.undo();
            future.push(now);
            now = past.pop()!;
          } else if (action === 'redo' && future.length > 0) {
            store.redo();
            past.push(now);
            now = future.pop()!;
          } else if (action === 'reload') {
            const text = serializeProjectBundle(store.scene, store.colormap, []);
            store = new ProjectStore(deserializeProjectBundle(text).scene);
            [past, future] = [[], []];
          }
          expect(mutedOf(store)).toBe(
            [...now.groups].filter((g) => !heard(now).includes(g)).join(''),
          );
          expect(soloOf(store)).toBe(now.solo || '-');
        }
      }),
      { numRuns: 300 },
    );
  });
});
