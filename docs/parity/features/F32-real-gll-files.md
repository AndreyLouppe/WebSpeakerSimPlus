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

## Limits

- Files of one maker only. The left side is proven by names of boxes (L and R), not by a second program.
- FIR and Bessel filters are still replaced by simple ones. One source with several voices is one pattern (an ordinary two-way box).
- Checked against the angles, sizes and levels that the maker prints, and against the sum of the file's own data; not against EASE Focus itself.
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
