---
id: F28
title: Auto Time-Alignment in phase
status: done
guide: 'none: correction of a function of WebSpeakerSim'
---

# F28 · Auto Time-Alignment in phase

## Goal

"Auto Time-Alignment", in the inspector of a microphone, sets the delay and the polarity of a group so
that its sound adds up with that of another group. Today it brings the first arrivals together, leaves out
the delay of the crossover filters, and ignores an inverted reference. It also replaces a delay without
showing it. Asked for by the user on 25 December 2026.

EASE Focus 3 has no such function; nothing here comes from its guide.

## Behaviour

**What is computed.** The same as `align_groups` of the MCP server (F26) for two groups, with the same
code:

- With a crossover in common, the delay (within half a period of the first arrival) and the polarity that
  give the highest sum over the octave around it.
- Without one, first arrivals together, as for a front fill or a delay tower, and the polarity of the
  target stays as it is against that of the reference.

**Align Freq (Hz)** is empty at first and shows the crossover that was found, in gray, or
`none: first arrivals`. A typed frequency, 20 to 20,000 Hz, aligns in phase around it; an emptied field
goes back to the automatic choice. A choice of other groups empties it.

**Before applying**, the panel shows the setting of the target now and after:
`Delay 2.10 → 3.45 ms`, `Polarity Normal (+) → Invert (Ø)`, and what is lost against a
sum in perfect phase, at the crossover or in the lowest octave in common: `Loss around 100 Hz: 3.9 → 0.0 dB`. When the target would need a negative delay, it
goes to 0 and the reference waits; the panel then shows the delay of the reference too.

**The other groups** (added after the review):

- Low groups (up to 500 Hz) of the same band, turned away from each other, are the two halves of a
  cardioid. When one of them changes, the other gets the same change, and the calculation listens to both
  together. A group turned away from both the reference and the target goes with the reference.
- A group that stays and loses more than 0.5 dB against one that moves is named, with its loss before and
  after.
- A group more than 15 dB quieter around the frequency is named: its phase hardly matters there.

**Bands that overlap** (added after the review): two groups are not of the same band when one starts and
ends at least a third of an octave above the other. This changes `align_groups` too.

**The button** is disabled, with the reason in the panel, when:

- the delay (to 0.01 ms) and the polarity are already right: `Already aligned`;
- first arrivals together would lower the sum by more than 3 dB: one group is inverted. The panel says to
  type a frequency;
- both groups are low ones that play the same band and are turned away from each other: `These groups are turned away from
each other. Aligning them here would undo a cardioid setting.` A typed frequency does not change this;
- a group makes no sound.

**Applying** is one undo step, even when several groups change. The message names the groups, the new delay
and the polarity.

## Data model

No change. Old projects open as they are: nothing is applied without the button.

## Contract

`src/physics/group-alignment.ts` holds the calculation, moved from `mcp/lib/alignment.ts` (84 calls
compared byte for byte), and what a group sounds like is in `src/physics/group-sound.ts`; the MCP server imports it. No DOM, no store, no error class of the MCP server.

```ts
export interface GroupSetting {
  readonly delayMs: number;
  readonly invertPolarity: boolean;
}
export type AlignmentObstacle = 'same-group' | 'silent' | 'turned-away' | 'aligned' | 'worse';
export interface GroupAlignmentPreview {
  readonly refGroup: DspGroup | undefined;
  readonly targetGroup: DspGroup | undefined;
  readonly refGroupId: string;
  readonly targetGroupId: string;
  /** Null when first arrivals are brought together. */
  readonly frequencyHz: number | null;
  /** Settings after, in hundredths of a millisecond. Null when a group is missing or silent. */
  readonly after: { readonly reference: GroupSetting; readonly target: GroupSetting } | null;
  /** Below a sum in perfect phase, in dB, 0 or less. */
  readonly loss: AlignmentLoss | null; // { aroundHz, beforeDb, afterDb }
  /** The other halves of cardioids. */
  readonly followers: readonly { readonly group: DspGroup; readonly after: GroupSetting }[];
  /** `{ group, from }` and the fields of `AlignmentLoss`. */
  readonly disturbed: readonly DisturbedGroup[];
  readonly inaudible: { readonly group: DspGroup; readonly belowDb: number } | null;
  readonly obstacle: AlignmentObstacle | null;
}
/** `requestedFrequencyHz` null: the crossover of the two groups, if there is one. */
export function computeGroupAlignmentPreview(
  scene: ProjectScene,
  speakerMap: ReadonlyMap<string, SpeakerDefinition>,
  requestedRefGroupId: string,
  requestedTargetGroupId: string,
  micPosition: Vec3,
  requestedFrequencyHz: number | null,
): GroupAlignmentPreview;
```

Default groups as today. `computeTimeAlignmentAtPoint` stays: other tests use it.

Test IDs, new: `align-freq-hz`, `align-before-after`, `align-loss`, `align-obstacle`,
`align-notes`. To update:
`docs/user-guide.md`, `docs/dev/02-acoustic-physics-and-summation-model.md`, and what the MCP server says of
"the button of the app".

## Reference method

The level at the microphone after applying, computed by `evaluateVirtualMic` on the changed scene, not by
the alignment code. Dense search: every delay in steps of 0.02 ms over one period on each side, both
polarities, energy summed over 49 frequencies in the octave around the crossover.

System of the tests, free field, all at X = 0, microphone at (12, 0, 1.6): 18-inch subwoofer with a 24 dB
low-pass at 70 Hz; 15-inch subwoofer from 70 to 175 Hz, 24 dB; 12-inch top with a 24 dB high-pass at 175 Hz;
Linkwitz-Riley filters.

## Acceptance criteria

- [x] AC1: on that system, both pairs: no delay and polarity of the dense search is more than 0.05 dB
      louder than the applied one; `afterDb` agrees with the levels of the solver within 0.05 dB (unit).
- [x] AC2: the reference inverted by hand: the target comes out inverted, and the level is the same as
      before within 0.01 dB (unit).
- [x] AC3: a second run gives `aligned` and changes nothing, also after a case where the reference waits (unit).
- [x] AC4: main and front fill of the club demo, whose bands are the same: first arrivals within 0.01 ms, the
      polarity against the reference unchanged (unit).
- [x] AC5: two subwoofers back to back, one group each: `turned-away`, with and without a frequency (unit).
- [x] AC6: the MCP tests pass unchanged, and `align_groups` for two groups gives the setting of the button, on
      the three demo venues (unit, browser).
- [x] AC7: the panel shows the values before and after, applying changes both groups in one undo step, and
      nothing is cut at 960 px (browser).
- [x] AC8: the preview takes less than 20 ms on the three demo venues (unit).

- [x] AC9: a cardioid of two groups keeps its level difference between front and back within 0.05 dB,
      whichever half is chosen, also when the reference waits (unit, browser).
- [x] AC10: subwoofers up to 100, 90, 100 Hz with kicks from 40, 45, 50 Hz lose less than 0.1 dB (unit).
- [x] AC11: two subwoofers of which one is inverted are not brought to cancel each other, and a group that
      falls out of phase is named with the loss that the solver confirms (unit).

## Out of scope

Aligning more than two groups in one click (`align_groups` does it), delays of single boxes, alignment on
several microphones at once.

## Cycle log

| Step   | Result                                                                                                                                        |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Spec   | From the code of the button and of `align_groups`, both read                                                                                  |
| Build  | 7 browser tests; found a touch test of F06 that failed once in three, for a gesture faster than any hand                                      |
| Review | 9,400 random scenes, search right within 0.0005 dB. 3 major and 5 minor defects, all fixed; the random scenes run again after the corrections |
| Cost   | About 1.7 units                                                                                                                               |

## Retrospective

- The calculation was right from the start; the harm was in what it did not look at. Aligning one half of a
  cardioid with the tops showed a gain of 3.9 dB and turned the cardioid round. The spec said "groups
  already aligned must follow" and left that to the user. Learning L12.
- The rule for "same band" came from F26, where the review had only tried bands of equal width. Kicks that
  overlap the subwoofers are common, and got first arrivals: 6.7 dB lost.
- The reviewer's brief asked for real tasks of a sound engineer. All three major defects came from there,
  none from the random scenes.

Accepted: a delay further than half a period from the first arrival is louder in 2 % of random scenes, by
0.5 dB at most. A frequency typed in one project stays after an undo back across a project load, for the
same two groups. A DJ monitor that faces the mains is aligned like any other top.

Not verified: imported loudspeakers with a measured phase, Firefox, Safari, touch. The pictures of the
documentation still show the old panel.
