// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Line arrays in the store, the sets, the DSP groups and the project file. */

import { describe, expect, it } from 'vitest';
import { getBuiltinSpeakerById, getBuiltinSpeakerMap } from '../library/builtin-speakers.js';
import {
  deserializeSpeakerFromJson,
  serializeSpeakerToJson,
} from '../library/importers/frd-importer.js';
import { buildSpeakerFromSpec } from '../library/spec-builder.js';
import { sampleDirectivityBalloon } from '../physics/directivity-balloon.js';
import { listActiveGroups, observeEvenMuted, onlyGroup } from '../physics/group-sound.js';
import { evaluatePointLevels, expandSceneRadiators } from '../physics/summation-solver.js';
import { DEFAULT_COLORMAP_CONFIG } from './colormap-config.js';
import { readLineArrays } from './line-arrays.js';
import { activateMembers, listActiveIds, listMemberIds, newSetId } from './object-sets.js';
import { ProjectStore } from './project-store.js';
import type { LineArrayInstance, ProjectScene } from './project-types.js';
import { deserializeProjectBundle, serializeProjectBundle } from './session-storage.js';

const speakers = getBuiltinSpeakerMap();

function storeWithLine(partial?: Partial<LineArrayInstance>): {
  readonly store: ProjectStore;
  readonly id: string;
  readonly line: () => LineArrayInstance | undefined;
} {
  const store = new ProjectStore();
  const { id } = store.addLineArray(partial);
  return { store, id, line: () => readLineArrays(store.scene).find((la) => la.id === id) };
}

describe('store', () => {
  it('adds six flown 8" boxes, selected, and takes them away without a trace', () => {
    const store = new ProjectStore();
    const before = store.scene;
    const { id, boxes, ...added } = store.addLineArray();
    expect(added).toMatchObject({ setup: 'flown', position: { x: 0, y: 3, z: 6 } });
    expect(boxes.map(({ splayDeg }) => splayDeg)).toEqual([0, 2, 2, 2, 2, 2]);
    expect(store.selectedEntity).toEqual({ kind: 'line-array', id });
    expect(store.selectedObjects).toEqual([{ kind: 'line-array', id }]);
    store.removeLineArray(id);
    expect(store.scene).toEqual(before);
    expect(store.selectedEntity).toBeNull();
    store.undo();
    expect(store.selectedEntity).toEqual({ kind: 'line-array', id });
    store.undo();
    expect(store.scene).toBe(before);
  });

  it('merges the keys of one field into one undo step', () => {
    const { store, id, line } = storeWithLine();
    for (const tiltDeg of [-1, -12]) store.updateLineArray(id, { tiltDeg }, 'tilt');
    expect(line()?.tiltDeg).toBe(-12);
    store.undo();
    expect(line()?.tiltDeg).toBe(0);
  });

  it('copies a setup to the chosen arrays in one step', () => {
    const { store, id } = storeWithLine({ tiltDeg: -7, name: 'From' });
    const [to, other] = [store.addLineArray({ name: 'To' }), store.addLineArray()];
    store.updateLineArray(id, { boxes: [{ speakerId: 'builtin-line-12-90', splayDeg: 0 }] });
    const before = store.scene;
    store.copyLineArraySetup(id, [to.id]);
    const [from, copy, untouched] = readLineArrays(store.scene);
    expect(copy).toEqual({ ...to, tiltDeg: -7, boxes: from.boxes });
    expect(untouched).toBe(readLineArrays(before)[2]);
    expect(untouched.id).toBe(other.id);
    store.undo();
    expect(store.scene).toBe(before);
  });

  it('moves an array to another group when its own is deleted', () => {
    const { store, id, line } = storeWithLine();
    const { id: groupId } = store.addDspGroup();
    store.updateLineArray(id, { dspGroupId: groupId });
    store.removeDspGroup(groupId);
    expect(line()?.dspGroupId).toBe(store.scene.dspGroups[0].id);
  });

  it('selects the array of a project without other sources', () => {
    const { store, id } = storeWithLine();
    store.replaceProject({ ...store.scene, pointSources: [], subArrays: [] });
    expect(store.selectedEntity).toEqual({ kind: 'line-array', id });
  });
});

describe('sets and groups', () => {
  it('switches a line array like any source', () => {
    const { store, id, line } = storeWithLine();
    const { scene } = store;
    expect(listMemberIds(scene, 'source').at(-1)).toBe(id);
    const without = activateMembers(scene, 'source', [scene.subArrays[0].id]);
    expect(readLineArrays(without)[0].muted).toBe(true);
    expect(listActiveIds(without, 'source')).toEqual([scene.subArrays[0].id]);
    const alone = activateMembers(without, 'source', [id]);
    expect(alone.lineArrays).toEqual([line()]);
    expect(listActiveIds(alone, 'source')).toEqual([id]);
    expect(activateMembers(alone, 'source', [id])).toBe(alone);
  });

  it('switches on the muted group of the array it switches on', () => {
    const { store, id } = storeWithLine();
    const { id: groupId } = store.addDspGroup();
    store.updateLineArray(id, { dspGroupId: groupId });
    store.updateDspGroup(groupId, { dsp: { muted: true } });
    expect(listActiveIds(store.scene, 'source')).not.toContain(id);
    expect(listActiveIds(activateMembers(store.scene, 'source', [id]), 'source')).toEqual([id]);
  });

  it('gives no set the ID of an array', () => {
    expect(newSetId(storeWithLine({ id: 'set-1' }).store.scene)).toBe('set-2');
  });

  it('hears a group that has only a line array, muted or not', () => {
    const { store, id } = storeWithLine();
    const group = store.addDspGroup();
    expect(listActiveGroups(store.scene)).not.toContain(group.id);
    store.updateLineArray(id, { dspGroupId: group.id });
    expect(listActiveGroups(store.scene)).toContain(group.id);
    const only = onlyGroup(store.scene, group.id);
    expect(expandSceneRadiators(only, speakers)).toHaveLength(12);
    expect('lineArrays' in onlyGroup(store.scene, store.scene.dspGroups[0].id)).toBe(false);
    store.updateLineArray(id, { muted: true });
    expect(listActiveGroups(store.scene)).not.toContain(group.id);
    const at = { x: 12, y: 0, z: 1.65 };
    expect(observeEvenMuted(store.scene, speakers, group, at)?.arrivalMs).toBeGreaterThan(30);
  });
});

describe('sound', () => {
  const at = [{ x: 14, y: 1, z: 1.65 }];
  const alone = (scene: ProjectScene): ProjectScene => ({
    ...scene,
    pointSources: [],
    subArrays: [],
  });
  const level = (scene: ProjectScene): number => evaluatePointLevels(alone(scene), speakers, at)[0];

  it('plays the other boxes when one is not in the library, at their places', () => {
    const { store, id, line } = storeWithLine();
    const boxes = line()!.boxes.map((box, i) => (i === 2 ? { ...box, speakerId: 'gone' } : box));
    const before = expandSceneRadiators(alone(store.scene), speakers);
    store.updateLineArray(id, { boxes });
    const after = expandSceneRadiators(alone(store.scene), speakers);
    expect(after).toHaveLength(10);
    expect(after[2].position).toEqual(before[3].position);
  });

  it('adds the gain of the box, the array and the group', () => {
    const { store, id, line } = storeWithLine();
    const loud = level(store.scene);
    const boxes = line()!.boxes.map((box) => ({ ...box, gainDb: -2 }));
    store.updateLineArray(id, { boxes, trimGainDb: -3 });
    store.updateDspGroup(line()!.dspGroupId, {
      dsp: { gainDb: store.scene.dspGroups[0].dsp.gainDb - 1 },
    });
    expect(level(store.scene) - loud).toBeCloseTo(-6, 4);
  });
});

describe('project file and loudspeakers', () => {
  it('keeps arrays and the fields of a loudspeaker of the user', () => {
    const { store } = storeWithLine();
    const own = buildSpeakerFromSpec({
      name: 'Own box',
      category: 'point-source',
      low3dBHz: 70,
      high3dBHz: 18000,
      maxContinuousSpl1mDb: 125,
      waveguideHeightM: 0.2,
      maxSplayDeg: 8,
    });
    expect(own.dimensionsMeters.height).toBe(0.2);
    const text = serializeProjectBundle(store.scene, DEFAULT_COLORMAP_CONFIG, [own]);
    const back = deserializeProjectBundle(text);
    expect(back.scene).toEqual(store.scene);
    expect(back.customSpeakers?.[0]).toMatchObject({ waveguideHeightM: 0.2, maxSplayDeg: 8 });
  });

  it('writes no new field for other loudspeakers', () => {
    const top = getBuiltinSpeakerById('builtin-top-8-90x70')!;
    expect(serializeSpeakerToJson(top)).not.toMatch(/waveguide|maxSplay/);
    const back = deserializeSpeakerFromJson(serializeSpeakerToJson(top));
    expect('waveguideHeightM' in back || 'maxSplayDeg' in back).toBe(false);
  });

  it('leaves the vertical pattern out of the balloon, but not the sides and the back', () => {
    for (const id of ['builtin-line-8-100', 'builtin-line-12-90']) {
      const { balloon, nominalDispersionDeg } = getBuiltinSpeakerById(id)!;
      const loss = (polarDeg: number, meridianDeg: number, hz: number): number =>
        sampleDirectivityBalloon(balloon, polarDeg, meridianDeg, hz).magnitudeDb -
        sampleDirectivityBalloon(balloon, 0, 0, hz).magnitudeDb;
      for (const hz of [250, 1000, 8000]) {
        for (const angle of [5, 30, 60]) expect(loss(angle, 90, hz)).toBeCloseTo(0, 5);
        expect(loss(180, 0, hz)).toBeLessThan(-3);
      }
      expect(loss(nominalDispersionDeg.horizontal / 2, 0, 8000)).toBeCloseTo(-6, 0);
      expect(loss(180, 0, 8000)).toBeLessThan(-20);
    }
  });
});
