// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { afterAll, describe, expect, it } from 'vitest';
import { demoProject, Workbench } from '../tests/parity/F26-mcp-workbench.js';

const bench = new Workbench();
const PROJECT = 'club.wss-project.json';
bench.write(PROJECT, demoProject('club-cardioid-pa'));
afterAll(() => bench.dispose());

const call = (name: string, args: Record<string, unknown>) => bench.call(name, args);
const colormap = (): object => bench.json(PROJECT).colormap;

describe('relative map through the MCP server', () => {
  it('AC6: sets, describes, draws and turns off', async () => {
    expect(colormap()).not.toHaveProperty('relativeToleranceDb');
    const refused = await bench.failure('edit_project', {
      project: 'club',
      set: { 'colormap.relativeToleranceDb': 5 },
    });
    expect(String(refused)).toContain('2, 3, 4, 6 or null');

    await call('edit_project', { project: 'club', set: { 'colormap.relativeToleranceDb': 3 } });
    expect(colormap()).toHaveProperty('relativeToleranceDb', 3);
    const described = await call('describe_project', { project: 'club' });
    expect(described.text).toContain('highlighted outside ±3 dB of the average');

    const drawn = await call('render_view', { project: 'club', width: 400 });
    expect(drawn.text).toMatch(/Average \d+\.\d dBA\. Within ±3 dB: \d+ % of the audience/);
    const ranged = await call('render_view', {
      project: 'club',
      width: 400,
      range: { min: 80, max: 110 },
    });
    expect(ranged.text).not.toContain('Average');

    const shares = await call('evaluate_coverage', { project: 'club', toleranceDb: 3 });
    expect(shares.text).toContain('louder %');

    await call('edit_project', { project: 'club', set: { 'colormap.relativeToleranceDb': null } });
    expect(colormap()).not.toHaveProperty('relativeToleranceDb');
  });
});

describe('relative map through the MCP server: forms and figures', () => {
  const FILE = 'other.wss-project.json';
  /** The club, its floor cut into a front and a back. */
  const fresh = (): void => {
    const project = demoProject('club-cardioid-pa');
    const [floor, ...rest] = project.scene.surfaces;
    const front = { ...floor, id: 'front', xEnd: 7 };
    const back = { ...floor, id: 'back', xStart: 7 };
    bench.write(FILE, {
      ...project,
      scene: { ...project.scene, surfaces: [front, back, ...rest] },
    });
  };
  const object = (value: unknown) => ({
    project: 'other',
    set: { colormap: { relativeToleranceDb: value } },
  });

  interface Shares {
    readonly averageDb: number;
    readonly withinPercent: number;
    readonly louderPercent: number;
    readonly quieterPercent: number;
  }
  interface Row {
    readonly zone: string | null;
    readonly meanDb: number;
    readonly within3DbPercent: number;
    readonly tolerance: Shares;
  }
  const coverage = async (args: Record<string, unknown>) => {
    const answer = await call('evaluate_coverage', {
      project: 'other',
      bands: ['1000'],
      toleranceDb: 3,
      ...args,
    });
    const data = answer.data as unknown as { results: { rows: Row[]; savedRows?: Row[] }[] };
    return { text: answer.text, ...data.results[0] };
  };
  /** Cells of the table lines, without the legend under it. */
  const tableLines = (text: string): string[][] =>
    text
      .split('\n')
      .map((line) => line.trim().split(/\s{2,}/))
      .filter((cells) => cells.length > 5);

  it('takes the object form of the field like the dotted one', async () => {
    fresh();
    await call('edit_project', object(3));
    expect(bench.json(FILE).colormap).toHaveProperty('relativeToleranceDb', 3);
    for (const value of [5, '3']) {
      const refused = await bench.failure('edit_project', object(value));
      expect(refused).toContain('2, 3, 4, 6 or null');
      expect(bench.json(FILE).colormap).toHaveProperty('relativeToleranceDb', 3);
    }
    await call('edit_project', object(null));
    expect(bench.json(FILE).colormap).not.toHaveProperty('relativeToleranceDb');
  });

  it('judges a zone against the mean of all of them, and names that mean', async () => {
    fresh();
    const whole = await coverage({});
    const all = whole.rows.find((row) => row.zone === null)!;
    const zone = whole.rows.find((row) => row.zone !== null && row.meanDb !== all.meanDb)!;
    const alone = await coverage({ zones: [zone.zone] });
    expect(alone.rows).toHaveLength(1);
    expect(alone.rows[0].tolerance.averageDb).toBeCloseTo(all.meanDb, 6);
    expect(alone.rows[0].tolerance).toEqual(zone.tolerance);
    expect(zone.tolerance.withinPercent).not.toBe(Math.round(zone.within3DbPercent));
    for (const { text } of [whole, alone]) {
      expect(text).toContain(`1 kHz ${all.meanDb.toFixed(1)} dB`);
    }
    expect(all.tolerance.withinPercent).toBe(Number(all.within3DbPercent.toFixed(0)));
  });

  it('writes within, louder and quieter in their columns, and their changes', async () => {
    fresh();
    const { rows, savedRows, text } = await coverage({ set: { 'ps-main-l.position.z': 2.8 } });
    const [after, before] = [rows[0], savedRows![0]];
    const shares = (row: Row): number[] => [
      row.tolerance.withinPercent,
      row.tolerance.louderPercent,
      row.tolerance.quieterPercent,
    ];
    expect(after.tolerance.louderPercent).not.toBe(after.tolerance.quieterPercent);
    const lines = tableLines(text);
    const first = lines.findIndex((cells) => cells[1] === 'audience');
    expect(lines[first].slice(-3).map(Number)).toEqual(shares(after));
    expect(lines[first + 1][0]).toBe('change');
    expect(lines[first + 1].slice(-3).map(Number)).toEqual(
      shares(after).map((share, i) => share - shares(before)[i]),
    );
    expect(text).toContain(`before the change: 1 kHz ${before.tolerance.averageDb.toFixed(1)} dB`);
  });

  it('keeps the average in a section whose colours are set by hand', async () => {
    fresh();
    await call('edit_project', {
      project: 'other',
      set: { 'colormap.relativeToleranceDb': 3, 'colormap.rangeMode': 'manual' },
    });
    const answer = await call('render_view', { project: 'other', view: 'section', width: 400 });
    const data = answer.data as { minDb: number; maxDb: number };
    const average = Number(/Average (\d+\.\d) /.exec(answer.text)![1]);
    expect(data.maxDb - data.minDb).toBeCloseTo(12, 6);
    expect(Math.abs((data.maxDb + data.minDb) / 2 - average)).toBeLessThanOrEqual(0.05);
  });
});
