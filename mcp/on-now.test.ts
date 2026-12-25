// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** What the calculations say, and what an alignment moves, when a part of the system is off (F07). */

import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { PointSourceInstance } from '../src/model/project-types.js';
import {
  demoProject,
  Workbench,
  type AlignResult,
  type SweepResult,
} from '../tests/parity/F26-mcp-workbench.js';

const bench = new Workbench();
const PROJECT = 'rig.wss-project.json';
const demo = demoProject('club-cardioid-pa');
const lr24 = (frequencyHz: number) => ({ topology: 'linkwitz-riley-24', frequencyHz }) as const;
const off = { topology: 'off', frequencyHz: 100 } as const;

const group = (id: string, dsp: object) => ({
  ...demo.scene.dspGroups[0],
  id,
  name: id,
  dsp: {
    ...demo.scene.dspGroups[0].dsp,
    ...{ highPass: off, lowPass: off, delayMs: 0, invertPolarity: false, muted: false },
    ...dsp,
  },
});
const box = (id: string, speakerId: string, patch: Partial<PointSourceInstance>) => ({
  ...demo.scene.pointSources[0],
  ...{ id, name: id, speakerId, dspGroupId: id, mirrorLeftRight: false, muted: false },
  ...{ trimGainDb: 0, trimDelayMs: 0, invertPolarity: false },
  orientation: { azimuthDeg: 0, tiltDeg: 0, rollDeg: 0 },
  ...patch,
});
const SUB = 'builtin-sub-18-reflex';
/** Subwoofers with others turned backwards, delayed by hand for a cardioid, and a flown top. */
const scene = {
  ...demo.scene,
  reflectors: [],
  subArrays: [],
  dspGroups: [
    group('front', { lowPass: lr24(90) }),
    group('rear', { lowPass: lr24(90), delayMs: 3.5, invertPolarity: true }),
    group('top', { highPass: lr24(90), delayMs: 8 }),
  ],
  pointSources: [
    box('front', SUB, { position: { x: 0, y: 0, z: 0.4 } }),
    box('rear', SUB, {
      position: { x: -0.8, y: 0, z: 0.4 },
      orientation: { azimuthDeg: 180, tiltDeg: 0, rollDeg: 0 },
    }),
    box('top', 'builtin-top-12-90x60', { position: { x: -1, y: 0, z: 5 } }),
  ],
  sourceSets: [
    { id: 'norear', name: 'Without rear', memberIds: ['front', 'top'] },
    { id: 'tops', name: 'Tops', memberIds: ['top'] },
  ],
};
const at = { x: 12, y: 0 };
const TEXT = 'Sources on: Without rear (2 of 3)';

beforeEach(() => bench.write(PROJECT, { ...demo, scene } as never));
afterAll(() => bench.dispose());

const activate = (id: string): Promise<unknown> =>
  bench.run('edit_project', { project: PROJECT, activate: id });

describe('what is on, in the answers of the calculations', () => {
  const vary = { 'top.dsp.delayMs': [0, 1] };
  const calls: readonly (readonly [string, object])[] = [
    ['evaluate_coverage', { bands: ['A'] }],
    ['evaluate_points', { points: [at], bands: ['A'] }],
    ['sweep', { vary }],
    ['align_groups', { at }],
  ];

  it.each(calls)('%s says it first, once, and in the data', async (tool, args) => {
    const all = await bench.call(tool, { project: PROJECT, ...args });
    expect(all.text).not.toContain('Sources on');
    expect(JSON.stringify(all.data)).not.toContain('sourcesOn');
    await activate('norear');
    const part = await bench.call(tool, { project: PROJECT, ...args });
    expect(part.text.split(TEXT)).toHaveLength(2);
    expect(part.text.indexOf(TEXT)).toBeLessThan(part.text.indexOf('\n'));
    const data = part.data as { results?: object[] };
    const holder = tool === 'evaluate_coverage' ? data.results![0] : data;
    expect(holder).toMatchObject({ sourcesOn: 'Without rear (2 of 3)' });
    expect(holder).not.toHaveProperty('areasOn');
  });

  it('render_view says it in the same words', async () => {
    await activate('norear');
    expect((await bench.call('render_view', { project: PROJECT, width: 300 })).text).toContain(
      TEXT,
    );
  });

  it('says it for each of the projects that are compared', async () => {
    const copy = 'all.wss-project.json';
    bench.write(copy, { ...demo, scene } as never);
    await activate('norear');
    const { text } = await bench.call('evaluate_coverage', {
      project: [PROJECT, copy],
      bands: ['A'],
    });
    const [first, second] = text.split('\n');
    expect(first).toContain(`A: ${TEXT}`);
    expect(second).toMatch(/^B: /);
    expect(second).not.toContain('Sources on');
  });
});

describe('align_groups with a half of a cardioid that is muted or not asked for', () => {
  it.each([[undefined], [['front', 'top']]])('moves it along, groups %j', async (groups) => {
    const heard = await bench.run<AlignResult>('align_groups', { project: PROJECT, at });
    await activate('norear');
    const { text, data } = await bench.call('align_groups', { project: PROJECT, at, groups });
    const { set, leftOut } = data as AlignResult;
    expect(set).toEqual(heard.set);
    expect(set['rear.dsp.delayMs']).not.toBe(3.5);
    expect(leftOut).toEqual([{ id: 'rear', sameBandAs: 'front', muted: true }]);
    expect(text).toContain('rear (muted) is turned away from front');
  });

  it('moves a heard half along when only the other one is asked for', async () => {
    const every = await bench.run<AlignResult>('align_groups', { project: PROJECT, at });
    const groups = ['front', 'top'];
    const { text, data } = await bench.call('align_groups', { project: PROJECT, at, groups });
    const { set, leftOut } = data as AlignResult;
    expect(set).toEqual(every.set);
    expect(leftOut).toEqual([{ id: 'rear', sameBandAs: 'front' }]);
    expect(text).toContain('rear is turned away from front');
  });

  it('names a muted group that falls out of phase', async () => {
    const lows = { ...scene.dspGroups[0], id: 'low', name: 'low' };
    const mid = group('mid', { highPass: lr24(90), lowPass: lr24(250) });
    const threeWay = {
      ...scene,
      dspGroups: [lows, mid, group('high', { highPass: lr24(250), delayMs: 5 })],
      pointSources: [
        box('low', SUB, { position: { x: 0, y: 0, z: 0.4 }, muted: true }),
        box('mid', 'builtin-top-15-60x40', { position: { x: 0, y: 0, z: 1.2 } }),
        box('high', 'builtin-top-12-90x60', { position: { x: 0, y: 0, z: 3 } }),
      ],
      sourceSets: undefined,
    };
    bench.write(PROJECT, { ...demo, scene: threeWay } as never);
    const { text, data } = await bench.call('align_groups', { project: PROJECT, at });
    const { set, disturbed } = data as AlignResult & { disturbed: object[] };
    expect(set).not.toHaveProperty(['low.dsp.delayMs']);
    expect(disturbed).toEqual([expect.objectContaining({ id: 'low', from: 'mid', muted: true })]);
    expect(text).toMatch(/low \(muted\) will no longer be in phase with mid/);
  });

  it('says which groups are muted when too few are heard', async () => {
    await activate('tops');
    const message = await bench.failure('align_groups', { project: PROJECT, at });
    expect(message).toContain('Muted: front, rear');
  });

  it('moves it along in a sweep too', async () => {
    await activate('norear');
    const { best } = await bench.run<SweepResult>('sweep', {
      project: PROJECT,
      vary: { 'top.position.x': [-1, -2] },
      align: { at },
    });
    expect(best[0].set).toHaveProperty(['rear.dsp.delayMs']);
  });
});
