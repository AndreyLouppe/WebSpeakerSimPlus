---
id: F07
title: Sets of sources and of audience areas
status: done
guide: '§4.8, §4.9'
---

# F07 · Sets of sources and of audience areas

## Goal

Listen to a part of the system, or judge a part of the audience, in one click: "subs only", "left
side", "balcony". The combination of switches gets a name, and comes back with it.

**Decision served (L13):** which part of the system causes what is heard at a place, and whether one area
is well covered. Trap: a map of a part of the system read as the whole system. So wherever a picture or a
report leaves the application, it says what was on.

## EASE Focus 3 reference

A menu of the mapping toolbar lists all sources and switches each one, or all, on and off. The current
combination can be stored under a name, called back, renamed and deleted (§4.8). The same exists for
audience areas (§4.9); there, a hidden area is still calculated and still counts in the distribution
graph. The guide does not say what happens to a group when an object is added or deleted.

Our choices: the switches are those the application already has, so that nothing changes in the
calculation. An area that is off stays out of the statistics, as today: that is what makes "how even is
the balcony?" answerable.

## Behaviour

A block at the top of the sidebar, one row for the **Sources** and one for the **Areas**. A row is there
only with two objects of its kind at least; without a row, no block.

- A drop-down list: `All (5)`, then the stored sets as `Subs only (2 of 5)`, so that a box added later shows
  as missing from them. When the switches match none of
  them, it shows `Custom (3 of 5)`, which cannot be chosen. Choosing an entry sets the switches of all
  objects of the kind, as one undo step. A set whose objects are all gone is there, disabled, with `(0 of 5)`.
- `Save` stores what is on now. The row turns into a text field with `Set 1` (first free number)
  selected; Enter or the button stores, Escape or `Cancel` leaves. With the name of an existing set, the button says
  `Replace` and the set takes the current combination. `Save` is disabled, with the reason as its title,
  when all are on, when none is, or when the combination already has a name. This is checked again when
  the name is confirmed, since the switches can change in between: `Already stored as "Subs"`, unless the
  name typed is that of this set.
- As soon as there is a set, a pencil opens the list of all sets of the kind under the row; the pencil or
  Escape closes it. Each set has a field with its name, stored with Enter or on leaving the field, and a
  bin, which removes the name and leaves the switches. So a set that the drop-down list never shows as
  chosen can be renamed and deleted too: one whose objects are gone, one that holds everything, the second
  of two that are the same. A refused name stays in the field, with the reason under it.
- `All` and `Custom` are names of the drop-down list itself: no set may have them, whatever the case. A
  set that already has one, from an older file, stays and can be renamed.
- Storing, replacing, renaming and deleting are one undo step each.
- After a choice with the mouse or a finger, the list gives up the focus, so that the keyboard shortcuts
  work. After a key it keeps the focus: the arrows go on through the whole list and move no loudspeaker.
  While it has the focus, it shows the entry chosen, also the second of two sets that are the same.
- `All` and a set also turn on what was muted by hand. The guide says so.
- A picture (F11) and the report (F12) say what is on when not all is: `Sources: Subs only (2 of 5)`,
  or `Sources: 3 of 5` without a name; the same with `Areas:`. The name of the picture file contains it too.
  With all on, they are as before. The line of the whole in `Level / Distance`, in the graph, its table
  and its picture, is called `Heard` instead of `All` when a source is off.
- **Alignment (F28).** The two groups chosen must be heard. The others are looked at as if they were on:
  a muted group that forms a cardioid with one of the two moves along, as when it is heard, but takes no
  part in the sound that is aligned; one that the change puts out of phase is named. `(muted)` stands
  after its name. A group that is partly on counts with what is on.

## Data model

```ts
/** A named combination of switches. */
export interface ObjectSet {
  readonly id: string;
  readonly name: string; // 1 to 60 characters
  readonly memberIds: readonly string[]; // what is on; everything else of the kind is off
}
```

`ProjectScene` gains `readonly sourceSets?: readonly ObjectSet[]` (point sources and sub arrays) and
`readonly areaSets?: readonly ObjectSet[]` (zones with the role `audience`). Absent: no set, today's
application. Deleting the last set removes the field. Members that no longer exist are kept and ignored:
undo brings the object back into its sets. A new object is in no set.

Which set is chosen is not stored: it is read from the switches, and cannot contradict them.

## Contract

`src/model/object-sets.ts`, pure functions, no DOM:

```ts
export type SetKind = 'source' | 'area';
export const MAX_SET_NAME_LENGTH = 60;

/** IDs that a set of this kind can hold, in project order: point sources, then sub arrays; or audience zones. */
export function listMemberIds(scene: ProjectScene, kind: SetKind): string[];
/** Those that are on. A source is on when neither it nor its DSP group is muted; an area when enabled. */
export function listActiveIds(scene: ProjectScene, kind: SetKind): string[];
/** The sets of a project that may come from a stranger: what is not a set is left out, names are trimmed and cut. */
export function readObjectSets(scene: ProjectScene, kind: SetKind): ObjectSet[];
/** The first set whose existing members are exactly what is on; null when all or none is on. */
export function findCurrentSet(scene: ProjectScene, kind: SetKind): ObjectSet | null;
/** Switches on `ids` and the rest of the kind off. The same object when nothing changes, or when none of `ids` exists. */
export function activateMembers(
  scene: ProjectScene,
  kind: SetKind,
  ids: readonly string[],
): ProjectScene;
/** True when the existing members of `set` are exactly what is on: true for each of two twins. */
export function isSetOn(scene: ProjectScene, kind: SetKind, set: ObjectSet): boolean;
/** Why no set may have this name, blank, `All` or `Custom`; null when one may. */
export function explainRefusedName(name: string): string | null;
/** Stores what is on as `name`, in the set of that name if there is one. The same object when the name is blank or reserved, or nothing is on. */
export function saveCurrentSet(scene: ProjectScene, kind: SetKind, name: string): ProjectScene;
/** The same object when the name is blank, reserved or taken by another set, or the ID unknown. */
export function renameObjectSet(
  scene: ProjectScene,
  kind: SetKind,
  id: string,
  name: string,
): ProjectScene;
export function deleteObjectSet(scene: ProjectScene, kind: SetKind, id: string): ProjectScene;
/** `Subs only (2 of 5)`, `3 of 5` without a name, null when all are on or there is none. */
export function describeActive(scene: ProjectScene, kind: SetKind): string | null;
```

- `activateMembers` for sources sets `muted` of each source, and switches on the muted DSP groups of the
  sources in `ids`: otherwise a set would stay silent. It mutes no group, and leaves the groups of other
  sources alone. Stage zones and microphones never change.
- Names are compared without regard to case, after trimming. Order: stored order; a replaced set keeps
  its place and its ID. New IDs are unique in the project.
- `readObjectSets` leaves out: a field that is not an array, an entry without a text `id`, `name` that is
  blank or not a text, `memberIds` that is not an array of texts, and a second entry with the same `id`.

Interface: `src/ui/sidebar/wss-object-sets.ts`, element `<wss-object-sets>` with the property `store`; it
keeps the state of the text fields, so that `app-shell.ts` does not grow. Test IDs, with `source` or `area`
for `<kind>`: `set-select-<kind>`, `btn-save-set-<kind>`, `set-name-<kind>`,
`btn-confirm-set-<kind>`, `btn-cancel-set-<kind>`, `btn-edit-sets-<kind>`, and in the open list
`set-name-<kind>-<id>` and `btn-delete-set-<kind>-<id>`. The value of an entry is the ID of its
set, `all` or `custom`.

MCP server (L08): `describe_project` has a line for each set, with its members and `(on now)`. In
`edit_project`, `add.sourceSets` and `add.areaSets` take `{ id?, name, memberIds }`, whose members must
exist and be of the kind; `remove` takes the ID of a set; `set` reaches `"<id>.name"` and
`"<id>.memberIds"`; the new `activate` takes the ID of a set, `"all-sources"` or `"all-areas"`, one or
several, applied last, after `set`. `evaluate_coverage` (for each project), `evaluate_points`, `sweep` and
`align_groups` begin with `Sources on: Subs only (2 of 5) / Areas on: 1 of 2` when not all is on, in the
words of `render_view`, and have `sourcesOn` and `areasOn` in their data. `align_groups` moves the muted
half of a cardioid along (`leftOut`, with `muted`) and lists in `disturbed` the muted groups that fall out
of phase.

## Reference method

No level is computed here. Expected switches come from a table written in the test. That the maps follow is
checked by comparing with a project whose other sources were deleted: the levels must be equal, exactly.

## Acceptance criteria

- [x] AC1 (unit): every function above, with the limits it names, on scenes with muted groups, stage zones,
      deleted members, damaged fields.
- [x] AC2 (unit): save, change the switches, activate: what is on is what was on, and `findCurrentSet`
      finds the set. Tried on random projects too (`anyScene`), with sets drawn at random.
- [x] AC3 (unit): the levels of a project with a set activated equal those without the other sources.
- [x] AC4 (unit): a project without the fields goes through save and load without gaining them; one with
      them comes back unchanged.
- [x] AC5 (E2E): save "Subs only" from the sidebar, `All`, choose it again: the switches and the map
      follow; reload keeps the set; one Ctrl+Z undoes one choice.
- [x] AC6 (E2E): replace, rename, refused name, delete, Escape; no wrapping or scrolling sideways at
      1280 px and at 390 px.
- [x] AC7 (unit): caption, file name and report say what is on, and are as before when all is.
- [x] AC8 (MCP): add, activate, describe, remove; an unknown member is refused and nothing is written.
- [x] AC9 (unit, MCP, E2E): with half of a cardioid muted, an alignment keeps the cardioid; without a
      muted group, no figure changes.
- [x] AC10 (MCP): each calculation says what is on, once, in the text and in the data; nothing when all is.
- [x] AC11 (E2E): the arrows reach every entry of the list and move no loudspeaker; sets with no member
      left, with all of them and twins are renamed and deleted; storing never makes a twin.

## Out of scope

Groups made while copying areas (§2.6, with F10). A mark on the screen when the sidebar is hidden: the
plan already draws muted boxes pale with `(M)`. Sets of microphones.

## Cycle log

| Step   | Result                                                                                                        |
| ------ | ------------------------------------------------------------------------------------------------------------- |
| Spec   | Written by the coordinator, without an agent.                                                                 |
| Oracle | 66 tests and one law on random projects; four defects in a throwaway copy, all caught.                        |
| Build  | Gate green at the first full run. Reference tests untouched.                                                  |
| Review | No blocker, 3 major, 6 minor. A festival rig with subwoofers turned backwards, in a set without them.         |
| Fixes  | All 3 major and 5 minor fixed. Accepted: a set also switches on what was muted by hand (undo brings it back). |
| Cost   | 3.4 units: reference tests 0.1, build 0.9, review 0.4, fixes 1.1, about 0.9 of the conversation.              |

## Retrospective

- **Aligning with the rear subwoofers hidden broke the cardioid** (review). The rule "say what an action
  does to what was not chosen" (L12) was applied to groups that are heard, and a muted one was no group at
  all for the calculation. L12 now names what is switched off; `group-alignment.test.ts` tries both kinds of mute.
- **Arrow keys moved a loudspeaker** (review): the spec asked the list to give up the focus, and thought of
  the mouse only. The browser test now goes through the list with the keys.
- **The MCP server gave the figures of a part as those of the whole** (review), although the spec named
  this trap for pictures and reports. `mcp/on-now.test.ts` holds it for all four calculations.
- `align_groups` with a list of groups left a heard half of a cardioid behind: found while fixing, since F26.
