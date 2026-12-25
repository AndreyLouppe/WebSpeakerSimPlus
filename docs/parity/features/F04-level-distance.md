---
id: F04
title: Levels against distance
status: done
guide: '§4.4'
---

# F04 · Levels against distance

## Goal

See in one graph how the level falls from the first row to the last one, for the whole system and for
each group alone: subs, kicks, tops. The map shows the sum only. It does not say that the subs lose
12 dB over the audience while the tops lose 5, so that a balance set at the desk is wrong in front and
at the back.

## EASE Focus 3 reference

The Levels window (§4.4) cuts the audience areas with the section of the side view and draws one level
line per area that it meets, with decibels in place of the height. Which section depends on the selected
or locked object: the middle axis of a zone, the aiming axis of a source, a section plane (§6.2). The
horizontal axis is the distance from that object (§1.5). Levels are taken at ear height. The decibel
scale is automatic or set by hand.

The guide mentions no line per source group and no figure beside the graph, and does not say how many
points a line has. **Our choice:** the lines of the groups, and the change from front to back in figures.

## Behaviour

- A sixth tab, last in the row: **Level / Distance**. The list of microphones is hidden there, as on
  the histogram.
- **Where the line lies.** In the section plane of the side view, `Y = sliceYM`, at ear height on each
  area. Moving the plane, in the plan or in the venue settings, moves the lines. F09 will turn it.
- **Horizontal axis.** The venue coordinate X in metres, the one of the rulers of both views: distance
  from the stage edge, measured on the horizontal. On a slope it is not the distance walked (0.3 % less
  at 8 %, 13 % less at 30°), nor the distance to a loudspeaker. It covers the areas that are cut, from
  one whole metre to another.
- **Areas.** Every enabled audience zone that the plane cuts has its own lines, over the part that is
  cut, whatever the framing of the views. The front is its smaller X. Under a balcony both areas have
  their lines, one above the other; the plan map only shows the higher area. The first area that is cut
  is drawn solid, the second dashed, the third dotted, then again. Stage zones have no line.
- **Lines.** `All`, 2.5 px, almost white, on top; then each group alone, 1.75 px, in its colour. A
  group counts when neither it nor all of its sources are muted. With a single such group, `All` only.
  Where `All` runs below a group, the groups work against each other.
- **Bands and summation** are those of the map, also for a group alone: its left and right boxes add up
  according to F02. Several frequencies at once (a broadband selection, or a bandwidth of F01) are one
  energy sum and give one line, never one line per band. In `63 Hz`, the line of the tops is what they
  leak below their crossover. To compare how the groups fall, each in its own range, the user guide
  advises `Broadband Pink (dBZ)`: with A weighting, the subs count by their highest notes.
- **Vertical axis**, automatic: 20 to 60 dB high, on multiples of 5 dB. A group far below the others
  leaves the graph at the bottom; its figures stay.
- **Column of figures**, 200 px, with the heads `Front (dB)` and `Change`: per area its name, then per line
  a coloured dot, the name, the level at the front edge and the change up to the rear edge, `−12.1`
  (U+2212, `+` when it rises, `0.0` without a sign). The tooltip has both levels. Long names are cut with
  "…", figures never; the column scrolls, with a shadow where there is more. Hidden at 640 px or less.
- **Cursor**: `x = 12.0 m`, then one row per line that exists there, `Subs: 98.4 dB (−14.4)`. The
  bracket is the change since the front edge. With several areas: `Balcony · Subs: …`.
- **Notes**, a small text above the graph. Pure tone of 500 Hz or more:
  `Pure tone: pattern too fine to draw, 1/3 octave reads better`; the figures then depend on where the
  edges fall in the pattern. Broadband: `Broadband hides missing highs: also look at 4 kHz, 1/3 octave`.
- **Nothing to show**: no line, no column, one sentence in the middle of the graph, at every width:
  - no enabled audience zone: `No audience zone`;
  - none is cut: `The section at Y = 9.0 m cuts no audience zone`;
  - areas but no sound: `No sound in the audience`.

  A silent line (every point at 0 dB SPL or less, which nobody hears) is left out. When one edge is silent, its change is `—`.

- **Picture (F11).** The button works as on the other tabs: title
  `Level along the section at Y = 0.0 m`, band, one legend entry per line,
  `Subs (104.2 → 92.1 dB, −12.1)`, with several areas
  `Subs · Balcony (…)`. Note: `Level in dBA, distance X in m` (`dB`, `dBC` or `dBZ` as on the maps),
  then `dashed: Balcony` when several areas are cut, or the sentence above when nothing is drawn. File:
  `<project>-level-distance-<band>.png`.

## Data model

No scene field, no change to the project file. The open tab lasts until the charts are closed (L06).

## Calculation

**In the worker, not from the section grid.** That grid holds the sum of all groups only, so the lines
of the groups need a new calculation anyway. It is also too coarse: its points are 0.3 to 0.7 m apart.
Largest error, and error at 95 % of the places, in dB, against 8001 points on the first area of the three
demo venues, with straight lines between the points:

| Band                          | Section grid | 61 points | 241 points |
| ----------------------------- | ------------ | --------- | ---------- |
| Band of the demo              | 3.0 · 1.8    | 2.7 · 1.4 | 1.3 · 0.6  |
| 1 kHz, 1/3 octave             | 5.0 · 3.9    | 1.3 · 0.5 | 0.1 · 0.05 |
| 8 kHz, 1/3 octave             | 1.9 · 1.0    | 2.3 · 1.0 | 2.0 · 0.4  |
| 8 kHz, pure tone (worst case) | 39 · 11      | 33 · 10   | 30 · 9     |

No reasonable number of points draws the comb of a high tone; hence the sentence in the graph.

**Cost.** 240 steps in all for the fine map, 60 during a drag, shared between the areas by length, so that
five terraces cost about as much as one floor. Measured in Node, all lines together: 6 to 7 % of the
time of the two fine maps (2 to 19 ms), 6 to 10 % of the coarse ones (0.4 to 4.4 ms). They are therefore
always computed, whatever tab is open, and a picture never waits for them.

## Contract

`src/physics/level-profile.ts` (no DOM):

```ts
export const FINE_PROFILE_STEPS = 240;
export const COARSE_PROFILE_STEPS = 60;

/** Part of an audience area that lies in the section plane, at ear height, in meters. */
export interface AudienceCut {
  readonly surfaceId: string;
  /** Always less than `xEnd`, also when the zone was entered backwards. */
  readonly xStart: number;
  readonly xEnd: number;
  readonly zStart: number;
  readonly zEnd: number;
}
export interface LevelProfileArea extends AudienceCut {
  /** Evenly spaced from `xStart` to `xEnd`, both included. */
  readonly xM: Float32Array;
  readonly allDb: Float32Array;
  /** Each active group alone, in project order; empty when there is only one. */
  readonly groups: readonly { readonly groupId: string; readonly levelsDb: Float32Array }[];
}
export interface LevelProfile {
  readonly sliceYM: number;
  readonly areas: readonly LevelProfileArea[];
}

/** Enabled audience zones cut by `Y = scene.sectionBounds.sliceYM`, in project order. */
export function cutAudienceAreas(scene: ProjectScene): AudienceCut[];
/** Steps of each cut: `max(8, round(totalSteps · length / sum of lengths))`. */
export function shareProfileSteps(cuts: readonly AudienceCut[], totalSteps: number): number[];
export function evaluateLevelProfile(
  scene: ProjectScene,
  speakerMap: ReadonlyMap<string, SpeakerDefinition>,
  totalSteps?: number, // FINE_PROFILE_STEPS
  options?: LevelEvaluationOptions,
): LevelProfile;
```

- An area of `n` steps has `n + 1` points. Levels come from `evaluatePointLevels`, groups from
  `onlyGroup`. `listActiveGroups(scene: ProjectScene): string[]` moves from `mcp/lib/points.ts` to
  `src/physics/group-sound.ts`; the old place re-exports it.
- A plane exactly on the edge of a zone cuts it, as on the map. A cut shorter than 0.1 m is left out.
- `EVALUATE_SCENE` gains `profileSteps?: number`; the controller sends 240 or 60, the latter with the
  `maxBandSamples` of the coarse map. `SimulationWorkerResponse` and `SimulationSnapshot` gain
  `levelProfile?: LevelProfile | null`: null when the request has no `profileSteps`. It must stay
  optional: `tests/parity/speed-ratio.ts` writes a response without it. The buffers join
  `collectResponseTransferables`.

`src/charts/level-distance-chart.ts` (no DOM):

```ts
export interface LevelLine {
  readonly surfaceId: string;
  readonly areaName: string;
  /** Null for the whole system. */
  readonly groupId: string | null;
  /** `All`, or the name of the group. */
  readonly name: string;
  readonly color: string;
  /** Empty for the first area, then `[6, 4]`, `[2, 3]`, and again. */
  readonly lineDash: readonly number[];
  readonly xM: Float32Array;
  readonly levelsDb: Float32Array;
  /** Null at 0 dB SPL or less. */
  readonly frontDb: number | null;
  readonly rearDb: number | null;
  /** `rearDb − frontDb`, null when one of them is. */
  readonly changeDb: number | null;
}
/** Area by area, `All` first. Silent lines, and those whose zone or group is gone, are left out. */
export function listLevelLines(
  scene: ProjectScene,
  profile: LevelProfile | null | undefined,
): LevelLine[];
export function computeLevelDistanceBounds(lines: readonly LevelLine[]): ComputedPlotBounds;
export function buildLevelDistanceReadout(
  lines: readonly LevelLine[],
  domainX: number,
): CursorReadoutModel;
/** `−12.1`, `+0.4`, `0.0`, or `—` for null. */
export function formatLevelChange(changeDb: number | null): string;
/** '' before the first result, and when there are lines. */
export function explainMissingLevelLines(
  scene: ProjectScene,
  profile: LevelProfile | null | undefined,
): string;
```

- Bounds: `xMin = floor`, `xMax = ceil` of the ends. With `H` and `L` the highest and lowest level above
  0 dB, `yMax = 5·ceil((H + 2)/5)`, `yMin = 5·floor((L − 2)/5)` kept between `yMax − 60` and
  `yMax − 20`, `yStep` 5 up to a height of 30 dB, else 10. Without lines: 0 to 30 m, 60 to 110 dB, 10.
- The readout interpolates between two points; `highlightDomainY` is the level.
- `SimPlotType` gains `'level-distance'`, `SIM_PLOT_METADATA` its entry, whose label is
  `Level / Distance`. `WssChartSceneInput` gains `scene?: ProjectScene` and
  `levelProfile?: LevelProfile | null`; `buildWssChartScene` returns one trace per line, `All` last, and
  the bounds above. `computeAdaptivePlotBounds` and `buildWssCursorReadoutModel` keep
  their signatures; for this tab, the panel calls `buildLevelDistanceReadout` instead of the second.
- `stagebus` knows no metre: `SimPlotMeta.xUnit` gains `'m'`, cast in one place where the axis is built.
  Its painter prints the unit as it is.
- `PictureCaption` keeps its shape. `pictureBandText` returns the band for this view.

Test IDs: `chart-level-figures`, `level-change-<surfaceId>-<groupId or all>`, `chart-level-note`,
`chart-level-empty`. The tab label goes into `tests/e2e/wss-page-driver.ts`.

**MCP server (L08).** No new field to edit. `evaluate_points` already computes a straight line and
`perGroup`; it gains
`section: { y?: number, zones?: string[], count?: 2 to 200 per area, default 11 }`, whose points come from
`cutAudienceAreas` (`y` replaces the plane of the project) and are named `<zone id> x <x>`. Like `line`,
it adds to the other points, 500 at most in all. The answer ends with one line per area, `Front to back,
floor, 63 Hz: all −9.4 dB, subs −12.1 dB`, and `data.changes` holds
`{ zone, band, all, groups? }`, in dB, or null when an edge is at 0 dB SPL or less. A plane that cuts nothing is refused with the sentence of
the graph and the Y range of the zones. The server gives figures, not the drawing.

## Reference method

Nothing here calls the solver. **Cut**, by hand: a zone from X = 2 to 22 m, 4 m wide in front and 16 m at
the back, centred on 0, ear height 1.65 m, deck from 0 to 2 m high.

| Y of the plane | Cut in X  | Ear height at both ends |
| -------------- | --------- | ----------------------- |
| 0, 2 or −2 m   | 2 … 22 m  | 1.65 … 3.65 m           |
| 5 m            | 12 … 22 m | 2.65 … 3.65 m           |
| 8 or 8.5 m     | none      |                         |

**Levels**, closed form `L = L₁ − 20·log10(r)`, omnidirectional flat sources, no reflector, 63 Hz tone
(the air takes less than 0.01 dB), Y = 0. `Subs` at (0, 0, 0.5) with 120 dB at 1 m, `Tops` at (0, 0, 4)
with 110 dB, `Power` between sources, `10·log10(Σ 10^(L/10))` for the sum. Zone from 2 to 22 m:

| Line | Deck           | X = 2 m | X = 12 m | X = 22 m | Change  |
| ---- | -------------- | ------- | -------- | -------- | ------- |
| Subs | flat           | 112.739 | 98.377   | 93.140   | −19.599 |
| Tops | flat           | 100.212 | 88.253   | 83.102   | −17.110 |
| All  | flat           | 112.975 | 98.779   | 93.550   | −19.425 |
| Subs | rises 0 to 2 m | 112.739 | 98.279   | 93.063   | −19.675 |
| Tops | rises 0 to 2 m | 100.212 | 88.362   | 83.150   | −17.062 |

Accepted error 0.02 dB. Flat deck: 2 to 22 m, 80 to 115 dB, step 10. **With phase, and in a band:** the
sum ray by ray of `tests/parity/reference-field.ts`, at the points of the profile, with the errors
accepted in F01 and F02. **Steps:** areas of 20 and 10 m share 240 as 160 and 80; 100 and 1 m as 238 and 8.

## Acceptance criteria

- [x] AC1: `cutAudienceAreas` gives the table of cuts, for a zone entered backwards too; disabled zones,
      stage zones and cuts under 0.1 m are left out (unit).
- [x] AC2: `evaluateLevelProfile` gives the table of levels within 0.02 dB, both edges exact, flat and
      sloped (unit).
- [x] AC3: two sources 8 m apart plus ground reflection, in 1/3 octave at 1 kHz and in hybrid mode: every
      point, for `All` and for each group, agrees with the reference field within the errors of F01 and
      F02 (unit).
- [x] AC4: two areas one above the other each have their lines, at their own ear height; moving the
      upper one changes nothing in the lower one (unit).
- [x] AC5: on every area of the three demo venues, in 1/3 octave, straight lines between the points of
      `All` stay within 0.25 dB at 1 kHz and 0.75 dB at 8 kHz of a profile of 4000 steps, at 95 % of the
      places (unit). Measured: 0.13 and 0.58 dB at worst, on the balcony, which has 80 steps.
- [x] AC6: muted groups, and groups whose sources are all muted, have no line and leave `All`; a single
      active group gives `All` only (unit).
- [x] AC7: bounds, cursor text, dashes, order of lines, signs and the three sentences as above (unit).
- [x] AC8: a request without `profileSteps` gives the same maps and microphones as before and a null
      profile; with it, maps and microphones do not change (unit, legacy lock untouched).
- [x] AC9: with 240 steps, the profile takes at most 20 % of the time of the two fine maps, and with 60
      steps at most 25 % of the coarse ones, on the club demo, with one area and with five (unit, repeated
      measurement as in the F01 speed test).
- [x] AC10: at 1280 × 720 the tab opens, the header keeps its height, graph and column do not overlap, and
      the column agrees with the cursor at both edges; moving the section plane out of the zones shows the
      sentence, also in a window of 600 px (browser).
- [x] AC11: during a drag of a loudspeaker the lines move before the button is released (browser).
- [x] AC12: the picture has the title, legend, note and file name above, and says why when empty (unit for
      the caption, browser for the file).
- [x] AC13: `evaluate_points` with `section` and `perGroup` gives, at both edges, the levels of the profile
      within 0.01 dB for 63 Hz and 2 kHz in 1/3 octave, and refuses a plane that cuts nothing (unit).

## Out of scope

A plane at an angle, or along the axis of a zone or a loudspeaker (F09); choice of sources and areas
(F07); levels relative to the average (F08); a scale set by hand; one line per band, which the MCP server
gives as figures; a mark in the side view under the cursor; the graph in the printed report (F12); the
drawing through the MCP server, whose canvas lacks `clip`, the only call missing for the charts.

## Cycle log

| Step   | Result                                                                                                                                                                                             |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Spec   | Resolution and cost measured on the demo venues; reference levels computed without solver                                                                                                          |
| Oracle | 4 test files before the code. One expected a number where the spec says null: corrected by the coordinator                                                                                         |
| Build  | Every other test at the first gate                                                                                                                                                                 |
| Review | 920 levels of random scenes within 0.002 dB, 122 cuts right. 2 major, 4 medium and 3 minor defects, all in what the texts and the column say; all fixed but the long cursor label with 20 terraces |
| Cost   | About 3 units                                                                                                                                                                                      |

## Retrospective

- The numbers were right and the advice was wrong: the band that the user guide recommended hides the
  missing highs in front of flown tops, +2.2 dB where 4 kHz loses 11.2. The spec had chosen it to compare
  slopes and nobody had asked which decision the reader takes from it (L13).
- The plane that opens first, Y = 0, is the only one where both sides of a pair arrive together. A default
  that is a special case has to be said.
- A figure that improves while the sound gets worse needs its level beside it.

Accepted: with 20 terraces and 9 lines, the cursor label covers half of the graph.

Not verified: imported loudspeakers in the browser, Firefox, Safari, a real touch screen.
