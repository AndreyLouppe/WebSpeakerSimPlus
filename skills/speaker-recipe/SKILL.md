---
name: speaker-recipe
description: Turns the plan of a loudspeaker (subwoofer, bass bin, horn, top with several ways) and the data sheets of its drivers into a recipe, a short JSON text from which WebSpeakerSim calculates response, coverage and loudest level. Use it when somebody has a plan, a drawing, a picture or the names of the parts and wants the loudspeaker in WebSpeakerSim.
---

# Write a loudspeaker recipe

Your task: turn a plan and the data sheets of the drivers into one **recipe**, a JSON text. The app WebSpeakerSim calculates the loudspeaker from it. You
calculate no loudspeaker: you read figures, convert units, and say where each figure comes from.

The person may be a beginner. Use short, plain words, in their language.

## Steps

1. **Collect.** You need the plan (picture, PDF, page or sizes) and the exact model of each driver. For a top also the horns, and the crossover
   frequencies. For a bass box also the range in which it is used, such as 40 to 100 Hz: the loudest level depends on it. What is missing, ask for once, in one short message. When the person does not know it, go on and write it into `assumed`.
2. **Get the data sheet** of each driver, from its maker if you can. If you cannot open it, ask the person to paste the Thiele-Small figures or to send
   the sheet. A search result that quotes the sheet will do, with a line in `assumed`. Nothing from memory: many drivers have similar names and different
   figures.
3. **Choose the type of box** (see "Which box?" below). If it is none of these, say so and write no recipe.
4. **Measure the plan.** Net volumes in litres, areas in cm², lengths in cm. A drawing without sizes needs one real size from the person, such as the width
   outside: with it you can read off the others, as guesses. Without any, or from a picture at an angle, write no recipe: name the sizes that you need.
5. **Write the recipe** in the format below. Only fields that are listed there: the app refuses any other. Leave out a field that you do not know.
6. **Go through "Common mistakes"** and correct the recipe.
7. **Check it.** If you have a tool `build_speaker`, call it with the recipe, and correct what it says. Otherwise the person pastes your answer into the app
   and brings back what it says.
8. **Answer** with what you assumed (a few lines), then the whole recipe in one block of code, and at the end where it goes: "Copy this whole answer into WebSpeakerSim,
   under Loudspeaker library, Build from a plan." When an error comes back, correct it and answer with the whole recipe again under the same name, not with a part.

## Honest figures

- Every page or file you took figures from goes into `links`, or into `link` of the driver. Only web addresses, and only those that you have opened or
  that the person gave you.
- Every guess, estimate and size read off a picture goes into `assumed`, in one short sentence each, with the figure: `Port length: 25 cm, read off the drawing.`
  So does a part of the box that you leave out. What is printed on plan and data sheet does not: the list is for what the person should check.
- A figure that you did not find and that the recipe can do without stays out. The app then takes a usual value and says so.
- Two sources that disagree: take the maker's, and say so.
- A plan drawn for another driver than the person has: use the figures of their driver, say so in `assumed`, and tell them to check the hole and the depth.

## Which box?

| The plan shows                                                                      | `type`                                     |
| ----------------------------------------------------------------------------------- | ------------------------------------------ |
| Driver on a sealed box                                                              | `closed`                                   |
| Driver in the front of a box with a port or slot from the same chamber              | `reflex`                                   |
| A horn in front of the cone, a closed or ported chamber behind it (also W-bins)     | `front-horn`                               |
| One folded horn, both sides of the cone play into it, at its start and near its end | `tapped-horn`                              |
| The cone plays straight to the front, and its back into a long horn (scoop)         | `back-horn`                                |
| Two or more ranges, each with its own driver, and crossovers between them           | no `type` at the top: a recipe with `ways` |

Not possible yet: band-pass boxes, passive radiators, Paraflex, compound horns, a port between the cone and its horn, damping material.

## How to measure a horn

- **Does the plan show the horn unfolded, with lengths and heights printed along it?** Use these figures, and do not measure the folded drawing. Each printed
  height times the inner width of the box is one area.
- Otherwise draw a line through the middle of the horn, from its narrow start to the mouth. Cut it into 2 to 6 pieces, wherever it bends or its walls change.
- For each piece: the area at its end, and its length **along that line**. Area is inner width times the distance between the walls, square to the line.
- `joint 0` is the start of the horn, `joint 1` the end of the first piece, and so on. `coneAt` says at which joint the cone plays into the horn: where the
  middle of the cone is. Put a joint there.
- **Tapped horn: two joints.** One side of the cone plays in near the closed, narrow end (mostly joint 1), the other side near the mouth (mostly the last joint
  but one). Between the two lies most of the horn, its whole way around the box. If yours are close together, you have picked a wrong one: without that way the
  box has no bass.
- Two equal paths, left and right of the driver, are one: add their areas, take one length.
- Take off the thickness of the wood: plans often give outer sizes.
- The air between the cone and the horn is `frontChamber`: the hole in the baffle, and the hollow of the cone if it faces the horn. Plans rarely name it: leave it
  out then.
- `sizeCm` is the outer size. Take the largest figure of each view, the one over the whole box.

## A screen of Hornresp in place of a plan

Many builders post the input window of the program Hornresp. It holds all that the recipe needs. A comma there is a decimal point. If the person has the program,
`File > Export > Hornresp Record` is better still: the app reads that file by itself, without you.

| On the screen                                | In the recipe                                                                                                                                               |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `S1`, `S2`, `S3` … in cm²                    | Areas of the pieces: from `S1` to `S2`, from `S2` to `S3`, and so on. A piece with a length of 0 is not there.                                              |
| `Con`, `Par`, `Exp` beside them, in cm       | Length of that piece; its `shape` is `conical`, `parabolic` or `exponential`                                                                                |
| `Sd`, `Bl`, `Re`, `Le`, `Rms`                | The same, in the same units                                                                                                                                 |
| `Cms` in m/N                                 | Times 1000: `7.13E-05` is `"cmsMmPerN": 0.0713`                                                                                                             |
| `Mmd`                                        | `mmdG`, not `mmsG`                                                                                                                                          |
| `Nd`, `OD`, `TH`                             | `count`; `2S` is 2 with `"wiring": "series"`. `OD`: `"coneAt": 1`. `TH`: a `tapped-horn` with `"coneAt": [1, number of pieces less 1]`                      |
| `Vrc` in litres                              | `rearVolumeL`. 0: the back of the cone plays into the open, a `back-horn`                                                                                   |
| `Ap`, `Lpt`                                  | Port of the rear chamber: `areaCm2`, `lengthCm`                                                                                                             |
| `Vtc` in **cm³**, `Atc` in cm²               | `frontChamber`: `Vtc` divided by 1000 is `volumeL`, `Atc` is `areaCm2` if it is smaller than the cone. In a `back-horn`: `rearVolumeL`. `Vtc` 0: no chamber |
| `Ang`, `Eg`, `Rg`, `Fta`, `Fr`, `Tal`, `Lrc` | Not needed                                                                                                                                                  |
| `Ap1`, `CH`, `PH`, `Vc1`, `Sp`               | Not possible yet                                                                                                                                            |

Hornresp has no power, no Xmax and no nominal impedance on that screen: take `powerW`, `xmaxMm` and `ohm` from the data sheet. When the person uses another
driver than the one on the screen, take **all** figures of the driver from its own sheet.

## Common mistakes

- **mm, inches and feet.** An inch is 2.54 cm, a square inch 6.45 cm², a cubic foot 28.3 litres. Plans are mostly in mm, recipes in cm. `Sd` of 0.1225 m² is 1225 cm².
- **Numbers** are written `1800` and `2.5`: no comma, no unit.
- **A side taken for an area.** A slot of 15 by 40 cm is 600 cm². A round port of 10 cm across is 79 cm². Several ports: all areas together.
- **Gross volume.** Take the driver (5 to 10 litres for 18 inch), ports and braces off, unless the plan says net.
- **Peak power.** `powerW` is the `AES`, `RMS` or `nominal` one, the lowest on the sheet. `Program` is twice that, `peak` four times. Some makers call the
  program power "continuous": that is not the one.
- **One driver or all.** The figures in `driver` are those of one driver, `count` says how many. Volumes, areas and ports are those of the whole box.
- **Xmax** is one way, in mm. Halve a figure that is given peak to peak.
- **Angles** are full angles: 90 means 45 to each side. Across comes first, then up and down.
- **Sensitivity** at 1 W, not at 2.83 V: add 3 dB at 4 ohm, take off 3 dB at 16 ohm. At 8 ohm it is the same.
- **Two drivers in one way** with `level` or `curve`: the sheet shows one. In parallel add 6 dB and halve `ohm`, in series add nothing and double it. `powerW` is
  twice that of one.
- **A horn without its driver.** The level of a compression driver is that on its horn. Name the horn of the sheet in `assumed` if it is another one.
- **A horn without a sheet.** Ask for its angles, and for the width and height of its mouth with a ruler. Leave out what nobody knows, never guess the angles.
- **A sheet of another model** than the one named: say so first, and do not use it.

# Format

One JSON object. All fields and limits, and three whole examples, follow below this text. Where this is installed as a skill, they are in the files `format.md`
and `examples/` beside it. The names and figures of the examples are made up: never copy a figure from them.
