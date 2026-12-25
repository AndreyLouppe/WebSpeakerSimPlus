// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Workbench,
  type AlignResult,
  type CoverageResult,
  type EditResult,
  type PointsResult,
} from '../../tests/parity/F26-mcp-workbench.js';

const FILE = 'club.wss-project.json';
const HYBRID = /separate sources added with phase up to 400 Hz, as power above/;

describe('summation between sources', () => {
  const bench = new Workbench();
  beforeAll(async () => {
    await bench.call('create_project', { project: FILE, from: 'club-cardioid-pa' });
  });
  afterAll(() => bench.dispose());

  it('is set by edit_project, in a file that has none', async () => {
    const saveAs = 'edited.wss-project.json';
    const { changes } = await bench.run<EditResult>('edit_project', {
      project: FILE,
      saveAs,
      set: { 'scene.summation.mode': 'hybrid', 'scene.transitionHz': 400 },
    });
    expect(changes).toEqual([
      { name: 'scene.summation.mode', before: 'coherent', after: 'hybrid' },
      { name: 'scene.summation.transitionHz', before: 250, after: 400 },
    ]);
    expect(bench.json(saveAs).scene.summation).toEqual({ mode: 'hybrid', transitionHz: 400 });
    expect((await bench.call('describe_project', { project: saveAs })).text).toMatch(HYBRID);

    // Another edit leaves it alone, and does not add it to a file that has none
    const other = { 'scene.driveOffsetDb': -3 };
    await bench.call('edit_project', { project: saveAs, set: other });
    expect(bench.json(saveAs).scene.summation).toEqual({ mode: 'hybrid', transitionHz: 400 });
    const plain = 'plain.wss-project.json';
    await bench.call('edit_project', { project: FILE, saveAs: plain, set: other });
    expect(bench.json(plain).scene).not.toHaveProperty('summation');
  });

  it('refuses values that the app would not follow', async () => {
    const refuse = (name: string, value: unknown): Promise<string> =>
      bench.failure('edit_project', { project: FILE, set: { [name]: value } });
    expect(await refuse('scene.summation.mode', 'loud')).toContain('scene.summation.mode');
    expect(await refuse('scene.summation.transitionHz', 5)).toContain('transitionHz');
    expect(await refuse('scene.summation.width', 1)).toContain('no such field');
    expect(bench.json(FILE).scene).not.toHaveProperty('summation');
  });

  it('is named by the calculations, only outside the default', async () => {
    const set = { 'scene.summation': { mode: 'hybrid', transitionHz: 400 } };
    const bands = ['2000'];
    for (const [tool, more] of [
      ['evaluate_coverage', { bands }],
      ['evaluate_points', { bands }],
      ['render_view', { band: 2000, view: 'plan' }],
      ['sweep', { bands, vary: { 'scene.driveOffsetDb': [0, -3] } }],
    ] as const) {
      const byDefault = await bench.call(tool, { project: FILE, ...more });
      expect(byDefault.text, tool).not.toContain('separate sources');
      const hybrid = await bench.call(tool, { project: FILE, ...more, set });
      expect(hybrid.text, tool).toMatch(HYBRID);
    }

    const args = { project: FILE, bands: ['2000', 'A'], set };
    const coverage = await bench.run<CoverageResult>('evaluate_coverage', args);
    expect(coverage.results[0]).toHaveProperty('summation', expect.stringMatching(HYBRID));
    expect(coverage.results[0].rows).not.toEqual(coverage.results[0].savedRows);
    const { points } = await bench.run<PointsResult>('evaluate_points', args);
    for (const { levels, savedLevels } of points) expect(levels).not.toEqual(savedLevels);
  });

  it('can be compared by a sweep', async () => {
    const { text } = await bench.call('sweep', {
      project: FILE,
      bands: ['2000'],
      vary: { 'scene.summation.mode': ['coherent', 'power'] },
    });
    expect(text).toContain('2 combinations tried');
    expect(text).toContain('power');
  });

  it('is not stated for rows that have another mode', async () => {
    const vary = { 'scene.transitionHz': [100, 2000] };
    const set = { 'scene.mode': 'hybrid' };
    const { text } = await bench.call('sweep', { project: FILE, bands: ['2000'], set, vary });
    expect(text).not.toMatch(/phase up to/);
    const trial = { project: FILE, bands: ['2000'], set, vary: { 'scene.driveOffsetDb': [0, -3] } };
    const saved = (await bench.call('sweep', trial)).text;
    if (/^now /m.test(saved)) expect(saved).toContain('"now" with the phase of all sources');
  });

  it('leaves the level "all in phase" at its value with phase', async () => {
    const args = { project: FILE, bands: ['1000'], perGroup: true };
    const coherent = await bench.run<PointsResult>('evaluate_points', args);
    const power = await bench.run<PointsResult>('evaluate_points', {
      ...args,
      set: { 'scene.summation.mode': 'power' },
    });
    expect(power.points.map((point) => point.inPhase)).toEqual(
      coherent.points.map((point) => point.inPhase),
    );
  });

  it('does not move the alignment, which always uses the complex sum', async () => {
    const align = (set: object): Promise<AlignResult> =>
      bench.run<AlignResult>('align_groups', { project: FILE, at: { x: 10, y: 1 }, set });
    const coherent = await align({ 'scene.driveOffsetDb': -1 });
    expect(coherent.pairs.length).toBeGreaterThan(0);
    const power = await align({ 'scene.driveOffsetDb': -1, 'scene.summation.mode': 'power' });
    expect(power).toEqual(coherent);
  });
});
