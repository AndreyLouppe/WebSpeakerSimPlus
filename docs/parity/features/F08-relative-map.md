---
id: F08
title: Relative map
status: done
guide: '§4.1'
---

# F08 · Relative map

## Goal

See at once where the audience is too loud or too quiet: what lies within a tolerance around the average
is calm, the rest stands out, on one side or the other.

**Decision served (L13):** where to aim, move or add a loudspeaker, and whether the coverage is even
enough. Traps: an average that the front rows pull up; a broadband map that looks even while the highs
are missing; the ground outside the audience, which has no say in the average.

## EASE Focus 3 reference

An option and a menu "Relative" of the mapping toolbar highlight the areas whose level lies outside a
tolerance around the average (§4.1). The guide names neither the choices, nor the colours, nor which
average. Our choice: the arithmetic mean of the levels in dB over the audience areas that are on, which is
the mean the application already shows.

## Behaviour

- **Heatmap menu**, first row: `Highlight Outside`: `Off` (default), `±2 dB`, `±3 dB`, `±4 dB`, `±6 dB
around the average`. When it is on, `SPL Color Window`, `Color Palette` and `Stepped Isobars` are disabled
  with the reason as their title, and keep their values. The button of the menu in the top bar shows `±3 rel`
  in place of the range. The same control stands beside the colour window in the inspector of the venue.
- **Colours:** within the tolerance one calm grey-green. Above, from light orange to dark red-orange; below,
  from light blue to dark blue; the darkest at twice the tolerance and beyond. The border at the tolerance is
  a clear step, and blue against orange can be told apart by colour-blind people. Outside the audience the
  same colours, faded as today. Contours as set.
- **Reading**, under the menu row and in the caption of saved pictures: `Average 102.0 dBA. Within ±3 dB: 71 %
of the audience, louder: 12 %, quieter: 17 %`. The average is used as it is, and written to 0.1 dB. The
  share within is rounded as the `±3dB` figure of the top bar is, so that both show the same number; louder
  and quieter take up the rounding, and the three add up to 100.
- **Advice**, in the menu under the reading: for a broadband band that reaches 4 kHz, `Also look at 4 kHz,
1/3 octave: broadband hides missing highs.`; for a pure tone, `A tone shows interference stripes: choose 1/3
octave or wider to judge the coverage.`; none otherwise.
- The colour bar, on the views and on saved and MCP pictures, shows `≤ −6 −3 0 +3 ≥ +6 dB` for ±3, and 0 is
  the average.
- Both views use the mean of the plan, as the automatic windows do.
- Without a level in any audience area there is no average: the map keeps its usual colours, their controls
  stay on, the top bar shows the usual range, and the menu says `No audience area with sound: nothing to
compare with.`

## Data model

`ColormapConfig` becomes `WssColormapConfig` and `readonly relativeToleranceDb?: 2 | 3 | 4 | 6`. Absent, or
any other value from a file: off, today's application, to the pixel. Turning it off removes the field.

## Contract

- `src/model/colormap-config.ts`: `RELATIVE_TOLERANCES_DB = [2, 3, 4, 6]`,
  `resolveRelativeToleranceDb(colormap): 2 | 3 | 4 | 6 | null`. In `resolveEffectiveSplRange`, with a tolerance
  and an average: `[average − 2 × tolerance, average + 2 × tolerance]`, the average not rounded.
- `src/physics/coverage-stats.ts`: `computeToleranceShares(splDb, surfaceMask, averageDb, toleranceDb):
{ withinPercent; louderPercent; quieterPercent }`, over the cells of `computeCoverageStatistics`; a level
  exactly on the border is within, compared as for `homogeneityPlusMinus3DbPercent`.
- The map needs no new shader: the calm band and the two sides are a colour table (`relative`) over that
  range, whose steps lie at one and at three quarters, used by the shader, `software-heatmap.ts` and the bar.
  Stepped colours are ignored while it is on.
- MCP (L08): `edit_project` sets `colormap.relativeToleranceDb` (null turns it off), `describe_project` shows
  it, `render_view` draws it and gives the sentence of the reading; `evaluate_coverage` takes
  `toleranceDb` and gives the three shares per area and in all, with their changes under `set`, and names
  the average of all audience areas that they refer to.
- Test IDs: `relative-tolerance-select`, `relative-reading`.

## Acceptance criteria

- [x] AC1 (unit): range, shares and colour table: a cell at average + tolerance − 0.1 dB is calm, at + 0.1 dB
      orange, at − tolerance − 0.1 dB blue; shares counted by hand on a small grid with background, stage and
      silent cells.
- [x] AC2 (unit): with the field absent or invalid, the same range and pixels as before, on one fixture.
- [x] AC3 (E2E): choose ±3 dB: the shares in the menu are those counted from the pixels or cells of the map,
      the choice survives reload and undo of something else, `Off` brings back the former colours.
- [x] AC4 (E2E): software map and WebGL map give the same colours at 5 places.
- [x] AC5 (unit): caption with the reading, colour bar numbers; saved project with and without the field.
- [x] AC6 (MCP): set, describe, draw, turn off.
- [x] AC7 (E2E): the top bar does not wrap at 1280 px, the menu fits at 390 px.

## Out of scope

Highlighting against a target level instead of the average. Shares by area in the application.

## Cycle log

| Step   | Result                                                                            |
| ------ | --------------------------------------------------------------------------------- |
| Spec   | Written by the coordinator. Short cycle: only the display changes.                |
| Build  | Gate green. The builder said that it had not checked whether its tests can fail.  |
| Review | No blocker, 1 major, 7 minor. Eight planted defects: the tests caught two.        |
| Fixes  | All eight points fixed; the six defects that had survived are caught now.         |
| Cost   | About 1.7 units: build 0.4, review 0.5, fixes 0.3, about 0.5 of the conversation. |

## Retrospective

- **An advice led to a wrong decision** (review, L13): "look at 4 kHz" opens a pure tone, whose interference
  stripes hide the coverage. The words came from the spec. An advice now names the full setting, and L13 says so.
- **Six of eight planted defects passed the tests** (review, L14). The builder's role asked for tests first, not
  for the proof that they can fail; the report told it honestly. The brief of a builder now asks for that proof.
- **Two figures for the same thing** differed by one point, from two ways to round. One of them is now
  computed from the other.
