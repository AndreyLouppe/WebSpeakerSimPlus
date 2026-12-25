---
id: F06
title: Group editing
status: specified
guide: '§2.2, §2.16, §2.17'
---

# F06 · Group editing

## Goal

Select several objects, then move, turn, mirror, space, copy or delete them as one. Put a box on top of
another one, below, beside, or on the ground, from the real size of the boxes. Each action is one undo
step and can be done without a keyboard.

## EASE Focus 3 reference

In the top view, one selected object can be copied, pasted, deleted, flipped and turned by steps (§2.2).
A small window moves several sources together (§2.16): a step for X, Y, Z and the horizontal angle,
buttons or keys, and a single undo for all that was done while it was open. It acts on the sources that
are switched on for the map. A loudspeaker dragged with Ctrl near another one lands on top of it, with
its place and horizontal angle; with nothing underneath, it lands on the ground (§2.17).

The guide does not say how the centre of rotation is found, where a paste lands or what a copy is
called. It shows no way to put a box below or beside another one, to space objects evenly, or to move
zones and receivers along with the sources.

## Behaviour

**Selecting.** A click selects one object, as today. With Ctrl or Cmd it adds one or takes it away, in
the plan, the section and the tree. Point sources, sub arrays, zones and microphones can be mixed; a DSP
group or the venue is always alone. Every selected object is highlighted, in the tree and in the views.
**Select several**, a button of the Arrange section, gives every click or tap the effect of Ctrl. It ends
when pressed again, or when no object is selected any more (Escape, a DSP group, another project).

**Dragging.** Dragging one of several selected objects moves them all, once the pointer is 4 px away:
that object snaps to 5 cm as today, the others keep their distance to it. A click (released within 4 px)
selects it alone. With Ctrl or Select several, pressing a source (or its aim handle), an array or a
microphone never moves it. Zones cover most of the plan: with several objects selected, with Ctrl or
with Select several, only a click on a zone counts, and a drag that starts there pans the view.

**Arrange.** A section under the title of the inspector of these four kinds of object, closed at first.
For several objects, the inspector shows `3 objects`, all their names, Delete, and this section, open. A
button is disabled when it would change nothing. From top to bottom (196 px, measured in the page):

- steps `X` 0.50, `Y` 0.50, `Z` 0.10 m, each with − and +, and `Turn` 5° with ↺ and ↻. Steps go from
  0.01 to 100 m and from 0.1 to 180°; they last while the page is open;
- Duplicate, Copy, Paste, Flip, Spread evenly, Copy to other side;
- `Next to`, the list of the other sources and arrays, then On top, Below, Left, Right, On ground;
- Select several.

What they do:

- **Move**: the same distance for all, zones included. A move down stops for all when the lowest source,
  array or microphone is at 0.05 m, the limit of today's fields.
- **Turn**: ↺ is counter-clockwise seen from above. The centre is the average place, in plan, of the
  sources, arrays and microphones, each counted once at its reference point, so that steps add up and a
  step back undoes a step. One source or array alone turns on the spot. Zones stay as they are: they
  have no direction before F10.
- **Flip**: left and right change sides about the same centre; directions, rolls and one-sided rows (F05)
  are mirrored. One exception: the single box of an odd, centred cardioid row stays at its left end.
- **Spread evenly**, from three sources, arrays or microphones: along X or Y, whichever they extend over
  most, the first and the last one stay. The others go on the straight line between them, at equal
  distances, in their present order. Heights and directions stay.
- **Duplicate** puts copies 1 m further along X, more than the depth of any built-in box, and selects
  them. **Paste** does the same, 1 m further each time, even if the originals are gone or another
  project is open. A copy keeps its name if it is free, otherwise `Main L (2)`, `Main L (3)`.
- **Copy to other side**: a mirror image about Y = 0, named like a twin (`Main L` gives `Main R`). The
  twin of a left/right pair becomes a source of its own, with no change in the sound. What stands within
  1 mm of the centre line is left out.
- **On top, Below**: centred on the target; a single box goes to the nearest pile of an array. **Left,
  Right**, seen from behind the target: box against box, centres in line, undersides level. **On
  ground**: lowest underside at Z = 0. One object alone takes the direction of the target, as in EASE
  Focus 3; several keep theirs and move as one block. Below is refused without enough room. The list
  starts with the nearest object, the highest of those at the same place: Duplicate then On top,
  repeated, builds a pile. Centres are in line, not grilles: the sound source is at the centre (F05).

Left/right pairs: an action applies to the selected side, the twin stays its mirror image. A move along Y
widens the pair, a turn toes it in or out. The section says so when a pair is selected.

**Keys.** → ← move along X, ↑ ↓ along Y, Page Up and Page Down along Z; R and Shift+R turn
counter-clockwise and clockwise; Ctrl or Cmd with C, V, D copies, pastes, duplicates; Delete or Backspace
deletes. EASE Focus 3 uses Ctrl with arrows, Page keys, + and −, which browsers keep for tabs and zoom.
No effect in a text field, while a dialog or a popover is open, and for arrows on a chart tab.

**Undo.** One step for each action. The same button or key within 0.8 s on the same selection continues
the step, and so does a drag (as today, a pause of 0.8 s starts a new one).

## Data model

No new field. The selection, the copied objects and the steps live in memory. An object removed by an
undo leaves the selection, and comes back into it with a redo.

## Contract

`src/model/group-edit.ts`: no DOM, no store, no clock, no random number, so that the MCP server (F26) can
offer the same operations. `Refs` stands for `readonly SceneObjectRef[]`.

```ts
export interface SceneObjectRef {
  readonly kind: 'point-source' | 'sub-array' | 'surface' | 'virtual-mic';
  readonly id: string;
}
/** Null without a source, an array or a microphone. */
export function selectionCentre(scene: ProjectScene, refs: Refs): Pick<Vec3, 'x' | 'y'> | null;
export function moveObjects(scene: ProjectScene, refs: Refs, delta: Vec3): ProjectScene;
/** Positive is counter-clockwise. Azimuths end between −180 (excluded) and 180. */
export function rotateObjects(scene: ProjectScene, refs: Refs, angleDeg: number): ProjectScene;
/** About the plane y = `planeY`, by default through the centre. */
export function flipObjects(scene: ProjectScene, refs: Refs, planeY?: number): ProjectScene;
export function spreadObjects(scene: ProjectScene, refs: Refs): ProjectScene;
export function removeObjects(scene: ProjectScene, refs: Refs): ProjectScene;

type Lists = 'pointSources' | 'subArrays' | 'surfaces' | 'virtualMics';
export type CopiedObjects = Pick<ProjectScene, Lists>;
export interface CopyResult {
  readonly scene: ProjectScene;
  /** In the order of `Lists`, then of the scene. */
  readonly created: Refs;
}
export function copyObjects(scene: ProjectScene, refs: Refs): CopiedObjects;
export function pasteObjects(scene: ProjectScene, copied: CopiedObjects, delta: Vec3): CopyResult;
/** `delta` is (1, 0, 0) by default. */
export function duplicateObjects(scene: ProjectScene, refs: Refs, delta?: Vec3): CopyResult;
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

- All: the scene given is not modified. Missing objects and repeated references are ignored. When nothing
  changes by more than 1 nm, or a number is not finite, the same scene object comes back.
- Copies go to the end of their list. IDs follow the rule of the names: `tops`, `tops-2`, `tops-3`. A
  name or an ID is free when no object of the scene has it, DSP groups included; a number already at the
  end is replaced (`Main L (2)` gives `Main L (3)`). A DSP group missing from the scene becomes the one a
  new object gets: the first, or for an array the first with a low-pass. `formatMirroredSourceLabel`
  learns `Main L (2)` ↔ `Main R (2)`.
- `placeObjects` counts the boxes of sources, without twins, and of arrays (`expandSubwooferArray`), with
  `SUB_ARRAY_FALLBACK_BOX` for an unknown loudspeaker. Zones and microphones follow. Null without a box to
  place, without a target that has a box and is not selected, and when Below would end more than 1 mm
  under Z = 0. A pile is the boxes of an array within 1 mm of the same place in plan.

```ts
// src/model/project-store.ts, additions; `SelectedEntity` keeps its shape
export declare class ProjectStore {
  /** Existing objects in the order they were selected. `selectedEntity` is the last one. */
  public get selectedObjects(): Refs;
  public setSelectedObjects(refs: Refs): void;
  public toggleSelectedObject(ref: SceneObjectRef): void;
  public get selectSeveral(): boolean;
  public setSelectSeveral(on: boolean): void;
  /** One undo step. What was created becomes the selection. False when nothing changed. */
  public editSelection(
    edit: (scene: ProjectScene, refs: Refs) => ProjectScene | CopyResult | null,
    transactionKey?: string,
  ): boolean;
  public copySelection(): void;
  public get canPaste(): boolean;
  /** The n-th paste after a copy lands n metres along X from the original. */
  public pasteCopies(): boolean;
}
// src/ui/keyboard-shortcuts.ts
export interface AppShortcutHandlers {
  // …existing handlers
  readonly moveSelection?: (axis: 'x' | 'y' | 'z', direction: 1 | -1) => void;
  readonly rotateSelection?: (direction: 1 | -1) => void;
  readonly copySelection?: () => void;
  readonly pasteCopies?: () => void;
  readonly duplicateSelection?: () => void;
  readonly deleteSelection?: () => void;
}
```

A key without a handler is left to the browser and `dispatchAppShortcut` returns false. The application
passes a handler only when it can act. `ViewportGestureController` keeps its signatures.
`CadPaintOptions` gains `selectedObjects?: Refs`; without it, `selected` alone is highlighted.

Test IDs: `inspector-group`, `arrange-section` (a `<details>`), `btn-select-several`, `step-x`, `step-y`,
`step-z`, `step-angle`, `move-x-minus`, `move-x-plus` (same for y and z), `rotate-left`, `rotate-right`,
`btn-duplicate`, `btn-copy`, `btn-paste`, `btn-flip`, `btn-spread`, `btn-other-side`, `place-target`
(option values `point-source:<id>`, `sub-array:<id>`), `place-on-top`, `place-below`, `place-left`,
`place-right`, `place-ground`. To update with the code: `docs/user-guide.md`, `help-content.ts`.

### Traps found in the code and in the browser

- A touch drag on the views is cut off after a few moves: `.canvas-stage` needs `touch-action: none`.
- The button in a tree row is 17 px high, the row 27 px. Around the button, the shared tree calls
  `onSelect` without the event: read Ctrl elsewhere, for example with a capturing listener.
- Shortcuts act behind an open dialog today: nobody would see a Delete there.
- Text selected in the inspector stays selected after a click on the plan or the tree. Handle Ctrl+C
  without preventing it, instead of leaving it to the browser when there is selected text.
- Arrows pressed on a chart tab reach the window as unused: skip them when `composedPath()` has an element
  whose `getAttribute('role')` is `tab`.
- `updateScene` merges updates that share a key: put the IDs of the objects in it. Mirroring 0 gives −0,
  which `toEqual` refuses. State inside the inspector is lost with it (L06).

## Reference method

Closed forms. Turn by θ about (cx, cy): `x' = cx + (x − cx)·cos θ − (y − cy)·sin θ`,
`y' = cy + (x − cx)·sin θ + (y − cy)·cos θ`. Extent of a box: its eight corners, turned as in
`buildOrientationMatrix`. Alignment and contact are measured along the direction of the target and across it.

A and B are point sources facing −15°, M a microphone, Z a zone. Centre of A, B, M: (2, 4).

| Operation             | A                   | B                   | M            | Z                      |
| --------------------- | ------------------- | ------------------- | ------------ | ---------------------- |
| Start                 | 1, 3, 0.5           | 1, 5, 0.5           | 4, 4, 1.6    | x 4–18, y 1, floor 0   |
| Move by (0.5, −1, −1) | 1.5, 2, 0.05        | 1.5, 4, 0.05        | 4.5, 3, 1.15 | x 4.5–18.5, y 0, −0.45 |
| Turn by +30°          | 1.6340, 2.6340; 15° | 0.6340, 4.3660; 15° | 3.7321, 5    | unchanged              |
| Flip                  | 1, 5; 15°           | 1, 3; 15°           | 4, 4         | y 7                    |
| Spread evenly         | 1, 3                | 2.5, 3.5            | 4, 4         | unchanged              |
| Other side, new ones  | 1, −3; 15°          | 1, −5; 15°          | 4, −4        | y −1                   |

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

- [ ] AC1: with one object selected, all existing unit and browser tests pass unchanged (unit, browser).
- [ ] AC2: both tables and the list, within 0.1 mm and 0.001° (unit).
- [ ] AC3: the pure functions work on a deeply frozen scene, return the same object when nothing changes,
      never give −0, and on the three demo venues give files that pass `validateWssProjectV1`, each ID
      used once (unit).
- [ ] AC4: a turn keeps every distance between boxes and microphones, and 12 turns of 30° come back,
      within 1 µm, for the four array modes. Each box of a flipped array is the mirror image of the old
      one, with its delay, gain and polarity, except as stated (unit).
- [ ] AC5: copies: names, IDs, order and DSP groups, after deletion and in another project (unit).
- [ ] AC6: separating the pairs of the demo venues changes no point of the map by more than 0.001 dB, at
      63 Hz, 1 kHz and broadband (integration).
- [ ] AC7: one undo step for each action, for repeated presses, and for a drag; none for an action that is
      refused or changes nothing. Undo and redo bring objects and selection back (unit).
- [ ] AC8: every key, its exclusions, and the existing shortcuts (unit); none acts behind a dialog (browser).
- [ ] AC9: the pointer rules, through `ViewportGestureController`; dragging 20 objects changes the scene
      once for each pointer move (unit).
- [ ] AC10: with touch only: a drag moves a source as far as the finger goes; Select several and taps build
      a group, and a drag moves it (browser).
- [ ] AC11: Ctrl+click counts on the edge of a tree row, all selected rows are highlighted, and at 1280 and
      960 px the section has no horizontal scroll bar and shows its steps in full (browser).

## Out of scope

Rarely missed: selecting with a frame, a gap between placed boxes (use a step), moving to the other side
without a copy, a front/back flip (turn by 180°, then flip), a context menu, one property for several
objects at once. Ctrl and drag to stack: Ctrl selects here, the buttons stack. A warning when boxes of
different objects overlap. Later: zones that turn and copied areas (F10), named groups (F07), a stage
deck as the ground and height limits (F20), snap options (F22), the tools of the MCP server (F26).

## Cycle log

| Step | Result                                                                                       |
| ---- | -------------------------------------------------------------------------------------------- |
| Spec | Values from an independent script, traps and size of the section checked in a running browser |

## Retrospective

To be written at the end of the cycle.
