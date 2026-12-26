---
id: F30
title: Bands of line arrays without error off the axis
status: done
guide: 'none'
---

# F30 · Bands of line arrays without error off the axis

## Goal

The map, the section and the levels at points of a 1/3 or 1 octave band are right for line arrays off the axis of
the boxes too: under the array, beside it, in the first rows. Nothing to set, nothing new on the screen.

**Decision served (L13):** the splay angles of the lowest boxes and the need for a front fill, both read in the first rows,
where the error was largest: up to 8 dB at 16 kHz.

## EASE Focus 3 reference

None: the guide does not say how a band is averaged. The reference is the mean energy of the band.

## Cause, proven

A ray is computed at a few frequencies (nodes) and taken as a complex exponential between them. The waveguide factor
`sin(u)/u` is none: `u` grows with the frequency, by up to 2 rad and more from one node to the next, and passes zeros. With the
factor carried exactly between the nodes, and nothing else changed, the largest error over 40 combinations of
scene and band went from 8.0 to 0.02 dB.

| 8 boxes `builtin-line-8-100`, 7 m, tilt 0, 2° each, 57 places from 4 to 40 m | 2 kHz | 4 kHz | 8 kHz | 16 kHz |
| ---------------------------------------------------------------------------- | ----- | ----- | ----- | ------ |
| 1/3 octave, largest error before (dB)                                        | 0.50  | 1.92  | 3.13  | 6.41   |
| 1 octave, largest error before (dB)                                          | 0.25  | 0.66  | 2.35  | 5.29   |

## Behaviour

- Every level of a single band with a width, in a scene where at least one loudspeaker that is heard has a
  `waveguideHeightM`: plan, section, `evaluatePointLevels`, level against distance, MCP server. They share one evaluator.
- Pure tones, broadband spectra, microphones and Auto splay do not change.
- **A scene without such a loudspeaker keeps every figure to the last bit**, and its code path.
- The mean level of a band in `hybrid` summation takes the share of phase as it varies between two nodes, not its mean there, in
  scenes with a waveguide: with the mean, a mirrored pair is up to 0.14 dB off around the transition frequency.

## Data model

No field, no file format, nothing for the MCP server to list (L08).

## Contract

- Signatures of `evaluatePointLevels`, `evaluatePlanGrid` and `evaluateSectionGrid` (`src/physics/summation-solver.ts`) stay. With
  `maxBandSamples`, the coarse map has fewer nodes and may be less exact; without, the criteria below hold.
- `src/physics/line-band-integral.ts`: the integral for scenes with a waveguide. `src/physics/band-integral.ts` stays for the others.
- What no longer has a caller goes, `countLinePhaseTurns` first.

**A way that meets accuracy and speed**, tried in a prototype. Rays are scaled by `1/√f` as today, and `Δ` is a sub-band between two nodes.

1. The ray is computed at the nodes _without_ its factor; `sin u` and `cos u` are kept beside it. Where `|u| ≤ 0.5` in the whole band, the
   factor stays in the ray, which is then an ordinary one.
2. **Groups.** Rays that arrive close together are added up first: the rays of one source through one reflector always, others
   when they fit. A group is known at `M + 1` regular frequencies of `Δ`, with value and derivative; a ray gets from one to
   the next by one complex product, its `sin u` and `cos u` by another. Half-spread of a group: phases of its rays, each widened by its change of `u`.
   A change of level widens it too, three times its size in nepers: a steep filter needs more steps than a turn.
   `M = ⌈spread / 2.75 rad + 1.25⌉` of the widest group, or more when fewer groups then cost less.
3. **Energy of a group:** sum over the points (ends count half) plus `(D'(start) − D'(end)) · step² / 12`, `D = |P|²`.
4. **Two groups** a phase `w` apart over `Δ`: far apart (`|w|` ≥ 20 rad and ≥ 2 × the sum of the half-spreads), only the two ends count, by integration by
   parts: `∫ D e^{iwt} = [D/(iw) + D'/w²]`. Near, a cubic between two points against `e^{iwt}`, integrated exactly; the inner points then need two real weights only.
5. Ordinary rays alone in their groups: the closed form of today, by the same code but with a step of 1 rad instead of 3. Different sources: the product times the share `w(f)`, linear in `Δ`.
   Where no line array has more than two boxes and no filter needs point 6, all rays go that way, without groups: `sin(u)/u` is two exponentials, with `1/u` close enough to one.
6. **Steep filters:** 48 dB per octave in the band leaves up to 0.17 dB through the tolerance of `placeBandNodes` (2 %). Finer nodes
   (0.8 %) cure it, but cost up to 1.9 times the time in low bands. Instead, how far each loudspeaker lies off its log-linear model half-way between two
   nodes is measured once, and added at the points as a parabola: at most 0.08 dB in 401 random projects. A constant factor is not enough:
   interference gives more weight to the middle or to the ends. Off by more than half, the model says nothing (a node in the zero of a `notch`): no parabola then.

## Reference method

Independent (oracle): mean over the band of `|Σ rays|²` with weight `1/f`, midpoint rule at 1500 frequencies or more (3000 for 1 octave with a reflection or a twin), each ray
in closed form: `g · 10^(drive/20) / r · 10^(−α r/20) · sin(u)/u · e^(−j2πfr/c)`, places and angles of the boxes from geometry by hand or from `placeLineArrayBoxes` (proven in F14).
Second reference, for the built-in boxes with their balloon: the same mean of pure tones of `evaluatePointLevels`, a separate path proven in F14.
The error of 1500 against 6000 frequencies must be measured and stay under 0.01 dB.

## Acceptance criteria

"Error" is the largest difference to the reference over all places down to 30 dB under the loudest one.

- [x] AC1 (unit, oracle): the table above, 1/3 and 1 octave, 1, 2, 4, 8 and 16 kHz, straight, 2° each and uneven angles: error ≤ 0.1 dB. Not every pair of band and shape has a test, see "Trim" in the log.
- [x] AC2 (unit, oracle): the same with ground reflection, with a mirrored twin, with both; 1, 8 and 24 boxes; both built-in boxes; places beside the axis, near the plane of symmetry too, where the twins almost cancel: ≤ 0.1 dB.
- [x] AC3 (unit, oracle): with ordinary loudspeakers beside the array, in `power` and `hybrid` summation, with an electronic delay, an equaliser of Q 30, and off-axis phase data: ≤ 0.1 dB.
- [x] AC4 (unit, oracle): `evaluatePlanGrid` and `evaluateSectionGrid` give the levels of `evaluatePointLevels` at the same places, to the last bit.
- [x] AC5 (unit, oracle): scenes without a waveguide, bands of 1/3, 1 and 3 octaves, `coherent`, `power` and `hybrid`, coarse and fine: figures equal to the last bit to a fixture written by commit `b4e6d3c`.
- [x] AC6 (unit): `WSS_RANDOM_SEED=-948871871` passes, its simplest case is a test of its own, and random projects with line arrays stay within 0.1 dB of the dense sum.
- [x] AC7 (speed): maps without line arrays not slower than `b4e6d3c`; with line arrays at most 1.5 times slower, fine and coarse, 1/3 and 1 octave, 1 to 16 kHz: one array, a pair of 8, 12 and 24 boxes, with subwoofers and other loudspeakers. A speed test in the repository keeps it, as a ratio to ordinary loudspeakers. Two scenes outside this list are slower, see "Known limits".
- [x] AC8 (document): every figure of the user guide that changes is computed again.

**Set-up for the figures of the guide:** Live Club preset without its sources, one zone from `X = 3` to `28 m`, 14 m wide, ears at 1.65 m, venue
`X` −5 to 30, `Y` −10 to 10, a pair from `+ Line` with eight boxes at `Y = ±3`, `Z = 6 m`; `J` 18° at −9.5°, all 0° at −9.5°, `Auto splay` at −7° with 0.5 · 1 · 1 · 1 · 2 · 6.5 · 10°.
F14 and F15 did not write theirs down: with this one, the code of `b4e6d3c` is within 2 points of the published table (`Bounce` off within 1).

## Known limits

The aim was 1.5 times for every scene with a line array. Two kinds miss it, by up to 20 ms per fine map:

- arrays of one or two boxes next to other loudspeakers, with a filter of 48 dB per octave inside the band: about 2 times;
- four pairs of single boxes, 1 octave: 1.5 to 1.7 times.

## Out of scope

Bands without a waveguide (their errors, at most 0.13 dB, are those of F01, and the figures must not change). Broadband maps (F29). The far-field formula of the
waveguide close to the array (F14).

## Cycle log

| Step   | Result                                                                                                                                                                                                                                                                                                                                                        |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Spec   | Written by the coordinator, with a prototype: at most 0.056 dB off in 296 random scenes, down to 30 dB under the loudest place, and 0.9 to 1.45 times the time.                                                                                                                                                                                               |
| Oracle | 163 tests in 18 s and 6 speed ratios (1.08 to 1.17 against ordinary loudspeakers). 84 accuracy tests fail before the build, by up to 8.3 dB. The random law found the steep filters, before the build.                                                                                                                                                        |
| Build  | A first agent was cut by the usage limit half-way; the coordinator read its work and finished it. Its rewrite of the prototype was up to 3 times slower at random: V8 stops to inline small functions in a long one. 13 planted defects: three unseen at first, each has a test now. Guide: no percentage changes when rounded, one sentence goes.            |
| Review | Independent, with rigs of its own. Blocker: a `notch` on a round frequency put a node into its zero, up to 46 dB too loud. Major: some scenes 1.6 to 2.1 times slower. Fixed: no parabola from such a node; short arrays without groups; closed form for a share that varies. Second look: right, except for the speed of the two cases under "Known limits". |
| Fixes  | A search in 81,000 random projects with 60 places each found places up to 0.19 dB off. With finer constants, 25 places over 0.05 dB in 124,000 such projects, the worst 0.102 dB. 22,563 comparisons without a waveguide: no bit differs.                                                                                                                     |
| Trim   | At the word of the user: 24 defects planted, one at a time. 62 of the 163 oracle tests found nothing that others miss, and went. Three defects of up to 0.29 dB were seen by no test, not even the random law: each has a case now. The other three that no test sees leave the largest error under 0.1 dB.                                                   |
| Cost   | Not measured: one session across two windows of the allowance, certainly above the target of 4 units. Most of it went into speed.                                                                                                                                                                                                                             |

## Retrospective

- The random projects drew every filter but the `notch`, the only one with a true zero, and drew frequencies that never fall on a node. The reviewer found it.
  New rule L19.
- The criterion "≤ 0.1 dB" held in 401 and in 1,800 random projects, and broke in 81,000 with 60 places each: a few places in a million, up to 0.19 dB. A
  quick rig against the same code with very fine steps, itself checked against the dense sum, made such numbers possible. The closed form taken over from
  the old integral brought its own 0.06 dB along: an error that is fine alone is not beside a ray that almost cancels it.
- F14 and F15 published figures without their set-up, which had to be guessed. New rule L20.
- Three constants had no test that failed without them. Each has one now, found by a search for the place where the old value was worst.
