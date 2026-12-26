---
id: F31
title: Bands of line arrays right in every direction
status: done
guide: '4.2'
---

# F31 · Bands of line arrays right in every direction

Asked by the user on 26 December, after F29 had found the error.

## Goal

A map of 1/3, 1 or 3 octaves shows the right level also where the boxes of a line array do not aim: beside, above and below.

**Decision served (L13):** is it quiet enough at the neighbour, on stage or under the array? The error stood just there.

## Cause

A band is integrated between a few frequencies, the nodes, with a straight line for the level between two. The nodes follow the response on the
axis. Off the axis, the factor of the waveguide `sin(u) / u` has zeros between them, which no straight line follows: up to 1.4 dB at 4 kHz, 2.8 at 8,
6.1 at 16 kHz.

## Behaviour

`sin(u) / u` is the sound of both ends of the line, `(e^(iu) − e^(−iu)) / 2iu`. Each box is two rays there, and the integral over the band, exact
for any number of rays, has the zeros in it. Up to `u = 2` at the top of the band, one ray with the factor, as before. Single tones, broadband,
microphones and loudspeakers without a waveguide keep their bits.

## Acceptance criteria

- [x] AC1: within 0.15 dB of the mean of 600 to 4000 tones: 1/3, 1 and 3 octaves, 0, 2 and 6° between boxes, 2 to 16 kHz, power and hybrid summation,
      a floor, places beside, above, behind and in front of a box, no step between one ray and two.
- [x] AC2: legacy lock, F01, F02, F14, F15 and 400 random projects per rule, without the exception of 26 December.
- [x] AC3: time of the plan map of 24 boxes, one core: 32 → 35 ms at 1 kHz, 38 → 65 at 8 kHz, 39 → 78 at 16 kHz. Accepted: right before fast.

## Cycle log

| Step   | Result                                                                                               |
| ------ | ---------------------------------------------------------------------------------------------------- |
| Build  | By the coordinator. Largest error against 1500 tones now 0.08 dB. Three planted defects, all caught. |
| Review | With the algorithm review that follows it.                                                           |

## Retrospective

- More nodes would have been the usual repair, slower and never exact. Asking what the zero is in physics gave a repair that needs none.
