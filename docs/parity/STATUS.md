# Status

Written on 25 December 2026, 18:35 UTC, and again at every merge and every stop.

**Next step:** finish F13 on `work/f13` (worktree `wss-b`), then F04, F07 to F10, F14 to F25, by the matrix.

## Open

### F13 Layout pictures

Full cycle: it changes the project file. Branch `wip/F13-layout-pictures`. Built in two parts: first the
model, storage, project file and drawing; then the import, the inspector and the gestures.

- Part 1 (model, storage, project file, drawing) built, gate passed. Part 2 is being built.
- Not verified: no review yet.

## Merged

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

On 25 December, the user asked to correct "Auto Time-Alignment" right after F27: done, as F28.

## Watched

`F01-speed` failed once on 25 December: 3 octaves took 428 ms instead of 185 ms, while another agent was
working. Not seen again in 22 fresh processes and 8 runs of the test. Cause unknown. If it comes back,
look for calculation code that the JavaScript engine leaves slow.

## Where the code is

On the fork: finished work on `ease-focus-parity`, unfinished work on `wip/…`, `main` as upstream.
GitHub runs every check at each push of `ease-focus-parity`.

## Cost

Used until 25 December, 07:00 UTC: 48.5 units, three allowances ([review](process-review.md)).
From 12:40 to 15:15 UTC: about 11 units for the end of F26, F05, F02, F11 and F06. Half of it is the conversation
that coordinates.
