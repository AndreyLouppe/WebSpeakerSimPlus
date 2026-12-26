---
id: F30
title: Work that is not lost, and a word when something fails
status: done
guide: none
---

# F30 · Work that is not lost, and a word when something fails

Asked by the user on 26 December: look at the last commits of the original project, and take what is worth it. No rebase: it moved nearly all
files, a trial merge had 167 conflicts, and no acoustic formula changed. These are the points that our version lacked, written anew for it.

## Goal

No edit is lost without a copy, and no failure stays silent.

**Decision served (L13):** can I close this tab, and can I trust what I see? Traps: a second tab forgotten in the background; an empty map taken
for silence; "saved" when nothing was kept.

## Today, tried in the browser

- Two tabs share one autosave. An hour of work in the first is gone after one small edit in the second.
- When the calculation dies or hangs, the map stays empty or coarse for ever, without a word.
- A full browser storage is not reported for the autosave, saved projects and loudspeakers.
- A damaged file gives the message of the JSON parser.
- `flushAutosave()` leaves out `finerBroadband`: after opening a file and reloading, a new project shows the note for old ones.

## Behaviour

1. **Tabs.** Each tab has its own work: a reload brings back the work of this tab. A new tab starts with the last work of any tab, as today, and
   says when another tab is open: `Also open in another tab. Each tab keeps its own work.` When a tab stores its work over that of another tab, that
   work goes to `Projects` first, as `Unsaved work of another tab: <name>, 26 Dec, 14:05`: one entry per tab, always its latest state, at most 5, the
   oldest leaves. It goes away by itself when that tab stores again. It opens and is deleted like any project. No dialog, no lock on editing.
   A duplicated tab becomes a tab of its own.
2. **Calculation.** When nothing can calculate, or no answer comes for 10 s, a line over the maps says so, with `Retry`, which starts all workers
   anew. It goes away when an answer comes. The old map is not shown as if it were current.
3. **Storage.** When the autosave, a saved project or a loudspeaker was not kept: `The browser could not keep your work. Save it as a file.`, once
   until it works again. `Saved` only when it has been read back.
4. **Damaged file.** `This file is damaged, or not a project of WebSpeakerSim.` and the same for a loudspeaker file. The project stays as it is.
5. **Zoom of 30 dB.** With subwoofers far above the rest, the window follows the mids and highs: the top is at most 6 dB above the level that 90 % of
   the curve from 125 Hz up stay under, never lower than that level, in steps of 5 dB. When that part is more than 40 dB under the peak, only
   subwoofers play, and the window is the one of before. Curves that leave the window at the top are said in the legend.
6. The note for old projects comes for old projects only.

## Contract

- `wss.workspace.v1` in `localStorage` keeps its name and form, with an optional `tabId`; older versions read it. The same snapshot stands under the
  same name in `sessionStorage` and wins there on a reload; `?preset=` wins over both, as today.
- `src/model/tab-sessions.ts`: identity of the tab (Web Lock `wss-tab-<id>`, new identity when it is taken; without Web Locks it still works) and
  the decision whose work has to be put aside. Entries in the `projects` store: `id` `other-tab-<tabId>`, `otherTab: true`.
- Test IDs: `sim-error-banner`, `sim-retry-btn`.

Settled after the review:

- `localStorage` reaches the disk late: after 42 s a killed browser had lost it. An entry of another tab is therefore never deleted when that tab
  stores again: it is hidden as long as the autosave holds newer work of the same tab, and leaves with the limit of 5 only. After a crash, at most the edits since the entry was written are missing. The guide promises no more:
  a crash can take the last minute of the work in the last tab.
- Only work is put aside: a scene that differs from its preset as delivered and from the saved project of the same `id`. Colours, isolines, layout and
  the choice of the band alone are no work. The limit of 5 takes hidden entries first.
- Graph legend at 30 dB: the names of the microphones as in the other zooms, on screen and in pictures, then one note for all: `Above the window: up
to 136.2 dB at 63 Hz`. It never takes the place of a name.
- The message on full storage also comes when the first thing that fails is the storing of an opened file.
- `Retry` shows that it was pressed (`Starting again…`) until an answer or the next 10 s.
- IndexedDB that does not answer within 3 s counts as failed: message, the work of the other tab is not written over, this tab keeps its own in
  `sessionStorage`.
- Not changed, noted: the same tab used with an older version in between; a loudspeaker deleted in one tab that another uses.

## Acceptance criteria

- [x] AC1 (unit): one, two and three tabs in every order of edits, closing and reloading: the latest state of each tab is in its session, in the
      autosave or in `Projects`; random orders with fast-check.
- [x] AC2 (E2E): two real tabs: the case of "Today" loses nothing; reload of each; duplicated tab; message.
- [x] AC3 (E2E): workers that fail, hang and come back: line, `Retry`, right map; no line in a calculation that is only slow and answers.
- [x] AC4 (unit, E2E): full storage for autosave, project, loudspeaker: said once; works again.
- [x] AC5 (unit): damaged and foreign files; the project untouched.
- [x] AC6 (unit): zoom with subs 0, 10, 20 dB above, flat curves, silence; limits by hand.
- [x] AC7 (E2E): open a new project from a file, reload: no note.
- [x] AC8: autosave during a drag not slower than before.

## Out of scope

The folders and the newer `stagebus` of the original project, its start picker, embedding, event loudspeakers and speaker card. Two tabs that write
the same file on disk: noted for the user. Use under a sub path of a web server.

## Cycle log

| Step            | Result                                                                                                                                                                                   |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Spec            | Written by the coordinator after trying each case in the browser. No reference tests: no calculated figure changes.                                                                      |
| Build           | Point 5 changed: subwoofers fill a sixth of the axis, so 90 % of the whole curve is 2 to 4 dB under their peak in all three presets, and nothing moved.                                  |
| Review          | 3 major, 7 minor. A crash lost work that was already put aside, display changes made entries, names vanished from pictures.                                                              |
| Fixes           | All settled points. Random orders now with crashes that take back the last writes. 4 of 4 planted defects caught. The coordinator killed a browser with two tabs: both works were there. |
| After the merge | GitHub's random orders found one more loss: an entry was removed 5 minutes after the edit, but a computer that sleeps stores the edit later. The removal is gone. 50,000 orders passed.  |
| Cost            | About 32 % of a 5-hour allowance: build, review, fixes.                                                                                                                                  |

## Retrospective

- 190,000 random orders passed and the review still lost work in its second trial: the model took `localStorage` for a disk. A model is as good as
  its idea of what fails; the crash that takes back the last writes is part of it now.
- The rule for the zoom looked right on paper and moved nothing in any preset. Trying it on the presets before writing the spec takes a minute.
- A safety copy that nobody needs does harm: with a limit of 5 it pushes out the one that matters.
- Random tests need many runs once, when the code is new: 1,000 orders passed here several times, the fault came in one run of about 5,000.
