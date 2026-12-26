---
id: F15
title: Auto splay and the regions between boxes
status: done
guide: '§2.12, §2.13'
---

# F15 · Auto splay and the regions between boxes

## Goal

Let the application propose the tilt of a line array and the angles between its boxes, so that the audience along its axis gets
an even level; then see which angle makes which peak or hole.

**Decision served (L13):** which angles to set on the array. Traps: an even level that is even because it is low
everywhere; a mean over frequencies that hides a hole at 8 kHz; a proposal taken for a manufacturer's; an array that cannot
reach the audience at all.

## EASE Focus 3 reference

Auto Splay makes the level along the aim axis even at ear height, on chosen audience areas. Strategies: conventional (free angles),
arcuate (one angle), spiral (an angle that grows evenly). The tilt can be kept. It is a starting point, no more (§2.12). The
region between the aims of two neighbours is highlighted in the section and in the level graph, from the angle field and back
(§2.13).

## Behaviour

- **Inspector:** `Auto splay…` in the block of the angles opens a panel in place, not a dialog: the zones on the axis with a check box each (all
  on), `Free angles`, `One angle`, `Growing angles`, `Keep the tilt`, then `Calculate`. A result shows the angles, before and
  after, per band 1, 2, 4 and 8 kHz: mean level, spread (standard deviation), weakest place with its distance; and `Apply` (one
  undo step) or `Discard`. Nothing changes before `Apply`. While it calculates: progress and `Stop`.
- What the array cannot do is said: `No audience zone on the axis of this array`; `The weakest place stays 9 dB under the mean at
8 kHz: a higher array`; `The present angles are already as even`.
- Fixed line: `A starting point, for these generic boxes and this array alone: no reflections, no other source`.
- **Regions:** pointing at a splay field (or focus) highlights in the section the space between the two aims, and in the level graph the
  distances where it meets the audience. Pointing in the section or at the graph highlights the field. No figure of its own.
- **MCP:** `auto_splay` with array, zones, strategy, keep tilt, `apply` (false by default), same figures.

## Calculation

- Places: every 0.5 m along the plan line through the reference point in the direction of the array, inside the chosen zones,
  at ear height, in front of the array.
- Level: this array alone, without its twin, muted or not, with its gains and the DSP of its group, direct sound, air as in the project. Bands:
  third octaves at 1, 2, 4 and 8 kHz, each the power mean of five tones at equal steps of the logarithm (−2 to +2 fifths of
  its width).
- `cost = spread + hole − 0.5 · level`: `spread` = mean over the bands of the standard deviation over the places; `hole` = 0.25 ·
  max(0, deepest place under the mean of its band − 6); `level` = mean of all levels. All in dB. Lower is better.
- Angles in steps of 0.5° from 0 to the least `maxSplayDeg` of the two boxes; tilt in steps of 0.5° between −45 and +15, and only from `min(high, 0) − 10` to `high + 2`,
  both ends brought into −45 to +15; `high` is the direction from the reference point to the place that it sees highest (over 0 for a stack under the ears). It binds the tilt of the array: the top box flown, the lowest box stacked. Without this limit, and with a weight of 0.2 for the level, the
  most even proposal aimed over the heads: 12 dB too low everywhere. `Keep the tilt` is not limited.
- `arcuate`: every pair of tilt and angle. `spiral`: gap k of n has `a + b · k`, rounded, with a and b so that all stay in their limits: every
  a in steps of 0.5° and b in steps of 0.25°. `free`: from the best spiral and from the present angles, one gap or the tilt by one step, and
  one step from a gap to another, until nothing improves. The result is the best of all found, the present setting included.
- Time: 12 boxes on 40 m of audience under 3 s in the worker; 24 boxes under 10 s.

Settled after the reference tests: places at multiples of 0.5 m from the reference point, more than 0 in front of it; `spread` is the
standard deviation of the whole set; `hole` looks at the deepest place of all bands; `gap` is the number of the upper box from 0; `fromM` and `toM`
come in the order of the boxes, whichever is nearer. A present tilt or angle off the steps is brought to the nearest step before `free` starts
from it; the present setting itself is compared as it is. In `spiral`, k counts from 0 and b is not negative.

Settled after the first build: with `free`, an angle is never smaller than the one above it: the most even settings jumped up and down along the
array, which nobody would hang, and this rule costs at most 0.1 of the cost. A third start is the best of curves that grow faster and faster. A
present setting that breaks the rule stays in the comparison.

Settled after the review:

- A region holds the places of the audience whose direction from the box, up or down, lies between the two aims. It may come in several pieces, one
  per area; an aim that meets no ears ends nothing and extends nothing.
- The advice depends on where the weak place is and on what was kept. Weak far away: a higher array (more boxes raise the level there, but the hole stays). Weak near: a lower array, more
  boxes, or a front fill; never "higher". With `Keep the tilt`: the kept tilt is named first. No advice that the calculation did not support: when in
  doubt, only the finding.
- The lows: the angles change them too, but the calculation does not look at them. The line says so and names the map at 100 to 500 Hz (`1/3 oct`).
- An angle may be smaller than the one above only where the limit of its own box, in a mixed array, forces it.
- All areas are on when the panel opens for another array or project.
- What `Spread` and the three choices mean stands in the panel itself, not only in a tooltip.
- MCP: after a trial with `set`, the `set` of the answer holds the values of the trial and the angles.

## Contract

- `src/physics/auto-splay.ts`: `listSplayPlaces(scene, array, zoneIds): { distanceM; point }[]`;
  `evaluateSplay(scene, array, speakers, places): SplayFigures` with `cost` and `bands: { centerHz; meanDb; spreadDb; weakest: { db; distanceM } }[]`;
  `proposeSplay(scene, array, speakers, { zoneIds, strategy: 'free' | 'arcuate' | 'spiral', keepTilt }, onProgress?): { array; before; after } | null`.
- `src/physics/splay-regions.ts`: `listSplayRegions(scene, array, speakers): { gap; fromM; toM; stretches }[]`: distances along the axis where the aims of box `gap`
  and `gap + 1` meet the audience at ear height, `null` for an aim that meets no ears; `stretches`: the audience between them.
- Test IDs: `btn-auto-splay`, `as-zone-<id>`, `as-strategy`, `as-keep-tilt`, `btn-as-run`, `btn-as-stop`, `as-result`, `btn-as-apply`, `btn-as-discard`.

## Acceptance criteria

- [x] AC1 (unit, oracle): places by hand, with a slope, a step, a turned zone, a zone beside the axis; figures against `evaluatePointLevels`
      or an own sum of the boxes.
- [x] AC2 (unit, oracle): 3 and 4 boxes: against the best of all combinations, `arcuate` and `spiral` exact, `free` within 0.3 of the cost.
- [x] AC3 (unit, oracle): on 30 random arrays and floors: never worse than the present setting; `free` never worse than the two others; every
      angle within its limits; the tilt kept when asked; twice the same result.
- [x] AC4 (unit, oracle): on a flat floor from 3 to 30 m with 8 boxes flown at 6 m: spread at 4 kHz at least 2 dB better than `Curved` over the same
      total angle, and the mean level not more than 3 dB lower.
- [x] AC5 (unit, oracle): regions by hand; neighbours touch; aims over the audience.
- [x] AC6 (E2E): calculate, stop, apply, undo once; the levels in the graph are those of the panel within 0.5 dB.
- [x] AC7 (E2E): field to section to graph and back, keyboard included.
- [x] AC8 (MCP): propose, apply, refuse with a reason.
- [x] AC9: times named above; the map stays usable meanwhile.

## Out of scope

Filters or gains per box as part of the proposal. Evenness beside the axis. Several arrays at once.

## Cycle log

| Step    | Result                                                                                                                                                                                                                                                                                                                        |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Spec    | Written by the coordinator, without an agent.                                                                                                                                                                                                                                                                                 |
| Oracle  | 27 tests, five planted defects caught. The first formula proposed to aim over the audience: weight of the level raised, tilt limited.                                                                                                                                                                                         |
| Build 1 | Calculation, worker, MCP. 12 boxes 0.7 to 1.0 s, 24 boxes 2.2 to 2.6 s. Fifteen planted defects: three passed at first, one makes no difference.                                                                                                                                                                              |
| Review  | 3 major, 4 minor; figures and search held against an own sum and an own optimiser.                                                                                                                                                                                                                                            |
| Build 2 | Angles that never shrink, panel, regions, guide. 12 boxes at 8 m over 3 to 60 m: cost −49.39, 0.1 at most from the best of 18 other starts; 24 boxes about 1 s on 40 m. 18 planted defects: three passed at first (no gaps moved together, up to 0.8 worse with the tilt kept; tick on the worse figure; louder for quieter). |
| Fixes   | All seven, and an undo step without a change in the number fields. Eight planted defects caught. The coordinator checked the regions of seven layouts against own geometry and took "more boxes" out of the advice for a weak place far away.                                                                                 |
| Cost    | About 5.6 units of 9.7 in this window (two builds 3.7, review 0.8, fixes 0.8, a part of the coordinator).                                                                                                                                                                                                                     |

## Retrospective

- The search was right at once; what stood around it was not: the advice, the marked region, the values offered for saving. All three would have led
  to a wrong decision with right figures. New rule L18.
- The builder tried its own proposals as a sound engineer and found that the best figures gave angles that nobody hangs. That belongs in every brief
  of a feature that proposes something.
- Two `wip:` commits of the fixes went in without the fast gate; the full gate afterwards passed.
