// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** AC8 of `docs/parity/features/F10-zone-shapes.md`: shapes, directions and breaks of zones, by the server. */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { demoProject, Workbench, type EditResult } from '../tests/parity/F26-mcp-workbench.js';

const bench = new Workbench();
const PROJECT = 'club.wss-project.json';
const demo = demoProject('club-cardioid-pa');
const [FLOOR] = demo.scene.surfaces;

const edit = (request: object): Promise<EditResult> =>
  bench.run('edit_project', { project: PROJECT, ...request });
const zoneIn = ({ scene }: EditResult, id: string) => scene.surfaces.find((z) => z.id === id);
const describeIt = async (): Promise<string> =>
  (await bench.call('describe_project', { project: PROJECT })).text;
const at = (field: string, value: unknown) => ({ [`${FLOOR.id}.${field}`]: value });

beforeEach(() => bench.write(PROJECT, demo));
afterAll(() => bench.dispose());

describe('shapes of zones in edit_project and describe_project', () => {
  it('creates each shape, and makes room for it', async () => {
    const zones = [
      {
        id: 'right',
        xStart: 30,
        xEnd: 40,
        widthStart: 8,
        shape: 'right-trapezoid',
        orientationDeg: 45,
      },
      { id: 'fan', xStart: 30, xEnd: 40, shape: 'sector', sweepDeg: 60 },
      { id: 'ring', xStart: 30, xEnd: 40, shape: 'ring', breaks: [{ d: 5, z: 1 }] },
      {
        id: 'plain',
        xStart: 30,
        xEnd: 40,
        widthStart: 8,
        shape: 'trapezoid',
        orientationDeg: 0,
        breaks: [],
      },
    ];
    const result = await edit({ add: { zones } });
    expect(zoneIn(result, 'right')).toMatchObject(zones[0]);
    expect(zoneIn(result, 'fan')).toMatchObject(zones[1]);
    expect(zoneIn(result, 'ring')).toMatchObject(zones[2]);
    expect(Object.keys(zoneIn(result, 'plain')!).sort()).toEqual(Object.keys(FLOOR).sort());
    // The back arc of the ring of 90°: 15 m around (25, 0), 10.61 m to each side
    expect(result.scene.planBounds).toMatchObject({ xMax: 40, yMin: -10.61 });

    const text = await describeIt();
    expect(text).toContain('fan: Circular sector, 60° wide; corner at (30, 0), 10 m deep');
    expect(text).toContain(
      'right: Right-angled, left side straight, turned to 45°; front at (30, 0)',
    );
    expect(text).toMatch(
      /ring: Ring sector, 90° wide, inner radius 5 m; floor 20 % up for 5 m, then 20 % down/,
    );
    expect(text).not.toMatch(/^plain: /m);
    await expect(
      bench.call('edit_project', {
        project: PROJECT,
        add: { zones: [{ id: 'x', xStart: 0, xEnd: 4 }] },
      }),
    ).rejects.toThrow('widthStart: is needed for this shape');
  });

  it('changes a field that the file lacks, and leaves no default behind', async () => {
    const turned = await edit({ set: { ...at('orientationDeg', 30), ...at('shape', 'ring') } });
    expect(zoneIn(turned, FLOOR.id)).toEqual({ ...FLOOR, orientationDeg: 30, shape: 'ring' });
    const broken = await edit({ set: at('breaks', [{ d: 6, z: 0 }]) });
    expect(zoneIn(broken, FLOOR.id)).toMatchObject({ shape: 'ring', breaks: [{ d: 6, z: 0 }] });
    const back = await edit({
      set: { ...at('orientationDeg', 0), ...at('shape', 'trapezoid'), ...at('breaks', []) },
    });
    expect(zoneIn(back, FLOOR.id)).toStrictEqual(FLOOR);
  });

  it('refuses values that the app would take as absent', async () => {
    const before = readFileSync(path.join(bench.root, PROJECT), 'utf8');
    for (const [field, value] of [
      ['shape', 'circle'],
      ['sweepDeg', 0],
      ['sweepDeg', 400],
      ['innerRadiusM', -1],
      ['straightSide', 'up'],
      ['breaks', [{ d: 2 }]],
      ['breaks', [{ d: -2, z: 1 }]],
    ] as const) {
      await expect(
        edit({ set: at(field, value) }),
        `${field} ${JSON.stringify(value)}`,
      ).rejects.toThrow(`${FLOOR.id}.${field}`);
    }
    expect(readFileSync(path.join(bench.root, PROJECT), 'utf8')).toBe(before);
  });

  it('warns of two zones on the same ground and of breaks behind the back', async () => {
    const { warnings } = await edit({
      add: {
        zones: [
          {
            id: 'side',
            xStart: 10,
            xEnd: 18,
            yCenter: 0,
            widthStart: 4,
            breaks: [{ d: 20, z: 1 }],
          },
          { id: 'balcony', xStart: 14, xEnd: 18, widthStart: 6, zStart: 4 },
        ],
      },
    });
    expect(warnings).toContain(
      `The zones ${FLOOR.id} and side share 32 m²: there, only the higher one counts.`,
    );
    expect(warnings.filter((text) => text.includes('share'))).toHaveLength(1);
    expect(warnings).toContain(
      'The zone side is 8 m deep: its breaks at d = 20 m count for nothing.',
    );
  });

  it('says which part of a zone beyond the venue counts, as the app does', async () => {
    const { warnings } = await edit({ set: { 'venue.xMin': 30, 'venue.xMax': 40 } });
    expect(warnings).toContain(
      `The zone ${FLOOR.id}: This zone is outside the venue: it is not on the map and not counted. ` +
        'Enlarge the venue or move the zone. Edges: venue.xMin, xMax, yMin, yMax.',
    );
  });

  it('says which values do nothing for the shape of a zone', async () => {
    const notes = async (request: object): Promise<string> =>
      (await bench.call('edit_project', { project: PROJECT, ...request })).text;
    const onTrapezoid = await notes({
      set: { ...at('sweepDeg', 60), ...at('innerRadiusM', 8), ...at('straightSide', 'right') },
    });
    for (const field of ['sweepDeg', 'innerRadiusM', 'straightSide']) {
      expect(onTrapezoid).toContain(`${FLOOR.id}.${field} does nothing for a trapezoid.`);
    }
    const added = await notes({
      add: { zones: [{ id: 'fan', xStart: 30, xEnd: 40, shape: 'sector', widthStart: 8 }] },
    });
    expect(added).toContain('fan.widthStart does nothing for a circular sector.');
    expect(added).not.toContain('fan.xStart');
    expect(await notes({ set: at('zEnd', 1) })).not.toContain('does nothing');
  });

  it('says the measures and the size of a zone whose shape it changes', async () => {
    const { text } = await bench.call('edit_project', {
      project: PROJECT,
      set: at('shape', 'ring'),
    });
    // 17 m deep and 12 m wide; then 90° of a ring from 5 m on
    expect(text).toContain(
      `${FLOOR.id} is now a ring sector: 90° wide, inner radius 5 m, 17 m deep, 360 m² (before 204 m²).`,
    );
    const back = await bench.call('edit_project', {
      project: PROJECT,
      set: at('shape', 'trapezoid'),
    });
    expect(back.text).toContain(
      `${FLOOR.id} is now a trapezoid: front width 12 m, back width 12 m, 17 m deep, 204 m² (before 360 m²).`,
    );
  });

  it('spreads the points of a section over a floor with breaks', async () => {
    await edit({ set: { ...at('zEnd', 1.1), ...at('breaks', [{ d: 6, z: 0 }]) } });
    const { points } = await bench.run<{ points: { x: number; z: number }[] }>('evaluate_points', {
      project: PROJECT,
      section: { y: 0, count: 18 },
    });
    // 17 m deep from 1.5 m, 10 % up from 7.5 m on
    expect(points).toHaveLength(18);
    points.forEach(({ x, z }, i) => {
      expect(x).toBeCloseTo(1.5 + i, 2);
      expect(z).toBeCloseTo(1.65 + Math.max(0, i - 6) * 0.1, 2);
    });
  });
});
