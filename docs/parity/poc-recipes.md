# Loudspeakers from recipes: what the proof of concept found

Throwaway branches `poc/recipe` (subwoofers) and `poc/tops` (this one), 28 December 2026. Nothing
here is merged. This page keeps what features F35 (recipe and calculation) and F36 (skill) have to
know. A recipe is a short JSON file with the figures of a plan and of data sheets; the app does the
calculation.

## Tops: a box with several ways

`src/library/recipe/top-recipe.ts`. Each way brings its level curve, or a driver and box to
calculate it from, its coverage, its place in the front, and its part of the crossover.

| Check, fixed before the calculation                                   | Result                                                       |
| --------------------------------------------------------------------- | ------------------------------------------------------------ |
| 12 makers' boxes with separate drivers, coverage, typical ≤ 1.5 dB    | 0.2 to 1.1 dB up to 4 kHz, **1.9 dB at 8 kHz: missed**       |
| The same, 9 of 10 boxes ≤ 3 dB                                        | met, 2.4 dB at most                                          |
| The same, on the axis, average ≤ 1.5 dB                               | met, 0.5 dB                                                  |
| The same, half an octave around a crossover ≤ 3 dB                    | 10 of 12 boxes; the others 4.5 and 5.9 dB                    |
| Folded bass horn against its published curve, 70 to 500 Hz            | met, 0.15 dB on average, 1.0 dB at worst                     |
| Two tops from their public data sheets only, coverage, typical ≤ 2 dB | met, 1.0 and 1.4 dB; single octaves 2.4 (4 kHz), 3.2 (2 kHz) |
| The same two on the axis, average ≤ 2 dB                              | met, 1.1 and 1.0 dB                                          |
| Level in the app against the calculation ≤ 0.3 dB                     | met, below 0.01 dB at 184 frequencies                        |

Coverage errors are averages inside the nominal angles, per octave, against the maker's GLL file.

## What it means for the format

- **Delays and polarities between the ways have to be asked for.** They decide the octave around a
  crossover: a missing 0.5 ms cost 5 dB in the example, a high way that is not lined up 9 dB.
  A crossover frequency that is a little off costs about 1 dB. Without delays, the app lines the
  ways up, which is right for 10 of 12 boxes.
- **Say whether an angle belongs to the box or to one horn.** Polar plots of a whole box contain its
  crossover already. Given to the horn alone they count it twice: 3.2 dB instead of 2.0 dB at 2 kHz
  (the second figure was found afterwards, not blind).
- **Nominal angles alone say most of the coverage inside them.** For the two tops from data sheets
  they were as good as the recipe there. The recipe wins beside and behind the box from 500 Hz to
  1 kHz (0.6 to 1.8 dB instead of 2.0 to 4.7 dB), around crossovers, and with the level curve.
- **Data sheets and GLL files of one maker differ** from 2 kHz up, by 25 to 40 degrees in single
  third octaves. A recipe cannot be better than its sheet, so its label is "data sheet".
- **The maximum level is the weakest figure.** It was 3 dB low for one box, and for a powered box
  whose sheet names only a peak level the file plays 12 dB below that peak. Ask which kind of level
  a sheet means, and never take a peak for a continuous level.
- A curve measured in a wall loses 6 dB low down in a free box; the recipe has to say where a curve
  was measured.
- A vent moves the air at its inner end too (0.61 of its radius), and horn and vent sum with their
  phases. Without both, the folded bass horn was up to 4 dB off at 78 Hz.
- Sheets left out: the places of the drivers behind a grille, crossover slopes, delays, the coverage
  of horns by frequency.

## Not done

- No top was compared with a measurement: only with makers' files and with a published simulation.
- Horns are not calculated in three dimensions. Curves at several angles, from a measurement or
  from a horn simulator, would replace the estimated coverage. This is the next useful step for tops.
- No screens: a recipe becomes a speaker file, which today's import opens.
