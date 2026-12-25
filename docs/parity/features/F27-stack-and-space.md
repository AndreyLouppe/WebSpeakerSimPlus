---
id: F27
title: Stack, space and mirror boxes
status: specified
guide: '§2.17'
---

# F27 · Stack, space and mirror boxes

## Goal

Put a box on top of another one, below, beside, or on the ground, from the real size of the boxes. Space
objects evenly, copy them to the other side of the stage. Follows F06, whose selection, store functions and
Arrange section it uses.

## EASE Focus 3 reference

A loudspeaker dragged with Ctrl near another one lands on top of it, with its place and horizontal angle;
with nothing underneath, it lands on the ground (§2.17). The guide shows no way to put a box below or
beside another one, or to space objects evenly.

## Behaviour

New in the Arrange section: Spread evenly, Copy to other side; `Next to`, the list of the other sources and
arrays, then On top, Below, Left, Right, On ground.

- **Spread evenly**, from three sources, arrays or microphones: along X or Y, whichever they extend over
  most, the first and the last one stay. The others go on the straight line between them, at equal
  distances, in their present order. Heights and directions stay.
- **Copy to other side**: a mirror image about Y = 0, named like a twin (`Main L` gives `Main R`). The
  twin of a left/right pair becomes a source of its own, with no change in the sound. What stands within
  1 mm of the centre line is left out.
- **On top, Below**: centred on the target; a single box goes to the nearest pile of an array. **Left,
  Right**, seen from behind the target: box against box, centres in line, undersides level. **On
  ground**: lowest underside at Z = 0. One object alone takes the direction of the target, as in EASE
  Focus 3; several keep theirs and move as one block. Below is refused without enough room. The list
  starts with the nearest object, the highest of those at the same place: Duplicate then On top,
  repeated, builds a pile. Centres are in line, not grilles: the sound source is at the centre (F05).

## Data model

No new field.

## Contract

Additions to `src/model/group-edit.ts`:

```ts
/** `planeY`: by default through the centre. */
export function flipObjects(scene: ProjectScene, refs: Refs, planeY?: number): ProjectScene;
export function spreadObjects(scene: ProjectScene, refs: Refs): ProjectScene;
export function copyToOtherSide(scene: ProjectScene, refs: Refs): CopyResult;
/** Null when refused. `target` does not count for 'ground'. */
export function placeObjects(
  scene: ProjectScene,
  refs: Refs,
  placement: 'on-top' | 'below' | 'left' | 'right' | 'ground',
  target: SceneObjectRef | null,
  speakers: ReadonlyMap<string, SpeakerDefinition>,
): ProjectScene | null;
export function nearestTarget(scene: ProjectScene, refs: Refs): SceneObjectRef | null;
```

- `formatMirroredSourceLabel` learns `Main L (2)` ↔ `Main R (2)`.
- `placeObjects` counts the boxes of sources, without twins, and of arrays (`expandSubwooferArray`), with
  `SUB_ARRAY_FALLBACK_BOX` for an unknown loudspeaker. Zones and microphones follow. Null without a box to
  place, without a target that has a box and is not selected, and when Below would end more than 1 mm
  under Z = 0. A pile is the boxes of an array within 1 mm of the same place in plan.

Test IDs: `btn-spread`, `btn-other-side`, `place-target` (option values `point-source:<id>`,
`sub-array:<id>`), `place-on-top`, `place-below`, `place-left`, `place-right`, `place-ground`.

## Reference method

Extent of a box: its eight corners, turned as in `buildOrientationMatrix`. Alignment and contact are measured
along the direction of the target and across it. A, B, M, Z as in F06.

| Operation            | A          | B          | M         | Z                    |
| -------------------- | ---------- | ---------- | --------- | -------------------- |
| Start                | 1, 3, 0.5  | 1, 5, 0.5  | 4, 4, 1.6 | x 4–18, y 1, floor 0 |
| Spread evenly        | 1, 3       | 2.5, 3.5   | 4, 4      | unchanged            |
| Other side, new ones | 1, −3; 15° | 1, −5; 15° | 4, −4     | y −1                 |

Target: an 18-inch sub (0.56 m wide, 0.69 high, 0.70 deep) at (0.4, 2, 0.345), facing −5°. The box
placed is the built-in 12-inch top (0.37, 0.62, 0.36) or 15-inch sub (0.46, 0.56, 0.58).

| Box placed           | On top         | Left                   | On ground |
| -------------------- | -------------- | ---------------------- | --------- |
| Top, level           | 0.4, 2, 1      | 0.4405, 2.4632, 0.31   | z 0.31    |
| Top, tilted −10°     | 0.4, 2, 1.0265 | 0.4405, 2.4632, 0.3365 | z 0.3365  |
| Sub                  | 0.4, 2, 0.97   | 0.4444, 2.5081, 0.28   | z 0.28    |
| Sub on its side, 90° | 0.4, 2, 0.92   | 0.4488, 2.5579, 0.23   | z 0.23    |

- Two of these subs at (3, ±0.23, 0.28), facing 0°, on top: (0.4, 1.77, 0.97) and (0.4, 2.23, 0.97), 0°.
- Four of them in a row, on a row of four 18-inch subs at (0.4, 0, 0.345), both spaced 1.4 m: reference
  point (0.4, 0, 0.97). One top at (1, 1.9), on top of the lower row: (0.4, 2.1, 1).
- That sub below a level top at height 4: z 3.41. At height 0.81 it is refused: 0.50 m free for 0.56 m.
- That sub, then twice Duplicate and On top: z 0.28, 0.84, 1.40.
- Sources at (0.1, −3), (1.1, −3), (2.1, −3), (0.1, 3), spread: x 0.1 and y −3, −1, 1, 3.

## Acceptance criteria

- [ ] AC1: both tables and the list, within 0.1 mm and 0.001° (unit).
- [ ] AC2: a refused action changes nothing and leaves no undo step (unit).
- [ ] AC3: separating the pairs of the demo venues changes no point of the map by more than 0.001 dB, at
      63 Hz, 1 kHz and broadband (integration).
- [ ] AC4: at 1280 and 960 px the section has no horizontal scroll bar (browser).

## Out of scope

A gap between placed boxes (use a step), moving to the other side without a copy, Ctrl and drag to stack:
Ctrl selects, the buttons stack. A warning when boxes of different objects overlap.

## Cycle log

| Step | Result                                                 |
| ---- | ------------------------------------------------------ |
| Spec | Cut from the draft of F06, values from the same script |

## Retrospective

To be written at the end of the cycle.
