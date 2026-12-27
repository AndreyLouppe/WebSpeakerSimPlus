---
id: F19
title: Global filter, bypass, solo, and filter files
status: done
guide: '6.4'
---

# F19 · Global filter, bypass, solo, and filter files

## Goal

Shape the whole system with one filter, as on the desk or the first processor. Compare with and without filters in one click. Hear one group of
processing alone. Take filters over from a measurement program and to a processor.

**Decision served (L13):** which correction belongs on the whole system, and which on one group? What do my filters change at each place? Traps: a
map that looks quiet because something is still in solo or bypass; a filter file read halfway; the same correction applied twice.

## EASE Focus 3 reference

Guide 6.4: a filter bank per source and a global one for all sources, each with high pass, low shelf, 4 peaks, high shelf, low pass, gain, delay
and polarity; bypass of the bank and of a filter, solo of a filter; import and export as `.xgfb`, export of the transfer function. The format of
`.xgfb` is not public: we do not read or write it, and say so where a user would look for it.

## Behaviour

1. **Global filter.** A row `Global Filter` above the DSP groups in the side bar opens its inspector: gain, high pass, low pass, up to 8 EQ bands,
   `Bypass`, `Reset`. It applies to every loudspeaker, on top of the filter of its group. No delay and no polarity: on all sources at once, they
   change no level. Its bands can be dragged on the magnitude graph as those of a group.
2. **Bypass** of a group: its high pass, low pass and EQ off; gain, delay, polarity and mute stay. Bypass of the global filter: all of it off, gain too.
3. **Solo** of a group: `S` beside its mute switch. The other groups are muted; a second click gives them back the state they had. Several groups can
   be in solo. Muting or unmuting by hand ends the solo and leaves the switches as they are then. A deleted group leaves the solo; with the last
   one, the others get their state back (changed after the review: groups stayed muted without a word).
4. **Said where the levels are:** one line over the maps, in captions, report and MCP answers: `Solo: Tops`, `Bypassed: Subs, Global Filter`. A saved
   project keeps them.
5. **Files**, in the inspector of a group and of the global filter, `Filters ▾`:
   - `Export…` to `<name>.wss-filter.json`, all but the mute switch.
   - `Copy as text`: one line per filter in the words of the usual processors and measurement programs, `Filter 1: ON PK Fc 63.0 Hz Gain -5.0 dB Q 4.00`.
   - `Export response (.frd)`: level and phase of the filters alone, 20 Hz to 20 kHz, 48 per octave.
   - `Import…` reads `.wss-filter.json` and such a text (`PK`, `LS`, `HS`, `LP`, `HP`, `NO`, `AP`, with `LSC`/`HSC`/`LPQ`/`HPQ`, decimal point or comma).
     It says what it will do before it replaces anything: `5 filters. 1 line left out: "Filter 6: ON Modal …"`. One undo step. A file that cannot be read
     changes nothing.
6. Everything with keyboard and labels, at 1280 × 720 and 800 × 600.

## Data model

- `ProjectScene.globalFilter?: { gainDb?: number; highPass?; lowPass?; eqBands?; bypassed?: true }`. Absent: none, results as before to the last bit.
- `DspGroup.bypassed?: true`.
- `ProjectScene.solo?: { groupIds: string[]; mutedBefore: string[] }`. `muted` stays the only switch that a calculation reads.
- Read with `readGlobalFilter()`, `readSolo()`: a project file may come from a stranger. Defaults are not saved.

## Contract

- `src/model/filter-chain.ts`: `compileGroupChain(scene, group, extra?)`, the only place that joins group, global filter and bypass; used by the
  expansion of the scene, auto splay, alignment, report and graph.
- `src/model/filter-files.ts`: `exportFilter()`, `formatFilterText()`, `parseFilterFile()`; no DOM. `src/model/group-solo.ts`.
- Test IDs: `sidebar-global-filter`, `inspector-global-filter`, `global-bypass`, `grp-bypass`, `grp-solo-<id>`, `filters-menu`, `filters-export`,
  `filters-copy-text`, `filters-export-frd`, `filters-import`, `filter-state-line`.

## Reference method

A global filter equals the same filter added to every group: maps, microphones and broadband within 0.001 dB. Bypass equals a group without filters.
Response of each filter type against the analog formula of the RBJ cookbook at 192 kHz.

## Acceptance criteria

- [x] AC1 (unit): no field, no change: legacy lock, grids and saved files.
- [x] AC2 (unit): global filter and bypass against the equal scene, in single bands, bands with a width, broadband at every precision, microphones,
      line arrays, sub arrays, all summation modes; auto splay and alignment with it.
- [x] AC3 (unit): solo in every order with mute, delete, undo and reload (fast-check): the switches come back.
- [x] AC4 (unit): files: round trip; texts of three programs written by hand; damaged, empty, foreign and huge files; nothing changes on an error.
- [x] AC5 (E2E): global filter by keyboard and by dragging on the graph; solo and bypass seen in the map and said; import and undo.
- [x] AC6 (unit): report, captions and MCP server show filter, bypass and solo, and `set` of the MCP server can change them.
- [x] AC7: time of a drag not longer than before with 0 and with 8 global bands.

## Out of scope

`.xgfb`; solo of a single band; impulse responses; internal filters of GLL files.

## Cycle log

| Step        | Result                                                                                                                                                                                                                                                 |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Spec        | Written by the coordinator from guide 6.4 and what DSP groups can do already.                                                                                                                                                                          |
| Build       | Code, unit and browser tests, guide. 18 planted defects, 5 passed at first; a test was added for each.                                                                                                                                                 |
| Review      | No blocker. Shelves named by their corner read up to 3.5 dB wrong; the MCP server offered delays from bypassed groups without a word; a deleted group left others muted; gains of other channels added up; six smaller ones. All repaired, with tests. |
| Not checked | No file exported by another program was at hand: the texts of the tests are written by hand.                                                                                                                                                           |

## Retrospective

A text format has words that look alike and mean different things (`LS 12dB` names the corner, `LSC` the middle of the slope). For every word that
an import accepts, compare the curve with the formula in the documentation of the program that writes it, not with the one of our own export.
