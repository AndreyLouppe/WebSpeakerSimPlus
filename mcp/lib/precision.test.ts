// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Workbench,
  type CoverageResult,
  type EditResult,
} from '../../tests/parity/F26-mcp-workbench.js';
import { INSTRUCTIONS } from '../server.js';

const FILE = 'club.wss-project.json';
const FIELD = 'scene.broadbandPrecision';
const STANDARD = 'Standard, 8 tones per 1/3 octave. Within 0.6 dB at 999 places of 1000';
const DRAFT = 'Draft, 4 tones per 1/3 octave. Within 1.5 dB at 999 places of 1000';
const OLD_LEVELS = 'Saved before December 2026';

describe('precision of broadband levels', () => {
  const bench = new Workbench();
  const describeFile = async (project: string): Promise<string> =>
    (await bench.call('describe_project', { project })).text;
  /** What an older version of the app has saved. */
  const writeOldFile = (name: string): void => {
    const { finerBroadband: _mark, ...old } = bench.json(FILE) as unknown as Record<
      string,
      unknown
    >;
    fs.writeFileSync(path.join(bench.root, name), JSON.stringify(old));
  };
  beforeAll(async () => {
    await bench.call('create_project', { project: FILE, from: 'club-cardioid-pa' });
  });
  afterAll(() => bench.dispose());

  it('is set by edit_project; the default is not stored', async () => {
    const saveAs = 'edited.wss-project.json';
    const { changes } = await bench.run<EditResult>('edit_project', {
      project: FILE,
      saveAs,
      set: { [FIELD]: 16 },
    });
    expect(changes).toEqual([{ name: FIELD, before: 8, after: 16 }]);
    expect(bench.json(saveAs).scene.broadbandPrecision).toBe(16);
    expect(await describeFile(saveAs)).toContain('Broadband levels: High, 16 tones');

    await bench.call('edit_project', { project: saveAs, set: { 'scene.driveOffsetDb': -3 } });
    expect(bench.json(saveAs).scene.broadbandPrecision).toBe(16);
    await bench.call('edit_project', { project: saveAs, set: { [FIELD]: 8 } });
    expect(bench.json(saveAs).scene).not.toHaveProperty('broadbandPrecision');
    expect(await describeFile(saveAs)).toContain(`Broadband levels: ${STANDARD}`);
  });

  it('refuses a number of tones that the app does not have', async () => {
    for (const value of [2, 64, '8', null]) {
      const args = { project: FILE, set: { [FIELD]: value } };
      expect(await bench.failure('edit_project', args), String(value)).toContain(FIELD);
    }
  });

  const vary = { 'scene.driveOffsetDb': [0, -3] };
  it.each([
    ['evaluate_coverage', { bands: ['A', 63] }, { bands: [63] }],
    ['evaluate_points', { bands: ['music-A'] }, { bands: [63] }],
    ['render_view', { band: 'A', view: 'plan' }, { band: 63, view: 'plan' }],
    ['sweep', { bands: ['A'], vary }, { bands: [63], vary }],
  ])(
    'is said by %s for a broadband level alone',
    { timeout: 20_000 },
    async (tool, broad, single) => {
      const textOf = async (more: object): Promise<string> =>
        (await bench.call(tool, { project: FILE, ...more })).text;
      expect(await textOf(broad)).toContain(STANDARD);
      expect(await textOf({ ...broad, set: { [FIELD]: 4 } })).toContain(DRAFT);
      expect(await textOf({ ...single, set: { [FIELD]: 4 } })).not.toContain('per 1/3');
    },
  );

  it('is tried without writing it, and the answer names both', async () => {
    const args = { project: FILE, bands: ['A'], set: { [FIELD]: 1 } };
    const { text } = await bench.call('evaluate_coverage', args);
    expect(text).toMatch(/Precision of dBA: As before, 1 tone .* Before the change: Standard, 8/);
    const { results } = await bench.run<CoverageResult>('evaluate_coverage', args);
    expect(results[0].rows).not.toEqual(results[0].savedRows);
    expect(bench.json(FILE).scene).not.toHaveProperty('broadbandPrecision');
  });

  it('names each project of a comparison when they differ', async () => {
    const draft = 'draft.wss-project.json';
    await bench.call('edit_project', { project: FILE, saveAs: draft, set: { [FIELD]: 4 } });
    const args = { project: [FILE, draft], bands: ['A'] };
    const { text } = await bench.call('evaluate_coverage', args);
    expect(text).toContain(`A: Precision of dBA: ${STANDARD}`);
    expect(text).toContain(`B: Precision of dBA: ${DRAFT}`);
  });

  it('does not claim to change dBA at a point, which is that of a microphone', async () => {
    const at = { project: FILE, points: [{ x: 9, y: 2 }], bands: ['A', 'C'] };
    const standard = await bench.call('evaluate_points', at);
    const draft = await bench.call('evaluate_points', { ...at, set: { [FIELD]: 4 } });
    expect(draft.text).toContain('Precision of dBA, dBC at points: as at the microphones');
    expect(standard.text).toContain(
      'about 0.3 dB lower than the map on average, and up to 1.5 dB off',
    );
    expect(standard.text).not.toContain('0.6 dB off');
    expect(draft.text).not.toContain('Draft');
    const levelsOf = ({ data }: { data: unknown }) =>
      (data as { points: { levels: unknown }[] }).points.map(({ levels }) => levels);
    expect(levelsOf(draft)).toEqual(levelsOf(standard));
  });

  it('tells of an old file, until a precision is chosen', async () => {
    const old = 'old.wss-project.json';
    writeOldFile(old);
    expect(await describeFile(FILE)).not.toContain(OLD_LEVELS);
    expect(await describeFile(old)).toContain(OLD_LEVELS);
    await bench.call('edit_project', { project: old, set: { 'scene.driveOffsetDb': -3 } });
    expect(await describeFile(old)).toContain(OLD_LEVELS);
    await bench.call('edit_project', { project: old, set: { [FIELD]: 8 } });
    expect(await describeFile(old)).not.toContain(OLD_LEVELS);
    expect(bench.json(old)).toHaveProperty('finerBroadband', true);
  });

  it('stands in the instructions, which Claude Code cuts at 2,048 characters', () => {
    expect(INSTRUCTIONS).toContain(FIELD);
    expect(INSTRUCTIONS.length).toBeLessThanOrEqual(2048);
  });
});
