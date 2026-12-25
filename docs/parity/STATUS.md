# Status

Written on 25 December 2026, 13:14 UTC, and again at every merge and every stop.

**Next step:** finish F05 (controls, browser tests, review, merge) and F02 (build, review, merge).

## Open

### F05 Sub arrays

The calculation and the drawing are built and pass their reference tests; the controls are being built.
Branch `wip/F05-sub-arrays`.

- Not verified: the interface, and everything by someone other than the builder.
- Next: browser tests, review, merge.

### F02 Hybrid summation

Spec and reference tests ready, being built.

- Not verified: everything.
- Next: build, review, merge.

## Paused

- **F06 Group editing.** Draft of a spec, too long. Branch `wip/F06-spec`.
- **F11, F12, F13 Pictures, report, layout picture.** Specs ready, merged.

## Merged

- **F26 MCP server.** Full gate, review and blind trial. Not tried: real GLL and CLF files, Windows, macOS.
- **F01 Map bandwidth.** Full gate and review. The review found narrow equaliser filters 1.9 dB off;
  fixed.
- **F03 Distribution graph.** Full gate and review.

## Where the code is

On the fork: finished work on `ease-focus-parity`, unfinished work on `wip/…`, `main` as upstream.
GitHub runs every check at each push of `ease-focus-parity`.

## Cost

Used until 25 December, 07:00 UTC: 48.5 units, three allowances ([review](process-review.md)).
