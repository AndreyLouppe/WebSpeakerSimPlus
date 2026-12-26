// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** AC8 of F14: a line array created, changed, swept, described and drawn by the tools. */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  demoProject,
  Workbench,
  type EditResult,
  type ProjectInfo,
} from '../tests/parity/F26-mcp-workbench.js';

const bench = new Workbench();
const PROJECT = 'club.wss-project.json';
const BOX = 'builtin-line-8-100';

interface LineInfo extends ProjectInfo {
  readonly lineArrays: readonly {
    readonly id: string;
    readonly clearanceM: number;
    readonly totalDeg: number;
    readonly boxes: readonly {
      readonly splayDeg: number;
      readonly tiltDeg: number;
      readonly aim: { readonly kind: string; readonly distanceM?: number };
    }[];
  }[];
}

const boxes = (...splays: number[]): object[] =>
  splays.map((splayDeg) => ({ speakerId: BOX, splayDeg }));
const edit = (args: object): Promise<EditResult> =>
  bench.run('edit_project', { project: PROJECT, ...args });
const describeLine = (project: string): Promise<LineInfo> =>
  bench.run<LineInfo>('describe_project', { project });

beforeAll(async () => {
  bench.write(PROJECT, demoProject('club-cardioid-pa'));
  const main = {
    id: 'line',
    dspGroupId: demoProject('club-cardioid-pa').scene.dspGroups[0].id,
    position: { x: 0, y: 3, z: 5 },
    tiltDeg: -10,
    boxes: boxes(0, 0, 2, 4),
    mirrorLeftRight: true,
  };
  await edit({ saveAs: 'line', add: { lineArrays: [main] } });
});
afterAll(() => bench.dispose());

describe('line arrays by the tools', () => {
  it('lists the loudspeakers for them', async () => {
    const { text } = await bench.call('list_speakers', { search: 'line array' });
    expect(text).toContain(BOX);
    expect(text).not.toContain('builtin-top');
    const detail = await bench.call('list_speakers', { id: BOX });
    expect(detail.text).toMatch(/waveguide height 0\.\d+ m, up to 10° between two boxes/);
    expect(detail.text).toContain('Generic model, not a product.');
    expect(text.match(/Generic model, not a product/g)).toHaveLength(2);
  });

  it('adds one, with what was left out filled in', async () => {
    const { scene, lineArrays, warnings } = await describeLine('line');
    expect(scene.lineArrays).toHaveLength(1);
    expect(scene.lineArrays?.[0]).toMatchObject({ setup: 'flown', azimuthDeg: 0, name: 'line' });
    expect(scene.lineArrays?.[0].boxes).toEqual(boxes(0, 0, 2, 4));
    expect(lineArrays[0].boxes.map(({ tiltDeg }) => tiltDeg)).toEqual([-10, -10, -12, -16]);
    expect(lineArrays[0].totalDeg).toBe(6);
    expect(warnings.filter((warning) => warning.startsWith('line'))).toEqual([]);
  });

  it('describes the tilt, the place and the aim of every box', async () => {
    const { text } = await bench.call('describe_project', { project: 'line' });
    expect(text).toContain('Line arrays');
    expect(text).toMatch(/line\.boxes\.3 .*builtin-line-8-100 .* 4 .* -16 .* m, .* at x/);
    expect(text).toMatch(/line: lowest edge [\d.]+ m above the floor/);
    expect(text).toContain('Not a rigging plan');
    const plain = await bench.call('describe_project', { project: PROJECT });
    expect(plain.text).not.toMatch(/line array/i);
  });

  it('changes one angle and one gain, and nothing else in the file', async () => {
    const set = { 'line.boxes.2.splayDeg': 3.5, 'line.boxes.3.gainDb': -1 };
    const { changes } = await bench.run<EditResult>('edit_project', {
      project: 'line',
      saveAs: 'angle',
      set,
    });
    expect(changes).toEqual([
      { name: 'line.boxes.2.splayDeg', before: 2, after: 3.5 },
      { name: 'line.boxes.3.gainDb', before: 0, after: -1 },
    ]);
    const { scene, lineArrays } = await describeLine('angle');
    const [first, second, third, last] = boxes(0, 0, 3.5, 4);
    expect(scene.lineArrays?.[0].boxes).toEqual([first, second, third, { ...last, gainDb: -1 }]);
    expect(lineArrays[0].boxes[3].tiltDeg).toBe(-17.5);
  });

  it('replaces the whole list of boxes', async () => {
    const set = { 'line.boxes': [{ speakerId: BOX }, ...boxes(1)] };
    await bench.run('edit_project', { project: 'line', saveAs: 'short', set });
    const { scene } = await describeLine('short');
    expect(scene.lineArrays?.[0].boxes).toEqual(boxes(0, 1));
  });

  it('refuses what the app would correct without a word, and unknown loudspeakers', async () => {
    const refuse = async (set: object, message: RegExp): Promise<void> => {
      const answer = await bench.failure('edit_project', { project: 'line', set });
      expect(answer).toMatch(message);
    };
    await refuse({ 'line.boxes.1.splayDeg': 16 }, /line\.boxes\.1\.splayDeg.*15/);
    await refuse({ 'line.boxes.1.splayDeg': -1 }, /line\.boxes\.1\.splayDeg/);
    await refuse({ 'line.boxes': [] }, /line\.boxes/);
    await refuse({ 'line.boxes': boxes(...new Array<number>(25).fill(0)) }, /line\.boxes/);
    await refuse({ 'line.boxes': [{ speaker: BOX }] }, /line\.boxes/);
    await refuse({ 'line.boxes.1.speakerId': 'gone' }, /unknown loudspeaker "gone"/);
    await refuse({ 'line.setup': 'hung' }, /line\.setup/);
  });

  it('sweeps an angle', async () => {
    const { best } = await bench.run<{
      best: { set: Record<string, number>; score: number }[];
    }>('sweep', {
      project: 'line',
      vary: { 'line.boxes.3.splayDeg': [0, 5, 10] },
      bands: [4000],
      top: 3,
    });
    const angles = best.map(({ set }) => set['line.boxes.3.splayDeg']);
    expect([...angles].sort((a, b) => a - b)).toEqual([0, 5, 10]);
    expect(new Set(best.map(({ score }) => score)).size).toBeGreaterThan(1);
  });

  it('warns of wide angles and a low array, by its ID', async () => {
    const set = { 'line.boxes.1.splayDeg': 12, 'line.position.z': 3, 'line.position.x': 6 };
    const { warnings } = await bench.run<EditResult>('edit_project', {
      project: 'line',
      saveAs: 'low',
      set,
    });
    expect(warnings).toContain('line: Splay angle too wide: box 2 (12°, at most 10°).');
    expect(warnings.join('\n')).toMatch(/line: The lowest edge hangs [\d.]+ m above/);
  });

  it('draws it in both views', async () => {
    for (const view of ['plan', 'section']) {
      const picture = async (project: string): Promise<string> => {
        const file = `${project.slice(0, 4)}-${view}.svg`;
        await bench.call('render_view', { project, view, heatmap: false, saveAs: file });
        return bench.text(file);
      };
      const [without, drawn] = [await picture(PROJECT), await picture('line')];
      expect(without).not.toContain('[4]');
      expect(drawn).toContain('line [4]');
      expect(drawn).not.toContain('NaN');
    }
  });

  it('takes the section through it, along its direction', async () => {
    const set = { 'line.azimuthDeg': -12, 'scene.sectionBounds.attachedTo': 'line' };
    await bench.run('edit_project', { project: 'line', saveAs: 'cut', set });
    const { text } = await bench.call('describe_project', { project: 'cut' });
    expect(text).toContain('section at -12° through x 0, y 3 m, following line (line)');
    const { scene } = await describeLine('cut');
    expect(scene.sectionBounds.attachedTo).toEqual({ kind: 'line-array', id: 'line' });

    const request = { view: 'section', heatmap: false };
    await bench.call('render_view', {
      ...request,
      project: 'line',
      sectionThrough: 'line',
      saveAs: 'through.svg',
    });
    expect(bench.text('through.svg')).toContain('line [4]');
    const { section } = await bench.run<{ section: object }>('evaluate_points', {
      project: 'line',
      section: { through: 'line' },
    });
    expect(section).toMatchObject({ x: 0, y: 3, angleDeg: 0, through: 'line' });
  });

  it('plays alone in a set, and goes without a trace', async () => {
    const sets = { sourceSets: [{ id: 'only', name: 'Only line', memberIds: ['line'] }] };
    const args = { project: 'line', saveAs: 'alone', add: sets, activate: 'only' };
    const { warnings } = await bench.run<EditResult>('edit_project', args);
    expect(warnings).not.toContain('line is muted.');
    expect(warnings.filter((warning) => warning.endsWith('is muted.')).length).toBeGreaterThan(1);
    const removal = { project: 'line', saveAs: 'gone', remove: ['line'] };
    const { scene } = await bench.run<EditResult>('edit_project', removal);
    expect('lineArrays' in scene).toBe(false);
  });

  it('stores a box from a data sheet, that stays while an array uses it', async () => {
    const spec = {
      id: 'own-box',
      name: 'Own box',
      category: 'point-source',
      low3dBHz: 70,
      high3dBHz: 18000,
      maxContinuousSpl1mDb: 125,
      waveguideHeightM: 0.2,
      maxSplayDeg: 8,
    };
    const own = { id: 'own', boxes: [{ speakerId: 'own-box' }], position: { x: 0, y: 0, z: 5 } };
    const { dspGroupId } = (await describeLine('line')).scene.lineArrays![0];
    await bench.run('edit_project', {
      project: 'line',
      saveAs: 'own',
      add: { speakers: [{ spec }], lineArrays: [{ ...own, dspGroupId }] },
    });
    const { scene } = await describeLine('own');
    expect(scene.lineArrays?.[1].boxes).toEqual([{ speakerId: 'own-box', splayDeg: 0 }]);
    const answer = await bench.failure('edit_project', { project: 'own', remove: ['own-box'] });
    expect(answer).toMatch(/used by own/);
  });
});
