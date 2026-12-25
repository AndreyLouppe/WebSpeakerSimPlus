# Status

Written on 25 December 2026, 13:00 UTC, and again at every merge and every stop.

**Next step:** finish F01: short review of what the interrupted one did not reach, then merge.

## Open

### F01 Map bandwidth

Built, review interrupted. Branch `work/f01`.

- Verified: full gate; at most 0.13 dB from a dense reference at 3,351 points; old projects give the
  same numbers.
- Not verified: the interface by someone other than the builder.
- Next: that review, then merge.

### F26 MCP server

Built, reviewed, all 21 defects corrected. Branch `work/mcp`.

- Verified: its unit, protocol and figure tests after the corrections, except two that still expect an
  older rule; a blind trial by an agent that did not know the code (89 calls, 6 refused, three requests
  answered).
- Not verified: full gate since the last corrections, real GLL and CLF files, Windows, macOS.
- Next: merge after F01, whose solver it uses; the last reference tests; full gate.

## Paused

- **F05 Sub arrays.** Spec and reference tests ready, code half written, not reviewed. Branch `work/c`.
- **F02 Hybrid summation.** Spec and reference tests ready. Branch `work/a`.
- **F06 Group editing.** Draft of a spec, too long. Branch `work/specs`.
- **F11, F12, F13 Pictures, report, layout picture.** Specs ready, merged.

## Merged

- **F03 Distribution graph.** Full gate and review.

## Waits for the user

- The fork on GitHub cannot be reached. Until then, everything lies in this container, in bundles sent
  at every merge, and the continuous integration has never run.

## Cost

Used until 25 December, 07:00 UTC: 48.5 units, three allowances ([review](process-review.md)).
