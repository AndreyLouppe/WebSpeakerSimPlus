// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Reference tests of `docs/parity/features/F03-distribution-graph.md`, written from the spec alone.
 * Covers AC1 to AC6. AC7 and AC8 are in `tests/e2e/parity-F03.spec.ts`; AC9 is held by the unit tests
 * of the chart adapter, with one more check here: the class width does not reach the other tabs.
 *
 * Expected values come from two places, never from the code under test:
 *   - tables worked out by hand from the examples of the spec;
 *   - `referenceDistribution`, the "Reference method" of the spec in plain double precision, which
 *     the first block below checks against those tables.
 */

import { describe, expect, it } from 'vitest';
import * as chartAdapter from '../../src/charts/wss-chart-adapter.js';
import type {
  AudienceDistribution,
  DistributionClassWidthDb,
  SimPlotType,
} from '../../src/charts/wss-chart-adapter.js';
import { getBuiltinSpeakerMap } from '../../src/library/builtin-speakers.js';
import { DEMO_VENUE_PRESETS } from '../../src/library/demo-presets.js';
import {
  CELL_MASK_AUDIENCE,
  CELL_MASK_BACKGROUND,
  CELL_MASK_STAGE,
  computeCoverageStatistics,
} from '../../src/physics/coverage-stats.js';
import { evaluatePlanGrid, type PlanGridResult } from '../../src/physics/summation-solver.js';
import { evaluateVirtualMic } from '../../src/physics/virtual-mic-solver.js';
import { ANALYSIS_BAND_OPTIONS } from '../../src/ui/topbar/analysis-band-options.js';

/** Written out here, so that a missing export fails one test and not the loading of the file. */
const WIDTHS_DB = [1, 2, 3, 6] as const;

/** Accepted error of the spec: levels are stored as 32-bit numbers. */
const LEVEL_TOLERANCE_DB = 0.001;
const SHARE_TOLERANCE_PERCENT = 0.01;
/** Sums of shares only carry the rounding of double precision. */
const SUM_TOLERANCE_PERCENT = 1e-6;

/** One cell of a made-up map: its level and its surface mask. */
type Cell = readonly [levelDb: number, mask: number];

/** A map of one row. `stats` is filled as the solver fills it, so the map is a plausible one. */
function gridOf(cells: readonly Cell[]): PlanGridResult {
  const splDb = Float32Array.from(cells, (cell) => cell[0]);
  const surfaceMask = Uint8Array.from(cells, (cell) => cell[1]);
  return {
    cols: cells.length,
    rows: 1,
    bounds: { xMin: 0, xMax: Math.max(1, cells.length - 1), yMin: 0, yMax: 1 },
    stepM: 1,
    splDb,
    surfaceMask,
    stats: computeCoverageStatistics(splDb, surfaceMask),
  };
}

function audienceGrid(levelsDb: ArrayLike<number>): PlanGridResult {
  return gridOf(Array.from(levelsDb, (level) => [level, CELL_MASK_AUDIENCE] as const));
}

/** Calls the function of the contract; without it, the calling test fails alone and says why. */
function distributionOf(
  planGrid: PlanGridResult | null,
  classWidthDb?: DistributionClassWidthDb,
): AudienceDistribution | null {
  expect(
    chartAdapter.computeAudienceDistribution,
    'F03 is not built: wss-chart-adapter.ts does not export computeAudienceDistribution',
  ).toBeTypeOf('function');
  return chartAdapter.computeAudienceDistribution(planGrid, classWidthDb);
}

function presentDistributionOf(
  planGrid: PlanGridResult | null,
  classWidthDb?: DistributionClassWidthDb,
): AudienceDistribution {
  const distribution = distributionOf(planGrid, classWidthDb);
  if (!distribution) throw new Error('This map has audience points with a level: null is wrong');
  return distribution;
}

// --- Hand tables ---------------------------------------------------------------------------------

/** Shares in percent by class index; a class that is not listed is empty. */
type Shares = Readonly<Record<number, number>>;

interface HandClasses {
  readonly width: DistributionClassWidthDb;
  /** Outer limits of the graph. */
  readonly fromDb: number;
  readonly toDb: number;
  /** Index of the first and of the last class. */
  readonly first: number;
  readonly last: number;
  readonly shares: Shares;
  readonly abovePercent: number;
  readonly belowPercent: number;
}

interface HandExample {
  readonly name: string;
  readonly levelsDb: readonly number[];
  readonly stdDevDb: number;
  readonly within3DbPercent: number;
  readonly within6DbPercent: number;
  readonly byWidth: readonly HandClasses[];
}

/** The average of the three examples. */
const AVERAGE_DB = 100;

function row(
  width: DistributionClassWidthDb,
  [fromDb, toDb]: readonly [number, number],
  [first, last]: readonly [number, number],
  shares: Shares,
  { above = 0, below = 0 } = {},
): HandClasses {
  return { width, fromDb, toDb, first, last, shares, abovePercent: above, belowPercent: below };
}

/** The same share in class `index` and in class `-index`. */
function both(index: number, sharePercent: number): Shares {
  return { [index]: sharePercent, [-index]: sharePercent };
}

const MOST = 4000 / 41;
const ONE_BELOW = { below: 100 / 41 };

/**
 * Examples 1 and 2 are those of the spec. The spec gives example 2 for 3 dB only; the three other
 * widths follow from its rule: the first class holds -24 dB, the last one +12 dB.
 * Example 3 is ours: two points 25 dB away from the average. The graph always ends with a whole
 * class, so the 1 dB classes stop at 24.5 dB and leave them out, the others reach 25 dB or more.
 */
const EXAMPLES: readonly HandExample[] = [
  {
    name: 'example 1',
    levelsDb: [94, 97, 98, 99, 100, 100, 101, 102, 103, 106],
    stdDevDb: Math.sqrt(10),
    within3DbPercent: 80,
    within6DbPercent: 100,
    byWidth: [
      row(1, [87.5, 112.5], [-12, 12], {
        0: 20,
        ...both(1, 10),
        ...both(2, 10),
        ...both(3, 10),
        ...both(6, 10),
      }),
      row(2, [87, 113], [-6, 6], { 0: 40, ...both(1, 20), ...both(3, 10) }),
      row(3, [86.5, 113.5], [-4, 4], { 0: 40, ...both(1, 20), ...both(2, 10) }),
      row(6, [85, 115], [-2, 2], { 0: 80, ...both(1, 10) }),
    ],
  },
  {
    name: 'example 2',
    levelsDb: [...Array.from({ length: 40 }, () => 101), 60],
    stdDevDb: Math.sqrt(40),
    within3DbPercent: MOST,
    within6DbPercent: MOST,
    byWidth: [
      row(1, [75.5, 112.5], [-24, 12], { 1: MOST }, ONE_BELOW),
      row(2, [75, 113], [-12, 6], { 0: MOST }, ONE_BELOW),
      row(3, [74.5, 113.5], [-8, 4], { 0: MOST }, ONE_BELOW),
      row(6, [73, 115], [-4, 2], { 0: MOST }, ONE_BELOW),
    ],
  },
  {
    name: 'two points 25 dB away',
    levelsDb: [75, ...Array.from({ length: 98 }, () => 100), 125],
    stdDevDb: Math.sqrt(12.5),
    within3DbPercent: 98,
    within6DbPercent: 98,
    byWidth: [
      row(1, [75.5, 124.5], [-24, 24], { 0: 98 }, { above: 1, below: 1 }),
      row(2, [75, 125], [-12, 12], { 0: 98, ...both(12, 1) }),
      row(3, [74.5, 125.5], [-8, 8], { 0: 98, ...both(8, 1) }),
      row(6, [73, 127], [-4, 4], { 0: 98, ...both(4, 1) }),
    ],
  },
];

const EXAMPLE_CASES = EXAMPLES.flatMap((example) =>
  example.byWidth.map((table) => [`${example.name}, ${table.width} dB`, example, table] as const),
);

/** All the figures that a hand table implies. */
function figuresOf(example: HandExample, table: HandClasses): Figures {
  const classes: FigureClass[] = [];
  for (let index = table.first; index <= table.last; index++) {
    classes.push({
      index,
      minDb: AVERAGE_DB + (index - 0.5) * table.width,
      maxDb: AVERAGE_DB + (index + 0.5) * table.width,
      sharePercent: table.shares[index] ?? 0,
    });
  }
  return {
    classWidthDb: table.width,
    pointCount: example.levelsDb.length,
    averageDb: AVERAGE_DB,
    stdDevDb: example.stdDevDb,
    minDb: Math.min(...example.levelsDb),
    maxDb: Math.max(...example.levelsDb),
    within3DbPercent: example.within3DbPercent,
    within6DbPercent: example.within6DbPercent,
    includedPercent: 100 - table.abovePercent - table.belowPercent,
    abovePercent: table.abovePercent,
    belowPercent: table.belowPercent,
    classes,
  };
}

// --- Reference method ----------------------------------------------------------------------------

interface FigureClass {
  readonly index: number;
  readonly minDb: number;
  readonly maxDb: number;
  readonly sharePercent: number;
}

/** What a distribution has to say, whoever computes it: hand table, reference or application. */
interface Figures {
  readonly classWidthDb: number;
  readonly pointCount: number;
  readonly averageDb: number;
  readonly stdDevDb: number;
  readonly minDb: number;
  readonly maxDb: number;
  readonly within3DbPercent: number;
  readonly within6DbPercent: number;
  readonly includedPercent: number;
  readonly abovePercent: number;
  readonly belowPercent: number;
  readonly classes: readonly FigureClass[];
}

/** Class of a deviation from the average. A point on a limit goes to the class nearer the average. */
function referenceClassIndex(deviationDb: number, widthDb: number): number {
  const steps = Math.max(0, Math.ceil(Math.abs(deviationDb) / widthDb - 0.5));
  return deviationDb < 0 && steps > 0 ? -steps : steps;
}

/** The "Reference method" of the spec, for the levels that count, one class at a time. */
function referenceDistribution(levelsDb: ArrayLike<number>, widthDb: number): Figures {
  const levels = Array.from(levelsDb);
  const n = levels.length;
  const averageDb = levels.reduce((sum, level) => sum + level, 0) / n;
  const deviations = levels.map((level) => level - averageDb);
  const minDb = levels.reduce((low, level) => Math.min(low, level));
  const maxDb = levels.reduce((high, level) => Math.max(high, level));
  const share = (keep: (deviationDb: number) => boolean): number =>
    (100 * deviations.filter(keep).length) / n;

  const reachDown = Math.min(24, Math.max(12, averageDb - minDb));
  const reachUp = Math.min(24, Math.max(12, maxDb - averageDb));
  const first = referenceClassIndex(-reachDown, widthDb);
  const last = referenceClassIndex(reachUp, widthDb);
  const classes: FigureClass[] = [];
  for (let index = first; index <= last; index++) {
    classes.push({
      index,
      minDb: averageDb + (index - 0.5) * widthDb,
      maxDb: averageDb + (index + 0.5) * widthDb,
      sharePercent: share((d) => referenceClassIndex(d, widthDb) === index),
    });
  }
  return {
    classWidthDb: widthDb,
    pointCount: n,
    averageDb,
    stdDevDb: Math.sqrt(deviations.reduce((sum, d) => sum + d * d, 0) / n),
    minDb,
    maxDb,
    within3DbPercent: share((d) => Math.abs(d) <= 3),
    within6DbPercent: share((d) => Math.abs(d) <= 6),
    includedPercent: share((d) => {
      const index = referenceClassIndex(d, widthDb);
      return index >= first && index <= last;
    }),
    abovePercent: share((d) => referenceClassIndex(d, widthDb) > last),
    belowPercent: share((d) => referenceClassIndex(d, widthDb) < first),
    classes,
  };
}

type Comparison = readonly [name: string, value: number, wanted: number, tolerance: number];

/** The figures that are off by more than the accepted error, in words. Empty when all agree. */
function gaps(comparisons: readonly Comparison[]): string[] {
  return comparisons
    .filter(([, value, wanted, tolerance]) => !(Math.abs(value - wanted) <= tolerance))
    .map(([name, value, wanted]) => `${name}: ${value}, not ${wanted}`);
}

function differences(
  actual: Figures,
  expected: Figures,
  levelTolerance: number = LEVEL_TOLERANCE_DB,
  shareTolerance: number = SHARE_TOLERANCE_PERCENT,
): string[] {
  const levels = ['averageDb', 'stdDevDb', 'minDb', 'maxDb'] as const;
  const shares = [
    'within3DbPercent',
    'within6DbPercent',
    'includedPercent',
    'abovePercent',
    'belowPercent',
  ] as const;
  return gaps([
    ['classWidthDb', actual.classWidthDb, expected.classWidthDb, 0],
    ['pointCount', actual.pointCount, expected.pointCount, 0],
    ...levels.map((key) => [key, actual[key], expected[key], levelTolerance] as const),
    ...shares.map((key) => [key, actual[key], expected[key], shareTolerance] as const),
    ['number of classes', actual.classes.length, expected.classes.length, 0],
    ...expected.classes.flatMap((wanted, i): Comparison[] => {
      const got = actual.classes[i];
      if (!got) return [];
      return [
        [`index of class ${i + 1}`, got.index, wanted.index, 0],
        [`class ${wanted.index} minDb`, got.minDb, wanted.minDb, levelTolerance],
        [`class ${wanted.index} maxDb`, got.maxDb, wanted.maxDb, levelTolerance],
        [`class ${wanted.index} share`, got.sharePercent, wanted.sharePercent, shareTolerance],
      ];
    }),
  ]);
}

/** Small seeded generator (mulberry32), so that a failure can be reproduced. */
function randomSource(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface RandomSet {
  readonly name: string;
  readonly levelsDb: Float32Array;
}

/** 1 to 5000 levels over 0 to 80 dB: even, bunched at the top, and with a few points far below. */
function randomSets(): RandomSet[] {
  const random = randomSource(20261224);
  const counts = [1, 2, 3, 7, 40, 333, 1200, 5000];
  const spreads = [0, 0.5, 6, 20, 30, 50, 80];
  const shapes = {
    even: (u: number) => u,
    bunched: (u: number) => 1 - u * u * u,
    'few far below': (u: number) => (u < 0.06 ? u : 0.9 + 0.1 * u),
  };
  return counts.flatMap((count) =>
    spreads.flatMap((spreadDb) =>
      Object.entries(shapes).map(([shape, place]) => {
        const floorDb = 20 + 60 * random();
        return {
          name: `${count} points, ${spreadDb} dB, ${shape}`,
          levelsDb: Float32Array.from(
            { length: count },
            () => floorDb + spreadDb * place(random()),
          ),
        };
      }),
    ),
  );
}

// --- Tests ---------------------------------------------------------------------------------------

describe('F03 reference method, checked before use', () => {
  it('puts a point that lies on a limit in the class nearer the average', () => {
    expect(referenceClassIndex(0, 2)).toBe(0);
    expect(referenceClassIndex(1, 2)).toBe(0);
    expect(referenceClassIndex(-1, 2)).toBe(0);
    expect(referenceClassIndex(1.0001, 2)).toBe(1);
    expect(referenceClassIndex(-1.0001, 2)).toBe(-1);
    expect(referenceClassIndex(-3, 6)).toBe(0);
    expect(referenceClassIndex(24, 1)).toBe(24);
  });

  it.each(EXAMPLE_CASES)('gives the hand table: %s', (_name, example, table) => {
    const reference = referenceDistribution(example.levelsDb, table.width);
    // Whole decibels: nothing but the rounding of double precision is left.
    expect(differences(reference, figuresOf(example, table), 1e-9, 1e-9)).toEqual([]);
    expect(reference.classes[0].minDb).toBeCloseTo(table.fromDb, 9);
    expect(reference.classes[reference.classes.length - 1].maxDb).toBeCloseTo(table.toDb, 9);
  });
});

describe('F03 AC1: computeAudienceDistribution on the worked examples', () => {
  it('offers classes of 1, 2, 3 and 6 dB, 2 dB at start', () => {
    expect(chartAdapter.DISTRIBUTION_CLASS_WIDTHS_DB).toEqual([1, 2, 3, 6]);
    expect(chartAdapter.DEFAULT_DISTRIBUTION_CLASS_WIDTH_DB).toBe(2);
  });

  it.each(EXAMPLE_CASES)('%s', (_name, example, table) => {
    const distribution = presentDistributionOf(audienceGrid(example.levelsDb), table.width);
    expect(differences(distribution, figuresOf(example, table))).toEqual([]);
  });

  it('uses 2 dB when no class width is given', () => {
    const grid = audienceGrid(EXAMPLES[0].levelsDb);
    expect(presentDistributionOf(grid).classWidthDb).toBe(2);
    expect(presentDistributionOf(grid)).toEqual(presentDistributionOf(grid, 2));
  });

  it('handles a single point: no spread, all in the centre class', () => {
    for (const width of WIDTHS_DB) {
      const distribution = presentDistributionOf(audienceGrid([97.25]), width);
      expect(differences(distribution, referenceDistribution([97.25], width))).toEqual([]);
      expect(distribution.stdDevDb).toBe(0);
      expect(distribution.within3DbPercent).toBe(100);
    }
  });

  it('returns null without a map, without an audience point, and when the audience is silent', () => {
    const cases: Record<string, PlanGridResult | null> = {
      'no map': null,
      'empty map': gridOf([]),
      'stage and floor only': gridOf([
        [100, CELL_MASK_STAGE],
        [95, CELL_MASK_BACKGROUND],
      ]),
      'silent audience': audienceGrid([-120, -120, -120]),
      'audience at -110 dB and below, stage playing': gridOf([
        [-110, CELL_MASK_AUDIENCE],
        [-112, CELL_MASK_AUDIENCE],
        [100, CELL_MASK_STAGE],
      ]),
    };
    for (const [name, grid] of Object.entries(cases)) {
      for (const width of WIDTHS_DB) expect(distributionOf(grid, width), name).toBeNull();
      expect(distributionOf(grid), name).toBeNull();
    }
  });
});

describe('F03 AC2: the demo venues agree with the figures of the map', () => {
  const speakers = getBuiltinSpeakerMap();
  const bandKeys = ['hz-63', 'hz-1000', 'pink-A'] as const;

  it.each(
    DEMO_VENUE_PRESETS.flatMap((preset) =>
      bandKeys.map((key) => [preset.id, key, preset] as const),
    ),
  )('%s · %s', (_id, bandKey, preset) => {
    const band = ANALYSIS_BAND_OPTIONS.find((option) => option.key === bandKey);
    const grid = evaluatePlanGrid(
      { ...preset.createScene(), bandSelection: band!.selection },
      speakers,
      1,
    );
    const levels = Array.from(grid.splDb).filter(
      (level, i) => grid.surfaceMask[i] === CELL_MASK_AUDIENCE && level > -110,
    );
    expect(levels.length).toBeGreaterThan(100);

    const byWidth = new Map(
      WIDTHS_DB.map((width) => [width, presentDistributionOf(grid, width)] as const),
    );
    const { stats } = grid;
    for (const [width, distribution] of byWidth) {
      expect(
        gaps([
          ['pointCount', distribution.pointCount, stats.audienceSampleCount, 0],
          ['averageDb', distribution.averageDb, stats.meanAudienceSplDb, LEVEL_TOLERANCE_DB],
          ['stdDevDb', distribution.stdDevDb, stats.stdDevAudienceDb, LEVEL_TOLERANCE_DB],
          ['minDb', distribution.minDb, stats.minAudienceSplDb, LEVEL_TOLERANCE_DB],
          ['maxDb', distribution.maxDb, stats.maxAudienceSplDb, LEVEL_TOLERANCE_DB],
          [
            'within3DbPercent',
            distribution.within3DbPercent,
            stats.homogeneityPlusMinus3DbPercent,
            0.001,
          ],
        ]),
      ).toEqual([]);
      expect(differences(distribution, referenceDistribution(levels, width))).toEqual([]);
    }

    const shareOf = (width: DistributionClassWidthDb, indices: readonly number[]): number =>
      byWidth
        .get(width)!
        .classes.filter((c) => indices.includes(c.index + 0))
        .reduce((sum, c) => sum + c.sharePercent, 0);
    const within3 = stats.homogeneityPlusMinus3DbPercent;
    expect(
      gaps([
        ['6 dB centre class', shareOf(6, [0]), within3, SUM_TOLERANCE_PERCENT],
        ['three 2 dB centre classes', shareOf(2, [-1, 0, 1]), within3, SUM_TOLERANCE_PERCENT],
      ]),
    ).toEqual([]);
  });
});

describe('F03 AC3: nothing is lost, whatever the spread', () => {
  const sets = randomSets();

  it.each(WIDTHS_DB)('random sets, %i dB classes', (width) => {
    const problems: string[] = [];
    let beyond = 0;
    for (const set of sets) {
      const distribution = presentDistributionOf(audienceGrid(set.levelsDb), width);
      const { classes, includedPercent, abovePercent, belowPercent } = distribution;
      const bars = classes.reduce((sum, c) => sum + c.sharePercent, 0);
      if (!(Math.abs(bars - includedPercent) < SUM_TOLERANCE_PERCENT)) {
        problems.push(`${set.name}: bars ${bars}, in the graph ${includedPercent}`);
      }
      const total = includedPercent + abovePercent + belowPercent;
      if (!(Math.abs(total - 100) < SUM_TOLERANCE_PERCENT)) {
        problems.push(`${set.name}: in + above + below = ${total}`);
      }
      for (let i = 1; i < classes.length; i++) {
        if (Math.abs(classes[i].minDb - classes[i - 1].maxDb) > SUM_TOLERANCE_PERCENT) {
          problems.push(`${set.name}: gap between classes ${i - 1} and ${i}`);
        }
      }
      const reference = referenceDistribution(set.levelsDb, width);
      for (const text of differences(distribution, reference)) {
        problems.push(`${set.name}: ${text}`);
      }
      if (reference.includedPercent < 100) beyond++;
    }
    expect(problems.slice(0, 10)).toEqual([]);
    // The sets do reach beyond the graph: otherwise "above" and "below" would not be tested.
    expect(beyond).toBeGreaterThan(10);
  });
});

describe('F03 AC4: only audience points with a level count', () => {
  const audience: readonly Cell[] = EXAMPLES[0].levelsDb.map(
    (level) => [level, CELL_MASK_AUDIENCE] as const,
  );
  const extras: Record<string, readonly Cell[]> = {
    'stage points': [
      [131, CELL_MASK_STAGE],
      [40, CELL_MASK_STAGE],
    ],
    'floor outside the zones': [
      [131, CELL_MASK_BACKGROUND],
      [40, CELL_MASK_BACKGROUND],
    ],
    // -112 and -114 dB matter: the figures of the map still count those two.
    'audience points at -110 dB or less': [
      [-110, CELL_MASK_AUDIENCE],
      [-112, CELL_MASK_AUDIENCE],
      [-114, CELL_MASK_AUDIENCE],
      [-120, CELL_MASK_AUDIENCE],
    ],
  };

  it.each(Object.entries(extras))('%s change nothing', (_name, cells) => {
    // The extra cells go before, between and after the audience points.
    const mixed = audience.flatMap((cell, i) => [cells[i % cells.length], cell]);
    const grid = gridOf([...mixed, ...cells]);
    for (const table of EXAMPLES[0].byWidth) {
      const expected = figuresOf(EXAMPLES[0], table);
      // The same points in the same order: only the rounding of double precision may differ.
      expect(differences(presentDistributionOf(grid, table.width), expected, 1e-9, 1e-9)).toEqual(
        [],
      );
    }
  });

  it('counts an audience point just above -110 dB', () => {
    const levels = [100, 100, 100, -109.5];
    const distribution = presentDistributionOf(audienceGrid(levels), 2);
    expect(distribution.pointCount).toBe(4);
    expect(differences(distribution, referenceDistribution(levels, 2))).toEqual([]);
    expect(distribution.belowPercent).toBeCloseTo(25, 9);
  });
});

describe('F03 AC5: the chart follows the class width', () => {
  /** Classes that lie entirely within 3 dB of the average, by class width. */
  const GREEN: Readonly<Record<DistributionClassWidthDb, readonly number[]>> = {
    1: [-2, -1, 0, 1, 2],
    2: [-1, 0, 1],
    3: [0],
    6: [0],
  };

  function sceneOf(planGrid: PlanGridResult | null, classWidthDb?: DistributionClassWidthDb) {
    return chartAdapter.buildWssChartScene({
      plotType: 'histogram',
      magSpanMode: 'auto-60',
      mics: [],
      responses: [],
      planGrid,
      activeDspGroup: null,
      ...(classWidthDb ? { classWidthDb } : {}),
    });
  }

  it.each(EXAMPLE_CASES)('limits, bars, green bars and marker: %s', (_name, example, table) => {
    const grid = audienceGrid(example.levelsDb);
    const expected = figuresOf(example, table);
    const bounds = chartAdapter.computeAdaptivePlotBounds(
      'histogram',
      [],
      grid,
      'auto-60',
      table.width,
    );
    const scene = sceneOf(grid, table.width);
    const bins = scene.histogram?.bins ?? [];
    expect(
      gaps([
        ['bounds.xMin', bounds.xMin, table.fromDb, LEVEL_TOLERANCE_DB],
        ['bounds.xMax', bounds.xMax, table.toDb, LEVEL_TOLERANCE_DB],
        ['number of bars', bins.length, expected.classes.length, 0],
        ['meanMarkerX', scene.histogram?.meanMarkerX ?? NaN, AVERAGE_DB, LEVEL_TOLERANCE_DB],
      ]),
    ).toEqual([]);
    expect(
      expected.classes.flatMap((c, i) =>
        gaps([
          [`bar ${c.index} binMin`, bins[i].binMin, c.minDb, LEVEL_TOLERANCE_DB],
          [`bar ${c.index} binMax`, bins[i].binMax, c.maxDb, LEVEL_TOLERANCE_DB],
          [
            `bar ${c.index} binCenter`,
            bins[i].binCenter,
            (c.minDb + c.maxDb) / 2,
            LEVEL_TOLERANCE_DB,
          ],
          [`bar ${c.index} value`, bins[i].value, c.sharePercent, SHARE_TOLERANCE_PERCENT],
        ]),
      ),
    ).toEqual([]);
    expect(expected.classes.map((c) => c.index).filter((_, i) => bins[i].highlighted)).toEqual(
      GREEN[table.width],
    );

    expect(scene.axis).toMatchObject({ xScale: 'linear', xUnit: 'dB', yUnit: '%' });
    expect(scene.axis.bounds).toEqual(bounds);
    expect(scene.traces ?? []).toEqual([]);
    expect(scene.stems ?? []).toEqual([]);
  });

  it.each([
    // Highest bar of 20, 40, 80 and 97.6 %: 8 % of room, rounded up to ten, 30 to 100 %.
    ['example 1, 1 dB', EXAMPLES[0], 1, 30, 10],
    ['example 1, 2 dB', EXAMPLES[0], 2, 50, 10],
    ['example 1, 3 dB', EXAMPLES[0], 3, 50, 10],
    ['example 1, 6 dB', EXAMPLES[0], 6, 90, 20],
    ['example 2, 3 dB', EXAMPLES[1], 3, 100, 20],
  ] as const)('keeps the rule of the vertical axis: %s', (_name, example, width, yMax, yStep) => {
    const grid = audienceGrid(example.levelsDb);
    const bounds = chartAdapter.computeAdaptivePlotBounds('histogram', [], grid, 'auto-60', width);
    expect(bounds).toMatchObject({ yMin: 0, yMax, yStep });
  });

  it('keeps 5, 3, 1 and 1 green bars for any average, whatever the rounding', () => {
    const random = randomSource(3);
    const problems: string[] = [];
    for (let round = 0; round < 300; round++) {
      const shiftDb = 60 * random() - 30;
      const grid = audienceGrid(EXAMPLES[0].levelsDb.map((level) => level + shiftDb));
      for (const width of WIDTHS_DB) {
        const { bins = [], meanMarkerX = NaN } = sceneOf(grid, width).histogram ?? {};
        const green = bins
          .filter((bin) => bin.highlighted)
          .map((bin) => Math.round((bin.binCenter - meanMarkerX) / width) + 0);
        if (JSON.stringify(green) !== JSON.stringify(GREEN[width])) {
          problems.push(`average ${meanMarkerX}, ${width} dB: green classes ${green.join(', ')}`);
        }
      }
    }
    expect(problems.slice(0, 5)).toEqual([]);
  });

  it('draws the 2 dB classes when no class width is given', () => {
    const grid = audienceGrid(EXAMPLES[0].levelsDb);
    const scene = sceneOf(grid);
    expect(scene).toEqual(sceneOf(grid, 2));
    expect(scene.histogram?.bins).toHaveLength(13);
    const bounds = chartAdapter.computeAdaptivePlotBounds('histogram', [], grid);
    expect(bounds.xMin).toBeCloseTo(87, 3);
    expect(bounds.xMax).toBeCloseTo(113, 3);
  });

  it('draws no bar and no average without an audience or without sound', () => {
    const cases: Record<string, PlanGridResult | null> = {
      'no map': null,
      'no audience': gridOf([[100, CELL_MASK_STAGE]]),
      silent: audienceGrid([-120, -120]),
    };
    for (const [name, grid] of Object.entries(cases)) {
      for (const width of WIDTHS_DB) {
        const scene = sceneOf(grid, width);
        expect((scene.histogram?.bins ?? []).filter((bin) => bin.value > 0)).toEqual([]);
        expect(scene.histogram?.meanMarkerX, name).toBeUndefined();
        const { xMin, xMax, yMin, yMax } = scene.axis.bounds;
        expect(xMax - xMin, name).toBeGreaterThan(0);
        expect(yMax - yMin, name).toBeGreaterThan(0);
      }
    }
  });
});

describe('F03 AC6: text of the cursor', () => {
  const grid = audienceGrid(EXAMPLES[0].levelsDb);

  function cursorAt(
    levelDb: number,
    classWidthDb?: DistributionClassWidthDb,
    planGrid: PlanGridResult | null = grid,
  ) {
    return chartAdapter.buildWssCursorReadoutModel(
      'histogram',
      levelDb,
      [],
      [],
      planGrid,
      chartAdapter.computeAdaptivePlotBounds('histogram', [], planGrid, 'auto-60', classWidthDb),
      classWidthDb,
    );
  }

  it.each([
    // The first line is the text given in the spec.
    [98, 2, '97.0–99.0 dB · 20.0%', '−3.0 … −1.0 dB from the average'],
    [100.4, 2, '99.0–101.0 dB · 40.0%', '−1.0 … +1.0 dB from the average'],
    [102.9, 2, '101.0–103.0 dB · 20.0%', '+1.0 … +3.0 dB from the average'],
    [104, 2, '103.0–105.0 dB · 0.0%', '+3.0 … +5.0 dB from the average'],
    [100, 1, '99.5–100.5 dB · 20.0%', '−0.5 … +0.5 dB from the average'],
    [97, 3, '95.5–98.5 dB · 20.0%', '−4.5 … −1.5 dB from the average'],
    [105.9, 6, '103.0–109.0 dB · 10.0%', '+3.0 … +9.0 dB from the average'],
    [97.5, 6, '97.0–103.0 dB · 80.0%', '−3.0 … +3.0 dB from the average'],
  ] as const)('at %f dB, %i dB classes: %s', (levelDb, width, header, below) => {
    const cursor = cursorAt(levelDb, width);
    expect(cursor.headerText).toBe(header);
    expect(cursor.subHeaderText).toBe(below);
    expect(cursor.domainX).toBe(levelDb);
  });

  it('describes the 2 dB classes when no class width is given', () => {
    expect(cursorAt(98)).toEqual(cursorAt(98, 2));
    expect(cursorAt(98).headerText).toBe('97.0–99.0 dB · 20.0%');
  });

  it('shows the level only beyond the classes, and where there is no class at all', () => {
    for (const cursor of [cursorAt(114, 2), cursorAt(114, 1)]) {
      expect(cursor.headerText).toMatch(/^114\.0 dB( SPL)?$/);
      expect(cursor.subHeaderText ?? '').toBe('');
      expect(cursor.rows).toEqual([]);
    }
    // 114 dB lies in the last class of 6 dB, which goes from 109 to 115 dB.
    expect(cursorAt(114, 6).headerText).toBe('109.0–115.0 dB · 0.0%');
    expect(cursorAt(86, 2).headerText).toMatch(/^86\.0 dB( SPL)?$/);
    expect(cursorAt(92, 2, null).headerText).toMatch(/^92\.0 dB( SPL)?$/);
  });
});

describe('F03 AC9 and contract: what must not move', () => {
  it('gives the four other tabs the same scene and the same cursor for every class width', () => {
    const preset = DEMO_VENUE_PRESETS[0].createScene();
    const speakers = getBuiltinSpeakerMap();
    const responses = preset.virtualMics.map((mic) => evaluateVirtualMic(mic, preset, speakers));
    const input = {
      magSpanMode: 'auto-60',
      mics: preset.virtualMics,
      responses,
      planGrid: evaluatePlanGrid(preset, speakers, 2),
      activeDspGroup: null,
    } as const;
    const tabs: readonly SimPlotType[] = ['magnitude', 'phase', 'group-delay', 'arrivals'];
    for (const plotType of tabs) {
      const before = chartAdapter.buildWssChartScene({ ...input, plotType });
      const { bounds } = before.axis;
      const at = (bounds.xMin + bounds.xMax) / 2;
      const readout = (classWidthDb?: DistributionClassWidthDb) =>
        chartAdapter.buildWssCursorReadoutModel(
          plotType,
          at,
          input.mics,
          responses,
          input.planGrid,
          bounds,
          classWidthDb,
        );
      for (const classWidthDb of WIDTHS_DB) {
        const scene = chartAdapter.buildWssChartScene({ ...input, plotType, classWidthDb });
        expect(scene, plotType).toEqual(before);
        expect(readout(classWidthDb), plotType).toEqual(readout());
      }
      expect(before.histogram, plotType).toBeUndefined();
    }
  });

  it('keeps computeAudienceSplHistogram as it is: classes on round values, tails folded in', () => {
    const bins = chartAdapter.computeAudienceSplHistogram(
      audienceGrid(EXAMPLES[0].levelsDb),
      96,
      106,
      2,
    );
    // 94 dB is folded into the first class, 106 dB into the last one; a limit belongs to the class above.
    expect(bins.map((bin) => [bin.binMinDb, bin.binMaxDb, bin.percentage])).toEqual([
      [96, 98, 20],
      [98, 100, 20],
      [100, 102, 30],
      [102, 104, 20],
      [104, 106, 10],
    ]);
  });
});
