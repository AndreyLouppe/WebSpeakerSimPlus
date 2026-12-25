---
id: F05
title: Sub array parity
status: done
guide: '§3.1'
---

# F05 · Sub array parity

## Goal

Describe a block of subs as it stands on the ground: two or three layers high, centred on a reference
point or on one side of it, entered by its spacing or by its width. Know up to which frequency the
spacing holds the pattern, see at once a layout that cannot be built, and read a table from which
someone can place and set every box.

## EASE Focus 3 reference

A sub array (§3.1) is a straight, evenly spaced row: a number of boxes across, a number stacked, a
symmetric setup (reference at the centre) or an asymmetric one (first box on the reference, the others
on one side). The user enters the spacing or the total width, the other one is computed. A coverage
angle sets the delays. A table gives the place of each box relative to the reference, and its delay.

An "approximate frequency limit" follows the spacing. The guide gives no formula, but its two pictures
show 113 Hz for 1.50 m, with coverage angles of 90° and 40°: that is half a wavelength. They also show
that the width goes from the centre of the first box to the centre of the last one (8 columns at
1.50 m: 10.50 m). The guide does not say how an asymmetric array is delayed, nor what happens when
boxes overlap. Cardioid and end-fire arrays have to be built by hand there (§3.2).

## Behaviour

**Layers.** "Enclosures" becomes "Per layer (1–24)"; beside it, **Layers (1–6)**. Boxes stand on one
another with the real height of the chosen loudspeaker. One layer keeps the layouts of today. With
two layers or more, each box of the layer becomes a column with the same delay, polarity and gain:

- broadside, delay arc: `n` columns in a row; end-fire: `n` columns in line;
- cardioid: a front column and a rear column per pair, and one single column if `n` is odd. With one
  layer, a multiple of 3 still gives stacks of three (1 rear, 2 front).

A line under the fields counts: `4 columns × 3 high = 12 boxes`, `2 front/rear pairs × 2 high = 8
boxes`, `2 stacks of three = 6 boxes`.

**Row.** `Centred` (default), `To the left`, `To the right`, seen from behind the array, facing the
audience. One-sided: the first box, pair or stack is on the reference point. A one-sided row of `n`
places is one half of the centred row of `2n − 1` places, delays included. Hidden for end-fire.

**Spacing or width.** Both fields are always open. The one typed last is kept when the number of boxes
or the mode changes; the other one follows, in grey. Width is read on Enter or when the field is left,
not at every key. With a single place it is disabled. "Set λ/4" counts as a typed spacing.

**Clearance.** One line: `Gap 0.84 m · front/rear 0.15 m · underside 0.01 m above ground`. Red when
boxes overlap (`Boxes overlap by 0.26 m`) or go below the ground. A button **On ground** puts the
underside of the lowest box at Z = 0. An old project with stacks of three keeps its height step of
0.60 m; when that is less than the box, the line says so and offers **Use box height**.

**Frequency limit.** One line: `Pattern held up to 163 Hz (spacing, ⅔ of a wavelength)`. Its tooltip
adds the figure for half a wavelength, as EASE Focus 3 shows it (123 Hz). Amber when the low-pass of
the DSP group is higher, with the largest distance that would do, rounded down so that typing it is
enough: `below the 100 Hz low-pass: 2.28 m at most`. The lowest limit that applies is shown, with c the speed of sound:

- places of a row without delay, `2c / (3 · spacing)`: along the row the level then stays 6 dB or more
  below the front, for any number of boxes. At ¾ of a wavelength two boxes are only 3 dB down; ½ would
  ask for tighter rows without need;
- places of a delay arc, `c / (2 · spacing)`: up to 90° of coverage, the level outside the wanted angle
  stays about 6 dB down. At ⅔ it comes back to −3 dB;
- end-fire spacing and front/rear distance, `c / (3 · distance)`: behind the array the path counts
  twice, so this is the ⅔ rule again. The front of a cardioid pair is then 1.3 dB below its best.

**Table.** Every box, in one table that scrolls with the inspector: `#`, `Fwd`, `Left`, `Base`,
`Faces`, `Delay`, `Pol`, `Gain`. Fwd and Left are distances from the reference point along the
direction of the array; Base is the height of the underside above Z = 0; Faces is `Front` or `Rear`;
polarity is `+` or `Ø`. Two decimals, one for the gain, never `−0.00`. A line above gives the
reference point, the direction, and what the DSP group adds to every box (delay, gain, polarity).

In cardioid mode a note gives the size of the chosen box twice, then once: "Fwd is the place of the
sound source. On site, set this distance between the grilles. Back to back, grilles are at least
1.40 m apart; stacked, 0.70 m." The tool puts the source at the centre of the box, so the boxes it
draws are not where the grilles have to be.

**Drawings.** Plan and section draw every box. The label becomes `Subs [4×2 CSA]` and the tree badge
`4×2 cardioid-csa`; both stay as they are with one layer.

## Data model

```ts
export type SubArrayRowPlacement = 'centered' | 'left' | 'right';

export interface SubArrayInstance {
  // …existing fields; `boxCount` now counts the boxes of one layer
  /** Layers of boxes, 1 to 6. Absent: one layer, laid out exactly as before the fork. */
  readonly boxesPerColumn?: number;
  /** Absent or unknown: 'centered'. Ignored in end-fire mode. */
  readonly rowPlacement?: SubArrayRowPlacement;
  /** Centre of the first place to centre of the last one, in metres. Replaces `spacingM`. */
  readonly arrayWidthM?: number;
}
```

Absent and `undefined` are the same thing. `boxesPerColumn` is rounded and limited to 1–6; a value
that is not finite counts as 1. The only difference between absent and 1 is the height step in
cardioid stacks of three: 0.60 m when absent, the height of the box otherwise. `arrayWidthM` counts
when it is finite, above 0, and there are two places or more; the spacing is then
`max(0.3, arrayWidthM / (places − 1))`. `addSubArray` writes `boxesPerColumn: 1` unless told
otherwise, and passes the other two through. Upstream WebSpeakerSim opens such a file and shows one
centred layer with `spacingM`.

## Contract

`src/physics/sub-array-designer.ts`, where `Box` stands for the existing `CabinetDimensionsMeters`:

```ts
export const MAX_BOXES_PER_COLUMN = 6;
/** Used when the loudspeaker is unknown. */
export const SUB_ARRAY_FALLBACK_BOX: Box = { width: 0.6, height: 0.65, depth: 0.7 };

export interface SubArrayLayout {
  readonly boxesPerColumn: number;
  readonly rowPlacement: SubArrayRowPlacement;
  /** Places along the row, or in line for end-fire. A cardioid pair or stack of three is one. */
  readonly places: number;
  readonly spacingM: number;
  readonly widthM: number;
  /** From the centre of a box to the centre of the one above. */
  readonly layerHeightM: number;
  readonly totalBoxes: number;
}
export function resolveSubArrayLayout(subArray: SubArrayInstance, box?: Box): SubArrayLayout;

/** `speedOfSoundMpS` defaults to 343.2 as today, `box` to the fallback. */
export function expandSubwooferArray(
  subArray: SubArrayInstance,
  speedOfSoundMpS?: number,
  box?: Box,
): GeneratedSubCabinet[];

export interface SubArrayFrequencyLimit {
  /** Null for a single place without a rear box. */
  readonly limitHz: number | null;
  readonly setBy: 'spacing' | 'depth' | null;
  /** 2/3, 1/2 or 1/3. */
  readonly wavelengthShare: number | null;
}
export function computeSubArrayFrequencyLimit(
  subArray: SubArrayInstance,
  speedOfSoundMpS?: number,
): SubArrayFrequencyLimit;

/** Free space in metres, negative when boxes overlap, null when there is no such neighbour. */
export interface SubArrayFit {
  /** Spacing less the width of the box, or less its depth in end-fire mode. */
  readonly spacingGapM: number | null;
  /** Cardioid pairs only: front/rear distance less the depth of the box. */
  readonly depthGapM: number | null;
  readonly layerGapM: number | null;
  /** Height of the underside of the lowest box above Z = 0. */
  readonly undersideM: number;
  /** One of the three gaps is below −0.001 m. */
  readonly overlapping: boolean;
}
export function checkSubArrayFit(subArray: SubArrayInstance, box: Box): SubArrayFit;

export interface SubArrayPlacementRow {
  /** From 1, in the order of `expandSubwooferArray`. */
  readonly number: number;
  readonly forwardM: number;
  readonly leftM: number;
  readonly baseM: number;
  readonly faces: 'front' | 'rear';
  readonly delayMs: number;
  readonly invertPolarity: boolean;
  readonly gainDb: number;
}
export function buildSubArrayPlacementTable(
  subArray: SubArrayInstance,
  speedOfSoundMpS: number,
  box: Box,
): SubArrayPlacementRow[];
```

Order: one layer as today, one-sided rows from the reference outwards. Several layers: column after
column, each from the bottom up. IDs stay `${id}:sub-1`, `${id}:sub-2`…; with several layers the label
of today is followed by the layer: `Subs #1 · L2`, `Subs P1-Rear · L1`. The solver, the painter and the
inspector must all pass the size of the chosen loudspeaker.

Test IDs: `sa-box-count` (existing), `sa-layer-count`, `sa-row-select`, `sa-spacing-m`,
`sa-array-width`, `sa-layout-summary`, `sa-fit-readout`, `sa-ground-btn`, `sa-box-height-btn`,
`sa-limit-readout`, `sa-schedule`, one `sa-schedule-row` per box. The two readouts carry
`data-state="ok"` or `"warning"`; the field that follows carries `data-derived="true"`.

To update with the code: `docs/user-guide.md`, and in `AGENTS.md` the rule on stacks of three, which
now holds for one layer only.

## Reference method

Closed forms. With F forward and L to the left of the reference `(x₀, y₀)`, and az the direction:
`x = x₀ + F·cos(az) − L·sin(az)`, `y = y₀ + F·sin(az) + L·cos(az)`. Delay in an arc, the law of today:
`(√(R² + L²) − R) / c` with `R = H / sin(angle / 2)`, where H is half the width of a centred row and the
full width of a one-sided one.

The table is for the built-in 18-inch sub (0.56 m wide, 0.69 high, 0.70 deep), c = 343.2 m/s, reference
(0, 0, 0.345), direction 0°, `boxesPerColumn` present, unless stated. "3 × 2" is 3 per layer, 2 layers.

| Array                                        | Expected                                                         |
| -------------------------------------------- | ---------------------------------------------------------------- |
| Broadside 3 × 2, spacing 1.5                 | y −1.5, −1.5, 0, 0, 1.5, 1.5; z 0.345, 1.035 in turn             |
| Broadside 3 × 1, 1.2, left, 30°, ref. (1, 2) | (1, 2), (0.4, 3.0392), (−0.2, 4.0785)                            |
| Delay arc 60°, 4 × 1, 1.5, left              | y 0, 1.5, 3, 4.5; 0, 0.3617, 1.4185, 3.0953 ms                   |
| Cardioid 4 × 2, 1.4, depth 0.85, front       | x 0.425; y −0.7, then 0.7; z 0.345, 1.035; 0 ms, 0 dB            |
| Same array, rear                             | x −0.425; 180°, inverted, 2.4767 ms, −1 dB                       |
| Cardioid 3 × 2, 1.4, depth 0.85              | one pair at y −0.7 (4 boxes), one column at x 0, y 0.7 (2 boxes) |
| Cardioid 3 × 1, depth 0.85                   | rear z 0.345, 0 dB; fronts z 1.035 and 1.725, −4.5 dB            |
| Same array, `boxesPerColumn` absent          | fronts z 0.945 and 1.545                                         |
| End-fire 4 × 1, 1.36                         | x 0, 1.36, 2.72, 4.08; 0, 3.9627, 7.9254, 11.8881 ms             |
| Broadside 6 × 1, width 8                     | spacing 1.6; with 5 boxes 2.0                                    |
| Broadside 8 × 1, width 1                     | spacing 0.3, width 2.1, `spacingGapM` −0.26, overlapping         |

Limits: row at 1.4 m 163.4 Hz, at 1.5 m 152.5 Hz; arc at 1.5 m 114.4 Hz; end-fire at 1.36 m 84.1 Hz;
cardioid at 1.4 m with depth 0.85 m 134.6 Hz, set by the depth.

Pattern: `n` equal sources in a row have, at angle θ from the front, the relative level
`20·log10(|Σᵢ e^(j·2π·f·(Lᵢ·sin θ / c − delayᵢ))| / n)`. The map of an array equals the map of point
sources placed by hand at the listed positions with the same loudspeaker, direction, height, delay,
gain and polarity.

## Acceptance criteria

- [x] AC1: without the new fields, `expandSubwooferArray` returns exactly the cabinets of today, box
      size given or not: four modes, 1 to 24 boxes, three directions, values frozen from the present
      code (unit); legacy lock unchanged.
- [x] AC2: every line of the table: positions within 0.1 mm, delays within 0.1 µs, direction, polarity,
      gain, order, IDs and labels (unit).
- [x] AC3: broadside, arc, and cardioid pairs with two layers, 1 to 12 places, left and right, any
      direction: a one-sided row equals the matching half of the centred row of `2n − 1` places (unit).
- [x] AC4: with a width, `spacingM · (places − 1)` equals it in the four modes, before and after a
      change of box count; zero, negative or non-finite widths are ignored (unit).
- [x] AC5: broadside 3 × 2 and cardioid 4 × 2, with the 18-inch and the double 18-inch sub (0.58 m
      high): same map as hand-placed point sources within 0.001 dB, at 63 Hz and broadband (integration).
- [x] AC6: limits as listed, null for one box; at the limit of a row, the pattern formula gives −6.0 dB
      or less at 90° for 2 to 24 boxes (unit).
- [x] AC7: `checkSubArrayFit`: 1.4 m leaves 0.84 m, depth 0.85 leaves 0.15 m, an old stack of three
      gives −0.09 m in height and overlaps, boxes that touch do not, end-fire counts the depth (unit).
- [x] AC8: 24 × 1 and 8 × 3 both show 24 rows; Fwd and Left do not change with the direction; no
      `−0.00`; no horizontal scroll bar in the inspector at 1280 and at 960 px (browser).
- [x] AC9: controls, field that follows, both buttons, amber and red states, plan label, tree badge.
      Each change is one undo step. Reload keeps the array; a saved file passes `validateWssProjectV1`
      and opens with the same map (browser and unit).
- [x] AC10: 8 × 3 boxes cost at most 1.15 times 24 × 1, coarse and fine (timing). Cost is
      proportional to the number of boxes, so larger arrays do slow a drag down.

## Out of scope

The delay law: EASE Focus 3 delays grow faster towards the ends (0.4 and 3.2 ms where ours are 0.75
and 2.78 ms) and its formula is not published. A single layer of 3, 6 or 9 front/rear pairs. Boxes
lying on their side. Sound source at the grille instead of the centre of the box: it would change every
map. Printed table (F12).

## Cycle log

| Step   | Result                                                                                                |
| ------ | ----------------------------------------------------------------------------------------------------- |
| Spec   | Layouts of today reproduced by an independent script on 7200 boxes, then extended                     |
| Oracle | 77 reference tests: 66 on the layout and the maps, 2 on speed, 9 in the browser                       |
| Build  | Gate passed. Two builders, the first one stopped by the usage limit                                   |
| Review | 100,000 random arrays and 60 maps without a difference. 4 defects, none in the calculation, all fixed |
| Cost   | About 8 units                                                                                         |

## Retrospective

Found by the review, after a green gate:

- The MCP server treated "no layer count" and "one layer" as the same. They differ for stacks of three:
  without a count they keep the old step of 0.60 m, so new stacks overlapped (learning L10).
- Its pictures showed the rear boxes facing the audience: its canvas had a private method with the name
  of the canvas call, so the call did nothing and raised no error.
- Escape in the width field applied the width; the description of a project showed settings that are
  ignored.

Accepted:

- Older number fields still correct a small number at each key: 0.8 typed as a microphone height gives
  0.06. To be corrected for all of them at once.
- CLF and FRD imports have a default box size, so their clearances are not those of the real box.
- The overlap warning can be wrong for an odd cardioid layer with a very long front/rear distance.
