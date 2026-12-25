// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  demoProject,
  Workbench,
  type EditResult,
  type ProjectInfo,
} from '../tests/parity/F26-mcp-workbench.js';

const bench = new Workbench();
const PROJECT = 'club.wss-project.json';

beforeAll(() => bench.write(PROJECT, demoProject('club-cardioid-pa')));
afterAll(() => bench.dispose());

/** Adds a wall of 18-inch subs, 0.56 m wide and 0.69 m high. */
function addWall(id: string, fields: object): Promise<EditResult> {
  const wall = JSON.parse(
    JSON.stringify({
      id,
      speakerId: 'builtin-sub-18-reflex',
      dspGroupId: demoProject('club-cardioid-pa').scene.subArrays[0].dspGroupId,
      mode: 'broadside',
      boxCount: 3,
      boxesPerColumn: 2,
      origin: { x: 0, y: 6, z: 0.345 },
      ...fields,
    }),
  ) as object;
  return bench.run('edit_project', { project: PROJECT, saveAs: id, add: { subArrays: [wall] } });
}

describe('layers, side and width of sub arrays', () => {
  it('places every box with the height of its loudspeaker', async () => {
    const { boxes, warnings } = await addWall('wall', { rowPlacement: 'left', arrayWidthM: 1.4 });
    const wall = boxes.filter((box) => box.id.startsWith('wall:'));
    const places = wall.map(({ position: { y, z } }) => `${y.toFixed(2)} ${z.toFixed(2)}`).sort();
    expect(places).toEqual([
      '6.00 0.34',
      '6.00 1.03',
      '6.70 0.34',
      '6.70 1.03',
      '7.40 0.34',
      '7.40 1.03',
    ]);
    expect(warnings.filter((warning) => warning.includes('wall'))).toEqual([]);
  });

  it('shows them in the description', async () => {
    await addWall('described', { rowPlacement: 'left', arrayWidthM: 1.4 });
    const { text } = await bench.call('describe_project', { project: 'described' });
    expect(text).toMatch(/3 × 2 .* 0\.7 .*width 1\.4 m, to the left/);
  });

  it('changes them, and refuses what the app would correct without a word', async () => {
    await addWall('changed', {});
    const set = { 'changed.boxesPerColumn': 3, 'changed.arrayWidthM': 4 };
    const { scene } = await bench.run<ProjectInfo>('edit_project', { project: 'changed', set });
    expect(scene.subArrays.at(-1)).toMatchObject({ boxesPerColumn: 3, arrayWidthM: 4 });
    for (const [field, value] of [
      ['boxesPerColumn', 7],
      ['arrayWidthM', 0.1],
      ['rowPlacement', 'top'],
    ]) {
      await bench.failure('edit_project', {
        project: 'changed',
        set: { [`changed.${field}`]: value },
      });
    }
  });

  it('lets a spacing replace the width, and adds no field that is not used', async () => {
    await addWall('spaced', { arrayWidthM: 4 });
    const set = { 'spaced.spacingM': 1 };
    const { scene } = await bench.run<ProjectInfo>('edit_project', { project: 'spaced', set });
    expect(scene.subArrays.at(-1)).not.toHaveProperty('arrayWidthM');
    expect(scene.subArrays.at(-1)).not.toHaveProperty('rowPlacement');
    expect(scene.subArrays[0]).toEqual(demoProject('club-cardioid-pa').scene.subArrays[0]);
  });

  it('warns of boxes that overlap or stand in the ground', async () => {
    const { warnings } = await addWall('tight', { spacingM: 0.4, origin: { x: 0, y: 6, z: 0 } });
    expect(warnings).toContainEqual(expect.stringMatching(/tight overlap by 0\.16 m/));
    expect(warnings).toContainEqual(expect.stringMatching(/tight is 0\.3\d? m into the ground/));
  });

  it('stacks three cardioid boxes by the height of their box, in new arrays and on demand', async () => {
    const heights = ({ boxes }: ProjectInfo, id: string): string[] =>
      boxes
        .filter((box) => box.id.startsWith(`${id}:`))
        .map((box) => box.position.z.toFixed(3))
        .sort();
    const cardioid = { mode: 'cardioid-csa', boxesPerColumn: undefined };
    const added = await addWall('stack', cardioid);
    expect(heights(added, 'stack')).toEqual(['0.345', '1.035', '1.725']);

    const old = demoProject('club-cardioid-pa');
    old.scene.subArrays[0] = {
      ...old.scene.subArrays[0],
      id: 'old',
      boxCount: 3,
      speakerId: 'builtin-sub-18-reflex',
    };
    bench.write('old.wss-project.json', old);
    const before = await bench.run<ProjectInfo>('describe_project', { project: 'old' });
    expect(before.warnings).toContainEqual(expect.stringMatching(/overlap by 0\.09 m in height/));
    const set = { 'old.boxesPerColumn': 1 };
    const after = await bench.run<ProjectInfo>('edit_project', { project: 'old', set });
    expect(after.scene.subArrays[0].boxesPerColumn).toBe(1);
    expect(heights(after, 'old')).not.toEqual(heights(before, 'old'));
    expect(after.warnings).not.toContainEqual(expect.stringMatching(/in height/));
  });

  it('describes the row as it stands', async () => {
    await addWall('narrow', { boxCount: 6, arrayWidthM: 0.4 });
    expect((await bench.call('describe_project', { project: 'narrow' })).text).toMatch(
      /width 1\.5 m/,
    );
    await addWall('line', { mode: 'end-fire', rowPlacement: 'left' });
    expect((await bench.call('describe_project', { project: 'line' })).text).not.toMatch(
      /to the left/,
    );
  });
});
