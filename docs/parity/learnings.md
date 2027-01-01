# Learnings

Rules learnt from defects and from surprises, newest last. Every agent reads this file before it
starts. A rule stays only if it names what enforces it and if it is still useful: merge, rewrite or
delete freely. Keep the file under 40 rules.

Each rule has three parts: the rule, **Why** (what happened), **Enforced by** (test, gate step, role
file, or "reading this file").

## Data and compatibility

- **L01. New scene fields are optional, and code reads them through one resolver function that holds
  the default.** **Why:** `workspace-session.ts` and `session-storage.ts` return the parsed scene as
  is, without filling anything in, so `scene.newField.x` crashes on every project saved earlier.
  **Enforced by:** `tests/parity/legacy-lock.test.ts`.
- **L02. Do not add values to an existing enumeration of the project format; add an optional field
  beside it.** **Why:** the validator in `stagebus/contracts` cannot be changed and rejects unknown
  values of `bandSelection.kind`, `bandSelection.weighting`, `bandSelection.spectrumShape`,
  `subArrays[].mode`, `surfaces[].role`, `colormap.rangeMode`, `colormap.palette`,
  `colormap.isolineStepDb` and speaker `category`. It ignores unknown fields, so new fields and new
  top-level lists are safe, and upstream still opens the file. **Enforced by:** the round trip
  required in every spec that touches the data model.

- **L07. Nothing waits (`await`) between reading a project file and writing it.** What takes time, such
  as an import, comes before the file is read. **Why:** two edits at the same moment, and the first one
  disappeared without a word. **Enforced by:** `tests/parity/F26-mcp-protocol.test.ts`.
- **L08. A new field of the scene must reach the MCP server**: `mcp/lib/objects.ts` lists what
  `edit_project` accepts, `mcp/lib/warnings.ts` the likely mistakes. **Why:** `edit_project` refuses a
  field it does not know, so a feature stays out of reach of the assistant until it is listed there.
  **Enforced by:** the spec and builder roles.

## Interface

- **L05. A zone can contain no point of the map.** Read in the project whether there is a zone, and in
  the map whether there is a level. **Why:** the coarse map has one point every 1 to 2 m, so a narrow
  zone falls between two of them during a drag, and the distribution graph answered "No audience
  zone". **Enforced by:** `tests/e2e/parity-F03.spec.ts`.
- **L06. What `<wss-chart-panel>` holds is lost when the charts are closed,** because the application
  removes the element. Keep in the store or in the application what must last longer. **Why:** the class
  width came back to its default, against the first version of the spec. **Enforced by:** reading this
  file.
- **L09. The width of a text depends on the fonts of the machine.** Give each row an element that
  shrinks. **Why:** the font "Inter" is not shipped with the application; with a wider one, the last
  button of the top bar left the window at 1280 px, although every test passed here. **Enforced by:**
  the browser tests on GitHub, whose machine has a wide font.
- **L10. A field that is missing can mean something else than its default.** Do not fill in or remove
  optional fields of a project without reading what their absence means. **Why:** a sub array without a
  layer count keeps the box heights of old projects, and the MCP server dropped a count of 1.
  **Enforced by:** `mcp/sub-arrays.test.ts` for this field, the reviewer role for the others.

- **L11. An action that waits keeps what it needs from the moment of the click.** Read the open tab, the
  framing and the texts before the first `await`, and send its message from the window: the element may
  be gone. **Why:** a picture asked for on one chart tab showed the next one, and closing the charts
  hid the message. **Enforced by:** `tests/e2e/parity-F11.spec.ts`.

- **L12. Say what an action does to what was not chosen.** When it changes one part of a system, compute
  the effect on the parts that work with it, also on those that are switched off now, and move them along or name them. **Why:** aligning the front
  half of a cardioid with the tops showed a gain, and sent the bass to the back; it came back when the other half was muted. **Enforced by:**
  `group-alignment.test.ts` for alignment, the brief of the reviewer (tasks of a sound engineer) elsewhere.

- **L13. A readout serves a decision: test the decision, not only the number.** Name what the reader will
  do with it, and try the case where a right number leads to the wrong choice. **Why:** the levels against
  distance were exact, and the band that the guide advised hid the missing highs of the first rows.
  **Enforced by:** the spec role asks for the decision, the brief of the reviewer for the trial.
  An advice shown to the reader names the whole setting, and the review follows it: "look at 4 kHz" opened a
  pure tone, whose interference hid the coverage (F08).

## Tools

- **L14. Prove that a new kind of test can fail.** Put a few defects into a copy of the sources and see
  that each is caught, before trusting a green result. **Why:** the first random tests passed at once;
  three of seven defects went unseen, one because the test asked the function under test where its points
  were, and failures were listed as passed because `fc.assert` was not awaited. **Enforced by:** the
  first test of `random-scenes.test.ts` for the tool, the reviewer role for the laws.
- **L15. Type into a field key by key.** Playwright's `fill` sets the text in one go and never passes through
  `-`, `-0` or `1.`. **Why:** every number field turned a typed `-0.5` into +0.5, and 119 browser tests were
  green. **Enforced by:** `tests/e2e/number-fields.spec.ts`; a new field needs `keyboard.type`.
- **L16. Delete only what you made, by name.** Several agents share one scratch folder: work in
  `<scratch>/<feature>-<role>/`, and never remove the folder above it or use `*` in it. **Why:** one agent's
  `rm -rf <scratch>/*` at its end took the review rig, the notes and the tools of all others, in the
  middle of a review. **Enforced by:** the "Files" rule in `docs/parity/README.md`, which every brief names; tools
  and rigs that must last stand outside the scratch folder.
- **L17. What measures time runs alone.** **Why:** speed tests next to 80 other files failed three times in two days, and each time
  "alone it passes" ended the search. **Enforced by:** the project `speed` in `vitest.config.ts`; name such a file `*-speed.test.ts`.
- **L18. Follow the advice before you print it.** **Why:** "more boxes, or a higher array" made the hole deeper each time in the review of
  F15, and the values offered for saving left out the height that they were made for. **Enforced by:** for each sentence that tells the user
  what to do, a test that does it and looks whether the figure gets better.
- **L19. A reader of a foreign format is proven by foreign files only.** **Why:** our own test file had the same wrong layout and the same
  turned axes as the reader, so every real horn lay on its side with all tests green (F32). **Enforced by:** before "done", real files with facts
  that are printed elsewhere (angles, size, level); what they showed goes into a test file of our own.
- **L20. Ask back when two people would read an input differently.** `1,800` is 1800 or 1.8, `12 x 40 x 30` an area or a volume. **Why:** a power
  of `1,000` W was taken as 1 W and the level came out 29 dB too low without a word, in F34 and F35. **Enforced by:** `checkNumber()` and
  `readPlanDraft()` refuse it and name the number that they think was meant; a new form takes its numbers through them.
- **L21. What a file can hold goes through its form unchanged, proven with random files.** **Why:** the form of F39 dropped the power of a way,
  its place of measurement, a high cut and angles without a word, so that "Change" and "Save" changed the sound. **Enforced by:** `loses nothing
that a recipe can hold` in `top-draft.test.ts`; a new field of a recipe goes into its generator.
- **L22. Give instructions for an AI to fresh agents before the review, the smallest model included.** **Why:** the large model hid a gap in
  the text of F36: the small one read all sizes right, put the cone at the wrong joint, and the app calculated a subwoofer without bass without a
  word. Compare with known values, and turn a typical misreading into a warning of the app. **Enforced by:** the trial in
  [F36](features/F36-recipes-by-an-ai.md), to be repeated when the text changes in substance.

- **L03. Run checks through `npm run gate`, not one by one.** **Why:** the browser tests fail with
  "Executable doesn't exist" when Playwright does not find its own download; the gate points it to the
  preinstalled Chromium. **Enforced by:** `scripts/gate.mjs`.
- **L04. One `WSS_E2E_PORT` per worktree.** **Why:** `resolveE2eServer` reuses any server that serves
  this application on the port, so a second worktree would silently test the code of the first one.
  **Enforced by:** `playwright.config.ts` reads the variable; the cycle skill sets it.
