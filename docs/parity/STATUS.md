# Status

Written on 25 December 2026, 13:35 UTC, and again at every merge and every stop.

**Next step:** read both reviews, correct, merge F05, then F02. Then F11, whose spec is ready.

## Open

### F05 Sub arrays

Built, full gate passed, being reviewed. Branch `wip/F05-sub-arrays`.

- Known and accepted: in other fields, typing a small number is still corrected at each key.
- Next: correct what the review finds, merge.

### F02 Hybrid summation

Built, full gate passed, being reviewed. Branch `wip/F02-hybrid-summation`.

- Not verified: Firefox and Safari.
- Next: correct what the review finds, merge after F05 (both change `mcp/tools/projects.ts`).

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
