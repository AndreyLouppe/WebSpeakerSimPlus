// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** F34: curves of own boxes through the tools, with the same answers as in the application. */

import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Workbench, demoProject } from '../tests/parity/F26-mcp-workbench.js';

const bench = new Workbench();
const FIXTURES = path.resolve(import.meta.dirname, '../tests/fixtures/hornresp');
const add = (speaker: object) =>
  bench.call('edit_project', { project: 'club', add: { speakers: [speaker] } });
const describeBox = async (id: string): Promise<string> =>
  (await bench.call('list_speakers', { project: 'club', id })).text;

beforeAll(() => {
  bench.write('club.wss-project.json', demoProject('club-cardioid-pa'));
  for (const name of ['sealed-floor-all.txt', 'bandpass-impedance.txt']) {
    fs.copyFileSync(path.join(FIXTURES, name), path.join(bench.root, name));
  }
});
afterAll(() => bench.dispose());

describe('curves by the tools (AC8)', () => {
  it('says what it had to guess', async () => {
    await add({ file: 'sealed-floor-all.txt', id: 'bare' });
    expect(await describeBox('bare')).toMatch(/Estimated: loudest level\. Size not given/);
  });

  it('takes the answers', async () => {
    const curve = {
      category: 'subwoofer',
      origin: 'simulated',
      place: 'floor',
      sizeCm: { width: 57, height: 60, depth: 70 },
      maxLevel: { db: 131 },
    };
    await add({ file: 'sealed-floor-all.txt', id: 'told', curve });
    const text = await describeBox('told');
    expect(text).toContain('125 dB continuous at 1 m');
    expect(text).toContain('0.57 x 0.6 x 0.7 m');
    expect(text).not.toContain('Estimated');
  });

  it('refuses a file without a level, and says why', async () => {
    const text = await bench.failure('edit_project', {
      project: 'club',
      add: { speakers: [{ file: 'bandpass-impedance.txt' }] },
    });
    expect(text).toContain('holds no level');
    expect(text).toContain('SPL + Phase');
  });
});
