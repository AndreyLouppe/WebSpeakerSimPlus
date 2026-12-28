---
id: F32
title: Real GLL files come in right
status: done
guide: '3.2'
---

# F32 · Real GLL files come in right

Asked by the user on 26 December: find real GLL files, test the import with them. The user supplied eight files of one maker.

## Goal

A loudspeaker out of a GLL file has the pattern, size and level that its maker measured, also as a box of a line array.

**Decision served (L13):** which boxes, how many, at which angles? With the import as it was, a line array out of a file could not be built, and a horn lay on its side.

## What was wrong

| Fault                                                           | Effect                                                 |
| --------------------------------------------------------------- | ------------------------------------------------------ |
| Meridian 0 of the file taken for the top; it is the left        | Horizontal and vertical swapped for every real horn    |
| Front of the box taken for +X; it is −Y                         | Width and depth swapped, sources displaced             |
| Input configurations read with the wrong layout                 | No crossover: +6 dB, up to 14 dB off in a two-way box  |
| Arguments of the parametric filters in the wrong order          | Peaks and shelves without effect                       |
| Aim of the sources in the box not used                          | Rear subwoofers playing forward                        |
| Maximum level invented (sensitivity + 33 dB)                    | Up to 8 dB too loud                                    |
| Delay of the processor dropped                                  | Subwoofers up to 30 ms out of step with the tops       |
| Rigging frames taken for loudspeakers, missing patterns made up | Without a word on the screen                           |
| One pattern for a box of three sources, as a point              | Boxes refused by line arrays; up to 8 dB off at 16 kHz |

## Acceptance criteria

- [x] AC1: the −6 dB angles of the real horns are those in their names (70, 90, 110°), the wide side of a lopsided horn is on its side.
- [x] AC2: width, height and depth are those of the data sheet.
- [x] AC3: the continuous level plus 12 dB is the peak level of the data sheet within 2 dB for the full-range boxes.
- [x] AC4: a line array of 8 real boxes against the direct sum of all sources from the file, 5 to 40 m ahead: within 0.8 dB up to 8 kHz, 2.7 dB at 16 kHz.
- [x] AC5: what the import made up is said on the screen, stored with the loudspeaker, and in the MCP server.
- [x] AC6: loudspeakers without `elements` keep their bits; files written before open as before.

- [x] AC7 (28 December): levels at seven points around three boxes, against pictures of EASE Focus 3 made by the user.

## Against EASE Focus 3

Files of two other makers, octave bands of pink noise, direct sound only, 63 Hz to 8 kHz. The table gives how far our level less that of EASE Focus moves from point to point and band to band.

| Case                         | In front and to the sides                                  | Behind        | 16 kHz                 |
| ---------------------------- | ---------------------------------------------------------- | ------------- | ---------------------- |
| Two-way box, first maker     | within 0.7 dB of its mean                                  | 2 dB at 8 kHz | 2 to 3 dB too high     |
| Two-way box, second box      | within 0.8 dB                                              | within 1.5 dB | within 1.5 dB          |
| Straight array of 8, tilt 4° | within 0.3 dB up to 4 kHz, 0.6 dB at 8 kHz, nulls included | within 0.7 dB | 1.3 to 2.7 dB too high |

Second round, with a third maker, both programs in hybrid summation at 250 Hz. Our level less theirs, where one constant everywhere is a match:

| Case                         | 63 Hz to 8 kHz, seven points                      | 31.5 Hz | 16 kHz  |
| ---------------------------- | ------------------------------------------------- | ------- | ------- |
| Two tops, 6 m apart          | 9.7 to 10.1 dB, also where they cancel            | +0.8 dB | +1.7 dB |
| Top over a subwoofer, 7 m up | 9.5 to 10.0 dB without 125 Hz                     | +0.6 dB | +1.7 dB |
| Subwoofer alone              | 9.4 to 9.6 dB at 63 Hz, −3.8 to −4.0 dB at 125 Hz | +0.7 dB | none    |

Third round, with a fourth maker:

| Case                                                 | 63 Hz to 8 kHz, seven points                             |
| ---------------------------------------------------- | -------------------------------------------------------- |
| Two tops, one 5 ms later and inverted                | 9.6 to 10.1 dB                                           |
| Two tops of two makers, one with a delay in its file | 9.6 to 10.1 dB, once repaired                            |
| Box of a line array with a filter in its file        | 9.8 to 10.2 dB, once repaired (behind it down to 9.3 dB) |

It showed three faults, now repaired:

- The flight to the microphone was taken out of every delay. A file says with a switch of its own whether that has to be done: three active boxes stood 2.9 ms early.
- A response measured at 4 m was taken for one at 1 m: 12 dB too quiet. The limit now counts the distance.
- The voltage limit holds behind the filter of a source: a high-pass at 110 Hz lets the input rise by 1.3 dB. A gain in the filter thus leaves the maximum as it is.

Fourth round (28 December), for what the 162 files below had brought in. Our level less theirs:

| Case                                                                         | 63 Hz to 8 kHz                                                                        | 16 kHz  |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ------- |
| Box whose processor is a measured spectrum ("FIR")                           | 9.3 to 10.5 dB, seven points                                                          | +2.7 dB |
| Two tops, one with a delay that still holds the flight to the microphone     | 9.5 to 10.0 dB, seven points                                                          | +1.7 dB |
| Array of two boxes at 18°, each with four sources measured in different ways | 9.0 to 10.3 dB but one value of 8.0, six points; 9.2 to 10.7 dB behind, once repaired | +1.5 dB |

The input voltages that EASE Focus shows are met within 0.1 dB, also behind several filters. The array showed three faults, now repaired:

- **The sound of every box in a line array started at its front.** The horns of this box have their common center 1.2 m behind it, so that its neighbor sounds from the same point: levels were up to 9 dB too low from 1 kHz up. The boxes of the first maker have it 0 to 47 mm behind; their arrays change by at most 0.4 dB up to 8 kHz. Not so two entries that stand for a box with a downfill below it: eight of them in a row, which nobody hangs, change by up to 0.6 and 6.6 dB. Those were not compared with EASE Focus.
- **The angle between two boxes was cut to 15° without a word.** This box needs 18°; one of the 162 files names 40°. Now up to 45°. `Auto splay` still stays within 15° when the file names no angle.
- **The middle of several drivers was their plain mean.** Far from the driver that plays the highs, the phase turns by up to 98° between two angles of the pattern (5° apart), and what lies between them is lost. Drivers now count by their power times the square of the frequency. It moves 13 of 320 boxes, by 5 cm in the median: that step falls from 98° to 0°, 82° to 10°, 80° to 28° and 54° to 14° in the 8 kHz octave, and grows from 47° to 53° and from 66° to 75° in one series. The price: lows from another driver are up to 1 dB off within 10 m when it stands a meter from the highs.

Notes on all rounds:

- 125 Hz of that subwoofer: its file ends with a step from 94 to −100 dB. EASE Focus draws a spline through the third octaves, which overshoots before the step: a natural cubic spline gives +7.4 dB against 63 Hz, and so does its picture; the points of the file say −6 dB. Ours joins the points by straight lines and stays as it is.
- 31.5 Hz and 16 kHz: a constant in this round, so most likely the ends of the noise in each program. Not proven.
- EASE Focus places a box by the origin of the drawing in its file (for that subwoofer the lower front edge), not by the point that the file calls its reference; we by its center.
- About 9.7 dB between the two programs is a matter of meaning: they spread pink noise over the bands, we give each band the whole level.
- The rest was a fault, now repaired: a file holds three maximum voltages, the second for pink noise, and we read the first (3 dB too loud, 6 and 27 dB for two active boxes). A file can also say that its level is not compensated for the voltage of the measurement; EASE Focus then counts from 2.83 V (9 dB in one file). Read from the voltage that EASE Focus shows and from its levels.
- The array of EASE Focus hangs from its frame: with its angle at 0° the boxes looked up by 4°. The tilt of ours was fitted to the levels (4.25°) and agrees with its drawing.
- Not known: what the first and third voltage stand for, what the up to 3 dB at 16 kHz of the first round are beside this constant.

## 162 files of the database of EASE Focus

One or two files for each of 141 names, at random among those under 1.5 MB (28 December 2026, seed 7; not in the repository): 292 boxes, no error. They showed what nine comparisons with four makers had not, now repaired:

- 32 files hold their crossover or processor as a measured spectrum ("FIR"), which was ignored. Subwoofers played up to 2 kHz, and two came out 34 and 36 dB too quiet.
- A note of the maker can stand before the maximum voltages. It was read as voltages, and the level was then guessed. So it was where the maximum lies below the stored response. Together 22 files, now one, whose entry makes no sense.
- Sources of one box measured with different voltage, gain or distance were added up without regard to it (11 files, up to about 3 dB in the maximum).
- Low-pass and high-pass of the first, second and fifth order were taken for their neighbors. Peaks and shelves measured their width in another way than the format does.
- The sensitivity was that of the measurement, not at 2.83 V and 1 m.

The maximum or the delay changed in 59 of the files. The files of the first maker and the comparisons above did not change.

## Limits

- The acceptance above AC7 rests on files of one maker. The left side is proven by names of boxes (L and R), not by a second program.
- Not compared with EASE Focus: peaks and shelves. They follow the description of the format in gll-tools.
- A box with different sources at different places is one pattern around one point. In a subwoofer array, the sound still starts at the center of the box, whatever the file says.
- A filter given as an impulse response is ignored; none of the 162 files below holds one. Only the first setting of a filter is used. One source with several voices is one pattern (an ordinary two-way box).
- Checked against the angles, sizes and levels that the maker prints, and against the sum of the file's own data. AC7 is the only check against EASE Focus itself.
- A 48-box pair of arrays takes 2.5 times as long as with one source per box.

## Cycle log

| Step   | Result                                                                                                                                                                                                                                                                            |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Oracle | The files themselves: rated angles, names with L and R, case, data sheets, and the direct sum of all their sources.                                                                                                                                                               |
| Build  | By the coordinator. A test of the old code had the same wrong layout and the same wrong meridian as the code: it had proven nothing.                                                                                                                                              |
| Review | No blocker, twelve points. The largest: the drivers sat in the middle of the box, so a cardioid pair had 9 dB front to back at 50 Hz instead of 18; a lost level counted three times; project files doubled; mirrored pairs keep the side of a lopsided horn, now said. Repaired. |
| Left   | A box that names rigging angles and has no waveguide counts as a line array box. The same box can have another level in the file of another system, as its maker wrote it.                                                                                                        |

## Retrospective

- A test file that we write ourselves holds our own mistakes. Only a file from outside, with facts printed elsewhere, can prove a reader (L19).
