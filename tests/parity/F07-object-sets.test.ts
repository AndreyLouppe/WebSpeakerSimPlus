// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Reference tests of F07 (docs/parity/features/F07-object-sets.md): AC1 to AC4.
 *
 * No expected value comes from the code under test: the switches are tables written by hand from the
 * spec, and the levels of AC3 are compared with a project from which the other sources were taken out.
 */

import { describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { DEFAULT_SOURCE_DSP_CONFIG } from 'stagebus/dsp';
import { getBuiltinSpeakerMap } from '../../src/library/builtin-speakers.js';
import { DEFAULT_COLORMAP_CONFIG } from '../../src/model/colormap-config.js';
import {
  activateMembers,
  deleteObjectSet,
  describeActive,
  findCurrentSet,
  listActiveIds,
  listMemberIds,
  MAX_SET_NAME_LENGTH,
  readObjectSets,
  renameObjectSet,
  saveCurrentSet,
  type ObjectSet,
  type SetKind,
} from '../../src/model/object-sets.js';
import type {
  AudienceSurface,
  DspGroup,
  ProjectScene,
  SubArrayInstance,
} from '../../src/model/project-types.js';
import {
  deserializeProjectBundle,
  serializeProjectBundle,
} from '../../src/model/session-storage.js';
import { evaluatePointLevels } from '../../src/physics/summation-solver.js';
import { anyScene, forRandom } from './random-scenes.js';
import {
  createPointSource,
  createReferenceScene,
  createSpeakerMap,
  singleBand,
} from './reference-field.js';

vi.setConfig({ testTimeout: 60_000 });

const group = (id: string, muted: boolean): DspGroup => ({
  id,
  name: id,
  color: '#38bdf8',
  dsp: { ...DEFAULT_SOURCE_DSP_CONFIG, muted },
});

const box = (id: string, dspGroupId: string, y: number, muted = false) => ({
  ...createPointSource({ id, position: { x: 0, y, z: 2 }, dspGroupId }),
  muted,
});

const array = (id: string, dspGroupId: string, y: number): SubArrayInstance => ({
  id,
  name: id,
  speakerId: [...getBuiltinSpeakerMap().keys()].find((key) => key.includes('-sub-'))!,
  dspGroupId,
  mode: 'broadside',
  boxCount: 2,
  origin: { x: 1, y, z: 0 },
  azimuthDeg: 0,
  spacingM: 1.5,
  cardioidDepthOffsetM: 0.8,
  tuningFrequencyHz: 63,
  arcAngleDeg: 60,
  muted: false,
});

const zone = (id: string, role: 'audience' | 'stage', enabled: boolean): AudienceSurface => ({
  id,
  name: id,
  role,
  enabled,
  xStart: 5,
  xEnd: 20,
  yCenter: 0,
  widthStart: 10,
  widthEnd: 10,
  zStart: 0,
  zEnd: 0,
  earHeightM: 1.65,
});

/**
 * Six sources: on are top-l, delay-1 and sub-2. top-r is muted itself, spare-1 and sub-1 by their
 * group. Three audience zones, of which floor and side are on, between two stage zones.
 */
function venue(): ProjectScene {
  return {
    ...createReferenceScene({ emitters: [], band: singleBand(100) }),
    dspGroups: [
      group('g-tops', false),
      group('g-subs', true),
      group('g-delay', false),
      group('g-spare', true),
    ],
    pointSources: [
      box('top-l', 'g-tops', 4),
      box('top-r', 'g-tops', -4, true),
      box('delay-1', 'g-delay', 1),
      box('spare-1', 'g-spare', -1),
    ],
    subArrays: [array('sub-1', 'g-subs', 2), array('sub-2', 'g-tops', -2)],
    surfaces: [
      zone('floor', 'audience', true),
      zone('stage', 'stage', false),
      zone('balcony', 'audience', false),
      zone('side', 'audience', true),
      zone('pit', 'stage', true),
    ],
    virtualMics: [
      { id: 'mic-1', name: 'Mic', color: '#fff', position: { x: 9, y: 0, z: 1 }, enabled: true },
    ],
  };
}

const SOURCES = ['top-l', 'top-r', 'delay-1', 'spare-1', 'sub-1', 'sub-2'];
const AREAS = ['floor', 'balcony', 'side'];

const set = (id: string, name: string, ...memberIds: string[]): ObjectSet => ({
  id,
  name,
  memberIds,
});

const withSets = (sources?: unknown, areas?: unknown): ProjectScene =>
  ({
    ...venue(),
    ...(sources !== undefined && { sourceSets: sources }),
    ...(areas !== undefined && { areaSets: areas }),
  }) as ProjectScene;

/** Own switch of every source, then of every group, as `name: muted`. */
const mutes = (scene: ProjectScene): Record<string, boolean> =>
  Object.fromEntries([
    ...[...scene.pointSources, ...scene.subArrays].map((s) => [s.id, s.muted]),
    ...scene.dspGroups.map((g) => [g.id, g.dsp.muted]),
  ]);
const enabled = (scene: ProjectScene): Record<string, boolean> =>
  Object.fromEntries(scene.surfaces.map((s) => [s.id, s.enabled]));

const sorted = (ids: readonly string[]): string[] => [...ids].sort();

describe('AC1: members and what is on', () => {
  it('lists point sources, then sub arrays, or the audience zones, in project order', () => {
    expect(listMemberIds(venue(), 'source')).toEqual(SOURCES);
    expect(listMemberIds(venue(), 'area')).toEqual(AREAS);
  });

  it('counts a source as on when neither it nor its group is muted, an area when enabled', () => {
    expect(listActiveIds(venue(), 'source')).toEqual(['top-l', 'delay-1', 'sub-2']);
    expect(listActiveIds(venue(), 'area')).toEqual(['floor', 'side']);
  });

  it('gives nothing for a project without objects of the kind', () => {
    const empty = { ...venue(), pointSources: [], subArrays: [], surfaces: [] };
    for (const kind of ['source', 'area'] as const) {
      expect(listMemberIds(empty, kind)).toEqual([]);
      expect(listActiveIds(empty, kind)).toEqual([]);
      expect(findCurrentSet(empty, kind)).toBeNull();
      expect(describeActive(empty, kind)).toBeNull();
      expect(activateMembers(empty, kind, ['top-l'])).toBe(empty);
      expect(saveCurrentSet(empty, kind, 'A')).toBe(empty);
    }
  });
});

describe('AC1: readObjectSets', () => {
  const good = set('s1', 'Subs only', 'sub-1', 'gone');

  it('gives the sets of the asked kind in stored order, gone members included', () => {
    const scene = withSets([good, set('s2', 'Empty')], [set('a1', 'Balcony', 'balcony')]);
    expect(readObjectSets(scene, 'source')).toEqual([good, set('s2', 'Empty')]);
    expect(readObjectSets(scene, 'area')).toEqual([set('a1', 'Balcony', 'balcony')]);
  });

  it.each([undefined, null, 'sets', 7, { s1: good }])('gives no set for the field %j', (field) => {
    const scene = { ...venue(), sourceSets: field, areaSets: field } as unknown as ProjectScene;
    expect(readObjectSets(scene, 'source')).toEqual([]);
    expect(readObjectSets(scene, 'area')).toEqual([]);
  });

  it.each<[string, unknown]>([
    ['null', null],
    ['a text', 'set'],
    ['no id', { name: 'A', memberIds: [] }],
    ['a number as id', { id: 4, name: 'A', memberIds: [] }],
    ['no name', { id: 'x', memberIds: [] }],
    ['a blank name', { id: 'x', name: '  \t ', memberIds: [] }],
    ['a number as name', { id: 'x', name: 3, memberIds: [] }],
    ['no members', { id: 'x', name: 'A' }],
    ['a text as members', { id: 'x', name: 'A', memberIds: 'sub-1' }],
    ['a number among the members', { id: 'x', name: 'A', memberIds: ['sub-1', 2] }],
  ])('leaves out an entry with %s', (_, entry) => {
    expect(readObjectSets(withSets([entry, good]), 'source')).toEqual([good]);
  });

  it('leaves out a second entry with the same id', () => {
    const scene = withSets([good, set('s1', 'Other', 'top-l')]);
    expect(readObjectSets(scene, 'source')).toEqual([good]);
  });

  it('trims names and cuts them to 60 characters', () => {
    expect(MAX_SET_NAME_LENGTH).toBe(60);
    const scene = withSets([
      set('s1', '  Left side \n'),
      set('s2', 'n'.repeat(60)),
      set('s3', ` ${'m'.repeat(61)} `),
    ]);
    expect(readObjectSets(scene, 'source').map((s) => s.name)).toEqual([
      'Left side',
      'n'.repeat(60),
      'm'.repeat(60),
    ]);
  });
});

describe('AC1: findCurrentSet and describeActive', () => {
  const on = ['top-l', 'delay-1', 'sub-2'];

  it('finds the first set whose existing members are exactly what is on', () => {
    const scene = withSets([
      set('less', 'Less', 'top-l', 'delay-1'),
      set('more', 'More', ...on, 'sub-1'),
      set('first', 'First', 'sub-2', 'gone', 'top-l', 'delay-1'),
      set('second', 'Second', ...on),
    ]);
    expect(findCurrentSet(scene, 'source')?.id).toBe('first');
    expect(describeActive(scene, 'source')).toBe('First (3 of 6)');
  });

  it('finds the set of areas, stage zones apart', () => {
    const scene = withSets(undefined, [set('a', 'Ground', 'side', 'floor')]);
    expect(findCurrentSet(scene, 'area')?.id).toBe('a');
    expect(describeActive(scene, 'area')).toBe('Ground (2 of 3)');
  });

  it('counts without a name when no set matches, and keeps the kinds apart', () => {
    const scene = withSets([set('a', 'Ground', 'floor', 'side')], [set('s', 'Mix', ...on)]);
    for (const kind of ['source', 'area'] as const) expect(findCurrentSet(scene, kind)).toBeNull();
    expect(describeActive(scene, 'source')).toBe('3 of 6');
    expect(describeActive(venue(), 'area')).toBe('2 of 3');
  });

  it('finds nothing and says nothing when all are on', () => {
    const scene: ProjectScene = {
      ...withSets([set('s', 'Everything', ...SOURCES)], [set('a', 'Everywhere', ...AREAS)]),
      dspGroups: venue().dspGroups.map((g) => group(g.id, false)),
      pointSources: venue().pointSources.map((s) => ({ ...s, muted: false })),
      surfaces: venue().surfaces.map((s) => ({ ...s, enabled: s.role === 'audience' })),
    };
    for (const kind of ['source', 'area'] as const) {
      expect(findCurrentSet(scene, kind)).toBeNull();
      expect(describeActive(scene, kind)).toBeNull();
    }
  });

  it('finds nothing when none is on, not even a set whose members are gone', () => {
    const scene: ProjectScene = {
      ...withSets([set('s', 'Old', 'gone')]),
      dspGroups: venue().dspGroups.map((g) => group(g.id, true)),
    };
    expect(findCurrentSet(scene, 'source')).toBeNull();
    expect(describeActive(scene, 'source')).toBe('0 of 6');
  });
});

describe('AC1: activateMembers', () => {
  it('mutes the other sources and switches on the muted groups of the chosen ones', () => {
    const before = venue();
    const after = activateMembers(before, 'source', ['sub-1', 'gone', 'delay-1', 'floor']);
    expect(mutes(after)).toEqual({
      'top-l': true,
      'top-r': true,
      'delay-1': false,
      'spare-1': true,
      'sub-1': false,
      'sub-2': true,
      'g-tops': false,
      'g-subs': false,
      'g-delay': false,
      'g-spare': true,
    });
    expect(after.surfaces).toEqual(before.surfaces);
    expect(after.virtualMics).toEqual(before.virtualMics);
    expect(before).toEqual(venue());
  });

  it('switches a source that was muted itself back on', () => {
    const after = activateMembers(venue(), 'source', ['top-r']);
    expect(listActiveIds(after, 'source')).toEqual(['top-r']);
  });

  it('wakes the group of a source whose own switch is already right', () => {
    const after = activateMembers(venue(), 'source', SOURCES);
    expect(listActiveIds(after, 'source')).toEqual(SOURCES);
    expect(after.dspGroups.map((g) => g.dsp.muted)).toEqual([false, false, false, false]);
  });

  it('switches audience zones only', () => {
    const before = venue();
    const after = activateMembers(before, 'area', ['balcony', 'stage', 'gone']);
    expect(enabled(after)).toEqual({
      floor: false,
      stage: false,
      balcony: true,
      side: false,
      pit: true,
    });
    expect(mutes(after)).toEqual(mutes(before));
    expect(after.virtualMics).toEqual(before.virtualMics);
  });

  it.each<[SetKind, string[]]>([
    ['source', []],
    ['source', ['gone', 'floor', 'mic-1']],
    ['area', []],
    ['area', ['gone', 'stage', 'pit', 'top-l']],
    ['area', ['side', 'floor']],
  ])('returns the same project for %s %j', (kind, ids) => {
    const scene = venue();
    expect(activateMembers(scene, kind, ids)).toBe(scene);
  });

  it('returns the same project when the combination is set already', () => {
    const once = activateMembers(venue(), 'source', ['sub-1', 'top-l']);
    expect(activateMembers(once, 'source', ['top-l', 'sub-1', 'gone'])).toBe(once);
  });
});

describe('AC1: saveCurrentSet', () => {
  it('stores what is on under the trimmed name, without touching the switches', () => {
    const scene = saveCurrentSet(venue(), 'source', '  Left side  ');
    const [stored, ...rest] = readObjectSets(scene, 'source');
    expect(rest).toEqual([]);
    expect(stored.name).toBe('Left side');
    expect(sorted(stored.memberIds)).toEqual(['delay-1', 'sub-2', 'top-l']);
    expect(mutes(scene)).toEqual(mutes(venue()));
    expect(scene).not.toHaveProperty('areaSets');
  });

  it('stores the audience zones that are on', () => {
    const scene = saveCurrentSet(venue(), 'area', 'Ground');
    expect(sorted(readObjectSets(scene, 'area')[0].memberIds)).toEqual(['floor', 'side']);
    expect(scene).not.toHaveProperty('sourceSets');
  });

  it('cuts a long name to 60 characters', () => {
    const scene = saveCurrentSet(venue(), 'source', 'x'.repeat(75));
    expect(scene.sourceSets?.[0].name).toBe('x'.repeat(60));
  });

  it('replaces the set of that name, whatever the case, at its place and with its ID', () => {
    const before = withSets([
      set('s1', 'First', 'top-l'),
      set('s2', 'Subs Only', 'sub-1', 'gone'),
      set('s3', 'Last', 'top-r'),
    ]);
    const after = readObjectSets(saveCurrentSet(before, 'source', ' subs only '), 'source');
    expect(after.map((s) => s.id)).toEqual(['s1', 's2', 's3']);
    expect(after[1].name.toLowerCase()).toBe('subs only');
    expect(sorted(after[1].memberIds)).toEqual(['delay-1', 'sub-2', 'top-l']);
    expect([after[0], after[2]]).toEqual([before.sourceSets![0], before.sourceSets![2]]);
  });

  it('adds new sets at the end, with IDs that are unique in the project', () => {
    let scene = withSets(
      [set('set-1', 'A', 'top-l'), set('source-set-2', 'B', 'top-r')],
      [set('set-2', 'C', 'floor'), set('area-set-1', 'D', 'side')],
    );
    for (const name of ['E', 'F', 'G']) scene = saveCurrentSet(scene, 'source', name);
    for (const name of ['H', 'I']) scene = saveCurrentSet(scene, 'area', name);
    expect(scene.sourceSets?.map((s) => s.name)).toEqual(['A', 'B', 'E', 'F', 'G']);
    expect(scene.areaSets?.map((s) => s.name)).toEqual(['C', 'D', 'H', 'I']);
    const ids = [
      ...scene.sourceSets!,
      ...scene.areaSets!,
      ...scene.pointSources,
      ...scene.subArrays,
      ...scene.surfaces,
      ...scene.dspGroups,
      ...scene.virtualMics,
    ].map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('works on a damaged field', () => {
    const scene = saveCurrentSet(withSets('broken'), 'source', 'A');
    expect(readObjectSets(scene, 'source').map((s) => s.name)).toEqual(['A']);
  });

  it('returns the same project for a blank name, or when nothing is on', () => {
    const scene = venue();
    expect(saveCurrentSet(scene, 'source', '')).toBe(scene);
    expect(saveCurrentSet(scene, 'area', '   ')).toBe(scene);
    const dark: ProjectScene = {
      ...scene,
      dspGroups: scene.dspGroups.map((g) => group(g.id, true)),
      surfaces: scene.surfaces.map((s) => ({ ...s, enabled: s.role === 'stage' })),
    };
    expect(saveCurrentSet(dark, 'source', 'A')).toBe(dark);
    expect(saveCurrentSet(dark, 'area', 'A')).toBe(dark);
  });
});

describe('AC1: renameObjectSet and deleteObjectSet', () => {
  const scene = withSets(
    [set('s1', 'Tops', 'top-l', 'gone'), set('s2', 'Subs', 'sub-1')],
    [set('a1', 'Balcony', 'balcony')],
  );

  it.each([
    ['  Mains ', 'Mains'],
    ['TOPS', 'TOPS'],
    ['Balcony', 'Balcony'],
    ['y'.repeat(61), 'y'.repeat(60)],
  ])('renames to %j, and keeps the rest', (name, stored) => {
    const after = renameObjectSet(scene, 'source', 's1', name);
    expect(after.sourceSets).toEqual([set('s1', stored, 'top-l', 'gone'), scene.sourceSets![1]]);
    expect(after.areaSets).toEqual(scene.areaSets);
    expect(mutes(after)).toEqual(mutes(scene));
  });

  it.each<[SetKind, string, string]>([
    ['source', 's1', ''],
    ['source', 's1', '   '],
    ['source', 's1', 'Subs'],
    ['source', 's1', '  sUBS '],
    ['source', 'gone', 'New'],
    ['source', 'a1', 'New'],
    ['area', 's1', 'New'],
  ])('returns the same project for %s %s renamed to %j', (kind, id, name) => {
    expect(renameObjectSet(scene, kind, id, name)).toBe(scene);
  });

  it('deletes the name and leaves the switches; the last one takes the field with it', () => {
    const one = deleteObjectSet(scene, 'source', 's1');
    expect(one.sourceSets).toEqual([scene.sourceSets![1]]);
    expect(mutes(one)).toEqual(mutes(scene));
    const none = deleteObjectSet(one, 'source', 's2');
    expect(none).not.toHaveProperty('sourceSets');
    expect(none.areaSets).toEqual(scene.areaSets);
    const areas = deleteObjectSet(none, 'area', 'a1');
    expect(areas).not.toHaveProperty('areaSets');
    expect(enabled(areas)).toEqual(enabled(scene));
  });

  it('deletes nothing for an unknown ID', () => {
    expect(deleteObjectSet(scene, 'source', 'a1')).toEqual(scene);
    expect(deleteObjectSet(venue(), 'area', 'a1')).toEqual(venue());
  });

  it('keeps a deleted object in its sets, so that undo brings it back into them', () => {
    const without = { ...scene, pointSources: scene.pointSources.slice(1) };
    expect(listMemberIds(without, 'source')).not.toContain('top-l');
    expect(readObjectSets(without, 'source')[0].memberIds).toEqual(['top-l', 'gone']);
    expect(activateMembers(without, 'source', ['top-l', 'gone'])).toBe(without);
    const renamed = renameObjectSet(without, 'source', 's1', 'Mains');
    expect(renamed.sourceSets?.[0].memberIds).toEqual(['top-l', 'gone']);
  });
});

describe('AC2: save, change the switches, choose the set again', () => {
  it.each<[SetKind, string[], string[]]>([
    ['source', ['top-l', 'delay-1', 'sub-2'], ['top-r', 'sub-1']],
    ['area', ['floor', 'side'], ['balcony']],
  ])('brings back what was on (%s)', (kind, wasOn, other) => {
    const saved = saveCurrentSet(venue(), kind, 'Mine');
    const changed = activateMembers(saved, kind, other);
    expect(listActiveIds(changed, kind)).toEqual(other);
    expect(findCurrentSet(changed, kind)).toBeNull();
    const [mine] = readObjectSets(changed, kind);
    const back = activateMembers(changed, kind, mine.memberIds);
    expect(listActiveIds(back, kind)).toEqual(wasOn);
    expect(findCurrentSet(back, kind)?.name).toBe('Mine');
  });

  it('does so on random projects', async () => {
    await forRandom(
      fc.record({
        scene: anyScene,
        kind: fc.constantFrom<SetKind>('source', 'area'),
        other: fc.array(fc.boolean(), { minLength: 9, maxLength: 9 }),
      }),
      ({ scene, kind, other }) => {
        const members = listMemberIds(scene, kind);
        const wasOn = listActiveIds(scene, kind);
        const saved = saveCurrentSet(scene, kind, 'Mine');
        if (wasOn.length === 0) {
          expect(saved).toBe(scene);
          return;
        }
        const mine = readObjectSets(saved, kind).find((s) => s.name === 'Mine')!;
        const changed = activateMembers(
          saved,
          kind,
          members.filter((_, i) => other[i]),
        );
        const back = activateMembers(changed, kind, mine.memberIds);
        expect(listActiveIds(back, kind)).toEqual(wasOn);

        const found = findCurrentSet(back, kind);
        if (wasOn.length === members.length) {
          expect(found).toBeNull();
          return;
        }
        // An older set with the same combination comes first
        const same = readObjectSets(back, kind).find(
          (s) => String(members.filter((id) => s.memberIds.includes(id))) === String(wasOn),
        );
        expect(same).toBeDefined();
        expect(found).toEqual(same);
      },
    );
  });
});

describe('AC3: levels with a set activated', () => {
  const speakers = new Map([...getBuiltinSpeakerMap(), ...createSpeakerMap()]);
  const points = [
    { x: 6, y: 0, z: 1.5 },
    { x: 12, y: 5, z: 1.5 },
    { x: 25, y: -7, z: 2 },
    { x: 3, y: -2, z: 0.5 },
  ];
  const levels = (scene: ProjectScene): number[] => [
    ...evaluatePointLevels(scene, speakers, points),
  ];

  it.each<[string, string[], string[], string[]]>([
    ['subs only', ['sub-1', 'sub-2'], [], ['sub-1', 'sub-2']],
    ['one side', ['top-r', 'sub-1'], ['top-r'], ['sub-1']],
    ['a source in a muted group', ['spare-1'], ['spare-1'], []],
  ])('equals the project without the other sources: %s', (_, ids, boxes, arrays) => {
    const full = venue();
    const expected: ProjectScene = {
      ...full,
      dspGroups: full.dspGroups.map((g) => group(g.id, false)),
      pointSources: full.pointSources
        .filter((s) => boxes.includes(s.id))
        .map((s) => ({ ...s, muted: false })),
      subArrays: full.subArrays.filter((s) => arrays.includes(s.id)),
    };
    const actual = levels(activateMembers(full, 'source', ids));
    // Exactly equal: the same sources are added up
    expect(actual).toEqual(levels(expected));
    // The comparison would mean nothing if the sets made no difference
    expect(actual).not.toEqual(levels(activateMembers(full, 'source', SOURCES)));
  });

  it('does so on random projects', async () => {
    await forRandom(
      fc.record({ scene: anyScene, pick: fc.array(fc.boolean(), { minLength: 6, maxLength: 6 }) }),
      ({ scene, pick }) => {
        const ids = listMemberIds(scene, 'source').filter((_, i) => pick[i]);
        if (ids.length === 0) return;
        const chosen = [...scene.pointSources, ...scene.subArrays].filter((s) =>
          ids.includes(s.id),
        );
        const expected: ProjectScene = {
          ...scene,
          dspGroups: scene.dspGroups.map((g) =>
            chosen.some((s) => s.dspGroupId === g.id)
              ? { ...g, dsp: { ...g.dsp, muted: false } }
              : g,
          ),
          pointSources: scene.pointSources
            .filter((s) => ids.includes(s.id))
            .map((s) => ({ ...s, muted: false })),
          subArrays: scene.subArrays
            .filter((s) => ids.includes(s.id))
            .map((s) => ({ ...s, muted: false })),
        };
        expect(levels(activateMembers(scene, 'source', ids))).toEqual(levels(expected));
      },
    );
  });
});

describe('AC4: save and load', () => {
  const reload = (scene: ProjectScene): ProjectScene =>
    deserializeProjectBundle(serializeProjectBundle(scene, DEFAULT_COLORMAP_CONFIG, [])).scene;

  it('does not give a project without sets the fields', () => {
    const scene = reload(venue());
    expect(scene).not.toHaveProperty('sourceSets');
    expect(scene).not.toHaveProperty('areaSets');
    for (const kind of ['source', 'area'] as const) {
      const switched = activateMembers(scene, kind, listMemberIds(scene, kind).slice(0, 1));
      const deleted = deleteObjectSet(switched, kind, 'none');
      expect(deleted).not.toHaveProperty('sourceSets');
      expect(deleted).not.toHaveProperty('areaSets');
    }
  });

  it('brings the sets back unchanged, gone members included', () => {
    const scene = withSets(
      [set('s1', 'Subs only', 'sub-1', 'gone'), set('s2', 'Nothing left', 'gone')],
      [set('a1', 'Balcony', 'balcony')],
    );
    expect(reload(scene)).toEqual(scene);
    const saved = saveCurrentSet(saveCurrentSet(venue(), 'source', 'A'), 'area', 'B');
    expect(reload(saved)).toEqual(saved);
  });
});
