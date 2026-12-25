---
id: F06
title: Group editing
status: done
guide: '§2.2, §2.16'
---

# F06 · Group editing

## Goal

Select several objects, then move, turn, mirror, copy or delete them as one. Each action is one undo step
and can be done without a keyboard. Stacking, spacing and copying to the other side are in F27.

## EASE Focus 3 reference

One selected object can be copied, pasted, deleted, flipped and turned by steps in the top view (§2.2). A
small window moves several sources together: steps for X, Y, Z and the horizontal angle, buttons or keys,
one undo for all (§2.16). The guide does not say where the centre of rotation is, where a paste lands or
what a copy is called.

## Behaviour

**Selecting.** A click selects one object, as today. With Ctrl or Cmd it adds one or takes it away, in
the plan, the section and the tree. Point sources, sub arrays, zones and microphones can be mixed; a DSP
group or the venue is always alone. Every selected object is highlighted, in the tree and in the views.
**Select several**, a button of the Arrange section, gives every click or tap the effect of Ctrl. It ends
when pressed again, or when no object is selected any more (Escape, a DSP group, another project).

**Dragging.** Dragging one of several selected objects moves them all, once the pointer is 4 px away:
that object snaps to 5 cm as today, the others keep their distance to it. A click (released within 4 px)
selects it alone. With Ctrl or Select several, pressing a source (or its aim handle), an array or a
microphone never moves it. Zones cover most of the plan: only a click on a zone counts, and a drag
that starts there pans the view.

**Arrange.** A section under the title of the inspector of these four kinds of object, closed at first.
For several objects, the inspector shows `3 objects`, all their names, Delete, and this section, open. A
button is disabled when it would change nothing. From top to bottom (196 px, measured in the page):

- steps `X` 0.50, `Y` 0.50, `Z` 0.10 m, each with − and +, and `Turn` 5° with ↺ and ↻. Steps go from
  0.01 to 100 m and from 0.1 to 180°; they last while the page is open;
- Duplicate, Copy, Paste, Flip, Select several.

What they do:

- **Move**: the same distance for all, zones included. A move down stops for all when the lowest source,
  array or microphone is at 0.05 m, the limit of today's fields.
- **Turn**: ↺ is counter-clockwise seen from above. The centre is the average place, in plan, of the
  sources, arrays and microphones, each counted once at its reference point, so that steps add up and a
  step back undoes a step. One source or array alone turns on the spot. Zones stay as they are: they
  have no direction before F10.
- **Flip**: left and right change sides about the same centre; directions, rolls and one-sided rows (F05)
  are mirrored. One exception: the single box of an odd, centred cardioid row stays at its left end.
- **Duplicate** puts copies 1 m further along X, more than the depth of any built-in box, and selects
  them. **Paste** does the same, 1 m further each time, even if the originals are gone or another
  project is open. A copy keeps its name if it is free, otherwise `Main L (2)`, `Main L (3)`.

Left/right pairs: an action applies to the selected side, the twin stays its mirror image. A move along Y
widens the pair, a turn toes it in or out. The section says so when a pair is selected.

**Keys.** → ← move along X, ↑ ↓ along Y, Page Up and Page Down along Z; R and Shift+R turn
counter-clockwise and clockwise; Ctrl or Cmd with C, V, D copies, pastes, duplicates; Delete or Backspace
deletes. EASE Focus 3 uses Ctrl with arrows, Page keys, + and −, which browsers keep for tabs and zoom.
No effect in a text field, while a dialog or a popover is open, and, but for Ctrl, on a chart tab. A key
held down moves and turns on, but copies once. No key deletes the source that is selected when a project
opens; a message says what a key deleted.

**Undo.** One step for each action. The same move or turn within 0.8 s on the same selection continues
the step, and so does a drag (as today, a pause of 0.8 s starts a new one).

## Data model

No new field. The selection, the copied objects and the steps live in memory. An object removed by an
undo leaves the selection, and comes back into it with a redo.

## Contract

`src/model/group-edit.ts`: no DOM, no store, no clock, no random number. `Refs` stands for
`readonly SceneObjectRef[]`.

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
/** About the plane y = centre. */
export function flipObjects(scene: ProjectScene, refs: Refs): ProjectScene;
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
```

- All: the scene given is not modified. Missing objects and repeated references are ignored. When nothing
  changes by more than 1 nm, or a number is not finite, the same scene object comes back.
- Copies go to the end of their list. IDs follow the rule of the names: `tops`, `tops-2`, `tops-3`. A
  name or an ID is free when no object of the scene has it, DSP groups included; a number already at the
  end is replaced (`Main L (2)` gives `Main L (3)`). A DSP group missing from the scene becomes the one a
  new object gets: the first, or for an array the first with a low-pass. `formatMirroredSourceLabel`
  learns `Main L (2)` ↔ `Main R (2)`.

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
`btn-duplicate`, `btn-copy`, `btn-paste`, `btn-flip`. To update with the code: `docs/user-guide.md`,
`help-content.ts`.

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

- Escape closes open menus through `closeOpenPopovers` (F11), before it clears the selection.

## Reference method

Turn by θ about (cx, cy): `x' = cx + (x − cx)·cos θ − (y − cy)·sin θ`,
`y' = cy + (x − cx)·sin θ + (y − cy)·cos θ`.

A and B are point sources facing −15°, M a microphone, Z a zone. Centre of A, B, M: (2, 4).

| Operation             | A                   | B                   | M            | Z                      |
| --------------------- | ------------------- | ------------------- | ------------ | ---------------------- |
| Start                 | 1, 3, 0.5           | 1, 5, 0.5           | 4, 4, 1.6    | x 4–18, y 1, floor 0   |
| Move by (0.5, −1, −1) | 1.5, 2, 0.05        | 1.5, 4, 0.05        | 4.5, 3, 1.15 | x 4.5–18.5, y 0, −0.45 |
| Turn by +30°          | 1.6340, 2.6340; 15° | 0.6340, 4.3660; 15° | 3.7321, 5    | unchanged              |
| Flip                  | 1, 5; 15°           | 1, 3; 15°           | 4, 4         | y 7                    |

## Acceptance criteria

- [x] AC1: with one object selected, all existing unit and browser tests pass unchanged (unit, browser).
- [x] AC2: the table, within 0.1 mm and 0.001° (unit).
- [x] AC3: the pure functions work on a deeply frozen scene, return the same object when nothing changes,
      never give −0, and on the three demo venues give files that pass `validateWssProjectV1`, each ID
      used once (unit).
- [x] AC4: a turn keeps every distance between boxes and microphones, and 12 turns of 30° come back,
      within 1 µm, for the four array modes. Each box of a flipped array is the mirror image of the old
      one, with its delay, gain and polarity, except as stated (unit).
- [x] AC5: copies: names, IDs, order and DSP groups, after deletion and in another project (unit).
- [x] AC6: one undo step for each action, for repeated presses, and for a drag; none for an action that
      changes nothing. Undo and redo bring objects and selection back (unit).
- [x] AC7: every key, its exclusions, and the existing shortcuts (unit); none acts behind a dialog (browser).
- [x] AC8: the pointer rules, through `ViewportGestureController`; dragging 20 objects changes the scene
      once for each pointer move (unit).
- [x] AC9: with touch only: a drag moves a source as far as the finger goes; Select several and taps build
      a group, and a drag moves it (browser).
- [x] AC10: Ctrl+click counts on the edge of a tree row, all selected rows are highlighted, and at 1280 and
      960 px the section has no horizontal scroll bar and shows its steps in full (browser).

## Out of scope

Selecting with a frame, a front/back flip (turn by 180°, then flip), a context menu, one property for
several objects at once. Later: stacking, spacing, other side (F27), zones that turn and copied areas
(F10), named groups (F07), snap options (F22), the tools of the MCP server.

## Cycle log

| Step   | Result                                                                                                     |
| ------ | ---------------------------------------------------------------------------------------------------------- |
| Spec   | Values from an independent script, traps and size of the section checked in a running browser              |
| Build  | Calculations and interface by two agents at the same time, on the contract of this spec                    |
| Review | 1,500 random sequences with undo, 600 random scenes within 0.0001 dB. 1 major and 4 minor defects, 4 fixed |
| Cost   | About 2 units, spec not included                                                                           |

## Retrospective

Found by the review, after green tests:

- Copies made by a key during a drag ran away: the drag measured one object and moved the selection, which
  the copy had changed. What a gesture moves is now checked at each pointer move.
- The new Delete key gave a new danger to old habits: the application selects a source by itself at the
  start, and a pan that began in a zone selected the zone. A key now deletes only what the user picked.
- Keys held down, and keys on a chart tab, were not in the spec.

Accepted:

- Two turns of 180°, or four of 90°, within 0.8 s leave one undo step that changes nothing.
- An odd, centred cardioid row is not mirrored by Flip: its single box stays at the left end.
- After the undo of a copy, nothing is selected.
- Behind a dialog, only Escape, `?` and Ctrl+S act; the older keys used to act there too.

Not verified: a real touch screen, Firefox, Safari, a Mac, imported loudspeakers.
