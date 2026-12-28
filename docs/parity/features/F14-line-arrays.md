---
id: F14
title: Line arrays
status: done
guide: '§2.10, §2.11, §2.14'
---

# F14 · Line arrays

## Goal

Fly or stack a line array, set the angle between its boxes, and see where each box aims and how even the
audience is covered from the first row to the last.

**Decision served (L13):** number of boxes, height, tilt and splay angles. Traps: angles that look right at
1 kHz and leave holes at 8 kHz; a mean that hides them; a model box taken for a real product; a drawing taken
for a rigging plan.

## EASE Focus 3 reference

An array is a source with a setup (flown or ground-stacked), a reference point, a tilt of the frame, a
horizontal aim, and a list of boxes with types and splay angles (§2.11). Default presets are J-array, lined and
curved. Limits of the system give warnings. A setup (boxes, angles, filters, tilt, height) can be copied to other
arrays of the same type, not position and horizontal aim (§2.14). Auto Splay and overlap regions are F15.

EASE Focus computes with the files of the manufacturers. Here the boxes are generic models, or a loudspeaker
of the user with the waveguide field; the interface says so.

## Acoustic model

- Every box is a radiator at the middle of its front, and all boxes of an array add with their phase (one
  source, as a sub array). A mirrored twin is a source of its own.
- The vertical directivity of a line array box is too narrow for a balloon table (first zero at 4° at 16 kHz). A
  loudspeaker gains an optional field `waveguideHeightM`: the height of a flat, evenly driven vertical line.
  Its pressure is multiplied by `sin(u)/u`, with its sign, `u = π · h · f / c · sin(ε)`, where ε is the angle above or below
  the horizontal plane of the box, for the direct sound and for the reflections. The balloon of such a
  box holds the rest: horizontal pattern, response, back. Boxes in a straight line without gaps are
  then the same as one line of their whole height, from about `10 · h² · f / c` on: for 0.25 m, 3.6 m at 2 kHz, 7 m at 4 kHz, 15 m at
  8 kHz. Nearer, 8 boxes are up to 0.6 dB off at 8 m and 1.7 dB at 4 m, at 8 kHz. The user guide says so.
- A real box has a slightly curved front and gaps. The user guide says that levels above 8 kHz are optimistic.

## Behaviour

- **Library:** two generic boxes, `8" Line Array Element (100°)`, 0.25 m high, and `12" Line Array Element (90°)`,
  0.36 m, with the note `Generic model, not a product`. The builder of loudspeakers from a data sheet gets
  `Waveguide height (m)` (0.05 to 1; outside, refused at the field with `Height in metres, 0.05 to 1: 25 cm is 0.25`,
  in imports absent) and `Largest splay (°)` (empty: unknown), both empty by default. `Generic model, not a product` shows
  in the catalogue, the inspector, the report table and MCP `list_speakers`. Loudspeakers without a waveguide height are not offered.
- **Add:** `+ Line` in the list `Line Arrays`: six 8" boxes, flown, at (0, 3, 6), curved.
- **Inspector:** name, group, `Symmetric L/R Pair`, mute; `Setup` (`Flown`, `Ground-stacked`); X, Y, Z of the
  reference point (flown: front top edge of the top box; stacked: front bottom edge of the lowest); `Direction`,
  `Tilt` of the top box (flown) or of the lowest box (stacked). Then the boxes, top to bottom, one row each:
  number, loudspeaker, `Splay` to the box above (0 to 45°, step 0.5; 15° until F32 met a box that needs 18°; the first has none), gain, and to the right the tilt of the box and
  the distance at which its aim meets the ear height of an audience zone, or `over`. `Add box`, a bin
  per row, and `All boxes:` to set loudspeaker or splay for all.
- **Presets:** `Straight` (0°), `Curved` (the same angle everywhere), `J` (0° in the upper half, then growing evenly).
  Curved and J ask for the angle between the first and the last box. With a small total they give the same angles: the chosen
  preset stays in force until an angle, the number of boxes or the preset is changed by hand (an added box spreads it again).
- **Figures:** height of the lowest edge above the floor, total height, total angle. Warnings: lowest edge below
  the ground, or under 2.5 m for a flown array above an audience zone; a splay angle beyond the maximum of the box
  (`maxSplayDeg`, 10 for both). With a mirrored twin, the lowest edge is the lower of the two, with its side. Lines: `No largest angle
known for <name>`; `Levels are exact from about 15 m at 8 kHz, 4 m at 2 kHz` (`10 · h² · f / c`, highest box); a file with more than 24
  boxes is named. A line says that this is no rigging plan: weights and points are not computed.
- **Copy setup to…:** other arrays; boxes, angles, gains, setup, tilt, Z. One undo step.
- **Plan and section:** the array is one object: boxes drawn true to scale in the section, each with its aim
  line when selected; in the plan the front and the horizontal coverage. Drag as other sources; the tilt handle turns the whole
  array. Section through it (F09), groups (F06), sets (F07), copy, flip, time alignment, report, captions, MCP.

## Data model

`ProjectScene.lineArrays?: readonly LineArrayInstance[]`; absent = none, and it is written only when there is one.
`LineArrayInstance`: `id`, `name`, `dspGroupId`, `setup: 'flown' | 'stacked'`, `position`, `azimuthDeg`, `tiltDeg`,
`mirrorLeftRight`, `trimGainDb`, `trimDelayMs`, `invertPolarity`, `muted`, `boxes: readonly { speakerId; splayDeg; gainDb? }[]` from top
to bottom, 1 to 24. A splay angle always opens the array: the lower box points further down.

`SpeakerDefinition.waveguideHeightM?: number`, `maxSplayDeg?: number`. Damaged values count as absent.

## Contract

- `src/physics/line-array.ts`: `placeLineArrayBoxes(array, speakers): PlacedBox[]` with `position` (middle of the
  front), `azimuthDeg`, `tiltDeg`, `frontTop`, `frontBottom`, `heightM`, from top to bottom. The front edges of neighbours
  touch; each box turns about that edge. Positive tilt is up, as for sources.
- `applySplayPreset(boxes, preset, totalDeg)`, with `J`: the first ⌈n/2⌉ gaps at 0° (at most n − 2), the k-th of the others
  proportional to k; steps of 0.5° with the exact total. `copySetup(from, to)`.
- `src/physics/waveguide.ts`: `waveguideFactor(heightM, sinElevation, frequencyHz, speedMps): number`.
- `expandSceneRadiators` adds the boxes with `sourceId` `<id>` (twin `<id>-mirror`), and `ActiveRadiator` carries the height.
- Test IDs: `btn-add-line-array`, `la-setup`, `la-x|y|z|azimuth|tilt`, `la-splay-<n>`, `la-gain-<n>`, `la-speaker-<n>`, `la-preset`,
  `la-preset-angle`, `btn-la-copy-setup`, `la-figures`.

Settled after the reference tests: the phase of a tone jumps by π where the factor changes its sign; the
integration over a band (`band-integral.ts`) must know this step, else a third octave is 0.65 dB off. Tones, bands, reflections
and microphones are separate paths: the factor belongs in each. Presets are called `'straight'`, `'curved'`, `'J'`; what
rounding leaves over goes to the lowest gaps. `placeLineArrayBoxes` ignores the splay angle of the first box.

## Acceptance criteria

- [x] AC1 (unit, oracle): places and angles of the boxes, flown and stacked, with tilt, splay and azimuth, by hand; twin.
- [x] AC2 (unit, oracle): the factor against a direct sum of 2000 points along the line; a straight array of 8 boxes against one
      line of its height at 250 Hz to 8 kHz, on and off axis (±0.3 dB down to −15 dB), from the distance named above.
- [x] AC3 (unit, oracle): level against distance on axis of a straight array: 3 dB per doubling in the mean from 1/8 to 1/2
      of `H² · f / 2c`, 6 dB far beyond it; a curved array covers its total angle within ±3 dB at 4 and 8 kHz.
- [x] AC4 (unit, oracle): a project without line arrays and boxes without the field: every grid, response and saved file as before.
- [x] AC5 (unit): presets, copy of a setup, groups, sets, mirror, undo, damaged values, alignment.
- [x] AC6 (E2E): add, type angles key by key, preset, drag, tilt handle, copy setup, save, reload, delete, undo.
- [x] AC7 (E2E): the level under the pointer is that of a microphone at 1/3 octave; aim distances agree with the section.
- [x] AC8 (MCP): create, edit one splay angle, sweep an angle, describe, report.
- [x] AC9: map time with 2 × 12 boxes against 24 point sources: within 1.3 times (1.4 in a band since F31, whose bands are right in every direction).

## Out of scope

Weights, pin points, frames, forces. Filters per box other than gain (F19). Auto Splay, overlap regions (F15). Files of
manufacturers (GLL and CLF as far as the import reads them today, without a waveguide height).

## Cycle log

| Step    | Result                                                                                                                                                                                                                                |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Spec    | Written by the coordinator, without an agent.                                                                                                                                                                                         |
| Oracle  | 41 tests, five planted defects caught. Two acoustic claims of the spec were too strong, corrected with numbers.                                                                                                                       |
| Build 1 | Acoustics, model, library, inspector, drawing, report, MCP. AC9 measured at 1.10 to 1.20 for bands and 1.27 to 1.29 broadband, limit 1.3. Fourteen planted defects: five passed at first.                                             |
| Build 2 | Views, groups, placement, section and alignment, AC6 and AC7 in the browser. AC9 measured at 1.16 to 1.21 broadband and 1.11 to 1.14 for bands. Eighteen planted defects: five passed at first.                                       |
| Review  | Acoustics right against 60 random scenes (0.19 dB at most). Four major: `J` became `Curved` while typing; the guide opened a pure tone; "generic model" said nowhere in the application; a height in centimetres accepted. Six minor. |
| Fixes   | All ten. Four planted defects: two passed at first. The speed tests failed among the others: they now run alone, after them.                                                                                                          |
| Cost    | About 6.4 units: reference tests 0.3, build 4.4, review 0.8, fixes 0.3, about 0.6 of the conversation.                                                                                                                                |

## Retrospective

- **Two claims of the spec were wrong and cost nothing**, because the reference tests checked the physics before the code.
- **The note "generic model" was in the data and never on the screen.** A sentence that the spec asks for needs a test where it is read.
- **L13 again:** the guide of this feature sent the user to a pure tone, as in F08. Every advice on a frequency must name the bandwidth.
- **A preset guessed from the angles is not the preset that was chosen.** Keep what the user chose; do not derive it.
- The build was dear: 24 % of the window for part 1, with 80 requests of 230k. A smaller first part (acoustics alone) would have been cheaper.
