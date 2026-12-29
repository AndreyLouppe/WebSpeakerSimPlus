// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** F35 and F39: boxes and tops calculated from a recipe, through the tools. */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Workbench, demoProject } from '../tests/parity/F26-mcp-workbench.js';

const bench = new Workbench();
const recipe = {
  format: 'wss-recipe-v1',
  name: 'Reflex 18',
  sizeCm: { width: 60, height: 70, depth: 70 },
  bandHz: [40, 160],
  driver: {
    model: '18 inch',
    ohm: 8,
    powerW: 1200,
    xmaxMm: 9.5,
    sdCm2: 1225,
    reOhm: 5,
    leMh: 1.35,
    fsHz: 35,
    blTm: 25.8,
    mmsG: 210,
    qms: 7.8,
  },
  box: { type: 'reflex', volumeL: 180, port: { areaCm2: 500, lengthCm: 25 } },
};
const top = {
  format: 'wss-recipe-v1',
  name: 'Two ways',
  sizeCm: { width: 35, height: 60, depth: 35 },
  ways: [
    {
      name: 'Low',
      level: { db: 97, fromHz: 70, toHz: 3000 },
      ohm: 8,
      powerW: 400,
      heightCm: 20,
      mouthCm: [26, 26],
      lowpass: { hz: 1600, type: 'linkwitz-riley-24' },
    },
    {
      name: 'High',
      level: { db: 107, fromHz: 1000, toHz: 18000 },
      ohm: 8,
      powerW: 80,
      heightCm: 48,
      anglesDeg: [90, 60],
      highpass: { hz: 1600, type: 'linkwitz-riley-24' },
    },
  ],
};
const write = (name: string, content: object): void =>
  bench.write(name, JSON.stringify(content) as never);

beforeAll(() => {
  bench.write('club.wss-project.json', demoProject('club-cardioid-pa'));
  write('box.json', recipe);
  write('top.json', top);
  write('wrong-top.json', { ...top, ways: [top.ways[0], { ...top.ways[1], delay: 1 }] });
  write('wrong.json', { ...recipe, driver: { ...recipe.driver, xmax: 9.5 } });
});
afterAll(() => bench.dispose());

describe('recipes by the tools (AC10)', () => {
  it('adds the calculated box, and tells where its figures come from', async () => {
    await bench.call('edit_project', {
      project: 'club',
      add: { speakers: [{ file: 'box.json', id: 'own' }] },
    });
    const { text } = await bench.call('list_speakers', { project: 'club', id: 'own' });
    expect(text).toContain('Reflex 18');
    expect(text).toContain('0.6 x 0.7 x 0.7 m');
    expect(text).toMatch(/Loudest level: set by the (power of the driver|travel of the cone)/);
  });

  it('says what is wrong with a recipe', async () => {
    const add = { speakers: [{ file: 'wrong.json' }] };
    const text = await bench.failure('edit_project', { project: 'club', add });
    expect(text).toContain('no field “xmax”');
    const curve = { speakers: [{ file: 'box.json', curve: { lowHz: 40 } }] };
    expect(await bench.failure('edit_project', { project: 'club', add: curve })).toContain(
      'leave out "curve"',
    );
  });

  it('adds a top with several ways, and names the way with a wrong field', async () => {
    const add = { speakers: [{ file: 'top.json', id: 'top' }] };
    await bench.call('edit_project', { project: 'club', add });
    const { text } = await bench.call('list_speakers', { project: 'club', id: 'top' });
    expect(text).toContain('Two ways');
    expect(text).toContain('0.35 x 0.6 x 0.35 m');
    expect(text).toMatch(/Delays not given.*lined the ways up/);
    const wrong = { speakers: [{ file: 'wrong-top.json' }] };
    expect(await bench.failure('edit_project', { project: 'club', add: wrong })).toContain(
      '“ways[1]” has no field “delay”',
    );
  });
});
