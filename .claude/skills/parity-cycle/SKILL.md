---
name: parity-cycle
description: Runs one full development cycle of the EASE Focus 3 parity pipeline (spec, reference tests, build, review, retrospective, commit) for one feature of docs/parity/matrix.md. Use when asked to continue the parity work, to run the next feature, or for /parity-cycle F07.
---

# One parity cycle

Argument: a feature ID from `docs/parity/matrix.md`. Without one, take the first **planned** row.

You orchestrate. Sub-agents do the work, each with a fresh context, so give each one the full path of
its role file, the feature ID, the working directory and what the previous step reported. If the
`parity-*` agent types are not available in this session, use a general-purpose agent and tell it to
read and follow `.claude/agents/parity-<role>.md`.

0. **Start clean.** `git status` is empty, `npm run gate -- --verify` succeeds or a full gate passes.
1. **Spec.** Run `parity-spec`. Read the result yourself: contract exact, absence means yesterday,
   reference independent, criteria measurable. Correct it before going on; an error here costs the
   whole cycle.
2. **Oracle.** Run `parity-oracle`. Check that the tests fail because the feature is missing.
3. **Build.** Run `parity-builder`. Then check two things yourself: `npm run gate -- --verify`, and
   that `git diff` shows no change to the reference tests.
4. **Review.** Run `parity-reviewer` in a new context. Send blockers and majors back to the builder,
   then the fixes back to the reviewer. After two rounds without agreement, decide yourself and write
   why in the cycle log.
5. **Retrospective.** Run `parity-retro` with the list of defects and who found them.
6. **Commit.** Full gate, `--verify`, then one commit: feature, tests, documentation, learnings.

Two cycles may run in parallel in separate worktrees when their files barely overlap. Copy
`node_modules` with hard links (`cp -al`), and set a different `WSS_E2E_PORT` in each. Rebase the
second branch on the first, run the full gate again, then commit.

Tell the user, per feature: what they can now do, what was verified, what was not.
