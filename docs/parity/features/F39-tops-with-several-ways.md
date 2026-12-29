---
id: F39
title: Tops with several ways
status: done
guide: 'none'
---

# F39 · Tops with several ways

## Goal

Somebody who builds a top out of drivers and horns gets it into the app from what the data sheets of its
parts say, without a measurement. Second half of what the user asked for on 29 December with "step 2".
The method and its limits come from the proof of concept, `docs/parity/poc-recipes.md`.

## Behaviour

- **"Build from a plan" first asks what it is:** a subwoofer or bass bin (F35), or a top with several ways.
- **Each way** (two to four, lowest first) gets its sound from one of three sources:
  the level and range of its data sheet, a curve as a file, or a driver and its box, calculated as in F35.
- **Crossover:** frequency and slope between two neighbours are asked once, not twice.
- **Delay, polarity and gain of each way** are asked. Empty means "I don't know" for that way alone: the app lines it up with
  its neighbour and levels it, and says so by name. This is right for 10 of 12 makers' boxes; the others are up to 6 dB off
  around the crossover.
- **Angles** belong to one horn or to the whole box, and the form asks which. Those of the whole box
  contain its crossovers already and are not given to a horn.
- **Loudest level:** each way has its power and impedance; the one that gives up first sets the level, and the
  result names it. A peak level is never taken for a continuous one.
- **Result while typing:** curve, pattern, level, which way sets it, and what was assumed.
- Recipe pasted or dropped, "Change" in the catalog, project, file and MCP server: as in F35.

## Data model

`wss-recipe-v1` with `ways` in place of `driver` and `box`:

- Box: `name`, `maker?`, `links?`, `sizeCm` (needed), `anglesDeg?` (whole box, across and up), `ways`, `assumed?`.
- Way: `name`, `model?`, `link?`, `powerW?`, `ohm?`, `heightCm?`, `leftCm?`, `depthCm?` (driver behind the front),
  one of `level` (`db`, `fromHz`, `toHz`), `curve` (`[Hz, dB][]`, at most 500) or `driver` with `box`,
  `measuredIn?` (`wall` or `free`), `anglesDeg?`, `anglesByHz?`, `mouthCm?`, `highpass?` and `lowpass?`
  (`hz`, `type`), `eq?`, `gainDb?`, `delayMs?`, `isInverted?`.

Old recipes stay as they are. `SpeakerDefinition.recipe` holds either kind.

## Contract

`src/library/recipe/top-recipe.ts` (reader), `top-speaker.ts` (`calculateTop`), and `calculateRecipe()`, which takes
both kinds, so that form, import, catalog and MCP server need not know which one they have.

## Reference method

- Sum of the ways in closed form: two equal ways a known distance apart have their first zero where
  half a wavelength fits; two ways of a Linkwitz-Riley crossover in step give a flat sum.
- Phase of a level curve: that of filters whose level and phase are both known.
- Level of a way by hand: sensitivity, power, and the share of pink noise that its band lets through.
- The two tops and 12 makers' boxes of the proof of concept, compared outside of the repository.

## Acceptance criteria

- [x] AC1: two ways with an LR24 crossover, lined up, sum flat within 0.5 dB; the zeros of two ways apart
      lie where the formula says, within 2 %. (unit)
- [x] AC2: the phase out of a level curve agrees with that of known filters within 5° in their range. (unit)
- [x] AC3: with stated delays and polarities nothing is lined up; with missing ones the result says which
      ways were lined up, and with which delay. (unit)
- [x] AC4: the loudest level is that at which the first way reaches its power or its travel, and names it. (unit)
- [x] AC5: angles of the whole box give the pattern of the box; angles of a horn give that of the horn above its
      crossover. (unit)
- [x] AC6: the level in the app equals the calculation within 0.3 dB. (unit)
- [x] AC7: any damaged recipe gives a sentence for the reader, never a crash. (property)
- [x] AC8: type a top with two ways → result → add → place → reload → change. Keyboard only, and on a
      phone. (browser)
- [x] AC9: recipes and loudspeakers of F35 open unchanged; tops survive project and file; the MCP server
      adds one from a file. (unit)

## Out of scope

Horns calculated in three dimensions. Curves at several angles (the next useful step). Passive filters out of
their parts: their slopes are typed. Line arrays.

## Cycle log

| Step   | Result                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build  | By the coordinator, from the proof of concept. Two real tops come out as there: 0.02 dB on the axis, 0.5 dB beside it.                                                                                                                                                                                                                                                                                                |
| Review | One fresh agent, 9 findings, all mended: a horn many cycles deep was not lined up although the app said so (up to 24 dB at the crossover), power beside a driver lost by the form, a half-typed bass box lost when a top was added, `12,500` Hz read as 12.5, an opening of 3 mm accepted, where a way was measured, a high cut and angles of horns lost without a word, keyboard focus lost after a way was removed. |

**Cost:** one session and one review. **Not checked:** a top that somebody built and measured; the 12 makers' boxes with the final
code (only with the proof of concept, whose results it repeats for two tops).

## Retrospective

- Four of the nine findings were figures that a form dropped without a word. One random test, recipe → form → recipe, finds them all: L21.
- The lining up searched two cycles to each side, while the form lets a horn be 4 m deep. A search needs a test at the limits of its input.
