---
id: F03
title: Distribution graph
status: done
guide: '§4.5'
---

# F03 · Distribution graph

## Goal

Say in figures how even the level is over the audience: the average, the spread around it, and the
share of the points within 3 dB and 6 dB of it. Today the "SPL Histogram" tab draws fixed 2 dB
classes on round values without a single figure, and the standard deviation is computed but shown
nowhere.

## EASE Focus 3 reference

The distribution window (§4.5) counts the mapped points per class of level. The class width can be
changed; 3 dB and 6 dB are advised, to read the share of points that close to the average. Beside the
bars it gives the average, the standard deviation, the share of points that the graph includes and
the number of points. Its picture also shows the lowest and highest level, and the shares above and
below the graph. The guide quotes a common goal: 90 % of the audience within ±6 dB.

The guide does not list the widths, nor say how the average is formed or how many decibels the graph
covers. In its picture the classes sit on multiples of the width, so none is centred on the average.
**Our choice:** classes centred on the average, which is the arithmetic mean of the levels in dB, the
one the top bar already shows.

## Behaviour

- The tab keeps its name. Its header gains **Class**: 1, 2, 3 or 6 dB, 2 dB at start (the width used
  so far). It stands beside the tabs, on this tab only, like "Span" on the magnitude tab. Like "Span",
  the choice is not part of the project and lasts until the charts are closed. The list of microphones
  in the header is hidden on this tab: the graph shows none, and their colours are those of the bars.
- One class is centred on the average, the others follow on both sides. The 6 dB centre class is the
  share within ±3 dB, the 3 dB one the share within ±1.5 dB. Classes that lie entirely within ±3 dB are
  green: five at 1 dB, three at 2 dB, one at 3 dB and at 6 dB. The dashed line marks the average.
- The graph covers the lowest and the highest point, but at least 12 dB and at most 24 dB on each side
  of the average, and always ends with a whole class. Points beyond are not folded into the last bar:
  they are reported as "above" or "below". In the three demo venues, for each of the 17 bands of the
  present list, 24 dB hold more than 99 % of the points.
- A column of figures, 176 px wide, takes the right side of the plot. The graph narrows, nothing is
  covered, and the header keeps its height (39 px on screen, border included). In a window of 640 px or
  less, the graph takes the whole width instead. From top to bottom:
  Average, Std deviation, Minimum, Maximum, Within ±3 dB, Within ±6 dB, Points, In the graph, and a last
  line with the shares above and below the graph. Levels and shares have one decimal; a share that would
  wrongly round to 0 or 100 % reads "<0.1%" or ">99.9%". "Within ±3 dB"
  is green from 75 %, as in the top bar; "Within ±6 dB" from 90 %.
- The cursor shows the limits of the class and its share, `97.0–99.0 dB · 20.0%`, and below them the
  distance from the average, always with a sign: `−3.0 … −1.0 dB from the average` (minus sign U+2212).
- Without an enabled audience zone the column says "No audience zone"; when the zones contain no point
  of the map, "No point of the map in the audience zone"; with points but no sound, "No sound in the
  audience". No bar is drawn then. Stage zones and the floor outside the zones never count, as today.
- The statistics of the top bar now leave out levels of −110 dB or less, like every other figure. They
  used to count down to −115 dB, so that the two averages differed when nothing was audible.

## Data model

No scene field, no change to the project file.

## Contract

`src/charts/wss-chart-adapter.ts`:

```ts
export const DISTRIBUTION_CLASS_WIDTHS_DB = [1, 2, 3, 6] as const;
export type DistributionClassWidthDb = (typeof DISTRIBUTION_CLASS_WIDTHS_DB)[number];
export const DEFAULT_DISTRIBUTION_CLASS_WIDTH_DB: DistributionClassWidthDb = 2;

export interface DistributionClass {
  /** 0 around the average, -1 for the next class below, 1 for the next one above. */
  readonly index: number;
  readonly minDb: number;
  readonly maxDb: number;
  /** Share of all audience points, in percent. */
  readonly sharePercent: number;
}

export interface AudienceDistribution {
  readonly classWidthDb: DistributionClassWidthDb;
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
  /** All classes of the graph, from the lowest to the highest, empty ones included. */
  readonly classes: readonly DistributionClass[];
}

/** Null when no audience point has a level. */
export function computeAudienceDistribution(
  planGrid: PlanGridResult | null,
  classWidthDb?: DistributionClassWidthDb,
): AudienceDistribution | null;
```

An optional class width, 2 dB when absent, is added at the end of the existing signatures:
`computeAdaptivePlotBounds(plotType, responses, planGrid, magSpanMode?, classWidthDb?)`,
`buildWssCursorReadoutModel(plotType, domainX, mics, responses, planGrid, bounds, classWidthDb?)`, and
the field `classWidthDb?` of `WssChartSceneInput`. On the histogram tab, `bounds.xMin` and
`bounds.xMax` are the outer limits of the first and last class, `scene.histogram.bins` are the classes
in order, and `meanMarkerX` is the average. The cursor text goes to `headerText` and `subHeaderText`.
The vertical axis keeps its present rule. `computeAudienceSplHistogram` stays exported and unchanged.

Test IDs: `chart-hist-class-select`, `chart-hist-figures` for the column, and for the text of each
figure `dist-average`, `dist-std-dev`, `dist-min`, `dist-max`, `dist-within-3`, `dist-within-6`,
`dist-points`, `dist-included`, `dist-outside`.

## Reference method

Take the `n` points whose surface mask is "audience" and whose level is above −110 dB. The average is
`A = Σx / n`, the standard deviation `√(Σ(x − A)² / n)`. For a deviation `d = x − A` and a class width
`w`, the class index is `sign(d) · max(0, ceil(|d| / w − 0.5))`, and class `k` goes from
`A + (k − 0.5)·w` to `A + (k + 0.5)·w`. A point exactly on a limit therefore belongs to the class
nearer the average. The first class is the one that holds the deviation
`−min(24, max(12, A − minimum))`, the last one holds `+min(24, max(12, maximum − A))`. Every share is
relative to the same `n`, so the bars add up to "In the graph". Accepted error: 0.001 dB and 0.01 %,
because levels are stored as 32-bit numbers.

**Example 1.** Levels 94, 97, 98, 99, 100, 100, 101, 102, 103 and 106 dB: average 100.0, standard
deviation 3.162, minimum 94, maximum 106, within ±3 dB 80 %, within ±6 dB 100 %, all in the graph.

| Class width | Graph from … to | Classes | Shares by class index, in %             |
| ----------- | --------------- | ------- | --------------------------------------- |
| 1 dB        | 87.5 … 112.5    | 25      | 0: 20 · ±1, ±2, ±3 and ±6: 10 each side |
| 2 dB        | 87 … 113        | 13      | 0: 40 · ±1: 20 each · ±3: 10 each       |
| 3 dB        | 86.5 … 113.5    | 9       | 0: 40 · ±1: 20 each · ±2: 10 each       |
| 6 dB        | 85 … 115        | 5       | 0: 80 · ±1: 10 each                     |

**Example 2.** Forty points at 101 dB and one at 60 dB: average 100.0, standard deviation 6.325, within
±3 dB 97.56 %. With 3 dB classes the graph goes from 74.5 to 113.5 dB (indices −8 to 4), class 0 holds
97.56 %, "below" is 2.44 %, "in the graph" 97.56 %.

## Acceptance criteria

- [x] AC1: `computeAudienceDistribution` gives both examples, for the four widths, and null without a
      map, without an audience point, and when all audience points are silent (unit).
- [x] AC2: on the three demo venues at 63 Hz, 1 kHz and broadband, average, standard deviation, minimum,
      maximum, number of points and share within ±3 dB equal `planGrid.stats` within 0.001. The 6 dB
      centre class, and the sum of the three centre classes of 2 dB, equal the share within ±3 dB (unit).
- [x] AC3: for random sets of 1 to 5000 levels spread over 0 to 80 dB, and for the four widths, the bars
      add up to `includedPercent`, and included + above + below make 100 within 1e-6 (unit).
- [x] AC4: adding stage points, floor points, or audience points at −110 dB or less changes nothing
      (unit).
- [x] AC5: `buildWssChartScene` and `computeAdaptivePlotBounds` follow the class width: limits, number
      of bars, green bars and average marker as described; without a width, those of 2 dB (unit).
- [x] AC6: the cursor text of example 1, class −1 of 2 dB, is the one given under Behaviour; beyond the
      last class the cursor shows the level only (unit).
- [x] AC7: at 1280 × 720, "Class" exists on this tab only; the header has the same height on every tab
      and for every width; the graph and the column do not overlap and the column shows its nine lines
      without scrolling; average and share within ±3 dB agree with the top bar (browser).
- [x] AC8: both empty states show their sentence and no bar (browser).
- [x] AC9: the four other tabs give the same chart scenes as before (existing unit tests).

## Out of scope

Figures for one zone or for a set of zones (F07), for the relative map (F08) and for signal to noise
(F18); export of the picture (F11).

## Cycle log

| Step          | Result                                                                                                |
| ------------- | ----------------------------------------------------------------------------------------------------- |
| Spec          | Examples and range checked by script, column measured in the page                                     |
| Oracle        | 78 reference tests, 9 browser tests                                                                   |
| Build         | Gate passed, 2 unit tests added                                                                       |
| Review        | No major defect. 6 minor: 4 fixed, 2 accepted. The bars, the column and the cursor match an own count |
| Retrospective | 1 unit test, 3 browser tests, 2 learnings, 1 line in the builder role                                 |

## Retrospective

Found by the review, after a green gate:

- "No audience zone" appeared while a zone was enabled, because the sentence came from the map and not
  from the project. A narrow zone falls between the points of the coarse map during a drag. Now a
  browser test, and learning L05.
- The column and the top bar disagreed when nothing was audible: two different limits for silence. Now
  one constant, `SILENCE_SPL_DB`, and a unit test that compares both.
- One point out of 3298 below the graph read "100.0%" and "0.0%". Now a browser test.
- The microphone list looked like the key of the bars. Now hidden on this tab, with a browser test.

Accepted: a toast covers the last two lines for three seconds after a change of venue; with 1 dB classes
and uneven coverage the bars stay low, because the vertical axis never ends below 30 %.
