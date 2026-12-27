// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Global filter, bypass and solo in the tools (F19). */

import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { ProjectScene } from '../src/model/project-types.js';
import { demoProject, Workbench } from '../tests/parity/F26-mcp-workbench.js';

const bench = new Workbench();
const PROJECT = 'club.wss-project.json';
const demo = demoProject('club-cardioid-pa');
const [first, second, third] = (demo.scene as unknown as ProjectScene).dspGroups;

beforeEach(() => bench.write(PROJECT, demo));
afterAll(() => bench.dispose());

const set = (changes: object): Promise<unknown> =>
  bench.run('edit_project', { project: PROJECT, set: changes });
const saved = (): ProjectScene => bench.json(PROJECT).scene as unknown as ProjectScene;
const refusal = (changes: object): Promise<string> =>
  bench.failure('edit_project', { project: PROJECT, set: changes });
const textOf = async (tool: string, args: object): Promise<string> =>
  (await bench.call(tool, { project: PROJECT, ...args })).text;

describe('global filter, bypass and solo of a project file', () => {
  it('sets each value by its name, and writes no default', async () => {
    await set({ 'scene.name': 'Other' });
    expect(['globalFilter', 'solo'].filter((key) => key in saved())).toEqual([]);
    expect('bypassed' in saved().dspGroups[0]).toBe(false);

    await set({
      'scene.globalFilter.gainDb': -3,
      'scene.globalFilter.highPass': { topology: 'butterworth-24', frequencyHz: 35 },
      'scene.globalFilter.eqBands': [{ type: 'peaking', frequencyHz: 160, gainDb: -4 }],
      [`${first.id}.bypassed`]: true,
    });
    expect(saved().globalFilter).toEqual({
      gainDb: -3,
      highPass: { topology: 'butterworth-24', frequencyHz: 35 },
      eqBands: [{ id: 'eq-1', enabled: true, type: 'peaking', frequencyHz: 160, gainDb: -4, q: 1 }],
    });
    expect(saved().dspGroups[0].bypassed).toBe(true);
    const text = await textOf('describe_project', {});
    expect(text).toMatch(
      /Global filter.*gain -3 dB, high pass butterworth-24 35 Hz.*160 Hz -4 dB Q 1/,
    );
    expect(text).toContain('bypassed');

    await set({
      'scene.globalFilter': {
        gainDb: 0,
        highPass: { topology: 'off', frequencyHz: 80 },
        eqBands: [],
      },
      [`${first.id}.bypassed`]: false,
    });
    expect('globalFilter' in saved()).toBe(false);
    expect('bypassed' in saved().dspGroups[0]).toBe(false);
    // The defaults that every project shares are as they were
    await set({ 'scene.globalFilter.bypassed': true });
    expect(saved().globalFilter).toEqual({ bypassed: true });
  });

  it('refuses what cannot be computed, and writes nothing', async () => {
    const before = bench.text(PROJECT);
    expect(await refusal({ 'scene.globalFilter.gainDb': 900 })).toContain('globalFilter.gainDb');
    expect(await refusal({ 'scene.globalFilter.delayMs': 3 })).toContain('no such field');
    expect(await refusal({ 'scene.globalFilter.highPass.topology': 'steep' })).toContain(
      'topology',
    );
    const bands = Array.from({ length: 9 }, () => ({ type: 'peaking', frequencyHz: 100 }));
    expect(await refusal({ 'scene.globalFilter.eqBands': bands })).toContain('eqBands');
    expect(await refusal({ [`${first.id}.bypassed`]: 'yes' })).toContain('bypassed');
    expect(await refusal({ 'scene.solo': ['gone'] })).toContain(first.id);
    expect(await refusal({ 'scene.solo': first.id })).toContain('scene.solo');
    expect(bench.text(PROJECT)).toBe(before);
  });

  it('puts groups in solo, gives the switches back, and says when an edit ends it', async () => {
    const muted = (): string[] =>
      saved()
        .dspGroups.filter((g) => g.dsp.muted)
        .map(({ id }) => id);
    await set({ [`${first.id}.dsp.muted`]: true });
    await set({ 'scene.solo': [first.id] });
    expect(saved().solo).toEqual({ groupIds: [first.id], mutedBefore: [first.id] });
    expect(muted()).toEqual([second.id, third.id]);
    // A new group joins the muted ones, also when the solo is changed at once
    await bench.run('edit_project', {
      project: PROJECT,
      add: { groups: [{ id: 'fill' }] },
      set: { 'scene.solo': [second.id] },
    });
    expect(muted()).toEqual([first.id, third.id, 'fill']);
    await set({ 'scene.solo': [] });
    expect(muted()).toEqual([first.id]);
    expect('solo' in saved()).toBe(false);

    await set({ 'scene.solo': [second.id] });
    const { text } = await bench.call('edit_project', {
      project: PROJECT,
      set: { 'fill.dsp.muted': false },
    });
    expect(text).toContain(`The solo has ended. Muted groups: ${first.id}, ${third.id}.`);
    expect('solo' in saved()).toBe(false);

    // The switches of before the solo would be lost without a word
    await set({ 'scene.solo': [first.id] });
    expect(
      await refusal({ [`${second.id}.dsp.muted`]: false, 'scene.solo': [first.id, second.id] }),
    ).toContain('two calls');
  });

  it('says that delays from bypassed groups are not to be kept', async () => {
    const args = { at: { x: 9, y: 0 } };
    expect(await textOf('align_groups', args)).not.toContain('End the bypass');
    await set({ [`${first.id}.bypassed`]: true });
    expect(await textOf('align_groups', args)).toContain(
      `without the filters of ${first.id}, which are bypassed`,
    );
  });

  it('says solo and bypass before the levels, and calculates with them', async () => {
    const at = { points: [{ x: 9, y: 0 }], bands: ['A'] };
    const levelOf = async (): Promise<number> => {
      const { data } = await bench.call('evaluate_points', { project: PROJECT, ...at });
      return Number(/"levels":\{"[^"]+":(-?[\d.]+)/.exec(JSON.stringify(data))?.[1]);
    };
    const before = await levelOf();
    expect(await textOf('evaluate_points', at)).not.toMatch(/Solo|Bypassed/);
    await set({ 'scene.globalFilter.gainDb': -6 });
    expect(await levelOf()).toBeCloseTo(before - 6, 1);
    await set({
      'scene.globalFilter.bypassed': true,
      [`${first.id}.bypassed`]: true,
      'scene.solo': [first.id],
    });
    for (const [tool, args] of [
      ['evaluate_points', at],
      ['evaluate_coverage', { bands: ['A'] }],
    ] as const) {
      const text = await textOf(tool, args);
      expect(text).toContain(`Solo: ${first.name} / Bypassed: ${first.name}, Global Filter`);
    }
    // A project from a stranger: names and fields may be anything
    const { scene } = bench.json(PROJECT);
    bench.write(PROJECT, { ...demo, scene: { ...scene, globalFilter: 'x', solo: 7 } as never });
    expect(await textOf('describe_project', {})).not.toContain('Global filter');
  });
});
