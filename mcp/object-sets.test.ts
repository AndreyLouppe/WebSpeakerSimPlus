// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** AC8 of `docs/parity/features/F07-object-sets.md`: sets of sources and areas through the server. */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { listActiveIds } from '../src/model/object-sets.js';
import {
  demoProject,
  Workbench,
  type EditResult,
  type ProjectInfo,
} from '../tests/parity/F26-mcp-workbench.js';

const bench = new Workbench();
const PROJECT = 'theater.wss-project.json';
const demo = demoProject('theater-raked-balcony');
const [TOP] = demo.scene.pointSources.map(({ id }) => id);
const [SUBS] = demo.scene.subArrays.map(({ id }) => id);
const AREAS = demo.scene.surfaces.filter((s) => s.role === 'audience').map(({ id }) => id);
const STAGE = demo.scene.surfaces.find((s) => s.role === 'stage')!.id;

const edit = (request: object): Promise<EditResult> =>
  bench.run('edit_project', { project: PROJECT, ...request });
const read = (): string => readFileSync(path.join(bench.root, PROJECT), 'utf8');
const describeIt = async (): Promise<string> =>
  (await bench.call('describe_project', { project: PROJECT })).text;

beforeEach(() => bench.write(PROJECT, demo));
afterAll(() => bench.dispose());

const SETS = {
  sourceSets: [{ id: 'subs-only', name: 'Subs only', memberIds: [SUBS] }],
  areaSets: [{ name: 'Balcony', memberIds: [AREAS[1]] }],
};

describe('sets in edit_project', () => {
  it('adds, activates, describes and removes', async () => {
    const muteGroup = { [`${demo.scene.subArrays[0].dspGroupId}.dsp.muted`]: true };
    const { added, scene } = await edit({
      add: SETS,
      set: muteGroup,
      activate: ['subs-only', 'set-1'],
    });
    expect(added).toEqual(['subs-only', 'set-1']);
    expect(listActiveIds(scene, 'source')).toEqual([SUBS]);
    expect(listActiveIds(scene, 'area')).toEqual([AREAS[1]]);

    const text = await describeIt();
    expect(text).toMatch(new RegExp(`subs-only .*Subs only \\(on now\\).*${SUBS}`));
    expect(text).toMatch(new RegExp(`set-1 .*Balcony \\(on now\\).*${AREAS[1]}`));

    await edit({ activate: 'all-sources' });
    expect(await describeIt()).not.toMatch(/Subs only \(on now\)/);

    const last = await edit({ remove: ['subs-only', 'set-1'], activate: 'all-areas' });
    expect(last.scene).not.toHaveProperty('sourceSets');
    expect(last.scene).not.toHaveProperty('areaSets');
    expect(listActiveIds(last.scene, 'area')).toEqual(AREAS);
    expect(await describeIt()).not.toContain('Sets of');
  });

  it('renames a set, and gives it other members', async () => {
    await edit({ add: SETS });
    const set = { 'subs-only.name': 'Tops', 'subs-only.memberIds': [TOP] };
    const { scene } = await edit({ set, activate: 'subs-only' });
    expect(scene.sourceSets).toEqual([{ id: 'subs-only', name: 'Tops', memberIds: [TOP] }]);
    expect(listActiveIds(scene, 'source')).toEqual([TOP]);
  });

  it('keeps a member that was removed, says that it is gone, and lets the set be renamed', async () => {
    await edit({ add: SETS });
    await edit({ remove: [SUBS] });
    expect(await describeIt()).toContain(`${SUBS} (gone)`);
    await edit({ set: { 'subs-only.name': 'Old subs' } });
    const message = await bench.failure('edit_project', {
      project: PROJECT,
      activate: 'subs-only',
    });
    expect(message).toContain('subs-only');
  });

  it.each([
    ['an unknown member', { add: { sourceSets: [{ name: 'A', memberIds: ['nobody'] }] } }],
    ['an area among sources', { add: { sourceSets: [{ name: 'A', memberIds: [AREAS[0]] }] } }],
    ['a stage zone', { add: { areaSets: [{ name: 'A', memberIds: [STAGE] }] } }],
    ['no member', { add: { sourceSets: [{ name: 'A', memberIds: [] }] } }],
    ['a blank name', { add: { sourceSets: [{ name: ' ', memberIds: [TOP] }] } }],
    ['a long name', { add: { sourceSets: [{ name: 'x'.repeat(61), memberIds: [TOP] }] } }],
    ['a name of the list', { add: { sourceSets: [{ name: 'all', memberIds: [TOP] }] } }],
    ['a rename to a name of the list', { set: { 'subs-only.name': 'Custom' } }],
    ['a name twice', { add: { sourceSets: [{ name: 'SUBS ONLY', memberIds: [TOP] }] } }],
    ['a reserved ID', { add: { areaSets: [{ id: 'all-areas', name: 'A', memberIds: AREAS }] } }],
    ['an unknown member later', { set: { 'subs-only.memberIds': [SUBS, 'nobody'] } }],
    ['an unknown set', { activate: 'nothing' }],
    ['two sets of one kind', { activate: ['subs-only', 'all-sources'] }],
  ])('refuses %s, and writes nothing', async (_, request) => {
    await edit({ add: SETS });
    const before = read();
    await bench.failure('edit_project', { project: PROJECT, ...request });
    expect(read()).toBe(before);
  });
});

it('says why "All" is refused, and lets a file that has it be edited', async () => {
  const [set] = SETS.sourceSets;
  const add = { sourceSets: [{ ...set, name: 'ALL' }] };
  const message = await bench.failure('edit_project', { project: PROJECT, add });
  expect(message).toContain('"All" is already an entry of the list');
  const old = { ...demo, scene: { ...demo.scene, sourceSets: add.sourceSets } };
  bench.write(PROJECT, old as never);
  const { scene } = await edit({ activate: 'subs-only' });
  expect(listActiveIds(scene, 'source')).toEqual([SUBS]);
});

it('opens a file whose sets are damaged', async () => {
  const damaged = { ...demo, scene: { ...demo.scene, sourceSets: { a: 1 }, areaSets: [null, 3] } };
  bench.write(PROJECT, damaged as never);
  expect(await describeIt()).not.toContain('Sets of');
  const { scene } = await edit({ name: 'Repaired' });
  expect(scene).not.toHaveProperty('sourceSets');
});

it('says on a picture what is on', async () => {
  await edit({ add: SETS, activate: 'subs-only' });
  const { text } = await bench.call('render_view', { project: PROJECT, width: 300 });
  expect(text).toMatch(/Sources on: Subs only \(1 of \d\)/);
  const info = await bench.run<ProjectInfo>('describe_project', { project: PROJECT });
  expect(info.scene.sourceSets).toHaveLength(1);
});
