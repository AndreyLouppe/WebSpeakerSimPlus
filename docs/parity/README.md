# EASE Focus 3 parity pipeline

This fork closes, one feature at a time, the gap between WebSpeakerSim and AFMG EASE Focus 3. The
work runs as a pipeline of sub-agents: each feature goes through the same cycle, and each cycle
leaves behind a check or a rule that makes the next one better.

| File                                   | Role                                                                 |
| -------------------------------------- | -------------------------------------------------------------------- |
| [matrix.md](matrix.md)                 | What EASE Focus 3 does, what WebSpeakerSim does, status in this fork |
| [features/](features/_template.md)     | One spec per feature, with its acceptance criteria and its cycle log |
| [learnings.md](learnings.md)           | Rules learnt from defects, each with the check that enforces it      |
| [STATUS.md](STATUS.md)                 | Where the work stands, what is not verified, what comes next         |
| [process-review.md](process-review.md) | What the first three allowances cost, and what changed since         |
| `.claude/agents/parity-*.md`           | Role definitions of the sub-agents                                   |
| `.claude/skills/parity-cycle/`         | The orchestration of one cycle (`/parity-cycle F07` in Claude Code)  |
| `scripts/gate.mjs`                     | The quality gate (`npm run gate`)                                    |
| `tests/parity/`                        | Legacy lock and pipeline checks                                      |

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

This is the **full cycle**, for what changes a computed number, a unit or a file format. What only
shows or edits existing values takes the **short cycle**: the coordinator writes the spec in half a
page, the builder writes the tests from its acceptance criteria, and a fresh reviewer checks once. In
doubt, the full cycle.

## Budget

Everything runs on one usage allowance per five hours, shared with the user. `npm run agents:usage`
counts in units, the price of a million input tokens: an allowance holds about 18.

- **Read the allowance before each step** (the `rate_limit_event` of the session gives the share used
  and the time of the reset). Below 70 %, start the next step. From 70 %, only finish what is open.
  From 85 %, commit, write [STATUS.md](STATUS.md) and stop. From 75 % of the weekly allowance, no
  restart without the word of the user.
- **Finish before starting.** At most two features open and two agents at work.
- **One agent, one deliverable.** The next step starts a new agent, which reads files, not memories.
  An agent is not resumed after a pause, nor with more than 150,000 tokens of context.
- **The coordinator does not build.** It writes short briefs, reads reports and `git diff --stat`, and
  opens only the lines it has to judge.
- **Short outputs.** At most about 100 lines per command: long output goes to a file, then `tail` or
  `grep`. Read the lines needed, not the file.
- **Every cycle log has a "Cost" line.** Target: 4 units for the full cycle, 2 for the short one.

## When something fails

- **The allowance runs out.** Nothing runs until the reset, not even a message. So an agent commits on
  its own branch after each step (`wip: …`) and writes its findings to a file as it goes. Work of an
  agent that was cut is not reviewed: read its diff and run its tests before using it. What it already
  measured is in its transcript: read that before paying for the same work again.
- **A command fails.** Find the cause and fix it. Twice the same cause: stop, and report it with the
  output. Never run a command again unchanged, hoping that it passes.
- **A test fails now and then.** It is a defect. Run it alone ten times, find the race, write it down.
- **A command hangs.** Every long command has a time limit. The gate drops a browser lock older than
  ten minutes, and says when it waits for one.
- **Access is refused.** Check that the target exists, then tell the user the exact step to take. Do
  not ask twice.
- **An agent says that it is done.** Believe `npm run gate -- --verify`, `cmp` on the reference tests
  and the diff, not the report.
- **Something said turns out wrong.** Correct it where it was said, and say that it was wrong.

## What the user can see

Every merge pushes `ease-focus-parity` to the fork, every stop pushes the open branches as `wip/…`.
`main` stays equal to upstream, and nothing is ever pushed there.

[STATUS.md](STATUS.md) changes with every merge and every stop; `npm run parity:status` refuses when it
and the matrix disagree about what is open. A report always separates what was
verified, and how, from what was not; it gives the cost, and what waits for the user.

## Restart after the usage limit

Nothing can be scheduled once the limit is reached, so the restart is scheduled in advance. With the
first step of each allowance, the coordinator schedules two messages to its own session: three minutes
after the reset, and one hour later in case the first one fails. The message says to read the
allowance, schedule the next pair, open STATUS.md and go on with its "Next step". When nothing is left
to do, both are deleted.

## Rules that never bend

- **Old projects keep opening and keep giving the same numbers.** Every new scene field is optional,
  and its absence means the behaviour from before the fork. `tests/parity/legacy-lock.test.ts` holds
  results computed with the untouched upstream code. Its fixtures are never regenerated.
- **The author of the code is not the author of its proof.** Reference tests and review come from
  separate agents.
- **A green gate belongs to one exact state of the files.** `npm run gate -- --verify` refuses if
  anything changed since.
- **Files: delete only what you made, by name.** Each agent works in its own folder
  `<scratch>/<feature>-<role>/`. Never `rm` the folder above it, never with `*` there, never in another
  worktree. Tools and rigs that must last stand outside the scratch folder (L16).
- **No text copied from the EASE Focus 3 guide.** Features are described in our own words, with the
  section number.

## Running it

```bash
npm run gate              # typecheck, lint, tests, format, build, browser tests
npm run gate -- --fast    # without build and browser tests
npm run gate -- --verify  # is the last full gate valid for the current files?
npm run parity:status     # state of every feature and defects per cycle
```

`tests/parity/random-scenes.test.ts` tries what must hold for every project on 60 new random ones per
test, at each run. When it fails, copy the seed it prints:

```bash
WSS_RANDOM_SEED=<seed> npx vitest run tests/parity/random-scenes.test.ts    # the same projects again
WSS_RANDOM_RUNS=2000 npx vitest run tests/parity/random-scenes.test.ts      # a longer search
```

Such a failure is a defect of the application or of the test, even when the next run passes. Keep its
simplest case as a test of its own.

Two features can be built in parallel in separate git worktrees. Give each worktree its own
`WSS_E2E_PORT`, because the browser tests reuse a server that already listens on the port.
