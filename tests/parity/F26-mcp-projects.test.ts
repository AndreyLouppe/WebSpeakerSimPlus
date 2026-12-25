// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * F26 · MCP server (docs/parity/features/F26-mcp-server.md): the project files.
 *
 * AC2, the part without a browser: a project made only with the tools is valid and opens.
 * AC3: names of values. AC4: all or nothing, what the tools do not know is kept, and no file is
 * replaced without permission.
 */

import fs from 'node:fs';
import { computeSpeedOfSoundMpS } from 'stagebus/acoustics';
import { validateWssProjectV1 } from 'stagebus/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ProjectStore } from '../../src/model/project-store.js';
import { expandSubwooferArray } from '../../src/physics/sub-array-designer.js';
import type { Vec3 } from '../../src/physics/transform3d.js';
import { evaluateVirtualMic } from '../../src/physics/virtual-mic-solver.js';
import {
  Workbench,
  demoProject,
  expectNear,
  legacyProject,
  openInApp,
  type Args,
  type Changes,
  type EditResult,
  type PointsResult,
  type ProjectInfo,
  type ProjectJson,
} from './F26-mcp-workbench.js';

const FILE = 'club.wss-project.json';

let bench: Workbench;
beforeEach(() => {
  bench = new Workbench();
});
afterEach(() => bench.dispose());

/** Writes `project`, edits it, and gives what the file then holds. */
async function edit(
  project: ProjectJson,
  args: Args,
): Promise<{ after: ProjectJson; data: EditResult; text: string }> {
  bench.write(FILE, project);
  const { data, text } = await bench.call('edit_project', { project: FILE, ...args });
  return { after: bench.json(FILE), data: data as EditResult, text };
}

/** Everything in a file except the time at which it was written. */
function content(project: ProjectJson): ProjectJson {
  return { ...project, exportedAtIso: '' };
}

/** Holder and last key of a path such as `scene.pointSources.0.position.z`. */
function locate(root: object, path: string): [Record<string, unknown>, string] {
  const keys = path.split('.');
  const last = keys.pop() as string;
  let holder = root as Record<string, unknown>;
  for (const key of keys) holder = holder[key] as Record<string, unknown>;
  return [holder, last];
}

describe('F26 AC3: names of values', () => {
  it.each([
    { name: 'ps-main-l.position.z', value: 4.1, at: 'scene.pointSources.0.position.z' },
    { name: 'surf-floor.xEnd', value: 18, at: 'scene.surfaces.0.xEnd' },
    { name: 'colormap.palette', value: 'viridis', at: 'colormap.palette' },
    { name: 'scene.driveOffsetDb', value: -3, at: 'scene.driveOffsetDb' },
    {
      name: 'ps-main-l.tiltDeg',
      full: 'ps-main-l.orientation.tiltDeg',
      value: -9,
      at: 'scene.pointSources.0.orientation.tiltDeg',
    },
    {
      name: 'sa-center-cardioid.x',
      full: 'sa-center-cardioid.origin.x',
      value: 0.7,
      at: 'scene.subArrays.0.origin.x',
    },
    {
      name: 'grp-subs.lowPass.frequencyHz',
      full: 'grp-subs.dsp.lowPass.frequencyHz',
      value: 80,
      at: 'scene.dspGroups.2.dsp.lowPass.frequencyHz',
    },
    {
      name: 'scene.temperatureCelsius',
      full: 'scene.atmosphere.temperatureCelsius',
      value: 28,
      at: 'scene.atmosphere.temperatureCelsius',
    },
  ])('$name changes that value and nothing else', async ({ name, full = name, value, at }) => {
    const expected = legacyProject();
    const [holder, key] = locate(expected, at);
    const old = holder[key];
    holder[key] = value;
    const { after, data } = await edit(legacyProject(), { set: { [name]: value } });
    expect(content(after)).toEqual(content(expected));
    expect(data.changes).toEqual([{ name: full, before: old, after: value }]);
  });

  it('lists what is possible when a name is ambiguous or unknown', async () => {
    const project = legacyProject();
    bench.write(FILE, project);
    const refuse = (name: string): Promise<string> =>
      bench.failure('edit_project', { project: FILE, set: { [name]: 80 } });

    const ambiguous = await refuse('grp-subs.frequencyHz');
    expect(ambiguous).toContain('highPass.frequencyHz');
    expect(ambiguous).toContain('lowPass.frequencyHz');
    expect(await refuse('grp-subs.dsp.delay')).toContain('delayMs');
    const unknown = await refuse('subs.dsp.delayMs');
    const { surfaces, dspGroups, pointSources, subArrays, virtualMics } = project.scene;
    for (const list of [surfaces, dspGroups, pointSources, subArrays, virtualMics]) {
      for (const { id } of list) expect(unknown).toContain(id);
    }
  });

  it('reads IDs that contain dots, also when one begins like the name of another value', async () => {
    const project = legacyProject();
    project.scene.dspGroups[2].id = 'subs';
    project.scene.subArrays[0].dspGroupId = 'subs';
    project.scene.virtualMics[0].id = 'mic.v1.foh';
    project.scene.virtualMics[1].id = 'subs.dsp';
    const { after } = await edit(project, {
      set: {
        'mic.v1.foh.position.x': 12,
        'mic.v1.foh.y': 2,
        'subs.dsp.delayMs': 3,
        'subs.dsp.x': 4,
      },
    });
    expect(after.scene.virtualMics[0].position).toMatchObject({ x: 12, y: 2 });
    expect(after.scene.dspGroups[2].dsp.delayMs).toBe(3);
    expect(after.scene.virtualMics[1].position.x).toBe(4);
  });

  it('tells two objects with the same ID apart by their fields, and refuses what fits both', async () => {
    const project = legacyProject();
    project.scene.dspGroups[2].id = 'subs';
    project.scene.subArrays[0].id = 'subs';
    project.scene.subArrays[0].dspGroupId = 'subs';
    const { after } = await edit(project, { set: { 'subs.boxCount': 6, 'subs.dsp.delayMs': 3 } });
    expect(after.scene.subArrays[0].boxCount).toBe(6);
    expect(after.scene.dspGroups[2].dsp.delayMs).toBe(3);

    const text = bench.text(FILE);
    await bench.failure('edit_project', { project: FILE, set: { 'subs.name': 'Subwoofers' } });
    await bench.failure('edit_project', { project: FILE, remove: ['subs'] });
    expect(bench.text(FILE)).toBe(text);
  });

  it('changes the venue as the app does: both views, and the section kept inside', async () => {
    const project = legacyProject();
    project.scene.sectionBounds.sliceYM = 7;
    const app = new ProjectStore(legacyProject().scene);
    app.setSliceYM(7);
    app.setVenueBounds({ xMin: -8, xMax: 26, yMax: 6.5, zMax: 7 });
    const { after } = await edit(project, {
      set: { 'venue.xMin': -8, 'venue.xMax': 26, 'venue.yMax': 6.5, 'venue.zMax': 7 },
    });
    expect(after.scene.planBounds).toEqual(app.scene.planBounds);
    expect(after.scene.sectionBounds).toEqual(app.scene.sectionBounds);
    expect(after.scene.sectionBounds.sliceYM).toBe(6.5);
  });
});

describe('F26 AC4: all or nothing', () => {
  const GOOD: Changes = { 'ps-main-l.position.z': 4.2, 'grp-subs.dsp.gainDb': 1 };
  const MIC = { position: { x: 5, y: 0, z: 1.2 } };

  it('removes, then adds, then sets', async () => {
    const { after, data } = await edit(legacyProject(), {
      remove: ['mic-front'],
      add: { mics: [{ id: 'mic-front', ...MIC }] },
      set: { ...GOOD, 'mic-front.position.y': 2 },
    });
    expect(after.scene.pointSources[0].position.z).toBe(4.2);
    expect(after.scene.dspGroups[2].dsp.gainDb).toBe(1);
    expect(after.scene.virtualMics.find((mic) => mic.id === 'mic-front')?.position).toEqual({
      x: 5,
      y: 2,
      z: 1.2,
    });
    expect([data.added, data.removed]).toEqual([['mic-front'], ['mic-front']]);
    expect(bench.files()).toEqual([FILE]);
  });

  // The other changes of each call are those that succeed above.
  it.each<[string, Args]>([
    ['an unknown object', { set: { ...GOOD, 'ps-nope.position.z': 1 } }],
    ['an unknown field', { set: { ...GOOD, 'ps-main-l.position.height': 1 } }],
    ['a name with two meanings', { set: { ...GOOD, 'grp-subs.topology': 'off' } }],
    ['text for a number', { set: { ...GOOD, 'ps-main-l.position.x': 'left' } }],
    ['an unknown filter', { set: { ...GOOD, 'grp-subs.dsp.lowPass.topology': 'brickwall' } }],
    ['half a box', { set: { ...GOOD, 'sa-center-cardioid.boxCount': 2.5 } }],
    ['an unknown loudspeaker', { set: { ...GOOD, 'ps-main-l.speakerId': 'nope' } }],
    ['an unknown group', { set: { ...GOOD, 'ps-main-l.dspGroupId': 'nope' } }],
    ['an unknown object to remove', { set: GOOD, remove: ['mic-front', 'nope'] }],
    ['an ID in use', { set: GOOD, add: { mics: [{ id: 'grp-subs', ...MIC }] } }],
    ['an ID with a dot', { set: GOOD, add: { mics: [{ id: 'mic.a', ...MIC }] } }],
    ['a reserved ID', { set: GOOD, add: { mics: [{ id: 'venue', ...MIC }] } }],
    [
      'a new source of an unknown loudspeaker',
      { set: GOOD, add: { sources: [{ id: 'a', speakerId: 'nope', position: MIC.position }] } },
    ],
    ['a missing loudspeaker file', { set: GOOD, add: { speakers: [{ file: 'nope.frd' }] } }],
    [
      'a misspelt field in a new object',
      { set: GOOD, add: { zones: [{ id: 'a', xStart: 1, xEnd: 3, widthStart: 2, widht: 3 }] } },
    ],
    ['an unknown argument', { set: GOOD, delete: ['mic-front'] }],
  ])('writes nothing when a call has %s', async (_mistake, args) => {
    bench.write(FILE, legacyProject());
    const text = bench.text(FILE);
    await bench.failure('edit_project', { project: FILE, ...args });
    expect(bench.text(FILE)).toBe(text);
    expect(bench.files()).toEqual([FILE]);
  });

  it('keeps fields it does not know and stored loudspeakers as they are', async () => {
    const project = legacyProject();
    Object.assign(project, { futureList: [{ id: 'x', share: 0.1 }] });
    Object.assign(project.scene, { futureRoom: { absorption: [0.1, 0.25] } });
    Object.assign(project.scene.pointSources[0], { futureRigging: { pins: 3 } });
    Object.assign(project.scene.dspGroups[2].dsp, { futureLimiter: { thresholdDb: -3.3 } });
    Object.assign(project.colormap, { futureLegend: 'wide' });
    Object.assign(project.customSpeakers[0], { futureWeightKg: 41.7 });
    // Not a 32-bit value: it changes if the loudspeaker goes through the arrays of the app.
    project.customSpeakers[0].balloon.attenuationDb[2] = -0.1;
    const expected = structuredClone(project);
    expected.scene.pointSources[0].position.z = 4.2;
    expected.scene.dspGroups[2].dsp.gainDb = 1;

    // In place: the same project, with its ID.
    const { after } = await edit(project, { set: GOOD });
    expect(content(after)).toEqual(content(expected));
    expect(JSON.stringify(after.customSpeakers)).toBe(JSON.stringify(project.customSpeakers));

    // In a new file: another project for the app, with an ID of its own.
    await bench.run('create_project', { project: 'copy.wss-project.json', from: FILE });
    await bench.run('edit_project', { project: FILE, set: GOOD, saveAs: 'saved.wss-project.json' });
    const [copy, saved] = ['copy', 'saved'].map((name) => bench.json(`${name}.wss-project.json`));
    for (const file of [copy, saved]) {
      expect(file.scene.id).toMatch(/^proj-./);
      const { id, name } = file.scene;
      expect(content(file)).toEqual({
        ...content(expected),
        scene: { ...expected.scene, id, name },
      });
      expect(JSON.stringify(file.customSpeakers)).toBe(JSON.stringify(project.customSpeakers));
    }
    expect(copy.scene.id).not.toBe(saved.scene.id);
  });

  it('replaces no file without permission, and writes projects only to project files', async () => {
    const other = 'other.wss-project.json';
    bench.write(FILE, legacyProject());
    bench.write(other, demoProject('theater-raked-balcony'));
    bench.write('notes.txt', 'my notes');
    bench.write('map.png', 'my picture');
    const read = (): string[] =>
      [FILE, other, 'notes.txt', 'map.png'].map((file) => bench.text(file));
    const before = read();

    await bench.failure('create_project', { project: other });
    await bench.failure('edit_project', { project: FILE, set: GOOD, saveAs: other });
    await bench.failure('render_view', { project: FILE, saveAs: 'map.png' });
    // Refused, or written beside: in both cases these files stay as they are.
    for (const [tool, args] of [
      ['create_project', { project: 'notes.txt' }],
      ['edit_project', { project: FILE, set: GOOD, saveAs: 'notes.txt' }],
      ['render_view', { project: FILE, saveAs: FILE }],
    ] as const) {
      await bench.call(tool, { ...args, overwrite: true }).catch(() => null);
    }
    expect(read()).toEqual(before);

    await bench.run('edit_project', { project: FILE, set: GOOD, saveAs: other, overwrite: true });
    expect(bench.json(other).scene.pointSources[0].position.z).toBe(4.2);
    expect(bench.text(FILE)).toBe(before[0]);
    await bench.run('render_view', { project: FILE, saveAs: 'map.png', overwrite: true });
    expect(bench.text('map.png').slice(1, 4)).toBe('PNG');
  });

  it('never quotes a file that is not a project', async () => {
    const marker = 'MARKER7f3a';
    const project = 'secret.wss-project.json';
    for (const secret of [
      `${marker} is my password`,
      `{"format":"wss-project-v1","scene":"${marker}`,
      JSON.stringify({ [marker]: marker, token: marker }),
      JSON.stringify({ ...legacyProject(), format: marker }),
      JSON.stringify({ ...legacyProject(), scene: { id: marker, bandSelection: marker } }),
    ]) {
      bench.write(project, secret);
      bench.write('secret.json', secret);
      bench.write(FILE, legacyProject());
      for (const [tool, args] of [
        ['describe_project', { project }],
        ['edit_project', { project, set: GOOD }],
        ['evaluate_coverage', { project }],
        ['list_speakers', { project }],
        ['create_project', { project: 'new.wss-project.json', from: project }],
        ['edit_project', { project: FILE, add: { speakers: [{ file: 'secret.json' }] } }],
      ] as const) {
        expect(await bench.failure(tool, args)).not.toContain(marker);
      }
      expect(bench.text(project)).toBe(secret);
    }
  });
});

describe('F26: objects', () => {
  it('adds, changes and removes every kind of object, and is then back at the start', async () => {
    const { after, data } = await edit(legacyProject(), {
      add: {
        speakers: [
          {
            spec: {
              id: 'own-top',
              name: 'Own top',
              category: 'point-source',
              low3dBHz: 60,
              high3dBHz: 18000,
              maxContinuousSpl1mDb: 126,
            },
          },
        ],
        groups: [
          {
            id: 'delays',
            dsp: { delayMs: 12, highPass: { topology: 'linkwitz-riley-24', frequencyHz: 120 } },
          },
        ],
        sources: [
          {
            id: 'delay-l',
            speakerId: 'own-top',
            dspGroupId: 'delays',
            position: { x: 8, y: 3, z: 3.5 },
          },
        ],
        subArrays: [
          {
            id: 'rear-subs',
            speakerId: 'builtin-sub-15-reflex',
            dspGroupId: 'delays',
            mode: 'broadside',
            boxCount: 2,
            origin: { x: 1, y: 0, z: 0.3 },
          },
        ],
        zones: [{ id: 'bar', xStart: 14, xEnd: 18, widthStart: 1, yCenter: 6.4 }],
        mics: [{ id: 'mic-bar', position: { x: 16, y: 5, z: 1.2 } }],
      },
    });
    const ids = ['own-top', 'delays', 'delay-l', 'rear-subs', 'bar', 'mic-bar'];
    expect([...data.added].sort()).toEqual([...ids].sort());
    expect(data.storedSpeakers).toEqual(['legacy-tiny-sub', 'own-top']);
    expect(validateWssProjectV1(after).issues).toEqual([]);
    expect(after.scene.dspGroups[3].dsp).toMatchObject({
      delayMs: 12,
      gainDb: 0,
      muted: false,
      highPass: { topology: 'linkwitz-riley-24', frequencyHz: 120 },
      lowPass: { topology: 'off' },
      eqBands: [],
    });
    expect(after.scene.surfaces[2]).toMatchObject({ role: 'audience', enabled: true, widthEnd: 1 });

    const set = {
      'delays.dsp.gainDb': -2,
      'delay-l.position.z': 3,
      'rear-subs.boxCount': 3,
      'bar.xEnd': 17,
      'mic-bar.position.y': 4.5,
    };
    const changed = await bench.run<EditResult>('edit_project', { project: FILE, set });
    expect(Object.fromEntries(changed.changes.map(({ name, after }) => [name, after]))).toEqual(
      set,
    );
    const { scene } = bench.json(FILE);
    expect([scene.pointSources[2].position.z, scene.subArrays[1].boxCount]).toEqual([3, 3]);
    expect(changed.scene).toEqual(scene);

    const last = await bench.run<EditResult>('edit_project', {
      project: FILE,
      remove: ['delay-l', 'rear-subs', 'delays', 'own-top', 'bar', 'mic-bar'],
    });
    expect([...last.removed].sort()).toEqual([...ids].sort());
    expect(content(bench.json(FILE))).toEqual(content(legacyProject()));
  });

  it('keeps groups and loudspeakers in use, and the last group', async () => {
    bench.write(FILE, legacyProject());
    const text = bench.text(FILE);
    for (const id of ['grp-subs', 'legacy-tiny-sub']) {
      const message = await bench.failure('edit_project', { project: FILE, remove: [id] });
      expect(message).toContain('sa-center-cardioid'); // what uses it
    }
    expect(bench.text(FILE)).toBe(text);

    await bench.run('create_project', { project: 'new.wss-project.json' });
    await bench.failure('edit_project', { project: 'new.wss-project.json', remove: ['main'] });
  });

  it('extends the venue around a zone that leaves it, and says so', async () => {
    const zone = { id: 'terrace', xStart: 21, xEnd: 29, widthStart: 20 };
    const added = await edit(legacyProject(), { add: { zones: [zone] } });
    const moved = await edit(legacyProject(), {
      set: { 'surf-floor.xEnd': 29, 'surf-floor.widthEnd': 20 },
    });
    for (const { after, text } of [added, moved]) {
      const { planBounds, sectionBounds } = after.scene;
      expect(planBounds.xMax).toBeGreaterThanOrEqual(29);
      expect(planBounds.yMin).toBeLessThanOrEqual(-10);
      expect(planBounds.yMax).toBeGreaterThanOrEqual(10);
      expect([sectionBounds.xMin, sectionBounds.xMax]).toEqual([-5, planBounds.xMax]);
      expect(text).toMatch(/venue/i);
    }
  });

  it('fills in equaliser bands, reads band names, and puts a microphone at ear height', async () => {
    const project = demoProject('theater-raked-balcony');
    project.scene.defaultListenerHeightM = 1.5;
    const { after } = await edit(project, {
      set: {
        'grp-proscenium.dsp.eqBands': [
          { type: 'peaking', frequencyHz: 250, gainDb: -3 },
          { type: 'highshelf', frequencyHz: 8000 },
        ],
        'scene.bandSelection': 63,
      },
      add: {
        mics: [
          { id: 'on-the-rake', position: { x: 13, y: 0 } },
          { id: 'nowhere', position: { x: 27, y: 9 } },
        ],
      },
    });
    const { eqBands } = after.scene.dspGroups[0].dsp;
    expect(eqBands).toMatchObject([
      { type: 'peaking', frequencyHz: 250, gainDb: -3, enabled: true, q: 1 },
      { type: 'highshelf', frequencyHz: 8000, gainDb: 0, enabled: true, q: 1 },
    ]);
    expect(new Set(eqBands.map((band) => band.id || 'missing')).size).toBe(2);
    expect(after.scene.bandSelection).toMatchObject({ kind: 'single', frequencyHz: 63 });
    expect(after.scene.bandSelection).toHaveProperty('bandwidthOctaves', 1 / 3);

    // Half way along the orchestra: floor at 1.3 m, ears 1.2 m above it.
    const heights = after.scene.virtualMics.slice(-2).map((mic) => mic.position.z);
    expect(heights[0]).toBeCloseTo(2.5, 9);
    expect(heights[1]).toBe(1.5);

    await bench.run('edit_project', {
      project: FILE,
      set: { 'grp-proscenium.eqBands': [], 'scene.bandSelection': 'C' },
    });
    const { scene } = bench.json(FILE);
    expect(scene.dspGroups[0].dsp.eqBands).toEqual([]);
    expect(scene.bandSelection).toMatchObject({
      kind: 'band-average',
      minHz: 31.5,
      maxHz: 16000,
      weighting: 'C',
      spectrumShape: 'pink',
    });
  });

  it('lists every box of the arrays, and warns about those among the listeners', async () => {
    const project = demoProject('festival-endfire-delays');
    const [endFire] = project.scene.subArrays;
    project.scene.subArrays.push(
      { ...endFire, id: 'arc', mode: 'delay-arc', boxCount: 5 },
      { ...endFire, id: 'heart', mode: 'cardioid-csa', boxCount: 6 },
    );
    bench.write(FILE, project);
    const { boxes, scene } = await bench.run<ProjectInfo>('describe_project', { project: FILE });
    const speed = computeSpeedOfSoundMpS(scene.atmosphere);
    const expected = scene.subArrays.flatMap((array) => expandSubwooferArray(array, speed));
    expect(expected.length).toBeGreaterThan(11);
    expect(boxes).toHaveLength(expected.length);
    expected.forEach((box, i) => {
      const { position, orientation, trimGainDb, trimDelayMs, ...rest } = box;
      expect(boxes[i]).toMatchObject(rest); // loudspeaker, group, polarity
      expectNear(boxes[i].trimGainDb, trimGainDb);
      expectNear(boxes[i].trimDelayMs, trimDelayMs);
      expectNear(boxes[i].orientation.azimuthDeg, orientation.azimuthDeg);
      for (const axis of ['x', 'y', 'z'] as const) {
        expectNear(boxes[i].position[axis], position[axis]);
      }
    });

    // Four boxes in a line from x = 0.5 m. The zone starts at 1.5 m and is 12 m wide; ears at 1.65 m.
    bench.write(FILE, demoProject('club-cardioid-pa'));
    const line = 'sa-center-cardioid';
    for (const [set, warned] of [
      [{ spacingM: 0.45 }, false], // up to 1.85 m: less than 0.5 m behind the front edge
      [{ spacingM: 0.55 }, true], // up to 2.15 m
      [{ spacingM: 0.55, 'origin.z': 1.8 }, false], // over the ears
      [{ spacingM: 0.55, 'origin.y': 6.5 }, false], // beside the zone
    ] as [Changes, boolean][]) {
      const changes = Object.entries({ mode: 'end-fire', ...set });
      const named = Object.fromEntries(changes.map(([key, value]) => [`${line}.${key}`, value]));
      const { warnings } = await bench.run<ProjectInfo>('describe_project', {
        project: FILE,
        set: named,
      });
      const about = warnings.filter((text) => /surf-floor|Main Standing Floor/.test(text));
      expect(about.length > 0, `${JSON.stringify(set)}: ${warnings.join()}`).toBe(warned);
    }
  });

  it('starts from nothing, from a demo venue or from a project', async () => {
    const empty = await bench.run<ProjectInfo>('create_project', {
      project: FILE,
      name: 'Gymnasium',
    });
    expect(empty.project).toBe(bench.path(FILE));
    expect(empty.scene).toEqual(bench.json(FILE).scene);
    expect(empty.scene.name).toBe('Gymnasium');
    expect(empty.scene.id).toMatch(/^proj-./);
    expect(empty.scene.dspGroups.map((group) => group.id)).toEqual(['main']);
    expect(empty.scene.reflectors).toMatchObject([
      { normal: { x: 0, y: 0, z: 1 }, offset: 0, enabled: true },
    ]);
    const { xMin, xMax, yMin, yMax } = empty.scene.planBounds;
    expect([xMax - xMin, yMax - yMin]).toEqual([25, 16]);
    expect(empty.scene).toMatchObject({
      surfaces: [],
      pointSources: [],
      subArrays: [],
      virtualMics: [],
    });

    const demo = await bench.run<ProjectInfo>('create_project', {
      project: 'demo.wss-project.json',
      from: 'theater-raked-balcony',
    });
    const venue = demoProject('theater-raked-balcony').scene;
    expect(demo.scene).toEqual({ ...venue, id: demo.scene.id, name: demo.scene.name });
    expect(demo.scene.id).toMatch(/^proj-./);
    expect(demo.scene.id).not.toBe(empty.scene.id);

    const unknown = await bench.failure('create_project', {
      project: 'x.wss-project.json',
      from: 'theatre',
    });
    expect(unknown).toContain('theater-raked-balcony');

    // A project by its name alone, and a new name in the same file or in a copy.
    await bench.run('edit_project', { project: 'demo.wss-project.json', name: 'Theatre' });
    const { scene } = bench.json('demo.wss-project.json');
    expect(scene).toEqual({ ...demo.scene, name: 'Theatre' });
    const copy = await bench.run<ProjectInfo>('create_project', {
      project: 'copy.wss-project.json',
      from: 'demo',
      name: 'Tour',
    });
    expect(copy.scene).toEqual({ ...scene, id: copy.scene.id, name: 'Tour' });
    expect(bench.files()).toEqual(['copy.wss-project.json', 'demo.wss-project.json', FILE].sort());
  });

  it('shows a trial without writing it, and which loudspeakers are in the file', async () => {
    bench.write(FILE, legacyProject());
    const text = bench.text(FILE);
    const trial = await bench.run<ProjectInfo>('describe_project', {
      project: FILE,
      set: { 'ps-main-l.z': 5 },
    });
    expect(trial.scene.pointSources[0].position.z).toBe(5);
    expect(trial.storedSpeakers).toEqual(['legacy-tiny-sub']);
    expect(bench.text(FILE)).toBe(text);

    const { speakers } = await bench.run<{ speakers: { id: string; stored: boolean }[] }>(
      'list_speakers',
      { project: FILE },
    );
    expect(speakers.filter((speaker) => speaker.stored).map(({ id }) => id)).toEqual([
      'legacy-tiny-sub',
    ]);
    expect(speakers.map(({ id }) => id)).toContain('builtin-top-12-90x60');
  });
});

describe('F26: what edit_project refuses or says', () => {
  /** A call that fails and leaves the file as it was. */
  async function refused(args: Args): Promise<string> {
    const text = bench.text(FILE);
    const message = await bench.failure('edit_project', { project: FILE, ...args });
    expect(bench.text(FILE)).toBe(text);
    return message;
  }

  it('refuses an unknown field in an equaliser band', async () => {
    bench.write(FILE, demoProject('club-cardioid-pa'));
    const eqBands = [{ type: 'peaking', frequencyHz: 250, gain: -3 }];
    expect(await refused({ set: { 'grp-subs.dsp.eqBands': eqBands } })).toContain('gain');
    const groups = [{ id: 'extra', dsp: { eqBands } }];
    expect(await refused({ add: { groups } })).toContain('gain');
  });

  it('refuses a coordinate beyond 2,000 m', async () => {
    bench.write(FILE, demoProject('club-cardioid-pa'));
    const mic = (x: number) => ({ id: 'far', position: { x, y: 0, z: 1 } });
    await refused({ set: { 'ps-main-l.position.z': 3800 } });
    await refused({ add: { mics: [mic(-2001)] } });
    await refused({ add: { zones: [{ id: 'far', xStart: 1, xEnd: 12000, widthStart: 2 }] } });
    await bench.run('edit_project', { project: FILE, add: { mics: [mic(-2000)] } });
  });

  it('refuses a venue beyond 2,000 m', async () => {
    bench.write(FILE, demoProject('club-cardioid-pa'));
    await refused({ set: { 'venue.xMax': 16000 } }); // 16 m given in millimeters
  });

  it('needs the ID of a loudspeaker from a data sheet, and says when one is replaced', async () => {
    bench.write(FILE, demoProject('club-cardioid-pa'));
    const spec = {
      name: 'Own top',
      category: 'point-source',
      low3dBHz: 60,
      high3dBHz: 18000,
      maxContinuousSpl1mDb: 126,
    };
    expect(await refused({ add: { speakers: [{ spec }] } })).toMatch(/\bid\b/);

    const speakers = [{ spec: { ...spec, id: 'own-top' } }];
    const first = await bench.call('edit_project', { project: FILE, add: { speakers } });
    expect(first.text).not.toMatch(/replaced/i);
    const again = await bench.call('edit_project', { project: FILE, add: { speakers } });
    expect(again.text).toMatch(/own-top[^\n]*replaced|replaced[^\n]*own-top/i);
    expect(bench.json(FILE).customSpeakers.map(({ id }) => id)).toEqual(['own-top']);
  });

  it('keeps the ground, which can be switched off', async () => {
    const project = demoProject('club-cardioid-pa');
    const [ground] = project.scene.reflectors;
    bench.write(FILE, project);
    expect(await refused({ remove: [ground.id] })).toContain('enabled');
    const set = { [`${ground.id}.enabled`]: false };
    await bench.run('edit_project', { project: FILE, set });
    expect(bench.json(FILE).scene.reflectors).toMatchObject([{ id: ground.id, enabled: false }]);
  });

  it.each(['colormap.minSplDb', 'colormap.maxSplDb'])(
    'switches the colour scale to manual with %s alone, and says so',
    async (name) => {
      const { after, data, text } = await edit(demoProject('club-cardioid-pa'), {
        set: { [name]: 100 },
      });
      expect(after.colormap.rangeMode).toBe('manual');
      expect(data.changes).toContainEqual({
        name: 'colormap.rangeMode',
        before: 'auto-21',
        after: 'manual',
      });
      expect(text).toContain('colormap.rangeMode');
    },
  );

  it('keeps the colour scale that the call names', async () => {
    const set = { 'colormap.minSplDb': 90, 'colormap.rangeMode': 'auto-21' };
    const { after } = await edit(demoProject('club-cardioid-pa'), { set });
    expect(after.colormap).toMatchObject({ minSplDb: 90, rangeMode: 'auto-21' });
  });
});

describe('F26: safety of files', () => {
  const SET: Changes = { 'ps-main-l.position.z': 4.2 };
  const change = { project: FILE, set: SET };

  it('accepts a byte order mark', async () => {
    bench.write(FILE, `\uFEFF${JSON.stringify(demoProject('club-cardioid-pa'))}`);
    await bench.run('describe_project', { project: FILE });
    await bench.run('edit_project', change);
    expect(openInApp(bench.text(FILE)).scene.pointSources[0].position.z).toBe(4.2);
  });

  it('does not replace a file that is read-only', async () => {
    bench.write(FILE, demoProject('club-cardioid-pa'));
    fs.chmodSync(bench.path(FILE), 0o444);
    const text = bench.text(FILE);
    expect(await bench.failure('edit_project', change)).toContain('read-only');
    expect(bench.text(FILE)).toBe(text);
    expect(bench.files()).toEqual([FILE]);
    // A copy can be written.
    await bench.run('edit_project', { ...change, saveAs: 'copy.wss-project.json' });
  });

  it.each([
    ['0664', 0o664],
    ['0600', 0o600],
  ])('keeps the permissions %s of the file it replaces', async (_name, mode) => {
    bench.write(FILE, demoProject('club-cardioid-pa'));
    fs.chmodSync(bench.path(FILE), mode);
    await bench.run('edit_project', change);
    expect(bench.json(FILE).scene.pointSources[0].position.z).toBe(4.2);
    expect(fs.statSync(bench.path(FILE)).mode & 0o777).toBe(mode);
  });

  it.each<[string, RegExp, (project: ProjectJson) => void]>([
    [
      'a filter of an unknown type',
      /topology/,
      ({ scene }) => {
        Object.assign(scene.dspGroups[0].dsp.highPass, { topology: 'brickwall' });
      },
    ],
    [
      'an equaliser of an unknown type',
      /type/,
      ({ scene }) => {
        const band = { id: 'a', enabled: true, type: 'tilt', frequencyHz: 500, gainDb: 3, q: 1 };
        Object.assign(scene.dspGroups[0].dsp, { eqBands: [band] });
      },
    ],
    [
      'a line break in an ID',
      /line break/,
      ({ scene }) => {
        scene.virtualMics[0].id = 'mic\nfoh';
      },
    ],
    [
      'an invisible character in an ID',
      /invisible/,
      ({ scene }) => {
        scene.surfaces[0].id = 'surf\u200Bfloor';
      },
    ],
  ])('refuses a project with %s', async (_case, reason, spoil) => {
    const project = demoProject('club-cardioid-pa');
    spoil(project);
    bench.write(FILE, project);
    const text = bench.text(FILE);
    for (const tool of ['describe_project', 'evaluate_coverage']) {
      expect(await bench.failure(tool, { project: FILE })).toMatch(reason);
    }
    await bench.failure('edit_project', change);
    expect(bench.text(FILE)).toBe(text);
  });
});

describe('F26: warnings of two boxes in one place', () => {
  /** Warnings that name both sources, when `second` is a copy of the first source moved to `at`. */
  async function about(
    other: string,
    at: (project: ProjectJson) => Promise<Vec3>,
  ): Promise<number> {
    const project = demoProject('club-cardioid-pa');
    const [first] = project.scene.pointSources;
    bench.write(FILE, project);
    const position = await at(project);
    project.scene.pointSources.push({ ...first, id: 'copy', mirrorLeftRight: false, position });
    bench.write(FILE, project);
    const { warnings } = await bench.run<ProjectInfo>('describe_project', { project: FILE });
    return warnings.filter((text) => text.includes(other) && /\bcopy\b/.test(text)).length;
  }

  it.each([
    ['of a loudspeaker', 1],
    ['of its mirrored twin', -1],
  ])('warns about a box in the place of that %s', async (_case, side) => {
    const place = (shift: number) => (project: ProjectJson) => {
      const { x, y, z } = project.scene.pointSources[0].position;
      expect(project.scene.pointSources[0].mirrorLeftRight).toBe(true);
      return Promise.resolve({ x: x + shift, y: side * y, z });
    };
    expect(await about('ps-main-l', place(0))).toBe(1);
    expect(await about('ps-main-l', place(0.5))).toBe(0);
  });

  it('warns about a box in the place of one of a sub array', async () => {
    const place = (shift: number) => async (): Promise<Vec3> => {
      const { boxes } = await bench.run<ProjectInfo>('describe_project', { project: FILE });
      const { x, y, z } = boxes[boxes.length - 1].position;
      return { x: x + shift, y, z };
    };
    expect(await about('sa-center-cardioid', place(0))).toBe(1);
    expect(await about('sa-center-cardioid', place(0.3))).toBe(0);
  });
});

describe('F26 AC2: a project made only with the tools', () => {
  it('passes the validator, opens in the app, and has the levels of the app', async () => {
    await bench.run('create_project', { project: FILE });
    await bench.run('edit_project', {
      project: FILE,
      add: {
        speakers: [
          {
            spec: {
              id: 'own-top',
              name: 'Own top',
              category: 'point-source',
              horizontalDispersionDeg: 80,
              low3dBHz: 60,
              high3dBHz: 18000,
              maxContinuousSpl1mDb: 128,
            },
          },
        ],
        groups: [
          { id: 'subs', dsp: { lowPass: { topology: 'linkwitz-riley-24', frequencyHz: 90 } } },
        ],
        sources: [
          {
            id: 'tops',
            speakerId: 'own-top',
            dspGroupId: 'main',
            position: { x: 0, y: 4, z: 3 },
            orientation: { azimuthDeg: -10, tiltDeg: -8, rollDeg: 0 },
            mirrorLeftRight: true,
          },
        ],
        subArrays: [
          {
            id: 'sub-row',
            speakerId: 'builtin-sub-18-reflex',
            dspGroupId: 'subs',
            mode: 'broadside',
            boxCount: 4,
            origin: { x: 0.5, y: 0, z: 0.35 },
          },
        ],
        zones: [{ id: 'floor', xStart: 2, xEnd: 18, widthStart: 12 }],
        mics: [
          { id: 'foh', position: { x: 12, y: 0 } },
          { id: 'side', position: { x: 6, y: 5 } },
        ],
      },
      set: {
        'main.highPass.topology': 'linkwitz-riley-24',
        'main.highPass.frequencyHz': 90,
      },
    });

    expect(validateWssProjectV1(bench.json(FILE)).issues).toEqual([]);
    // JSON writes a number that is not finite as null.
    expect(bench.text(FILE)).not.toContain('null');
    const { scene, speakers } = openInApp(bench.text(FILE));
    const { points } = await bench.run<PointsResult>('evaluate_points', {
      project: FILE,
      bands: ['A', 'C'],
    });
    const expected = scene.virtualMics.map((mic) => evaluateVirtualMic(mic, scene, speakers));
    expect(expected).toHaveLength(2);
    expected.forEach((mic, i) => {
      expect(mic.broadbandSplADb).toBeGreaterThan(80);
      expectNear(points[i].levels.dBA, mic.broadbandSplADb);
      expectNear(points[i].levels.dBC, mic.broadbandSplCDb);
    });
  });
});
