---
name: parity-cycle
description: Runs one full development cycle of the EASE Focus 3 parity pipeline (spec, reference tests, build, review, retrospective, commit) for one feature of docs/parity/matrix.md. Use when asked to continue the parity work, to run the next feature, or for /parity-cycle F07.
---

# One parity cycle

Argument: a feature ID from `docs/parity/matrix.md`. Without one, take the first **planned** row.

You orchestrate and do not build. Sub-agents do the work, each with a fresh context, so give each one
the full path of its role file, the feature ID, the working directory and what the previous step
reported, in 25 lines at most. If the `parity-*` agent types are not available in this session, use a
general-purpose agent and tell it to read and follow `.claude/agents/parity-<role>.md`.

Follow "Budget" and "When something fails" in `docs/parity/README.md`. They decide whether a step may
start, how many agents run, and which cycle a feature takes. The short cycle has no steps 1 and 2: you
write the spec in half a page, and the builder writes the tests.

0. **Start clean.** Restart scheduled, allowance below 70 %, at most one other feature open.
   `git status` is empty, `npm run gate -- --verify` succeeds or a full gate passes.
1. **Spec.** Run `parity-spec`. Read the result yourself: contract exact, absence means yesterday,
   reference independent, criteria measurable. Correct it before going on; an error here costs the
   whole cycle.
2. **Oracle.** Run `parity-oracle`. Check that the tests fail because the feature is missing.
3. **Build.** Run `parity-builder`. Then check two things yourself: `npm run gate -- --verify`, and
   that `git diff` shows no change to the reference tests.
4. **Review.** Run `parity-reviewer` in a new context. Give blockers and majors to a builder with a
   small context (a new one if needed), then check the fixes yourself with the scripts of the reviewer.
   After two rounds without agreement, decide yourself and write why in the cycle log.
5. **Retrospective.** Write it yourself from the list of defects, by the rules of
   `.claude/agents/parity-retro.md`: another agent would cost more than the text.
6. **Commit.** Full gate, `--verify`, then one commit: feature, tests, documentation, learnings, cost.
   Update `docs/parity/STATUS.md` in the same commit.

Two cycles may run in parallel in separate worktrees when their files barely overlap. Copy
`node_modules` with hard links (`cp -al`), and set a different `WSS_E2E_PORT` in each. Rebase the
second branch on the first, run the full gate again, then commit.

Tell the user, per feature: what they can now do, what was verified, what was not.
