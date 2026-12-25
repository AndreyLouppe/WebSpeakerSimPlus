# Status

Written on 25 December 2026, 14:30 UTC, and again at every merge and every stop.

**Next step:** build F06 on `work/f06`, then F27, its second part.

## Open

### F06 Group editing

Spec cut in two (F06, F27). Being built, short cycle. Branch `wip/F06-group-editing`.

- Not verified: everything.
- Next: review, merge.

## Paused

- **F27 Stack, space and mirror boxes.** Draft of a spec, after F06.
- **F12, F13 Report, layout picture.** Specs ready, merged.

## Merged

- **F11 Picture export.** Full gate and review. Not tried: Firefox, Safari, touch.
- **F02 Hybrid summation.** Full gate and review. Not tried: Firefox, Safari, a real GLL file.
- **F05 Sub arrays.** Full gate and review. Known: older number fields still correct a small number at each
  key.
- **F26 MCP server.** Full gate, review and blind trial. Not tried: real GLL and CLF files, Windows, macOS.
- **F01 Map bandwidth.** Full gate and review. The review found narrow equaliser filters 1.9 dB off;
  fixed.
- **F03 Distribution graph.** Full gate and review.

## Found, to be decided by the user

"Auto Time-Alignment" of the application (code of upstream) replaces the delay of the target group, as
meant. But it brings first arrivals together and leaves out the delay of the filters: on a system in
three ways, 3.9 dB lost at 175 Hz, where the phase method of the MCP server loses nothing. It also
ignores an inverted polarity of the reference group, which is a defect.

## Watched

`F01-speed` failed once on 25 December: 3 octaves took 428 ms instead of 185 ms, while another agent was
working. Not seen again in 22 fresh processes and 8 runs of the test. Cause unknown. If it comes back,
look for calculation code that the JavaScript engine leaves slow.

## Where the code is

On the fork: finished work on `ease-focus-parity`, unfinished work on `wip/…`, `main` as upstream.
GitHub runs every check at each push of `ease-focus-parity`.

## Cost

Used until 25 December, 07:00 UTC: 48.5 units, three allowances ([review](process-review.md)).
From 12:40 to 14:30 UTC: about 9 units for the end of F26, F05, F02 and F11. Half of it is the conversation
that coordinates.
