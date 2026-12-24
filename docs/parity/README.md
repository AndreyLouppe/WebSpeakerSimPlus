# EASE Focus 3 parity pipeline

This fork closes, one feature at a time, the gap between WebSpeakerSim and AFMG EASE Focus 3. The
work runs as a pipeline of sub-agents: each feature goes through the same cycle, and each cycle
leaves behind a check or a rule that makes the next one better.

| File                               | Role                                                                 |
| ---------------------------------- | -------------------------------------------------------------------- |
| [matrix.md](matrix.md)             | What EASE Focus 3 does, what WebSpeakerSim does, status in this fork |
| [features/](features/_template.md) | One spec per feature, with its acceptance criteria and its cycle log |
| [learnings.md](learnings.md)       | Rules learnt from defects, each with the check that enforces it      |
| `.claude/agents/parity-*.md`       | Role definitions of the sub-agents                                   |
| `.claude/skills/parity-cycle/`     | The orchestration of one cycle (`/parity-cycle F07` in Claude Code)  |
| `scripts/gate.mjs`                 | The quality gate (`npm run gate`)                                    |
| `tests/parity/`                    | Legacy lock and pipeline checks                                      |

## One cycle

1. **Spec** (`parity-spec`). Reads the EASE Focus 3 guide section, the code and the learnings.
   Writes the contract: behaviour, data model, function signatures, reference method, acceptance
   criteria.
2. **Oracle** (`parity-oracle`). Writes the tests from the spec alone, before the feature exists.
   Expected values come from closed-form physics or from a separate brute-force calculation, never
   from the solver under test.
3. **Build** (`parity-builder`). Implements until the gate is green. May not edit the oracle tests:
   a test believed wrong is reported with evidence.
4. **Review** (`parity-reviewer`). A fresh context tries to break the result: own numerical
   cross-checks, old project files, undo, reload, narrow screens, speed. Reports defects with a way
   to reproduce them. The builder fixes, the reviewer checks again.
5. **Retrospective** (`parity-retro`). For every defect found after step 3: which check would have
   caught it earlier? The answer becomes, in this order of preference, a test, a gate step, a line
   in a role file, or a rule in the learnings.

Then the feature is committed with its spec, tests, documentation and learnings.

## Rules that never bend

- **Old projects keep opening and keep giving the same numbers.** Every new scene field is optional,
  and its absence means the behaviour from before the fork. `tests/parity/legacy-lock.test.ts` holds
  results computed with the untouched upstream code. Its fixtures are never regenerated.
- **The author of the code is not the author of its proof.** Reference tests and review come from
  separate agents.
- **A green gate belongs to one exact state of the files.** `npm run gate -- --verify` refuses if
  anything changed since.
- **No text copied from the EASE Focus 3 guide.** Features are described in our own words, with the
  section number.

## Running it

```bash
npm run gate              # typecheck, lint, tests, format, build, browser tests
npm run gate -- --fast    # without build and browser tests
npm run gate -- --verify  # is the last full gate valid for the current files?
npm run parity:status     # state of every feature and defects per cycle
```

Two features can be built in parallel in separate git worktrees. Give each worktree its own
`WSS_E2E_PORT`, because the browser tests reuse a server that already listens on the port.
