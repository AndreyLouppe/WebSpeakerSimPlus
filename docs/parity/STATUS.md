# Status

Written on 26 December 2026, 18:15 UTC, and again at every merge and every stop.

**Next step:** F29 in `work/f29` (`/home/user/wss-d`): screen part, review, merge. Then stop: on 26 December, the user asked for no new feature after F15 and F29. F16 to F25 wait for the user's word.

## Open

F29, broadband maps with a precision that can be set, is in `work/f29` (`/home/user/wss-d`).

## Merged

- **F30 Bands of line arrays right off the axis.** Full gate and review. Slower than the target in two unusual cases ("Known limits" of its spec). F29 changes the
  same solver: whoever merges second must run the tests of both. Not tried: imported GLL and CLF boxes, a real phone, Firefox, Safari.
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

## Known, waits for the user

**A broadband map is uneven by calculation.** It adds up one pure tone per 1/3 octave, a microphone 241
frequencies. Against 6000 frequencies, at 24 places in three demos and a festival rig: map in dBA −2.1 to
+1.5 dB (mean −0.12 to +0.22), microphone −0.6 to +0.3 dB. In dBZ both are within 0.35 dB. So the average holds, and
the share within ±3 dB is estimated from a map that is too spotty. It was so before the fork. The exact sum of F01 could be used, but
the figures of old projects would change: the user decides.

On a phone held upright, the maps are 45 px wide and the menus of the top bar lie under other buttons.
Sideways, all can be reached. It was so before the fork.

## Watched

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
