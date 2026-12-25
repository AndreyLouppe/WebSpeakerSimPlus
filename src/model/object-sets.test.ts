// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { getDemoPresetById } from '../library/demo-presets.js';
import {
  MAX_SET_NAME_LENGTH,
  activateMembers,
  cleanSetName,
  deleteObjectSet,
  describeActive,
  explainRefusedName,
  findCurrentSet,
  listActiveIds,
  listMemberIds,
  readObjectSets,
  renameObjectSet,
  saveCurrentSet,
} from './object-sets.js';
import { ProjectStore } from './project-store.js';
import type { ProjectScene } from './project-types.js';

const club = (): ProjectScene => getDemoPresetById('club-cardioid-pa').createScene();
const SOURCES = listMemberIds(club(), 'source');
const [FIRST] = SOURCES;
const LAST = SOURCES[SOURCES.length - 1];
const withSets = (sourceSets: unknown): ProjectScene => ({ ...club(), sourceSets }) as ProjectScene;
const muteGroups = (scene: ProjectScene): ProjectScene => ({
  ...scene,
  dspGroups: scene.dspGroups.map((g) => ({ ...g, dsp: { ...g.dsp, muted: true } })),
});

describe('switches of a set', () => {
  it('unmutes the groups of its sources only, and never a stage zone', () => {
    const scene = muteGroups(club());
    expect(listActiveIds(scene, 'source')).toEqual([]);
    const subs = activateMembers(scene, 'source', [LAST, 'gone']);
    expect(listActiveIds(subs, 'source')).toEqual([LAST]);
    const heard = subs.subArrays.find(({ id }) => id === LAST)?.dspGroupId;
    expect(subs.dspGroups.filter(({ dsp }) => !dsp.muted).map(({ id }) => id)).toEqual([heard]);
    expect(subs.surfaces).toBe(scene.surfaces);
  });

  it('returns the same scene when nothing changes', () => {
    const scene = club();
    expect(activateMembers(scene, 'source', SOURCES)).toBe(scene);
    expect(activateMembers(scene, 'source', ['gone'])).toBe(scene);
    expect(activateMembers(scene, 'area', [])).toBe(scene);
    expect(activateMembers(scene, 'area', listMemberIds(scene, 'area'))).toBe(scene);
  });
});

describe('names', () => {
  it('replaces the set of the same name in its place, whatever the case', () => {
    let scene = saveCurrentSet(activateMembers(club(), 'source', [LAST]), 'source', ' Subs ');
    scene = saveCurrentSet(activateMembers(scene, 'source', [FIRST]), 'source', 'Tops');
    expect(readObjectSets(scene, 'source').map(({ id }) => id)).toEqual(['set-1', 'set-2']);
    scene = saveCurrentSet(scene, 'source', 'SUBS');
    expect(readObjectSets(scene, 'source')).toEqual([
      { id: 'set-1', name: 'SUBS', memberIds: [FIRST] },
      { id: 'set-2', name: 'Tops', memberIds: [FIRST] },
    ]);
    expect(saveCurrentSet(scene, 'source', 'SUBS')).toBe(scene);
    expect(findCurrentSet(scene, 'source')?.id).toBe('set-1');
    expect(renameObjectSet(scene, 'source', 'set-2', 'subs')).toBe(scene);
    expect(renameObjectSet(scene, 'source', 'set-2', '  ')).toBe(scene);
    expect(
      readObjectSets(renameObjectSet(scene, 'source', 'set-2', 'tops'), 'source')[1].name,
    ).toBe('tops');
  });

  it.each(['All', ' all ', 'CUSTOM', 'Custom'])('refuses %j, an entry of the list', (name) => {
    const one = activateMembers(club(), 'source', [LAST]);
    expect(saveCurrentSet(one, 'source', name)).toBe(one);
    const saved = saveCurrentSet(one, 'source', 'Subs');
    expect(renameObjectSet(saved, 'source', 'set-1', name)).toBe(saved);
    expect(explainRefusedName(name)).toMatch(/^"(All|Custom)" is already an entry of the list/);
  });

  it('refuses no name that only starts like an entry of the list', () => {
    const one = activateMembers(club(), 'source', [LAST]);
    expect(readObjectSets(saveCurrentSet(one, 'source', 'All subs'), 'source')).toHaveLength(1);
    expect(explainRefusedName('All subs')).toBeNull();
  });

  it('cuts a long name without leaving half of a character', () => {
    expect(cleanSetName('x'.repeat(80))).toHaveLength(MAX_SET_NAME_LENGTH);
    expect(cleanSetName(`${'x'.repeat(59)}🔊`)).toBe('x'.repeat(59));
    expect(cleanSetName(`${'x'.repeat(59)} y`)).toBe('x'.repeat(59));
  });

  it('gives an area set an ID that no source set has', () => {
    const scene = saveCurrentSet(activateMembers(club(), 'source', [LAST]), 'source', 'A');
    const both = saveCurrentSet(scene, 'area', 'A');
    expect(both.areaSets?.[0].id).toBe('set-2');
  });
});

it('removes the field with the last set, and leaves the switches', () => {
  const scene = saveCurrentSet(activateMembers(club(), 'source', [LAST]), 'source', 'Subs');
  const after = deleteObjectSet(scene, 'source', 'set-1');
  expect(after).not.toHaveProperty('sourceSets');
  expect(listActiveIds(after, 'source')).toEqual([LAST]);
  expect(deleteObjectSet(after, 'source', 'set-1')).toBe(after);
});

it('leaves out what is not a set', () => {
  const good = { id: 'a', name: ' Good ', memberIds: ['x'] };
  for (const damaged of [null, 'text', 7, { 0: good }]) {
    expect(readObjectSets(withSets(damaged), 'source')).toEqual([]);
  }
  const entries = [
    null,
    [],
    { ...good, id: 1 },
    { ...good, name: '  ' },
    { ...good, name: 3 },
    { ...good, memberIds: 'x' },
    { ...good, memberIds: [1] },
    good,
    { ...good, name: 'Same ID' },
  ];
  expect(readObjectSets(withSets(entries), 'source')).toEqual([{ ...good, name: 'Good' }]);
});

it('describes what is on, unless all is', () => {
  const total = SOURCES.length;
  const scene = club();
  expect(describeActive(scene, 'source')).toBeNull();
  const one = activateMembers(scene, 'source', [LAST]);
  expect(describeActive(one, 'source')).toBe(`1 of ${total}`);
  expect(describeActive(saveCurrentSet(one, 'source', 'Subs'), 'source')).toBe(
    `Subs (1 of ${total})`,
  );
  expect(describeActive(muteGroups(scene), 'source')).toBe(`0 of ${total}`);
  expect(describeActive({ ...scene, surfaces: [] }, 'area')).toBeNull();
});

it('gets a deleted source back into its set with an undo', () => {
  const store = new ProjectStore(club());
  store.updateScene((s) => activateMembers(s, 'source', [FIRST, LAST]));
  store.updateScene((s) => saveCurrentSet(s, 'source', 'Both'));
  store.removePointSource(FIRST);
  expect(findCurrentSet(store.scene, 'source')?.name).toBe('Both');
  store.undo();
  expect(listActiveIds(store.scene, 'source')).toEqual([FIRST, LAST]);
  expect(findCurrentSet(store.scene, 'source')?.memberIds).toEqual([FIRST, LAST]);
});
