---
id: F36
title: Recipes written by an AI
status: done
guide: 'docs/user-guide.md, “Let an AI read the plan”'
---

# F36 · Recipes written by an AI

## Goal

Somebody has a plan, a picture of it or the names of the parts, and an AI of their choice. They give the AI our instructions, get a
recipe back, paste it into the app, and see what is known and what was assumed. Step 3 of the user's plan of 28 December.
Users are beginners to intermediate.

## Behaviour

- **`Copy instructions for an AI`** stands in "Build from a plan", under "Let an AI fill in the form, or paste a recipe". It copies one
  text that works in any chat, and the three steps around it say what to do: paste it into the AI, send the plan, bring the answer back.
- **The instructions** tell the AI to: ask for the plan and the exact drivers; look up missing figures, or ask for them when it cannot
  open a page; give the source of each figure in `links` or `link`; put every guess into `assumed`, never into a figure without a word; answer
  with one JSON block; and check the list of common mistakes (cm and mm, area and side, half and full angles, peak and continuous power,
  one driver and all drivers, `1,800`).
- **The answer of an AI is accepted as it comes:** the JSON inside a code block or between sentences is found. An error message can be copied back
  to the AI as it is, with `Copy this for the AI` beside it.
- **MCP tool `build_speaker`:** takes a recipe as an object or a file and answers like the form: level, what sets it, range, what the app took by
  itself, warnings, or the wrong fields. On request it saves the loudspeaker as a file or adds it to a project.

## Design

- **One source of text:** `skills/speaker-recipe/SKILL.md` (steps, rules, mistakes), `format.md` (fields, units, limits) and `examples/`. The app bundles
  the same files (`?raw`), so that the skill and the button never differ.
- **Examples:** one reflex box, one tapped horn, one top with three ways, with made-up names and round figures. No copied plan, no data sheet.
- `calculateDraft()` with its words moves out of `src/ui/inspectors/any-draft.ts` into `src/library/recipe/`, for form and MCP server.
- Nothing is sent anywhere by the app: the user carries the text.

## Acceptance criteria

- [x] AC1: every example is read by `readRecipe()` and calculated without a warning. (unit)
- [x] AC2: every field that the reader knows, and every limit of `RECIPE_LIMITS`, stands in `format.md`; a new field without a line there fails. (unit)
- [x] AC3: a recipe inside a code block, after a sentence or with typographic quotes is read; two recipes in one answer are both opened. (unit)
- [x] AC4: the button copies the whole text; without permission for the clipboard, the text can be selected by hand. Keyboard, phone. (browser)
- [x] AC5: `build_speaker` gives the same figures as the form, names wrong fields, and writes only when asked to. (unit)
- [x] AC6: **trial:** a fresh AI with only the skill and one public plan writes a recipe that passes without help; the same with a smaller
      model, and once more with a plan that lacks sizes: the gaps have to be in `assumed` or asked for. Results and cost go into the cycle log.

## Out of scope

The public site (F37) and the shared library (F38): they publish something and wait for the user's word. Reading a plan inside the app.

## To start with

- Worktree `/home/user/wss-f36`, branch `work/f36`, on the fork as `wip/f36`, from `ease-focus-parity` a42659d. In a new container: clone the
  fork, `npm ci`, `export WSS_E2E_CHROMIUM_PATH=/opt/pw-browsers/chromium`.
- Places: `src/ui/inspectors/plan-form.ts` (paste field), `any-draft.ts`, `speaker-library-modal.ts` (`readPastedPlan`),
  `src/library/importers/index.ts` (`readPlanText`), `mcp/tools/projects.ts` (`list_speakers` as a pattern), `mcp/plan-files.test.ts`.
- Order: move `calculateDraft`, write skill and examples with AC1 and AC2, reading of answers, button, MCP tool, trial, docs, review, gate.
- Welcome from the user, not needed: their own skill `caissons-webspeakersim`, a plan with sizes for the third box, the processor settings of the top.

## Cycle log

| Step   | Result                                                                                                                                                         |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build  | By the coordinator. Reader of answers, instructions, form, `build_speaker`. Written before the trial; the trial changed the text four times and the app twice. |
| Trial  | Seven fresh agents with the text and one box each, see below.                                                                                                  |
| Review | One fresh agent: no blocker, 3 major and 9 minor findings, all fixed, see below.                                                                               |

### Trial

The agents got the instructions as text and the material a person would send: no repository, no `build_speaker`, no answer to their questions.

| Box                                                                      | Model  | Result against the known values                                                                                                 |
| ------------------------------------------------------------------------ | ------ | ------------------------------------------------------------------------------------------------------------------------------- |
| Tapped horn, published plan as PDF, driver by name                       | large  | Within 0.6 dB from 31 to 100 Hz of the designer's own Hornresp figures, same loudest level (123.4 dB), with the same range      |
| The same                                                                 | small  | Sizes right, cone at the wrong joint: no bass, 115.9 dB. The text did not say how to find the joint, and the app did not notice |
| The same, text corrected                                                 | small  | Like the large model: 123.4 dB                                                                                                  |
| Kick, picture of the Hornresp window, another driver from its data sheet | small  | The same curve and level as the recipe of the coordinator (128.5 dB)                                                            |
| Three-way top, data sheets as PDF, one of them for the wrong horn        | middle | Curves within 1 dB of those read by the coordinator. Noticed the wrong sheet and a misprint in another                          |
| Picture at an angle without sizes                                        | small  | First run did not open the picture: not counted. Second run: no recipe, no invented figure, asks for one outside size           |

What it changed:

- **Text:** how to find the joints of the cone, unfolded plans, the Hornresp window, sheets for another model, one real size for a drawing without any,
  the range in which a bass box is used, a short list of assumptions.
- **App:** a warning when the cone of a tapped horn plays at two places close together (0.14 of the horn in the wrong answer, 0.38 to 0.86 in four
  published ones). A high way without angles gets 90 by 60 degrees instead of a beam of 15: against 28 tops of many makers from 2 kHz up, mostly
  off by a factor of 1.2 to 1.4 (up and down at 2 kHz 1.7), before 1.5 to 4.8.

**Cost:** about 630,000 tokens for the seven agents, most of it their start; one to two minutes each. **Not checked:** chats of other makers, a box
that somebody built and measured, a plan on paper photographed with a phone. All drivers of the horn came from search results, because the data sheet of the
maker could not be opened from here.

### Review

- **Major.** A damaged recipe disappeared without a word when a whole one stood in the same text, so an old version could be taken for its correction. A
  refused recipe stayed in the queue of the form behind its correction. The text did not say that two drivers in one way are 6 dB louder than the one on
  the sheet.
- **Minor.** `build_speaker` left out what the calculation takes by itself for a bass box, and wrote a file before it found the project read-only. The
  examples of the instructions counted in the error for a whole chat. A shortened example in a sentence refused everything. French quotes with their
  space were not read. Two versions under one name opened both. The note about 90 by 60 degrees came for a dome as well. Two rows about Hornresp and one
  about the front chamber were incomplete.
- **Held:** 27,000 random edits of recipes never changed a figure without a word.
- **Found while fixing,** with texts of two recipes, one of them damaged at random: it was still lost when the damage sat in the line that names the
  format, and the fields behind a brace too many were dropped. Fixed as well; 80,000 such texts now read, replace or name every recipe, and a short run
  of them stays in the unit tests.

**Cost:** about 210,000 tokens. **Not checked:** the trial was not run again after these corrections of the text, which add and shorten lines but change no step.

## Retrospective

- The only wrong recipe of the trial was calculated without a word. What a reader of plans typically gets wrong deserves a warning in the app, not only a line in the text: L22.
- Each of the three major findings was a loss without a word, like the wrong joint of the trial: what a reader leaves out has to be counted against what the
  text holds. The reader now looks for every place where a recipe starts, and each has to be read, replaced or named.
- The text grew with each round and was cut again to 20,000 characters, which a test holds.
