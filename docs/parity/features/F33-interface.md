---
id: F33
title: Interface with priorities
status: done
guide: 'none'
---

# F33 · Interface with priorities

## Goal

The user asked for a simple, comfortable and premium interface that shows what matters first when a lot of data is on the screen. Reviewed with the
rules of the design skill Impeccable (Apache 2.0). Principles: [PRODUCT.md](../../../PRODUCT.md), [DESIGN.md](../../../DESIGN.md).

**Decision served:** is the audience covered, and what do I change next?

## What was wrong

| Work step               | Before                                                                                 | Now                                                                             |
| ----------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Open, start, save       | Six equal buttons, three of them for saving                                            | A menu in three groups: file, this browser, report; examples apart              |
| Place loudspeakers      | Seven lists with headings in capitals, the first one empty; panels began with `Delete` | Four lists, all loudspeakers in one; panels begin with the name                 |
| Read the result         | Small figures between settings, hidden on small screens; labels covered each other     | Largest figures of the bar; labels by priority, none on top of another          |
| Compare microphones     | Level at the end of the panel; legend of the graph cut off                             | Level first, in large figures; legend with the levels                           |
| Choose a box            | Badges that wrapped, internal words                                                    | Columns for coverage, band and level; tops and subs apart                       |
| Small and large screens | Half of each map empty; unusable on a phone                                            | Three columns on a wide screen, maps one above the other; one column on a phone |

## Acceptance criteria

- [x] AC1: From 1360 px: objects left, maps in the middle, properties right; the maps one above the other where the height allows it.
- [x] AC2: At 390 px: one column that scrolls down; the parts of the top bar never lie on each other, and the result stands
      in full under it. A swipe over a map scrolls the page, a tap selects, and only the selected object can be dragged.
- [x] AC3: The average and the share within ±3 dB are the largest text of the top bar; a panel begins with the name; a microphone with its level.
- [x] AC4: The list has four parts: Loudspeakers, Processing, Microphones, Venue.
- [x] AC5: Labels of a map: the selected object first, then levels; a level is never left out; a name without room is, except in
      saved pictures and in the report (`src/viewport/map-labels.test.ts`).
- [x] AC6: All former functions, shortcuts and project files unchanged: the browser tests of the other features pass.

## Not included

A light theme, a new look for the printed report, touch gestures.

## Retrospective

- The names of buttons were spread over 14 test files. Tests that look for a test id needed no change; those that read a word or a height did.
- One test found a real loss: the colour button no longer said that a relative scale was on. `Nothing that changes a result is hidden` is now
  a principle in PRODUCT.md.
- The independent review found what the author did not: on a phone, a swipe over a map moved loudspeakers; pressed buttons could hardly be told
  from others; buttons were too small for a finger; names were missing in saved pictures. All corrected, the first with a test.
- Pictures at four window sizes found what no test saw: labels under the colour scale, a bar whose parts lay on each other on a phone.
