---
id: F02
title: Summation between sources
status: done
guide: '§4.2, §4.3'
---

# F02 · Summation between sources

## Goal

Choose how separate sources add up: with their phase, as power, or with their phase in the low end
only. Outdoors, with wind and tens of metres between two boxes, the fine interference pattern
computed at high frequencies is not stable; mixing it into a map hides the coverage.

## EASE Focus 3 reference

Elements of one array always add with their phase (§4.2). Separate sources add with their phase up
to a frequency the user sets, 250 Hz by default, and as power above; pure power is also offered. The
change is spread over one octave centred on that frequency: all phase at half an octave below, half
and half at the frequency, all power at half an octave above (§4.3). The exact curve is not published.

## Behaviour

The **Analysis** popover (F01) gains, under Bandwidth:

- **Between sources**: `With phase` (default, behaviour before the fork), `Hybrid`, `Power`.
- **Phase up to (Hz)**: 20 to 20000, default 250, enabled in hybrid mode only.
- One line of help: boxes of the same array, and the ground reflection of a source, always add with
  their phase.

The popover button shows the mode when it is not the default: `1/3 oct · Hybrid`, `Tone · Power`.
Maps, statistics, and the level and magnitude of the virtual microphones follow the setting. Phase,
group delay and arrivals stay those of the complex sum, the only one for which they exist; the
magnitude tab says so when the mode is not the default. The `.frd` export and the automatic time
alignment always use the complex sum: they are compared with measurements.

## Data model

```ts
export type SummationMode = 'coherent' | 'hybrid' | 'power';
export interface SummationSettings {
  readonly mode: SummationMode;
  /** Centre of the one-octave change from complex to power summation, in hertz. */
  readonly transitionHz: number;
}
```

`ProjectScene` gains `readonly summation?: SummationSettings`. Absent: `coherent`. An unknown mode
counts as `coherent`; a transition that is not finite counts as 250, and is limited to 20–20000.

## Contract

`src/physics/summation-mode.ts`:

```ts
export const DEFAULT_TRANSITION_HZ = 250;
export function resolveSummationSettings(scene: ProjectScene): SummationSettings;
/** Share of the energy computed with phase between sources: 1, 0, or in between. */
export function computeCoherentShare(frequencyHz: number, settings: SummationSettings): number;
```

In hybrid mode, with `u = log2(frequencyHz / transitionHz)`: 1 for `u <= -0.5`, 0 for `u >= 0.5`,
`0.5 · (1 − sin(π·u))` in between.

`ActiveRadiator` gains `readonly sourceId: string`, shared by all contributions that always add with
their phase: the ID of the point source, that ID followed by `:mirror` for its left/right twin, and
the ID of the sub array for all its boxes. `VirtualMicResponse` gains
`readonly complexMagnitudeDbSpl: Float32Array`, the magnitude of the complex sum, used by
`exportVirtualMicToFrd`; in coherent mode it equals `magnitudeDbSpl`.

`ProjectStore.setSummation(patch: Partial<SummationSettings>)`. Test IDs: `analysis-summation-select`,
`analysis-transition-hz`.

## Reference method

At each frequency, with `P_s` the complex pressure of source `s` (all its boxes and their ground
images) and `w` the coherent share:

```
E(f) = w(f) · |Σ_s P_s|² + (1 − w(f)) · Σ_s |P_s|²
```

then the mean over the band (F01) or the weighted sum over the broadband frequencies. Known values
for two equal sources at equal distance: +6.02 dB with phase, +3.01 dB as power, and at the transition
frequency `10·log10(0.5·4 + 0.5·2) = +4.77 dB`. With opposite polarity, the total falls to the floor
with phase, stays at +3.01 dB as power, and is `10·log10(0.5·0 + 0.5·2) = 0 dB` at the transition.

## Acceptance criteria

- [x] AC1: without `summation`, results are identical to upstream (legacy lock).
- [x] AC2: the known values above, on maps and at a microphone, within 0.05 dB.
- [x] AC3: hybrid, at 0.5, 0.7, 1, 1.41 and 2 times the transition, two sources with unequal levels and
      distances: within 0.1 dB of the reference for a tone, 1 and 3 octaves, 0.2 dB for 1/3 octave.
- [x] AC4: a cardioid array and an end-fire array give the same map in the three modes when they are
      the only source (they are one source); a left/right pair does not.
- [x] AC5: the ground reflection of a single source gives the same result in the three modes.
- [x] AC6: with one source in the scene, the three modes agree within 0.01 dB everywhere.
- [x] AC7: a microphone and the map at the same point agree within 0.1 dB, in the three modes, for a
      pure tone at a frequency of the microphone grid.
- [x] AC8: phase, group delay, arrivals, `.frd` export and time alignment do not change with the mode.
- [x] AC9: speed: hybrid costs at most 1.3 times the coherent map of the same scene and band.
- [x] AC10: interface: controls, disabled state, button text, undo, reload, project file round trip.
      Top bar 40 px high and on one line at 1280 px.

## Out of scope

Loss of coherence with distance, wind or turbulence. A user group of separate boxes treated as one
source: the default limit of 250 Hz covers stacks of separate subs, and F05 covers arrays.

## Cycle log

| Step   | Result                                                                                                      |
| ------ | ----------------------------------------------------------------------------------------------------------- |
| Oracle | 66 reference tests, written with those of F01                                                               |
| Build  | Gate passed on the third run: one wrong new test, then two timing tests on a busy machine                   |
| Review | 250 random scenes against an independent dense sum: 0.28 dB at worst. 7 minor findings: 5 fixed, 2 accepted |
| Cost   | About 3 units, spec and tests not included                                                                  |

## Retrospective

Found by the review and fixed: the MCP server gave a level "all in phase" that was too low in power mode,
and a sweep over the mode stated one mode for all its rows; a wide font cut the name of the mode in the
top bar; entering the same value twice made an empty undo step.

The builder had planned the width of the button at each window width. Letting the band list give up the
room (L09) replaced all of it and holds with three fonts at 19 widths.

Accepted:

- A band of 1/3 octave centred on the transition: up to 0.19 dB, not visible on a map.
- Two sources with the same ID add with their phase in every mode. Only a file edited by hand has them.
- With 3 octaves, the default map of the festival preset takes about 9 % longer than before.
