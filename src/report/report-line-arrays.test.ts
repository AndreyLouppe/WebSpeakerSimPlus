// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import type { SimulationSnapshot } from '../physics/sim-controller.js';
import { getBuiltinSpeakerMap } from '../library/builtin-speakers.js';
import { ProjectStore } from '../model/project-store.js';
import type { LineArrayInstance, ProjectScene } from '../model/project-types.js';
import { REPORT_SECTIONS, buildReportModel, listReportSections } from './report-model.js';

const ids = REPORT_SECTIONS.map(({ id }) => id);
const report = (scene: ProjectScene) =>
  buildReportModel(
    {
      scene,
      speakerMap: getBuiltinSpeakerMap(),
      snapshot: { planGrid: null, virtualMics: [] } as unknown as SimulationSnapshot,
      now: new Date(2026, 11, 26),
    },
    new Set(ids.filter((id) => id !== 'coverage' && id !== 'microphones')),
  );

/** The tables of a scene with one line array of three boxes. */
function tablesOf(patch: Partial<LineArrayInstance> = {}) {
  const store = new ProjectStore();
  const [box] = store.addLineArray().boxes;
  store.undo();
  const boxes = [0, 1.5, 4].map((splayDeg, i) => ({ ...box, splayDeg, gainDb: -i }));
  const { dspGroupId } = store.addLineArray({
    position: { x: 0, y: 4, z: 6 },
    tiltDeg: -3,
    boxes,
    trimGainDb: 1.5,
    trimDelayMs: 2,
    invertPolarity: true,
    ...patch,
  });
  store.updateDspGroup(dspGroupId, { dsp: { gainDb: -3, delayMs: 10, invertPolarity: false } });
  return report(store.scene).sections.find(({ id }) => id === 'line-arrays')!.tables;
}

describe('line arrays in the report', () => {
  it('leaves the report of a project without them as it was', () => {
    const { scene } = new ProjectStore();
    expect(listReportSections(scene).map(({ id }) => id)).toEqual(
      ids.filter((id) => id !== 'line-arrays'),
    );
    expect(report(scene).sections.map(({ id }) => id)).not.toContain('line-arrays');
  });

  it('gives the angles, places and totals of every box', () => {
    const [table] = tablesOf();
    const name = '8" Line Array Element 100°';
    expect(table.title).toBe('Line Array 1');
    expect(table.rows.map((row) => row.slice(2, 4))).toEqual([
      ['—', '-3.0'],
      ['1.5', '-4.5'],
      ['4.0', '-8.5'],
    ]);
    // Middle of the front: 0.125 m along the box, turned by 3°, from the front top edge
    expect(table.rows[0].slice(4, 7)).toEqual(['-0.01', '4.00', '5.88']);
    expect(table.rows.map((row) => row.slice(7))).toEqual([
      ['0.0', '-1.5', '12.00', 'Inverted'],
      ['-1.0', '-2.5', '12.00', 'Inverted'],
      ['-2.0', '-3.5', '12.00', 'Inverted'],
    ]);
    expect(table.rows[0][1]).toContain(name.slice(0, 18));
  });

  it('says how it hangs, that there is a twin, and that this is no rigging plan', () => {
    const [{ note }] = tablesOf();
    expect(note).toContain('Flown · 3 boxes');
    expect(note).toContain('Front top edge of the top box: X 0.00, Y 4.00, Z 6.00 m, azimuth 0.0°');
    expect(note).toContain('5.5° from the first box to the last');
    expect(note).toContain('Line Array 1 (Mirror): the same boxes');
    expect(note).toContain('Not a rigging plan');
    expect(note).not.toContain('To check');
    const [stacked] = tablesOf({ setup: 'stacked', mirrorLeftRight: false });
    expect(stacked.note).toContain('Ground-stacked · 3 boxes');
    expect(stacked.note).toContain('Front bottom edge of the lowest box');
    expect(stacked.note).not.toContain('the same boxes');
  });

  it('marks what is off, and what it does not know', () => {
    const [table] = tablesOf({ muted: true, boxes: [{ speakerId: 'gone', splayDeg: 0 }] });
    expect(table.title).toBe('Line Array 1 (off)');
    expect(table.rows[0].slice(0, 2)).toEqual(['1 (off)', 'Unknown model (gone)']);
    expect(table.note).toContain('1 box ·');
    expect(table.note).toContain('To check: Box 1: loudspeaker not in the library');
    expect(table.note).toContain('its size is unknown');
  });

  it('says that the boxes are generic, and names the side that hangs lower', () => {
    const zone = {
      id: 'riser',
      name: 'Riser',
      role: 'audience' as const,
      enabled: true,
      xStart: -1,
      xEnd: 10,
      yCenter: -4,
      widthStart: 2,
      widthEnd: 2,
      zStart: 3,
      zEnd: 3,
      earHeightM: 1.65,
    };
    const store = new ProjectStore();
    store.addLineArray({ position: { x: 0, y: 4, z: 6 }, mirrorLeftRight: true });
    const { note } = report({ ...store.scene, surfaces: [zone] }).sections.find(
      ({ id }) => id === 'line-arrays',
    )!.tables[0];
    expect(note).toContain('m above the floor (−Y side), height');
    expect(note).toContain('Generic model, not a product.');
  });
});
