# Status

Written on 27 December 2026, 01:30 UTC, and again at every merge and every stop.

**Next step:** on the word of the user, because they publish something: F37 (own site), F38 (shared library). Without it: curves at several
angles, then F16 and F20.

## Open

- **F30, no longer tested:** that the work of a tab closed right after an edit, with its pictures and loudspeakers, is found in the list of saved
  projects. The browser test failed about once in 40 to 120 runs, cause not found; the user had it deleted on 27 December.

## Merged

- **F36 Recipes written by an AI.** Full gate and review. The app copies instructions for any AI, takes its whole answer, and names what is wrong in
  words that go back to the AI; the MCP server has `build_speaker`; the text is also a skill (`skills/speaker-recipe/`). Tried with seven fresh agents of
  three sizes: a tapped horn from its published plan within 0.6 dB of the figures of its designer, a kick from a picture of Hornresp, a three-way top from
  its data sheets, and a picture without sizes, for which the AI asked instead of inventing. The app learnt from it: a warning when the cone of a tapped
  horn plays at the wrong place, and 90 by 60 degrees for a high way without angles. Not tried: chats of other makers, a real phone, Firefox, Safari.
- **F39 Tops with several ways.** Full gate and review. Two to four ways, each from a line of its data sheet, a curve, or a driver and its box; missing
  delays, polarities and levels are set and named. Two tops built from data sheets agree with the proof of concept, which was held against 12 makers'
  files: 10 right at the crossover, 2 up to 6 dB off. Not tried: a top that somebody built and measured, a real phone, Firefox, Safari. The loudest
  level is the weakest figure. Left: curves at several angles, and the processor settings of the three-way top of the user.
- **F35 Boxes calculated from a plan.** Full gate and review. Subwoofers and bass bins from the figures of the driver and the sizes of the box, from a
  recipe or from a design of Hornresp. The curves agree with those that Hornresp exported within 0.1 dB, for one public project; no built box was
  measured. Tried on 32 designs of other people: 22 calculated, 8 refused by name, 2 for a limit that is wider now. An endless loop of F34
  was found and mended: a curve with one very sharp peak stopped the app. Not tried: a real phone, Firefox, Safari. Left: a port between cone and
  horn (4 of the 32 designs), and the plans of the three boxes of the user.
- **F34 Own boxes from curves, with labels.** Full gate. No separate review: the weekly allowance was nearly used up. A curve from
  Hornresp or REW opens a form, every gap is a labelled guess, and the floor counts once (it was twice, 6 dB too much). A full export of Hornresp was
  read from the wrong column before. Loudspeakers imported from curves before have to be imported again. Not tried: exports of REW and other programs
  made by themselves (only their described format), a real phone, Firefox, Safari. Left for F38: author, links, who vouches. Left for F35: the travel of
  the cone.
- **F33 Interface with priorities** (asked for by the user on 27 December). New names for many buttons and parts: see
  [F33](features/F33-interface.md). Full gate and review. The pictures of the guide are new. Not tried: a real phone (touch
  was simulated in Chromium), Firefox, Safari, a screen reader, the installed app.
- **F19 Global filter, bypass, solo, filter files.** Full gate and review. Not tried: a filter file that another program wrote, a real phone, Firefox,
  Safari. A deleted group leaves the solo; the last one gives the others their switches back.
- **F32, maximum level corrected against EASE Focus 3** (28 December, pictures made by the user). Pattern, distance and the sum of an array agree;
  the maximum was mostly 2 to 27 dB too high for makers other than the first. Such loudspeakers have to be imported again. Two sources
  together, with delay and inverted, agree within 0.3 dB. The delay and the level of some makers were corrected again. Then 162 files of the
  database were read: measured filters, notes before the limits and mixed sources, in a third of them, are now taken into account. A fourth
  round of pictures confirmed those three. It also showed that boxes of a line array sounded from their front instead of where the file says
  (up to 9 dB in one array of two, at most 0.4 dB for the first maker, its boxes with a downfill aside) and that angles over 15° were cut. Not compared with EASE Focus: peaks
  and shelves, a subwoofer file without a step at its end.
- **F32 Real GLL files come in right.** Full gate and review. Checked with eight files of one maker, which are not in the repository. Not checked then: other
  makers, EASE Focus itself. Loudspeakers imported before have to be imported again. Still open from the algorithm review: real CLF text files are
  refused; the group delay curve wraps for late arrivals; the mean of an audience is one of
  decibels, about 0.5 dB below that of the energy; coverage angles under 20° in the spec builder count as 20°.
- **F31 Bands of line arrays right in every direction.** Full gate. Maps of line arrays in high bands take up to twice as long.
- **F30 Work kept per tab, failures said (from the original project).** Full gate and review. Not tried: Firefox, Safari, a real private window,
  a computer that sleeps. Known: a crash can take the last minute of the last tab; without Web Locks (old browsers), three or more copies of one
  tab can lose a state; two tabs on the same file on disk: the last to save wins; a loudspeaker deleted in one tab is missing in another that uses it.
- **F29 Precise and fast broadband maps.** Full gate and review. Not tried: imported GLL and CLF files with it, a phone, Firefox, Safari.
- **F15 Auto splay.** Full gate and review. Not tried: imported loudspeakers with off-axis phase, a real touch screen, Firefox, Safari. The
  offline start of its worker was tried by hand only.
- **F14 Line arrays.** Full gate and review. The boxes are generic models. Not tried: printing the report with arrays, GLL and CLF
  boxes in an array, a real phone, Firefox, Safari. An imported loudspeaker file with a wrong waveguide height loses the height, but its
  stored directivity is not made again.
- **F10 Audience zones that turn, with other shapes and slopes.** Full gate and review. Not tried: two fingers during
  the drag of a handle, a real phone, Firefox, Safari.
- **F09 Section at any angle.** Full gate and review. Number fields of the whole application repaired with it.
  Not tried: a phone or its keypad, decimal commas, Firefox, Safari.
- **F08 Relative map.** Full gate and review. Not tried: paper print, Firefox, Safari, a real phone.
- **F07 Sets of sources and audience areas.** Full gate and review. Not tried: Firefox, Safari, a real phone,
  imported loudspeakers.
- **F04 Levels against distance.** Full gate and review. Not tried: imported loudspeakers in the browser,
  Firefox, Safari, a real touch screen.
- **F13 Layout pictures.** Full gate and review. Not tried: Firefox, Safari, a real phone, a HEIC photo.
- **F12 Printable report.** Full gate and review. Not tried: a real print dialog, Firefox, Safari,
  imported loudspeakers.
- **F28 Auto Time-Alignment in phase.** Full gate and review. Not tried: imported loudspeakers with a
  measured phase, Firefox, Safari, touch.
- **F27 Stack, space and mirror boxes.** Full gate and review. Not tried: imported loudspeakers, Firefox,
  Safari, touch.
- **F06 Group editing.** Full gate and review. Not tried: a real touch screen, Firefox, Safari, a Mac.
- **F11 Picture export.** Full gate and review. Not tried: Firefox, Safari, touch.
- **F02 Hybrid summation.** Full gate and review. Not tried: Firefox, Safari, a real GLL file.
- **F05 Sub arrays.** Full gate and review. Known: older number fields still correct a small number at each
  key.
- **F26 MCP server.** Full gate, review and blind trial. Not tried: real GLL and CLF files, Windows, macOS.
- **F01 Map bandwidth.** Full gate and review. The review found narrow equaliser filters 1.9 dB off;
  fixed.
- **F03 Distribution graph.** Full gate and review.

## Decided by the user

On 25 December, the user asked for tests on random projects with fast-check: done, in
`tests/parity/random-scenes.test.ts` (ten laws, no defect found in the application on 10,500 projects
each). Not covered: imported loudspeakers, layout pictures, the MCP server, the screen. CodeGraph was
tried on two questions, saved nothing, and was not kept.

On 25 December, the user asked to correct "Auto Time-Alignment" right after F27: done, as F28.

On 26 December, the user decided that broadband maps get the finer calculation, with a precision that can be set, and asked for a look at
performance: F29. The figures of old projects may change.

## Known, waits for the user

On a phone held upright, the maps are 45 px wide and the menus of the top bar lie under other buttons.
Sideways, all can be reached. It was so before the fork.

## Watched

The type check leaves out `tests/e2e/`: a wrong type there is not reported (seen on 26 December).

The browser tests run two at a time since 25 December (three runs, no failure). `parity-F13.spec.ts` once
waited more than 6 s for a picture under load: downloads now have 20 s.

The speed tests failed three times under load (`F01-speed` on 25 and 26 December, `line-array-speed` on the 26th): they ran next to
80 other test files. Since then they run alone, after the others (`vitest.config.ts`). A failure now deserves a look.

## Where the code is

On the fork: finished work on `ease-focus-parity`, unfinished work on `wip/…`, `main` as upstream.
GitHub runs every check at each push of `ease-focus-parity`.

## Cost

Used until 25 December, 07:00 UTC: 48.5 units, three allowances ([review](process-review.md)).
From 12:40 to 15:15 UTC: about 11 units for the end of F26, F05, F02, F11 and F06. Half of it is the conversation
that coordinates.
