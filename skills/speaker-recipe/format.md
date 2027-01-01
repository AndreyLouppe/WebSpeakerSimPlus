# Fields of a recipe

“Needed” means that the app refuses a recipe without it.

## The recipe

| Field       | What it is                                                                                | Limits                                  |
| ----------- | ----------------------------------------------------------------------------------------- | --------------------------------------- |
| `format`    | Always `"wss-recipe-v1"`. Needed.                                                         |                                         |
| `name`      | Name of the box, with its driver. Needed.                                                 | up to 400 letters                       |
| `maker`     | Who designed it                                                                           | up to 400 letters                       |
| `links`     | List of the pages of plan and data sheets                                                 | up to 30 texts                          |
| `sizeCm`    | Outer size: `{ "width": 60, "height": 70, "depth": 75 }`. Needed for a top.               | `width`, `height`, `depth`: 5 to 400 cm |
| `bandHz`    | Range in which the box is used: `[38, 110]`. Leave it out if nobody says it.              | 10 to 20000 Hz                          |
| `assumed`   | List of what plan and data sheet did not say, one sentence each                           | up to 30 texts                          |
| `driver`    | Bass box only: the driver. Needed.                                                        | see below                               |
| `box`       | Bass box only: the box. Needed.                                                           | see below                               |
| `ways`      | Top only, in place of `driver` and `box`: 2 to 4 ways, the lowest first                   | see below                               |
| `anglesDeg` | Top only: angles of the whole finished box, `[across, up and down]`. Not those of a horn. | 5 to 360 degrees                        |

## `driver`

The figures of **one** driver, as its data sheet gives them. Needed are `sdCm2`, `reOhm`, `fsHz`, and either `blTm` with `mmsG`, or `qes` with `vasL`. Give all that
the sheet has: the app compares them and finds mistakes. Without `powerW` and `ohm` the loudest level is only a guess, without `xmaxMm` it can be too high.

| Field       | What it is                                                         | Limits       |
| ----------- | ------------------------------------------------------------------ | ------------ |
| `model`     | Maker and model                                                    |              |
| `link`      | Page of its data sheet                                             |              |
| `count`     | Number of these drivers in the box; 1 when left out                | 1 to 16      |
| `wiring`    | `"parallel"` (when left out) or `"series"`                         |              |
| `ohm`       | Nominal impedance                                                  | 0.5 to 64    |
| `powerW`    | Continuous power, AES or RMS                                       | 1 to 10000   |
| `xmaxMm`    | Travel of the cone to one side, mm                                 | 0.2 to 60    |
| `sdCm2`     | Sd, area of the cone, cm²                                          | 5 to 5000    |
| `reOhm`     | Re, resistance of the coil                                         | 0.3 to 60    |
| `leMh`      | Le, mH                                                             | 0 to 20      |
| `fsHz`      | Fs, resonance, Hz                                                  | 5 to 1000    |
| `blTm`      | Bl, force of the motor, Tm (the same as N/A)                       | 0.5 to 100   |
| `mmsG`      | Mms, moving mass with its air, **grams**                           | 0.2 to 3000  |
| `mmdG`      | Mmd, moving mass without air, grams. Only if the sheet has no Mms. | 0.2 to 3000  |
| `cmsMmPerN` | Cms, mm/N                                                          | 0.001 to 10  |
| `rmsKgPerS` | Rms, kg/s (losses of the suspension, not the power)                | 0.01 to 200  |
| `qes`       | Qes                                                                | 0.03 to 10   |
| `qms`       | Qms                                                                | 0.3 to 60    |
| `qts`       | Qts                                                                | 0.03 to 10   |
| `vasL`      | Vas, litres                                                        | 0.05 to 5000 |

## `box`

Volumes are net, for the whole box. All areas in cm², all lengths in cm.

- `{ "type": "closed", "volumeL": 90 }`
- `{ "type": "reflex", "volumeL": 180, "port": { "areaCm2": 600, "lengthCm": 25 } }`
- `{ "type": "front-horn", "horn": [ … ], "rearVolumeL": 80, "rearPort": { … }, "frontChamber": { … }, "coneAt": 0 }`
- `{ "type": "tapped-horn", "horn": [ … ], "frontChamber": { … }, "coneAt": [1, 4] }`
- `{ "type": "back-horn", "horn": [ … ], "rearVolumeL": 12, "coneAt": 0 }`

| Field          | What it is                                                                                                                                  | Limits        |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `type`         | One of the five. Needed.                                                                                                                    |               |
| `volumeL`      | Volume of the chamber, litres                                                                                                               | 0.001 to 5000 |
| `port`         | `areaCm2` of all ports together, and `lengthCm` of one                                                                                      |               |
| `horn`         | 1 to 12 pieces from the narrow start to the mouth                                                                                           |               |
| `fromCm2`      | In a piece: area where it starts. Needed in the first piece; later only where the area jumps.                                               | 0.5 to 50000  |
| `toCm2`        | In a piece: area where it ends. Needed.                                                                                                     | 0.5 to 50000  |
| `lengthCm`     | In a piece: length along the middle line; in a port: its length. Needed.                                                                    | 0.01 to 1500  |
| `shape`        | In a piece: `"parabolic"` between two parallel walls (when left out), `"conical"` when all four walls open, `"exponential"`                 |               |
| `rearVolumeL`  | Chamber behind the cone, litres. Needed for `front-horn`; for `back-horn` the chamber between cone and horn, if any.                        | 0.001 to 5000 |
| `rearPort`     | `front-horn` only: port of the rear chamber, as `port`                                                                                      |               |
| `frontChamber` | Air between cone and horn: `volumeL`, and `areaCm2` of its opening towards the cone when that is smaller than the cone (`tapped-horn` only) |               |
| `areaCm2`      | In a port or chamber: area                                                                                                                  | 0.5 to 50000  |
| `coneAt`       | Joint at which the cone plays into the horn, 0 when left out. `tapped-horn`: needed, two joints, the second nearer to the mouth.            |               |

## `ways`

The sound of each way comes from **one** of these: `level`, `curve`, or `driver` with `box`. `level` and `curve` are at 2.83 V and 1 m, for all drivers of the way together. Every two neighbours need a crossover: `lowpass` in the lower way,
`highpass` in the upper one. Use `driver` with `box` for the lowest way only, when it is a horn or a box that the plan shows.

| Field        | What it is                                                                                                                                                                                                  | Limits                                         |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `name`       | Such as `"Low"`, `"Mid"`, `"High"`                                                                                                                                                                          |                                                |
| `model`      | Maker and model of the driver, and of its horn                                                                                                                                                              |                                                |
| `link`       | Page of its data sheet                                                                                                                                                                                      |                                                |
| `powerW`     | Continuous power of the whole way (beside `driver`: leave it out)                                                                                                                                           | 1 to 10000                                     |
| `ohm`        | Impedance of the whole way (beside `driver`: leave it out)                                                                                                                                                  | 0.5 to 64                                      |
| `level`      | One line of the sheet: `{ "db": 97, "fromHz": 60, "toHz": 3000 }`                                                                                                                                           | `db`: 40 to 140; `fromHz`, `toHz`: 10 to 20000 |
| `curve`      | Better than `level`: 20 to 60 points `[Hz, dB]`, rising in Hz, from an octave below its crossover to an octave above. Read off a picture: say so in `assumed`.                                              | -100 to 200 dB, 2 to 500 points                |
| `driver`     | As above                                                                                                                                                                                                    |                                                |
| `box`        | As above                                                                                                                                                                                                    |                                                |
| `measuredIn` | `"wall"`: measured in a large wall, `hemispherical`, `half space`, `2π` (most sheets of cones). `"free"`: in the open (most sheets of horns)                                                                |                                                |
| `anglesDeg`  | Angles of the horn of this way: `[across, up and down]`. Without them the app takes 90 by 60 for a way from 1000 Hz up. A cone or dome without a horn: `mouthCm` and `"measuredIn": "wall"` in their place. | 5 to 360 degrees                               |
| `anglesByHz` | The same by frequency, if the sheet has it: rows of `[Hz, across, up and down]`                                                                                                                             | 2 to 40 rows                                   |
| `mouthCm`    | `[width, height]` of the opening of the horn, or of the moving part of a cone                                                                                                                               | 0.5 to 400                                     |
| `heightCm`   | Middle of the opening above the bottom of the box. Worth reading off the drawing.                                                                                                                           | -400 to 400                                    |
| `leftCm`     | Middle of the opening to the left of the middle of the box, seen from behind it                                                                                                                             | -400 to 400                                    |
| `depthCm`    | How far behind the front of the box the driver sits, at the end of its horn                                                                                                                                 | -400 to 400                                    |
| `highpass`   | `{ "hz": 1600, "type": "linkwitz-riley-24" }`                                                                                                                                                               | `hz`: 10 to 20000                              |
| `lowpass`    | The same. `type` is one of `linkwitz-riley-12`, `linkwitz-riley-24`, `linkwitz-riley-48`, `butterworth-12`, `butterworth-18`, `butterworth-24`, `butterworth-48`                                            | `hz`: 10 to 20000                              |
| `eq`         | Up to 20 filters of the processor: `{ "hz": 3000, "q": 2, "db": -4 }`                                                                                                                                       | `q`: 0.1 to 30; `db`: -24 to 24                |
| `gainDb`     | Level of the way in the processor, dB. Only if the person or the plan gives it; otherwise the app finds it.                                                                                                 | -60 to 20                                      |
| `delayMs`    | Delay of the way in the processor, ms. The same.                                                                                                                                                            | 0 to 50                                        |
| `isInverted` | `true` when the way is connected with inverted polarity. The same.                                                                                                                                          |                                                |
