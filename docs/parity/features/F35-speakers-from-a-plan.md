---
id: F35
title: Loudspeakers calculated from a plan
status: done
guide: 'none'
---

# F35 · Loudspeakers calculated from a plan

## Goal

Someone with the plan of a box and the data sheet of its driver, or with a design of Hornresp, gets the
box into the app without another program. The app calculates; people and AIs only fill in what the plan
says. Asked for by the user on 28 December: the readers are beginners to intermediate.

This page is about **subwoofers and bass bins**. Tops with several ways, from the proof of concept in
`docs/parity/poc-recipes.md`, are F39.

## Behaviour

- **Loudspeaker library, "Build from a plan".** Three questions: which driver, which box, how big outside.
  Boxes: closed, bass reflex, front-loaded horn (closed or vented chamber), tapped horn, back-loaded horn.
- **The driver** is typed as data sheets print it. Needed: Fs, Sd, Re, and either Bl with Mms, or Qes with
  Vas. Figures that contradict each other by more than 15 % are named: mostly a typing mistake.
- **The result** follows the typing: curve, loudest level and what sets it (power or travel of the cone),
  and what to check: box smaller than its air inside, port too small, range beyond the calculation.
- **A recipe or a Hornresp design** can be pasted or dropped. It fills in the form; nothing is added unseen.
  A design with parts the app cannot calculate is refused, and the text names the part.
- **Change it later.** The loudspeaker keeps its recipe, in the project and in its file. "Change" in the
  catalog opens the form again and replaces the loudspeaker where it stands.
- Empty means "I don't know", as in F34: a typical value is taken, labelled and named in the notes.

## Data model

- Recipe `wss-recipe-v1`, JSON, units in the names of the fields: `name`, `maker?`, `links?`, `sizeCm?`,
  `bandHz?`, `driver`, `box`, `assumed?` (sentences: what the plan did not say). See `recipe.ts`.
- `SpeakerDefinition.recipe?`: absent for every other loudspeaker. Damaged: left out, the rest opens.
- `MaxLevelFacts` from power gets `travelVolts?`: noise voltage at which the cone reaches its Xmax.

## Contract

`src/library/recipe/`: `box-model.ts` (`solveBox`), `driver.ts` (`settleDriver`), `recipe.ts` (`readRecipe`,
`toBoxNetwork`), `hornresp-design.ts` (`readHornrespDesign`), `recipe-speaker.ts` (`calculateRecipe`).
`importSpeakerArrayBuffer` takes recipes and designs too, so the MCP server does.

## Reference method

- Closed and reflex box: closed-form Thiele and Small responses.
- Results that Hornresp 55 exported, from a public MIT project, against the same parameters.
- Travel limit: peak of continuous noise = twice its effective value; effective value = root of the mean
  square of the calculated travel per volt, evenly over the octaves of the range.

## Acceptance criteria

- [x] AC1: closed and reflex box within 0.2 dB of the textbook formula. (unit)
- [x] AC2: closed, vented, three horn shapes, tapped horn and back-loaded line within 0.1 dB of the
      exports of Hornresp from 20 to 200 Hz, travel and impedance within 1 % (or 0.01 mm). (unit)
- [x] AC3: both ways to describe a driver give the same box within 0.1 dB; contradicting figures are
      named. (unit)
- [x] AC4: a design record of Hornresp gives the curve that Hornresp exports for it; unknown parts are
      refused by name. (unit)
- [x] AC5: the loudest level is the lower of power and travel, and says which. (unit)
- [x] AC6: the level in the app equals the calculation, on the floor, within 0.3 dB, and within 0.6 dB at the
      sharp peaks of a tapped horn. (unit)
- [x] AC7: any damaged recipe gives a sentence for the reader, never a crash or a silent guess. (property)
- [x] AC8: type a plan → see the result → add → place → reload → change; paste a recipe; drop a design.
      Keyboard only, and on a phone. (browser)
- [x] AC9: old projects and loudspeaker files open unchanged; recipes survive project and file. (unit)
- [x] AC10: the MCP server adds a loudspeaker from a recipe file. (unit)

## Out of scope

Tops with several ways (F39). Band-pass boxes, passive radiators, filling material, a port between cone and
horn, Paraflex, compound and stubbed horns: refused by name.
Libraries of drivers. Horns in three dimensions. Sharing (F38), instructions for AIs (F36).

## Cycle log

| Step   | Result                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Oracle | Textbook formulas, 9 boxes that Hornresp exported in a public MIT project, and the level that the designer of a tapped horn published.                                                                                                                                                                                                                                                                                 |
| Build  | By the coordinator. The property test hung: an endless loop of F34 on a curve with one very sharp peak, now mended.                                                                                                                                                                                                                                                                                                    |
| Trial  | 32 designs of other people: 22 calculated, 4 refused for a port between cone and horn, 4 for other parts, 2 for a chamber under 0.05 litres, which is allowed now.                                                                                                                                                                                                                                                     |
| Review | One fresh agent, 10 findings, all mended with a test: `1,000` W read as 1 W (in the forms of F34 too), the cone at the wrong joint after a piece was removed, wrong units without a word, a field without effect, a range beyond the calculation, open changes lost, a list that showed another type than the one calculated, a text of 4 KB that took 9 s, a mass in kg not marked, two wrong sentences in the guide. |

**Cost:** one session and one review.

## Retrospective

- An input that two people read differently has to be asked back, not interpreted: L20.
- A number for a property test has to include the shapes that nature does not make: one sharp peak stopped the app for good.
