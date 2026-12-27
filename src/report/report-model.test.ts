// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Unit tests of `docs/parity/features/F12-report.md`: AC1 to AC4. */

import { DEFAULT_SOURCE_DSP_CONFIG } from 'stagebus/dsp';
import { describe, expect, it } from 'vitest';
import { pictureFileName } from '../export/picture-caption.js';
import { getBuiltinSpeakerMap } from '../library/builtin-speakers.js';
import { DEMO_VENUE_PRESETS } from '../library/demo-presets.js';
import { toggleSolo } from '../model/group-solo.js';
import { activateMembers, saveCurrentSet } from '../model/object-sets.js';
import type { ProjectScene } from '../model/project-types.js';
import { expandSubwooferArray } from '../physics/sub-array-designer.js';
import { withSectionAttachment } from '../model/section-plane.js';
import type { SimulationSnapshot } from '../physics/sim-controller.js';
import {
  buildOrientationMatrix,
  localToWorldVec3,
  type EulerOrientationDeg,
  type Vec3,
} from '../physics/transform3d.js';
import { renderReportHtml } from './report-html.js';
import {
  REPORT_SECTIONS,
  buildReportModel,
  computeBoxHeightRangeM,
  type ReportSectionId,
  type ReportSource,
  type ReportTable,
} from './report-model.js';

const club = DEMO_VENUE_PRESETS.find((p) => p.id === 'club-cardioid-pa')!.createScene();
const speakerMap = getBuiltinSpeakerMap();
const ALL = new Set(REPORT_SECTIONS.map((s) => s.id));

/** The fine map of the club demo, as far as the report reads it. */
const snapshot = {
  planGrid: {
    stats: {
      audienceSampleCount: 100,
      meanAudienceSplDb: 105.91,
      minAudienceSplDb: 99.12,
      maxAudienceSplDb: 110.58,
      stdDevAudienceDb: 2.21,
      homogeneityPlusMinus3DbPercent: 82.3,
      stageSampleCount: 10,
      meanStageSplDb: 102.04,
      audienceToStageRejectionDb: 3.87,
    },
  },
  virtualMics: [],
} as unknown as SimulationSnapshot;

function source(scene: ProjectScene): ReportSource {
  return { scene, speakerMap, snapshot, now: new Date(2026, 11, 24, 15, 4) };
}

function tables(scene: ProjectScene, id: ReportSectionId): readonly ReportTable[] {
  return buildReportModel(source(scene), new Set([id])).sections[0].tables;
}

function row(table: ReportTable, name: string): readonly string[] {
  const found = table.rows.find((r) => r[0] === name);
  expect(found, name).toBeDefined();
  return found!;
}

const cells = (text: string): string[] => text.split(', ');

describe('the club demo (AC1)', () => {
  it('writes the lines of the point sources', () => {
    const [table] = tables(club, 'sources');
    const main = cells(
      '0.40, 4.50, 3.80, -12.0, -11.0, 0.0, 3.46, 4.14, 0.0, 0.00, Normal, 0.0, 1.80, Normal',
    );
    expect(row(table, 'Main L').slice(3)).toEqual(main);
    const right = [...main];
    right[1] = '-4.50';
    right[3] = '12.0';
    expect(row(table, 'Main R').slice(3)).toEqual(right);
    expect(row(table, 'Front Fill R').slice(3)).toEqual(
      cells(
        '0.10, -1.60, 1.05, 0.0, 4.0, -90.0, 0.92, 1.18, 0.0, 0.00, Normal, -6.0, 3.40, Normal',
      ),
    );
  });

  it('writes a rear subwoofer, its heights rounded from their tie', () => {
    const [table] = tables(club, 'sub-arrays');
    expect(table.title).toBe('Center Cardioid Subs');
    expect(table.note).toMatch(
      /^Touring 18" Bass-Reflex Subwoofer · Cardioid Stack \(CSA\) · 4 boxes · Cardioid Sub Array\. /,
    );
    for (const { note } of [table, tables(club, 'sources')[0]]) {
      expect(note).toContain('X, Y and Z are those of the centre of the box.');
      expect(note).toContain('The totals include its DSP group.');
    }
    expect(tables(club, 'dsp-groups')[0].note).toContain('already in the totals');
    const box = speakerMap.get('builtin-sub-18-reflex')!;
    const range = computeBoxHeightRangeM(
      0.35,
      { azimuthDeg: 180, tiltDeg: 0, rollDeg: 0 },
      box.dimensionsMeters,
    );
    expect(range.lowestM).toBeCloseTo(0.005, 9);
    expect(range.highestM).toBeCloseTo(0.695, 9);
    expect(row(table, 'Center Cardioid Subs P1-Rear').slice(1)).toEqual(
      cells('0.08, -0.70, 0.35, 180.0, 0.01, 0.70, -1.0, 2.47, Inverted, 2.0, 2.47, Inverted'),
    );
  });

  it('always says how precise a broadband level is, and nothing for a single band', () => {
    const read = (patch: Partial<ProjectScene>) => ({
      band: tables({ ...club, ...patch }, 'conditions')[0].rows[0][1],
      last: tables({ ...club, ...patch }, 'coverage')[0].rows.at(-1),
    });
    expect(read({ broadbandPrecision: 1 })).toEqual({
      band: 'Broadband Pink (A-Weighted), as before (1 tone)',
      last: [
        'Precision',
        'As before, 1 tone per 1/3 octave. Within 3.3 dB at 999 places of 1000, 0.8 dB as a rule (dBA). Microphones are calculated apart and can differ from the map by more than 1.5 dB at single places.',
      ],
    });
    const bandSelection = { kind: 'single', frequencyHz: 1000 } as const;
    const single = read({ broadbandPrecision: 4, bandSelection });
    expect(single.band).toBe('1 kHz, pure tone');
    expect(single.last?.[0]).toBe('Audience minus stage');
  });

  it('writes the conditions and the coverage', () => {
    expect(tables(club, 'conditions')[0].rows.map((r) => r[1])).toEqual([
      'Broadband Pink (A-Weighted)',
      '-6.0 dB',
      '20.0 °C',
      '50 %',
      '101.3 kPa',
      '343.8 m/s',
      'On, factor 0.90',
      'Y = 0.0 m',
    ]);
    expect(tables(club, 'coverage')[0].rows.map((r) => r[1])).toEqual([
      '105.9 dBA',
      '99.1 dBA',
      '110.6 dBA',
      '2.2 dB',
      '82 %',
      '102.0 dBA',
      '3.9 dB',
      'Standard, 8 tones per 1/3 octave. Within 0.6 dB at 999 places of 1000, 0.15 dB as a rule (dBA). Microphones read about 0.3 dB lower than the map on average, and up to 1.5 dB off at single places.',
    ]);
  });

  it('says which sources were on, whatever is ticked', () => {
    expect(buildReportModel(source(club), ALL).activeTexts).toEqual([]);
    const subs = saveCurrentSet(
      activateMembers(club, 'source', [club.subArrays[0].id]),
      'source',
      'Subs & co',
    );
    const model = buildReportModel(source(subs), new Set());
    expect(model.activeTexts).toEqual(['Sources: Subs & co (1 of 3)']);
    expect(renderReportHtml(model, [])).toContain('Sources: Subs &amp; co (1 of 3)');
    expect(renderReportHtml({ ...model, activeTexts: [] }, [])).not.toContain('class="partial"');
  });

  it('names itself after the project and the day', () => {
    const model = buildReportModel(source(club), ALL);
    expect(model.title).toBe(`${club.name} - report 2026-12-24`);
  });
});

describe('computeBoxHeightRangeM (AC2)', () => {
  it('agrees with the eight rotated corners', () => {
    let seed = 12;
    const random = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let i = 0; i < 200; i++) {
      const orientation = {
        azimuthDeg: random() * 360 - 180,
        tiltDeg: random() * 180 - 90,
        rollDeg: random() * 360 - 180,
      };
      const size = { width: 0.2 + random(), height: 0.2 + random(), depth: 0.2 + random() };
      const basis = buildOrientationMatrix(orientation);
      const heights: number[] = [];
      for (const x of [-1, 1]) {
        for (const y of [-1, 1]) {
          for (const z of [-1, 1]) {
            const corner = {
              x: (x * size.depth) / 2,
              y: (y * size.width) / 2,
              z: (z * size.height) / 2,
            };
            heights.push(3 + localToWorldVec3(basis, corner).z);
          }
        }
      }
      const range = computeBoxHeightRangeM(3, orientation, size);
      expect(Math.abs(range.lowestM - Math.min(...heights))).toBeLessThan(0.001);
      expect(Math.abs(range.highestM - Math.max(...heights))).toBeLessThan(0.001);
    }
  });
});

describe('completeness (AC3)', () => {
  const [mains, fills, subs] = club.dspGroups;
  const eqBands = Array.from({ length: 8 }, (_, i) => ({
    id: `eq-${i}`,
    enabled: i !== 2 && i !== 5,
    type: 'peaking' as const,
    frequencyHz: 62.5 * (i + 1),
    gainDb: -1,
    q: 1.414213,
  }));
  const scene: ProjectScene = {
    ...club,
    surfaces: [club.surfaces[0], { ...club.surfaces[1], enabled: false }],
    virtualMics: [{ ...club.virtualMics[0], enabled: false }],
    dspGroups: [
      { ...mains, dsp: { ...mains.dsp, eqBands } },
      { ...fills, dsp: { ...fills.dsp, muted: true } },
      { ...subs, dsp: { ...subs.dsp, invertPolarity: true } },
    ],
    pointSources: [
      { ...club.pointSources[0], muted: true },
      club.pointSources[1],
      {
        ...club.pointSources[0],
        id: 'ps-lost',
        name: 'Lost',
        speakerId: 'gone',
        dspGroupId: 'grp-subs',
        mirrorLeftRight: false,
        invertPolarity: true,
      },
    ],
    subArrays: [{ ...club.subArrays[0], boxCount: 24 }],
  };

  it('marks what is off, in every table', () => {
    const [sources] = tables(scene, 'sources');
    expect(sources.rows.map((r) => r[0])).toEqual([
      'Main L (off)',
      'Main R (off)',
      'Front Fill L (off)',
      'Front Fill R (off)',
      'Lost',
    ]);
    expect(tables(scene, 'zones')[0].rows[1][0]).toBe('Stage Deck (off)');
    expect(tables(scene, 'microphones')[0].rows[0].slice(4)).toEqual(['—', '—', '—']);
    expect(tables(scene, 'microphones')[0].rows[0][0]).toBe('FOH Mix Position (off)');
    expect(tables(scene, 'dsp-groups')[0].rows[1][0]).toBe('Front Fills (off)');
  });

  it('keeps an unknown model, without heights, and cancels two inversions', () => {
    const lost = row(tables(scene, 'sources')[0], 'Lost');
    expect(lost[1]).toBe('Unknown model (gone)');
    expect(lost.slice(9, 11)).toEqual(['—', '—']);
    expect([lost[13], lost[16]]).toEqual(['Inverted', 'Normal']);
  });

  it('has a line for each of the 24 boxes', () => {
    const [table] = tables(scene, 'sub-arrays');
    const boxes = expandSubwooferArray(scene.subArrays[0]);
    expect(boxes).toHaveLength(24);
    expect(table.rows.map((r) => r[0])).toEqual(boxes.map((b) => b.label));
  });

  it('lists the eight equaliser bands, two of them off', () => {
    const [, equaliser] = tables(scene, 'dsp-groups');
    expect(equaliser.title).toBe('Equaliser');
    expect(equaliser.rows).toHaveLength(8);
    expect(equaliser.rows.filter((r) => r[6] === 'Off')).toHaveLength(2);
    expect(equaliser.rows[0]).toEqual([
      'Main L/R Tops',
      '1',
      'Peaking (Bell)',
      '62.5',
      '-1.0',
      '1.41',
      'On',
    ]);
  });

  it('names the filters, and writes no minus zero', () => {
    const rows = tables(
      { ...club, dspGroups: [{ ...mains, dsp: { ...DEFAULT_SOURCE_DSP_CONFIG, gainDb: -0.01 } }] },
      'dsp-groups',
    )[0].rows;
    expect(rows[0].slice(1)).toEqual(['0.0', '0.00', 'Normal', 'Off', 'Off']);
    expect(tables(club, 'dsp-groups')[0].rows[0][4]).toBe('LR 24 dB/oct, 90 Hz');
  });
});

describe('include (AC4)', () => {
  it('decides alone which sections appear, always in the same order', () => {
    const ids = REPORT_SECTIONS.map((s) => s.id).filter((id) => id !== 'line-arrays');
    expect(ids).toHaveLength(9);
    for (const include of [ids, [], ['microphones', 'project'], ['pictures']] as const) {
      const model = buildReportModel(source(club), new Set([...include].reverse()));
      expect(model.sections.map((s) => s.id)).toEqual(
        ids.filter((id) => include.includes(id as never)),
      );
    }
  });
});

describe('how to read places and angles', () => {
  const legendFor = (...ids: ReportSectionId[]) =>
    buildReportModel(source(club), new Set(ids)).legend;

  it('is there with every section that has places, and only then', () => {
    expect(legendFor('project', 'dsp-groups')).toEqual([]);
    for (const id of ['zones', 'sources', 'sub-arrays', 'microphones'] as const) {
      expect(legendFor(id)).toHaveLength(2);
    }
  });

  it('says what the simulation does', () => {
    const [, angles] = legendFor('sources');
    const turned = (angle: Partial<EulerOrientationDeg>, local: Vec3) =>
      localToWorldVec3(
        buildOrientationMatrix({ azimuthDeg: 0, tiltDeg: 0, rollDeg: 0, ...angle }),
        local,
      );
    const front = { x: 1, y: 0, z: 0 };
    expect(angles).toContain('Azimuth 0° faces the audience, positive turns toward stage left');
    expect(turned({ azimuthDeg: 30 }, front).y).toBeGreaterThan(0);
    expect(angles).toContain('Tilt: negative is down');
    expect(turned({ tiltDeg: -10 }, front).z).toBeLessThan(0);
    // Clockwise from behind: the left side (+Y) goes up
    expect(angles).toContain('Roll: positive turns clockwise, seen from behind');
    expect(turned({ rollDeg: 30 }, { x: 0, y: 1, z: 0 }).z).toBeGreaterThan(0);
  });

  it('names the plane of the section', () => {
    const planeOf = (scene: ProjectScene) =>
      row(tables(scene, 'conditions')[0], 'Section plane')[1];
    expect(planeOf(club)).toBe('Y = 0.0 m');
    const attached = withSectionAttachment(club, { kind: 'source', id: 'ps-main-l' });
    expect(planeOf(attached)).toBe('−12° through Main L, X = 0.4 m, Y = 4.5 m');
  });

  it('names shape, direction and floor of zones that have them, and only then', () => {
    expect(tables(club, 'zones')).toHaveLength(1);
    const [floor, ...others] = club.surfaces;
    const special = {
      ...floor,
      shape: 'ring' as const,
      sweepDeg: 70,
      orientationDeg: -15,
      zEnd: 0.88,
      breaks: [{ d: 6, z: 0 }],
    };
    const [places, shapes] = tables({ ...club, surfaces: [special, ...others] }, 'zones');
    // No start, end or width that would lead astray
    expect(row(places, floor.name).slice(2)).toEqual(cells('—, —, —, —, —, 0.00, 0.88, 1.65'));
    expect(shapes.rows).toEqual([
      [
        floor.name,
        'Ring sector, 70° wide, inner radius 5 m',
        '1.50, 0.00',
        '−15°',
        '17.00',
        'level for 6 m, then 8 % up for 11 m',
      ],
    ]);
  });

  it('says under the list which zones reach beyond the venue', () => {
    expect(tables(club, 'zones')[0].note).toBeNull();
    const [floor, ...others] = club.surfaces;
    const out = { ...floor, yCenter: 500 };
    expect(tables({ ...club, surfaces: [out, ...others] }, 'zones')[0].note).toBe(
      `${floor.name}: This zone is outside the venue: it is not on the map and not counted. Enlarge the venue or move the zone.`,
    );
  });
});

describe('global filter, bypass and solo (F19)', () => {
  const [mains, ...others] = club.dspGroups;
  const eqBands = [
    { id: 'a', enabled: true, type: 'peaking', frequencyHz: 160, gainDb: -4, q: 2 },
  ] as const;
  const bypassedMains = {
    ...mains,
    dsp: { ...mains.dsp, eqBands: [...eqBands] },
    bypassed: true as const,
  };
  const highPass = { topology: 'butterworth-24', frequencyHz: 35 } as const;

  it('has a table of its own for the global filter, and tells what is off', () => {
    const scene: ProjectScene = {
      ...club,
      dspGroups: [bypassedMains, ...others],
      globalFilter: { gainDb: -3, highPass, eqBands },
    };
    const [groups, global, equaliser] = tables(scene, 'dsp-groups');
    expect(groups.rows[0][0]).toBe(`${mains.name} (bypassed)`);
    expect(global.rows).toEqual([['Global Filter', '-3.0', 'BW 24 dB/oct, 35 Hz', 'Off']]);
    expect(global.note).toContain('not in the totals');
    expect(equaliser.rows.map((r) => [r[0], r[6]])).toEqual([
      [`${mains.name} (bypassed)`, 'Off'],
      ['Global Filter', 'On'],
    ]);
    const off = { ...scene, globalFilter: { ...scene.globalFilter, bypassed: true as const } };
    expect(tables(off, 'dsp-groups')[1].rows[0][0]).toBe('Global Filter (bypassed)');
    expect(tables(off, 'dsp-groups')[2].rows[1][6]).toBe('Off');
    expect(tables(club, 'dsp-groups')).toHaveLength(1);
  });

  it('says solo and bypass at the top of the report, in captions and in names of files', () => {
    const scene = toggleSolo({ ...club, dspGroups: [bypassedMains, ...others] }, mains.id);
    const { activeTexts } = buildReportModel(source(scene), new Set());
    expect(activeTexts.slice(0, 2)).toEqual([`Solo: ${mains.name}`, `Bypassed: ${mains.name}`]);
    expect(pictureFileName('Club', 'plan', '1 kHz', activeTexts)).toContain('solo-');
  });
});
