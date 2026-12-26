// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** AC8 of F15: the angles of a line array proposed, written, and refused with a reason. */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SplayFigures } from '../src/physics/auto-splay.js';
import {
  demoProject,
  Workbench,
  type EditResult,
  type ProjectInfo,
} from '../tests/parity/F26-mcp-workbench.js';

const bench = new Workbench();
const BOX = 'builtin-line-8-100';
const FILE = 'hall.wss-project.json';

interface SplayAnswer {
  readonly set: Readonly<Record<string, number>>;
  readonly before: SplayFigures;
  readonly after: SplayFigures;
  readonly remarks: readonly string[];
  readonly isWritten: boolean;
}

const splay = (args: object): Promise<SplayAnswer> =>
  bench.run<SplayAnswer>('auto_splay', { project: 'hall', array: 'line', ...args });
const anglesOf = (file: string): (number | undefined)[] => {
  const [array] = bench.json(file).scene.lineArrays ?? [];
  return [array.tiltDeg, ...array.boxes.slice(1).map(({ splayDeg }) => splayDeg)];
};

beforeAll(async () => {
  const project = demoProject('club-cardioid-pa');
  bench.write('club.wss-project.json', project);
  const floor = {
    ...project.scene.surfaces[0],
    id: 'floor',
    name: 'Floor',
    role: 'audience',
    enabled: true,
    xStart: 3,
    xEnd: 25,
    yCenter: 0,
    widthStart: 16,
    widthEnd: 16,
    zStart: 0,
    zEnd: 0,
    earHeightM: 1.65,
  } as const;
  bench.write(FILE, { ...project, scene: { ...project.scene, surfaces: [floor] } });
  const line = {
    id: 'line',
    dspGroupId: project.scene.dspGroups[0].id,
    position: { x: 0, y: 3, z: 6 },
    tiltDeg: 0,
    boxes: [0, 0, 0, 0, 0].map((splayDeg) => ({ speakerId: BOX, splayDeg })),
    mirrorLeftRight: true,
  };
  await bench.run('edit_project', { project: 'hall', add: { lineArrays: [line] } });
});
afterAll(() => bench.dispose());

describe('auto_splay', () => {
  it('proposes with figures per band, and writes nothing', async () => {
    const before = bench.text(FILE);
    const { text } = await bench.call('auto_splay', { project: 'hall', array: 'line' });
    const answer = await splay({});
    expect(bench.text(FILE)).toBe(before);
    expect(answer.isWritten).toBe(false);
    expect(answer.after.cost).toBeLessThan(answer.before.cost - 1);
    expect(answer.after.bands.map(({ centerHz }) => centerHz)).toEqual([1000, 2000, 4000, 8000]);

    expect(text).toContain('line alone, 45 places from 3 to 25 m along its axis:');
    const { meanDb, spreadDb, weakest } = answer.after.bands[2];
    const row = text.split('\n').find((line) => line.startsWith('4 kHz after')) ?? '';
    expect(row.split(/\s+/).slice(3).map(Number)).toEqual([
      Number(meanDb.toFixed(1)),
      Number(spreadDb.toFixed(1)),
      Number((weakest.db - meanDb).toFixed(1)),
      weakest.distanceM,
    ]);
    expect(text).toContain(
      'A starting point, for these generic boxes and this array alone: no reflections, no other source.',
    );
    expect(text).toMatch(/Not written\. .*"apply": true/);
    for (const remark of answer.remarks) expect(text).toContain(remark);
  });

  it('gives a "set" that edit_project takes, the same as "apply" writes', async () => {
    bench.write('copy.wss-project.json', bench.text(FILE));
    const { set } = await splay({});
    const { changes } = await bench.run<EditResult>('edit_project', {
      project: 'hall',
      saveAs: 'by-set',
      set,
    });
    expect(changes.length).toBe(Object.keys(set).length);
    const applied = await splay({ project: 'copy', apply: true });
    expect(applied.isWritten).toBe(true);
    expect(applied.set).toEqual(set);
    expect(anglesOf('copy.wss-project.json')).toEqual(anglesOf('by-set.wss-project.json'));
    expect(anglesOf('copy.wss-project.json')[0]).toBeLessThan(0);

    // A second time there is nothing left to do
    const again = await bench.call('auto_splay', { project: 'copy', array: 'line', apply: true });
    expect(again.text).toContain('Nothing to write: the angles stay.');
    expect(again.text).toContain('The present angles are already as even.');
  });

  it('gives after a trial a "set" with its values, which gives exactly its figures', async () => {
    const trial = { 'line.position.z': 9 };
    const { text } = await bench.call('auto_splay', { project: 'hall', array: 'line', set: trial });
    const answer = await splay({ set: trial });
    expect(answer.set).toMatchObject(trial);
    expect(Object.keys(answer.set).length).toBeGreaterThan(1);
    expect(text).toContain(`edit_project with "set": ${JSON.stringify(answer.set)}`);
    expect(text).not.toContain('"apply": true');
    expect(text).toContain('The angles change the lows too, but this calculation does not look');
    await bench.run('edit_project', { project: 'hall', saveAs: 'tried', set: answer.set });
    const written = await splay({ project: 'tried' });
    expect(written.before).toEqual(answer.after);
  });

  it('follows the strategy, the tilt to keep, and the values to try', async () => {
    const one = await splay({ strategy: 'arcuate' });
    const angles = Object.entries(one.set).filter(([name]) => name.includes('splayDeg'));
    expect(new Set(angles.map(([, angle]) => angle)).size).toBe(1);
    expect(Object.keys((await splay({ keepTilt: true })).set)).not.toContain('line.tiltDeg');
    const higher = await splay({ set: { 'line.position.z': 9 } });
    expect(higher.after.cost).not.toBe((await splay({})).after.cost);
  });

  it('says what the array cannot do', async () => {
    const { remarks } = await splay({
      strategy: 'arcuate',
      set: { 'floor.xEnd': 45, 'line.position.z': 4.5 },
    });
    expect(remarks.join('\n')).toMatch(
      /The weakest place stays \d+ dB under the mean at \d kHz, near the array \([\d.]+ m\): more boxes, or a front fill/,
    );
  });

  it('refuses with a reason', async () => {
    const refuse = async (args: object, message: RegExp | string): Promise<void> => {
      const before = bench.text(FILE);
      const answer = await bench.failure('auto_splay', { project: 'hall', array: 'line', ...args });
      expect(answer).toMatch(message);
      expect(bench.text(FILE)).toBe(before);
    };
    await refuse(
      { apply: true, set: { 'line.position.z': 9 } },
      /pass the "set" of the answer to edit_project/,
    );
    await refuse({ array: 'main' }, /No line array "main"\. Line arrays: line/);
    await refuse({ zones: ['balcony'] }, /No enabled zone "balcony"/);
    const turned = { 'line.azimuthDeg': 180 };
    await refuse({ set: turned }, /No audience zone on the axis of this array\. The axis starts/);
    await refuse({ apply: true, set: turned }, /"apply" writes the angles only/);
    await refuse({ strategy: 'J' }, /strategy/);
    const none = await bench.failure('auto_splay', { project: 'club', array: 'line' });
    expect(none).toContain('Line arrays: none');
  });

  it('writes nothing when the array changed during the calculation, and keeps other changes', async () => {
    const start = (file: string): Promise<SplayAnswer> => splay({ project: file, apply: true });
    bench.write('race.wss-project.json', bench.text(FILE));
    const running = start('race');
    const edit = (set: object): Promise<ProjectInfo> =>
      bench.run<ProjectInfo>('edit_project', { project: 'race', set });
    await edit({ 'line.position.z': 7 });
    await expect(running).rejects.toThrow(/line was changed meanwhile/);
    expect(anglesOf('race.wss-project.json')).toEqual([0, 0, 0, 0, 0]);

    const second = start('race');
    await edit({ 'scene.driveOffsetDb': -5 });
    expect((await second).isWritten).toBe(true);
    expect(bench.json('race.wss-project.json').scene.driveOffsetDb).toBe(-5);
  });

  it('reports its progress and stops when the call is cancelled', async () => {
    const boxes = Array.from({ length: 24 }, () => ({ speakerId: BOX, splayDeg: 0 }));
    // Deep enough to take longer than the time between two reports
    const set = { 'line.boxes': boxes, 'line.position.z': 12, 'floor.xEnd': 100 };
    const args = { project: 'hall', array: 'line', set };
    const stopper = new AbortController();
    const shares: number[] = [];
    const running = bench.call('auto_splay', args, {
      signal: stopper.signal,
      onProgress(done: number, total: number) {
        shares.push(done / total);
        stopper.abort();
      },
    });
    await expect(running).rejects.toThrow('Cancelled');
    expect(shares).toHaveLength(1);
    expect(shares[0]).toBeGreaterThan(0);
    expect(shares[0]).toBeLessThan(1);
  });
});
