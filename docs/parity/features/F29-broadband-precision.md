---
id: F29
title: Precise and fast broadband maps
status: done
guide: none
---

# F29 · Precise and fast broadband maps

Asked by the user on 26 December: a finer broadband map, an averaging precision that can be set, and a look at performance.

## Goal

A broadband map that is right at each place, not only in the mean, and that is not slower than before.

**Decision served (L13):** where the audience is too loud or too quiet over all frequencies, and which share is within ±3 dB. Traps:
a spotty map taken for real interference; figures of an old report that differ without a reason given; a setting that nobody understands.

## Today

One pure tone per 1/3 octave. Against 700 tones per 1/3 octave, 40 places in three demos and a festival rig, in dBA; the time is a
prototype in plain JavaScript on one core for 9216 places in the club demo, with trigonometry at every eighth tone:

| Tones per 1/3 octave | Error, root mean square | Largest | Time    |
| -------------------- | ----------------------- | ------- | ------- |
| today: 1             | 0.74 to 0.82 dB         | 2.5 dB  | 200 ms  |
| 4                    | 0.25 to 0.38 dB         | 1.2 dB  | 481 ms  |
| 8                    | 0.09 to 0.17 dB         | 0.4 dB  | 611 ms  |
| 16                   | 0.03 to 0.08 dB         | 0.2 dB  | 1189 ms |
| 32                   | 0.01 to 0.02 dB         | 0.1 dB  | 2156 ms |

In dBZ, 4 tones are within 0.14 dB. With 40 places a scene the largest error is too low. On the 9216 places of the maps of three demos, dBA:

| Tones | Root mean square | 999 of 1000 places | Largest |
| ----- | ---------------- | ------------------ | ------- |
| today | about 0.8        | 3.3                | 4.0     |
| 4     | 0.24 to 0.35     | 1.44               | 1.65    |
| 8     | 0.11 to 0.15     | 0.62               | 0.72    |
| 16    | 0.04 to 0.06     | 0.29               | 0.40    |
| 32    | 0.01 to 0.02     | 0.11               | 0.16    |

## Behaviour

- **Precision**, in the panel of the analysis band, shown for a broadband selection: `Draft (4 tones per 1/3 octave)`, `Standard (8)`, `High (16)`,
  `Very high (32)`, `As before (1)`. Under it the error from the second table, for `Standard` `Within 0.6 dB at 999 places of 1000, 0.15 dB as a rule (dBA)`: 1.5 and 0.3 for `Draft`, 0.3 and 0.06 for `High`, 0.1 and 0.02 for `Very high`, 3.3 and 0.8 for `As before`. Stored with the project, one undo step. Absent = `Standard`, for old projects too: the user has decided that their figures change.
- An old project says so once, in its caption of the analysis panel: `Broadband levels are finer than before December 2026: up to 4 dB
different at single places, about the same on average. "As before" gives the old figures.`
- Map, section, levels against distance, distribution, relative map, report, saved pictures and MCP use the same setting; captions and
  report name it when it is not `Standard`. MCP: `bandSelection` or colormap field, described.
- **While dragging:** the coarse map uses 4 tones at most.
- Single bands, tones and microphones stay as they are, to the last bit.

## Calculation

- Bands: as today the 1/3 octaves of the selection; centre `fc = 1000 · 2^(n/3)`, edges `fc · 2^(±1/6)`. M tones at equal steps in Hz, in the middle of M
  cells. Weight of a tone: `1/f`, scaled so that the band sums up to 1, times the weighting (A, C, Z) and the shape (`music`) at the
  tone's own frequency, divided by the number of bands.
- `1` keeps today's path: nominal centres and the same bits.
- The hybrid and power summations weigh at the tone's own frequency.

## Performance

1. Tones an octave apart: the phasor of `2f` is the square of that of `f`. Sine and cosine only for the lowest octave; within a group of
   equal steps, each tone follows from the one before by a multiplication. Air absorption: the exponential once per group, none where it is
   under 0.001 dB; interpolation in dB within a group of 8 at most, of the air only:
   directivity and filters are taken at each tone (0.07 to 1.5 dB off otherwise).
2. Directivity tables with the frequencies side by side, one per loudspeaker type, kept from one map to the next.
3. The map split by rows among several workers: number of cores less one, 1 to 6, 4 at most on a phone; the same bits whatever their
   number; still one request at a time. If one cannot start or fails, fewer do the work.
4. Imported loudspeakers with off-axis phase: tables in place of a new evaluation of all filters at every point.

Not now: WebAssembly with SIMD, WebGPU. Written down with an estimate if the target is missed.

## Contract

- `ProjectScene.broadbandPrecision?: 1 | 4 | 16 | 32`; 8, absent or damaged = 8, not saved. `resolveBroadbandPrecision(scene)`.
- `src/physics/broadband-tones.ts`: `listBroadbandTones(selection, tonesPerBand): { frequenciesHz: Float64Array; energyWeights: Float64Array }`.
- `src/physics/solver-pool.ts`: splits an `EVALUATE_SCENE` request and joins the parts.
- `LevelEvaluationOptions.maxTonesPerBand`.
- Test IDs: `broadband-precision-select`, `broadband-precision-error`.

Settled after the reference tests: `resolveBroadbandPrecision` stands in `broadband-tones.ts`; `listBroadbandTones(selection, 1)` gives the nominal
centres; the bands are those of today, from 25 Hz for 20 to 20 000 Hz. Existing tests that lock broadband figures get `broadbandPrecision: 1` in
their scenes, and none of their figures changes.

Settled with the interface: `finerBroadband?: true` beside the scene, in the project file, the saved project and the session. Older versions ignore
it. Absent, and no `broadbandPrecision` in the scene: an old project, whose note is due until the panel that showed it is closed or a precision is
chosen. An unread note stays unmarked when the project is saved. The report has its line `Precision` under the coverage figures.

Settled after the review:

- Microphones: their dBA stands about 0.3 dB under the map on average and up to 1.5 dB off at single places (`Standard`). Said where both stand side by
  side: panel, report, guide and MCP. Their calculation stays as it is.
- The note of an old project shows without opening a panel (a toast or a mark on the `Analysis` button) and also names the share within ±3 dB: up to
  5 points more or less in the demos.
- The error line holds for what is shown: full range with A weighting as in the table; other weightings, low ranges and ranges that start above 1 kHz
  with their own measured figures. With an equaliser filter that raises more than 6 dB at Q above 10, it says that the error can be three times as large.
- A worker that hangs without an error belongs to the package of improvements from upstream (message and `Retry`), not here.

## Acceptance criteria

- [x] AC1 (unit, oracle): tones and weights by hand; a flat signal gives its own level at every precision; A, C, Z and music.
- [x] AC2 (unit, oracle): levels against an own sum over the same tones, all summation modes, reflections, twin, delays, line arrays, off-axis
      phase: within 0.02 dB down to 30 dB under the loudest place.
- [x] AC3 (unit, oracle): against 700 tones, three demos and random projects: root mean square and largest error not over the table by more than
      a third; the error falls with every step.
- [x] AC4 (unit, oracle): `As before`: today's figures to the last bit; single bands, tones and microphones too, at every setting.
- [x] AC5 (unit): one, two, five workers give the same bits; a worker that dies; disposal; a custom loudspeaker reaches all.
- [x] AC6: times, fine map, against the state before, alternating: `Standard` on one core at most 1.5 times; with four cores at most 0.8 times;
      `Draft` coarse map during a drag not slower than today; single bands not slower.
- [x] AC7 (E2E): choose, reload, undo, old project; map, report and MCP agree.
- [x] AC8 (MCP): setting, note in the answers, time.

## Out of scope

A finer grid of places. The 241 frequencies of the microphones: their broadband level is up to 0.6 dB off, noted for the user.

## Cycle log

| Step   | Result                                                                                                                               |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| Spec   | Written by the coordinator after two prototypes: error per number of tones, time of the inner loop.                                  |
| Oracle | 49 tests, five planted defects caught. The errors of the first table were too low: 40 places a scene do not find the worst one.      |
| Review | 2 major, 5 minor, all in the words; figures against an own sum, bits, workers and speed held.                                        |
| Fixes  | All in words, one function for the error line. Four planted defects caught. A message when an old project opens, by the coordinator. |
| Cost   | About 5.5 units (reference tests 0.3, builds 2.5 and 1.5, review and fixes 1.2).                                                     |

## Retrospective

- Measuring before the specification paid: the prototype showed where the time goes, and the finer map became faster than the old one.
- 40 places a scene were too few for the largest error: 2.5 dB in the first table, 4.0 on the whole map. A largest value needs all places of the map.
- The review found the figures right and the words wrong, as in F15: a microphone and a map side by side that differ by 0.3 dB on average need a
  sentence, and a note inside a closed panel tells nobody.
- Found beside the way: single bands with a width are up to 2.8 dB off at 8 kHz where no box of a line array aims. In STATUS, with its own task.
