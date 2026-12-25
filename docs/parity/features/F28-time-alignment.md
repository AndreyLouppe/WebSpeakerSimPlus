---
id: F28
title: Auto Time-Alignment in phase
status: specified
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
`Delay 2.10 → 3.45 ms`, `Polarity Normal (+) → Invert (Ø)`, and at a crossover what is lost against a
sum in perfect phase: `Loss around 100 Hz: 3.9 → 0.0 dB`. When the target would need a negative delay, it
goes to 0 and the reference waits; the panel then shows the delay of the reference too, and says that the
groups already aligned with it must follow.

**The button** is disabled, with the reason in the panel, when:

- the delay (to 0.01 ms) and the polarity are already right: `Already aligned`;
- both groups play the same band and are turned away from each other: `These groups are turned away from
each other. Aligning them here would undo a cardioid setting.` A typed frequency does not change this;
- a group makes no sound.

**Applying** is one undo step, even when both groups change. The message names the groups, the new delay
and the polarity.

## Data model

No change. Old projects open as they are: nothing is applied without the button.

## Contract

`src/physics/group-alignment.ts` holds the calculation, moved from `mcp/lib/alignment.ts` without a change
of its results; the MCP server imports it. No DOM, no store, no error class of the MCP server.

```ts
export interface GroupSetting {
  readonly delayMs: number;
  readonly invertPolarity: boolean;
}
export type AlignmentObstacle = 'same-group' | 'silent' | 'turned-away' | 'aligned';
export interface GroupAlignmentPreview {
  readonly refGroup: DspGroup | undefined;
  readonly targetGroup: DspGroup | undefined;
  readonly refGroupId: string;
  readonly targetGroupId: string;
  /** Null when first arrivals are brought together. */
  readonly frequencyHz: number | null;
  /** Settings after, in hundredths of a millisecond. Null when a group is missing or silent. */
  readonly after: { readonly reference: GroupSetting; readonly target: GroupSetting } | null;
  /** Below a sum in perfect phase, in dB, 0 or less. Null without a frequency. */
  readonly loss: { readonly beforeDb: number; readonly afterDb: number } | null;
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

Test IDs, new: `align-freq-hz`, `align-before-after`, `align-loss`, `align-obstacle`. To update:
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

- [ ] AC1: on that system, both pairs: no delay and polarity of the dense search is more than 0.05 dB
      louder than the applied one; `afterDb` agrees with the levels of the solver within 0.05 dB (unit).
- [ ] AC2: the reference inverted by hand: the target comes out inverted, and the level is the same as
      before within 0.01 dB (unit).
- [ ] AC3: a second run gives `aligned` and changes nothing, also after a case where the reference waits (unit).
- [ ] AC4: main and front fill of the club demo, whose bands are the same: first arrivals within 0.01 ms, the
      polarity against the reference unchanged (unit).
- [ ] AC5: two subwoofers back to back, one group each: `turned-away`, with and without a frequency (unit).
- [ ] AC6: the MCP tests pass unchanged, and `align_groups` for two groups gives the setting of the button, on
      the three demo venues (unit, browser).
- [ ] AC7: the panel shows the values before and after, applying changes both groups in one undo step, and
      nothing is cut at 960 px (browser).
- [ ] AC8: the preview takes less than 20 ms on the three demo venues (unit).

## Out of scope

Aligning more than two groups in one click (`align_groups` does it), delays of single boxes, alignment on
several microphones at once.

## Cycle log

| Step | Result                                                       |
| ---- | ------------------------------------------------------------ |
| Spec | From the code of the button and of `align_groups`, both read |

## Retrospective

To be written at the end of the cycle.
