// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** AC8 of `docs/parity/features/F09-section-plane.md`: the section through a loudspeaker, by the server. */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  resolveSectionPlane,
  withSectionAttachment,
  worldToSection,
} from '../src/model/section-plane.js';
import { demoProject, Workbench, type EditResult } from '../tests/parity/F26-mcp-workbench.js';

interface Points {
  readonly points: readonly { name: string; x: number; y: number; z: number }[];
  readonly section: object;
}

const bench = new Workbench();
const PROJECT = 'club.wss-project.json';
const demo = demoProject('club-cardioid-pa');
const MAIN = 'ps-main-l';

const edit = (request: object): Promise<EditResult> =>
  bench.run('edit_project', { project: PROJECT, ...request });
const read = (): string => readFileSync(path.join(bench.root, PROJECT), 'utf8');
const boundsOf = ({ scene }: EditResult): object => scene.sectionBounds;
const at = (field: string, value: unknown) => ({ [`scene.sectionBounds.${field}`]: value });
const sectionPicture = (request: object = {}) =>
  bench.call('render_view', { project: PROJECT, view: 'section', width: 400, ...request });
const describeIt = async (): Promise<string> =>
  (await bench.call('describe_project', { project: PROJECT })).text;

beforeEach(() => bench.write(PROJECT, demo));
afterAll(() => bench.dispose());

describe('the section in edit_project and describe_project', () => {
  it('follows an object, and lets go of it at its place', async () => {
    expect(await describeIt()).toContain('section at y 0 m\n');
    const { sectionBounds } = demo.scene;
    const attached = await edit({ set: at('attachedTo', MAIN) });
    expect(attached.scene.sectionBounds).toMatchObject({
      attachedTo: { kind: 'source', id: MAIN },
    });

    await edit({ set: { [`${MAIN}.position.x`]: 2, [`${MAIN}.orientation.azimuthDeg`]: -20 } });
    const text = await describeIt();
    expect(text).toContain(`section at -20° through x 2, y 4.5 m, following ${MAIN} (Main L)`);

    const freed = await edit({ set: at('attachedTo', '') });
    const place = { sliceYM: 4.5, throughXM: 2, angleDeg: -20 };
    expect(boundsOf(freed)).toEqual({ ...sectionBounds, ...place });
    const back = await edit({
      set: { 'scene.sectionBounds': { angleDeg: 0, throughXM: 0, sliceYM: 0 } },
    });
    expect(boundsOf(back)).toStrictEqual(sectionBounds);
  });

  it('is freed by a new angle and by the loss of its object, and says so', async () => {
    await edit({ set: at('attachedTo', MAIN) });
    const turned = await bench.call('edit_project', {
      project: PROJECT,
      set: at('angleDeg', 30),
      saveAs: 'turned',
    });
    expect(turned.text).toContain(
      `The section no longer follows ${MAIN}: it lies at 30° through x 0.4, y 4.5 m.`,
    );
    const { scene } = await edit({ remove: [MAIN] });
    expect(resolveSectionPlane(scene)).toMatchObject({ xM: 0.4, yM: 4.5, angleDeg: -12 });
    expect(scene.sectionBounds).not.toHaveProperty('attachedTo');
  });

  it('leaves a project alone whose section is not named', async () => {
    const { scene } = await edit({ set: { 'scene.driveOffsetDb': -3 } });
    expect(scene).toStrictEqual({ ...demo.scene, driveOffsetDb: -3 });
    await edit({ set: at('attachedTo', MAIN) });
    const later = await edit({ set: { 'scene.driveOffsetDb': -4 } });
    expect(boundsOf(later)).toEqual({
      ...demo.scene.sectionBounds,
      sliceYM: 4.5,
      throughXM: 0.4,
      angleDeg: -12,
      attachedTo: { kind: 'source', id: MAIN },
    });
  });

  it.each([
    [at('attachedTo', 'nobody'), /cannot go through "nobody".*IDs: .*ps-main-l/],
    [{ ...at('attachedTo', MAIN), ...at('angleDeg', 5) }, /give one of them/],
    [at('attachedTo', null), /attachedTo must be a string/],
    [at('angleDeg', 'north'), /angleDeg must be a number/],
    [at('throughXM', 1e9), /throughXM/],
  ])('refuses %j and writes nothing', async (set, message) => {
    const before = read();
    await expect(edit({ set })).rejects.toThrow(message);
    expect(read()).toBe(before);
  });
});

describe('the section in the other tools', () => {
  it('is drawn through a loudspeaker, with the levels of its plane', async () => {
    const { text, data } = await sectionPicture({ sectionThrough: MAIN });
    expect(text).toContain(`Section at -12° through x 0.4, y 4.5 m, following ${MAIN} (Main L)`);
    expect(data).toMatchObject({ section: { x: 0.4, y: 4.5, angleDeg: -12, through: MAIN } });
    const free = await sectionPicture({ sectionX: 0.4, sliceY: 4.5, sectionAngle: -12 });
    expect(free.data).toMatchObject({ section: { angleDeg: -12, through: null } });

    // The shape of the picture follows the way of the plane through the plan
    const across = await sectionPicture({ sectionAngle: 90 });
    const { planBounds: plan, sectionBounds: side } = demo.scene;
    const { widthPx, heightPx } = across.data as { widthPx: number; heightPx: number };
    const expected = (side.zMax - side.zMin) / (plan.yMax - plan.yMin);
    expect(heightPx / widthPx).toBeCloseTo(expected, 1);
  });

  it('draws at sliceY alone the plane along x, whatever the project shows', async () => {
    const alone = await sectionPicture({ sliceY: 2 });
    await edit({ set: at('attachedTo', MAIN) });
    const again = await sectionPicture({ sliceY: 2 });
    expect(again.text).toBe(alone.text);
    expect(again.text).toContain('Section at y 2 m');
    expect((await sectionPicture()).text).toContain(`following ${MAIN}`);
  });

  it('gives points in the plane through a loudspeaker', async () => {
    const run = (section: object): Promise<Points> =>
      bench.run('evaluate_points', { project: PROJECT, section });
    const through = await run({ through: MAIN, count: 5 });
    expect(through.points).toHaveLength(5);
    const scene = withSectionAttachment(demo.scene, { kind: 'source', id: MAIN });
    const plane = resolveSectionPlane(scene);
    for (const point of through.points) {
      const { d, offM } = worldToSection(plane, point);
      expect(offM).toBeCloseTo(0, 6);
      const named = Number(/ D (-?[\d.]+)$/.exec(point.name)?.[1]);
      expect(Math.abs(named - d)).toBeLessThan(0.01);
    }
    expect(through.section).toEqual({ x: 0.4, y: 4.5, angleDeg: -12, through: MAIN });

    const { text } = await bench.call('evaluate_points', {
      project: PROJECT,
      section: { through: MAIN, count: 2 },
    });
    expect(text).toContain('Start to end, ');
    const old = await bench.call('evaluate_points', { project: PROJECT, section: { count: 2 } });
    expect(old.text).toContain('Section at y 0 m.\nFront to back, ');
  });
});
