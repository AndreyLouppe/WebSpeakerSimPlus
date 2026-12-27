# Design

The values are in `src/ui/theme.ts`; this file says why. The basic controls come from `stagebus/ui`.

## Priority

| Level | What                                | How it is shown                                                                   |
| ----- | ----------------------------------- | --------------------------------------------------------------------------------- |
| 1     | Result: maps, average, ±3 dB, stage | Most of the window; largest figures of the top bar (16 px); the only full colours |
| 2     | Selected object                     | Bronze row in the list, white ring and first label on the map, its name as title  |
| 3     | Other objects                       | Plain rows, a dot in the colour they have on the map and in the graph             |
| 4     | Settings                            | Quiet buttons without a border, words of 12 px                                    |

**Labels on a map** follow the same order (`src/viewport/map-labels.ts`): selected object, levels at the microphones, loudspeakers, areas,
mirrored twins. The first gets its place first. A level is shortened to its figure; a name without room is left out, and comes back when you
zoom in or select the object.

## Rules

- **Colour:** neutral graphite around the maps. Bronze (`--sbus-accent`) for the selection and for the one main action of a panel, nothing else.
  Green for a good result. `On` is the normal state and stays grey; `Off` and `Muted` stand out.
- **Type:** the system font, 11 to 16 px, with figures of equal width. No capitals for headings, no typewriter font for ordinary figures.
- **Corners** 5, 6 and 10 px. No frame inside a frame: parts are set apart by space, then by a line.
- **Panel of an object:** name and kind, then its result when it has one, then what is changed most; `Arrange` last. `Delete` is quiet.
- **Window:** from 1360 px three columns (objects, maps, properties); below, the two lists share the right side; up to 720 px everything is
  one column that scrolls. The two maps stand one above the other when there is the height, because a venue is longer than it is high.
- **Words:** say what a button does (`Save a copy…`), and mark with `…` what asks something first.
