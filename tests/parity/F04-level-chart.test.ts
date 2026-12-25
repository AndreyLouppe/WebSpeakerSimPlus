// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Reference tests of `docs/parity/features/F04-level-distance.md`, written from the spec before the
 * feature exists: AC7 (bounds, cursor, dashes, order, signs, the three sentences) and the caption of
 * AC12. The profiles are written by hand: nothing here calls the solver.
 */

import { DEFAULT_SOURCE_DSP_CONFIG } from 'stagebus/dsp';
import { describe, expect, it } from 'vitest';
import {
  buildLevelDistanceReadout,
  computeLevelDistanceBounds,
  explainMissingLevelLines,
  formatLevelChange,
  listLevelLines,
  type LevelLine,
} from '../../src/charts/level-distance-chart.js';
import { SIM_PLOT_METADATA, buildWssChartScene } from '../../src/charts/wss-chart-adapter.js';
import {
  buildPictureCaption,
  formatBandText,
  pictureBandText,
  pictureFileName,
} from '../../src/export/picture-caption.js';
import { DEFAULT_COLORMAP_CONFIG } from '../../src/model/colormap-config.js';
import type { AudienceSurface, ProjectScene } from '../../src/model/project-types.js';
import type { LevelProfile, LevelProfileArea } from '../../src/physics/level-profile.js';
import type { SimulationSnapshot } from '../../src/physics/sim-controller.js';
import { createReferenceScene, singleBand } from './reference-field.js';

const SILENT = -120;
const COLORS = { subs: '#ff0000', tops: '#00ff00' } as const;

function surface(id: string, name: string): AudienceSurface {
  return {
    id,
    name,
    role: 'audience',
    enabled: true,
    xStart: 2,
    xEnd: 22,
    yCenter: 0,
    widthStart: 10,
    widthEnd: 10,
    zStart: 0,
    zEnd: 0,
    earHeightM: 1.65,
  };
}

const SURFACES = [
  surface('floor', 'Floor'),
  surface('balcony', 'Balcony'),
  surface('gallery', 'Gallery'),
  surface('terrace', 'Terrace'),
];

function createScene(surfaces: readonly AudienceSurface[] = SURFACES): ProjectScene {
  const scene = createReferenceScene({ emitters: [], band: singleBand(63) });
  return {
    ...scene,
    surfaces,
    dspGroups: (['subs', 'tops'] as const).map((id) => ({
      id,
      name: id === 'subs' ? 'Subs' : 'Tops',
      color: COLORS[id],
      dsp: DEFAULT_SOURCE_DSP_CONFIG,
    })),
  };
}

/** An area from 2 to 22 m with a point every 10 m. */
function area(
  surfaceId: string,
  all: number[],
  groups: Partial<Record<keyof typeof COLORS, number[]>> = {},
): LevelProfileArea {
  return {
    surfaceId,
    xStart: 2,
    xEnd: 22,
    zStart: 1.65,
    zEnd: 1.65,
    xM: Float32Array.of(2, 12, 22),
    allDb: Float32Array.from(all),
    groups: Object.entries(groups).map(([groupId, levels]) => ({
      groupId,
      levelsDb: Float32Array.from(levels),
    })),
  };
}

const profileOf = (...areas: LevelProfileArea[]): LevelProfile => ({ sliceYM: 0, areas });

const FLOOR = area('floor', [104.6, 96, 92.5], {
  subs: [104.2, 98.4, 92.1],
  tops: [90, 90.5, 91.2],
});

function line(x: number[], levels: number[], name = 'All'): LevelLine {
  const front = levels[0];
  const rear = levels[levels.length - 1];
  return {
    surfaceId: 'floor',
    areaName: 'Floor',
    groupId: null,
    name,
    color: '#f8fafc',
    lineDash: [],
    xM: Float32Array.from(x),
    levelsDb: Float32Array.from(levels),
    frontDb: front > -110 ? front : null,
    rearDb: rear > -110 ? rear : null,
    changeDb: front > -110 && rear > -110 ? rear - front : null,
  };
}

describe('F04 · AC7: the lines', () => {
  it('lists them area by area, All first, with names and colours', () => {
    const balcony = area('balcony', [90, 89, 88], { subs: [80, 79, 78], tops: [70, 69, 68] });
    const lines = listLevelLines(createScene(), profileOf(FLOOR, balcony));
    expect(lines.map((l) => [l.surfaceId, l.areaName, l.groupId, l.name])).toEqual([
      ['floor', 'Floor', null, 'All'],
      ['floor', 'Floor', 'subs', 'Subs'],
      ['floor', 'Floor', 'tops', 'Tops'],
      ['balcony', 'Balcony', null, 'All'],
      ['balcony', 'Balcony', 'subs', 'Subs'],
      ['balcony', 'Balcony', 'tops', 'Tops'],
    ]);
    expect([lines[1].color, lines[2].color]).toEqual([COLORS.subs, COLORS.tops]);
    // "Almost white": every channel of the colour of All is at least 0xe0.
    expect(lines[0].color).toMatch(/^#([ef][0-9a-f]){3}$/i);
    expect(lines[3].color).toBe(lines[0].color);
    expect(Array.from(lines[1].xM)).toEqual([2, 12, 22]);
    expect(lines[1].levelsDb).toEqual(FLOOR.groups[0].levelsDb);
  });

  it('draws the areas solid, dashed, dotted, then again', () => {
    const lines = listLevelLines(
      createScene(),
      profileOf(...SURFACES.map((s) => area(s.id, [90, 89, 88]))),
    );
    expect(lines.map((l) => [...l.lineDash])).toEqual([[], [6, 4], [2, 3], []]);
  });

  it('gives the levels at both edges and the change', () => {
    const [all, subs] = listLevelLines(createScene(), profileOf(FLOOR));
    expect(all.frontDb).toBeCloseTo(104.6, 4);
    expect(subs.frontDb).toBeCloseTo(104.2, 4);
    expect(subs.rearDb).toBeCloseTo(92.1, 4);
    expect(subs.changeDb).toBeCloseTo(-12.1, 4);
  });

  it('has no level at a silent edge, and leaves silent lines out', () => {
    const scene = createScene();
    const lines = listLevelLines(
      scene,
      profileOf(
        area('floor', [-110, 96, 92], {
          subs: [100, 96, SILENT],
          tops: [SILENT, -110, SILENT],
        }),
      ),
    );
    expect(lines.map((l) => l.name)).toEqual(['All', 'Subs']);
    expect([lines[0].frontDb, lines[0].changeDb]).toEqual([null, null]);
    expect(lines[0].rearDb).toBeCloseTo(92, 4);
    expect([lines[1].rearDb, lines[1].changeDb]).toEqual([null, null]);
    expect(listLevelLines(scene, profileOf(area('floor', [SILENT, SILENT, SILENT])))).toEqual([]);
  });

  it('leaves out what is gone, and has nothing before the first result', () => {
    const scene = { ...createScene([SURFACES[0]]), dspGroups: createScene().dspGroups.slice(1) };
    const lines = listLevelLines(scene, profileOf(FLOOR, area('balcony', [90, 89, 88])));
    expect(lines.map((l) => [l.surfaceId, l.groupId])).toEqual([
      ['floor', null],
      ['floor', 'tops'],
    ]);
    expect(listLevelLines(scene, null)).toEqual([]);
    expect(listLevelLines(scene, undefined)).toEqual([]);
  });
});

describe('F04 · AC7: signs', () => {
  it.each([
    [-12.1, '−12.1'],
    [0.4, '+0.4'],
    [12, '+12.0'],
    [0, '0.0'],
    [-0, '0.0'],
    [-0.04, '0.0'],
    [0.04, '0.0'],
    [-0.06, '−0.1'],
    [null, '—'],
  ])('%s is %s', (change, text) => {
    expect(formatLevelChange(change)).toBe(text);
  });
});

describe('F04 · AC7: bounds', () => {
  it.each([
    // The levels, then yMin, yMax and yStep.
    { name: 'multiples of 5 with 2 dB of room', levels: [103.2, 71.4], y: [65, 110, 10] },
    { name: 'a level on a multiple of 5', levels: [103, 72], y: [70, 105, 10] },
    { name: 'a flat line: 20 dB high at least', levels: [100, 99], y: [85, 105, 5] },
    { name: '30 dB high: steps of 5', levels: [103, 77], y: [75, 105, 5] },
    { name: '35 dB high: steps of 10', levels: [103, 72], y: [70, 105, 10] },
    { name: 'a line far below: 60 dB high at most', levels: [100, 10], y: [45, 105, 10] },
    { name: 'silent points count for nothing', levels: [100, SILENT, -110, 99], y: [85, 105, 5] },
  ])('$name', ({ levels, y }) => {
    const x = levels.map((_, i) => 2 + i);
    const bounds = computeLevelDistanceBounds([line(x, levels)]);
    expect([bounds.yMin, bounds.yMax, bounds.yStep]).toEqual(y);
  });

  it('runs from one whole metre to another, over all the lines', () => {
    const lines = [line([1.5, 18.5], [100, 90]), line([-1.5, 7], [99, 91])];
    expect(computeLevelDistanceBounds(lines)).toMatchObject({ xMin: -2, xMax: 19 });
    expect(computeLevelDistanceBounds([line([2, 22], [100, 90])])).toMatchObject({
      xMin: 2,
      xMax: 22,
    });
  });

  it('without lines: 0 to 30 m, 60 to 110 dB', () => {
    expect(computeLevelDistanceBounds([])).toEqual({
      xMin: 0,
      xMax: 30,
      yMin: 60,
      yMax: 110,
      yStep: 10,
    });
  });
});

describe('F04 · AC7: the cursor', () => {
  const lines = listLevelLines(createScene(), profileOf(FLOOR));

  it('gives the level of each line with the change from the front edge', () => {
    const readout = buildLevelDistanceReadout(lines, 12);
    expect(readout.domainX).toBe(12);
    expect(readout.headerText).toBe('x = 12.0 m');
    expect(readout.rows.map((r) => r.text)).toEqual([
      'All: 96.0 dB (−8.6)',
      'Subs: 98.4 dB (−5.8)',
      'Tops: 90.5 dB (+0.5)',
    ]);
    expect(readout.rows.map((r) => r.color)).toEqual(lines.map((l) => l.color));
    expect(readout.rows[1].highlightDomainY).toBeCloseTo(98.4, 4);
  });

  it('interpolates between two points, and gives 0.0 at the front edge', () => {
    const between = buildLevelDistanceReadout(lines, 7);
    expect(between.headerText).toBe('x = 7.0 m');
    expect(between.rows[1].highlightDomainY).toBeCloseTo(101.3, 4);
    expect(between.rows[1].text).toBe('Subs: 101.3 dB (−2.9)');
    expect(buildLevelDistanceReadout(lines, 2).rows[1].text).toBe('Subs: 104.2 dB (0.0)');
    expect(buildLevelDistanceReadout(lines, 22).rows[1].text).toBe('Subs: 92.1 dB (−12.1)');
  });

  it('has a row only where a line exists', () => {
    expect(buildLevelDistanceReadout(lines, 1.9).rows).toEqual([]);
    expect(buildLevelDistanceReadout(lines, 22.1).rows).toEqual([]);
    const two = [line([2, 22], [100, 90]), line([12, 22], [80, 70], 'Back')];
    expect(buildLevelDistanceReadout(two, 7).rows.map((r) => r.text)).toEqual([
      'All: 97.5 dB (−2.5)',
    ]);
  });

  it('gives a dash for the change from a silent front edge', () => {
    const [row] = buildLevelDistanceReadout([line([2, 12, 22], [SILENT, 90, 88])], 22).rows;
    expect(row.text).toBe('All: 88.0 dB (—)');
  });

  it('names the area when there are several', () => {
    const balcony = area('balcony', [90, 89, 88]);
    const both = listLevelLines(createScene(), profileOf(FLOOR, balcony));
    expect(buildLevelDistanceReadout(both, 12).rows.map((r) => r.text)).toEqual([
      'Floor · All: 96.0 dB (−8.6)',
      'Floor · Subs: 98.4 dB (−5.8)',
      'Floor · Tops: 90.5 dB (+0.5)',
      'Balcony · All: 89.0 dB (−1.0)',
    ]);
  });
});

describe('F04 · AC7: the three sentences', () => {
  it('no enabled audience zone', () => {
    for (const surfaces of [
      [],
      [{ ...SURFACES[0], enabled: false }],
      [{ ...SURFACES[0], role: 'stage' as const }],
    ]) {
      const text = explainMissingLevelLines(createScene(surfaces), profileOf());
      expect(text).toBe('No audience zone');
    }
  });

  it('none is cut', () => {
    const profile = { sliceYM: 9, areas: [] };
    expect(explainMissingLevelLines(createScene(), profile)).toBe(
      'The section at Y = 9.0 m cuts no audience zone',
    );
  });

  it('areas but no sound', () => {
    const silent = profileOf(area('floor', [SILENT, SILENT, SILENT]));
    expect(explainMissingLevelLines(createScene(), silent)).toBe('No sound in the audience');
  });

  it('nothing to say with lines, or before the first result', () => {
    expect(explainMissingLevelLines(createScene(), profileOf(FLOOR))).toBe('');
    expect(explainMissingLevelLines(createScene(), null)).toBe('');
    expect(explainMissingLevelLines(createScene(), undefined)).toBe('');
  });
});

function snapshotOf(levelProfile: LevelProfile): SimulationSnapshot {
  return {
    planGrid: null,
    sectionGrid: null,
    virtualMics: [],
    computeTimeMs: 0,
    isRefining: false,
    levelProfile,
  };
}

describe('F04: the chart of the tab', () => {
  it('is labelled Level / Distance, in metres', () => {
    expect(SIM_PLOT_METADATA['level-distance']).toMatchObject({
      label: 'Level / Distance',
      xUnit: 'm',
      xLog: false,
    });
  });

  it('has one trace per line, All over its groups, with the bounds of the lines', () => {
    const scene = createScene();
    const balcony = area('balcony', [90, 89, 88], { subs: [80, 79, 78], tops: [70, 69, 68] });
    const levelProfile = profileOf(FLOOR, balcony);
    const chart = buildWssChartScene({
      plotType: 'level-distance',
      magSpanMode: 'auto-60',
      mics: [],
      responses: [],
      planGrid: null,
      activeDspGroup: null,
      scene,
      levelProfile,
    });
    const traces = chart.traces ?? [];
    const lines = listLevelLines(scene, levelProfile);
    expect(traces).toHaveLength(6);
    expect(chart.axis.bounds).toEqual(computeLevelDistanceBounds(lines));
    const isAll = (color: string): boolean => color === lines[0].color;
    expect(isAll(traces[traces.length - 1].color)).toBe(true);
    for (const l of lines) {
      const trace = traces.find((t) => t.y === l.levelsDb || String(t.y) === String(l.levelsDb));
      expect(trace?.color).toBe(l.color);
      expect(trace?.lineWidth).toBe(l.groupId === null ? 2.5 : 1.75);
      expect([...(trace?.lineDash ?? [])]).toEqual([...l.lineDash]);
    }
    for (const dash of [0, 6]) {
      const ofArea = traces.filter((t) => (t.lineDash?.[0] ?? 0) === dash);
      expect(isAll(ofArea[ofArea.length - 1].color)).toBe(true);
    }
  });
});

describe('F04 · AC12: the caption of the picture', () => {
  const now = new Date(2026, 11, 25, 9, 0);
  const caption = (scene: ProjectScene, profile: LevelProfile) =>
    buildPictureCaption(
      { scene, snapshot: snapshotOf(profile), colormap: DEFAULT_COLORMAP_CONFIG, now },
      'level-distance',
    );

  it('has title, band, a legend entry per line and a note', () => {
    const scene = createScene();
    const result = caption(scene, profileOf(FLOOR));
    expect(result.viewTitle).toBe('Level along the section at Y = 0.0 m');
    expect(result.bandText).toBe(formatBandText(scene));
    expect(pictureBandText(scene, 'level-distance')).toBe(formatBandText(scene));
    expect(result.scale).toBeNull();
    expect(result.legend.map((e) => `${e.name} ${e.detail}`)).toEqual([
      'All (104.6 → 92.5 dB, −12.1)',
      'Subs (104.2 → 92.1 dB, −12.1)',
      'Tops (90.0 → 91.2 dB, +1.2)',
    ]);
    expect(result.legend.map((e) => e.color)).toEqual(
      listLevelLines(scene, profileOf(FLOOR)).map((l) => l.color),
    );
    expect(result.note).toBe('Level in dB, distance X in m');
  });

  it('names the areas when several are cut, and says which one is dashed', () => {
    const result = caption(createScene(), profileOf(FLOOR, area('balcony', [90, 89, 88])));
    expect(result.legend.map((e) => e.name)).toEqual([
      'All · Floor',
      'Subs · Floor',
      'Tops · Floor',
      'All · Balcony',
    ]);
    expect(result.note).toBe('Level in dB, distance X in m · dashed: Balcony');
  });

  it('gives the unit of the weighting', () => {
    const scene: ProjectScene = {
      ...createScene(),
      bandSelection: {
        kind: 'band-average',
        label: 'Broadband Pink (A-Weighted)',
        minHz: 31.5,
        maxHz: 16000,
        weighting: 'A',
        spectrumShape: 'pink',
      },
    };
    expect(caption(scene, profileOf(FLOOR)).note).toBe('Level in dBA, distance X in m');
  });

  it('says why it is empty', () => {
    const result = caption(createScene(), { sliceYM: 9, areas: [] });
    expect(result.legend).toEqual([]);
    expect(result.note).toContain('Level in dB, distance X in m');
    expect(result.note).toContain('The section at Y = 9.0 m cuts no audience zone');
    expect(caption(createScene([]), profileOf()).note).toContain('No audience zone');
  });

  it('names the file after project, view and band', () => {
    const scene = createScene();
    const band = pictureBandText(scene, 'level-distance');
    expect(pictureFileName('Reference scene', 'level-distance', band)).toMatch(
      /^reference-scene-level-distance-63-hz.*\.png$/,
    );
  });
});
