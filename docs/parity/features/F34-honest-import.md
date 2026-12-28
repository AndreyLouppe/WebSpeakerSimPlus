---
id: F34
title: Own loudspeakers, honestly imported
status: done
guide: 'none'
---

# F34 · Own loudspeakers, honestly imported

## Goal

Someone with a curve of their own box, simulated or measured, gets it into the app without knowing its
rules, and sees what of it can be trusted. Asked for by the user on 28 December: the readers are
beginners to intermediate.

## Before

A dropped curve became a loudspeaker at once: 131 dB, a box of 36 × 60 × 35 cm, `10–20000 Hz`, all made
up without a word. The full export of Hornresp was read in the wrong column. A subwoofer simulated on the
floor was 6 dB too loud, because the app adds the floor by itself. The data sheet tab made up the size.

## Behaviour

- **Import a file.** `.gll`, `.clf` and `.json` files go into the library at once, as before. A curve
  (`.frd`, `.csv`, `.txt`) opens a form, one file after the other: name, kind, origin of the curve, where
  the box stood, range, size, coverage of a top, loudest level. The app fills in what the file tells.
  **Empty means "I don't know"**: a typical value is taken, and labelled.
- **Loudest level** comes from the data sheet (continuous, or peak, counted 6 dB lower), from the power
  of the drivers and the curve, or is unknown.
- **The floor.** Figures of a box on the floor are 6 dB above those in free air. The app takes them off:
  for a subwoofer from curve and level; for a top measured on the ground from the curve; for a top
  simulated in a wall only low down, where its front is narrow against the wave.
- **Hornresp.** Both exports with a level (`SPL + Phase`, `All chart data`) are read by the names of their
  columns. A design record, or an export without a level, is refused with the menu to use instead.
- **Decimal commas** are read.
- **Labels.** Response, coverage and loudest level each say `Measured`, `Simulated`, `Data sheet`,
  `Estimated`, `Maker's file` or `Not said`. The catalog names what is estimated beside the loudspeaker, `About`
  opens all of it with what it means for the reader. The properties of a placed loudspeaker and the report
  name an estimated level. Labels travel with the file.

## Data model

`SpeakerDefinition.dataSources?: { response?, coverage?, maxLevel? }`. Absent: worked out from the origin
(`resolveDataSources`), so old loudspeakers get labels and keep every figure.

## Reference method

- Real exports of Hornresp 55 from a public project (MIT): the same sealed box on the floor and in free
  air differs by 6.03 dB at 20 to 63 Hz. Short extracts are the test files.
- Level from the power: `20 log10(V / 2.83)` with `V = sqrt(W × ohm)`.
- Energy mean over the range equals the loudest level: closed form.

## Acceptance criteria

- [x] AC1: both exports of Hornresp give the level in the file within 0.01 dB, with its phase. (unit)
- [x] AC2: floor and free air exports of the same box, each declared as it is, give the same loudspeaker
      within 0.2 dB up to 200 Hz. (unit)
- [x] AC3: decimal commas, `;`, tabs, `, ` and headers of REW give the same curve. (unit)
- [x] AC4: every value left empty is labelled estimated or named in a note; no typed value is. (unit)
- [x] AC5: a stored loudspeaker without labels opens with the same figures and gets sensible labels. (unit)
- [x] AC6: beside a curve that ends, the level falls instead of going on. (unit)
- [x] AC7: from the drop of a Hornresp file to a placed loudspeaker without touching the form, then a
      reload; and with every field filled. (browser)
- [x] AC8: the MCP server takes the same answers and reports the labels. (unit)

## Out of scope

Author, links and who vouches for a loudspeaker: with the shared library (F38), where someone else reads
them. Calculating boxes from plans (F35). Curves at several angles. Limits from the travel of the cone.

## Cycle log

| Step   | Result                                                                                                                                                                                                                                                                             |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Oracle | Real exports of Hornresp from a public project, and the same box on the floor and in free air.                                                                                                                                                                                     |
| Build  | By the coordinator, with the tests out of the criteria. Seen on pictures and changed: guesses with tenths of a decibel, angles of the data sheet tab filled in and then labelled `Data sheet`, a new loudspeaker out of sight at the end of the list, a form too wide for a phone. |
| Review | None by a fresh agent: the weekly allowance was nearly used up.                                                                                                                                                                                                                    |

**Cost:** one session, no sub-agents.

## Retrospective

- A field that is filled in beforehand turns a guess into a statement of the user. Leave it empty and say what empty means.
