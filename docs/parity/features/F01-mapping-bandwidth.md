---
id: F01
title: Mapping bandwidth
status: done
guide: '§4.1'
---

# F01 · Mapping bandwidth

## Goal

Read the level of a real band of noise (1/3, 1 or 3 octaves) around any 1/3-octave centre, instead
of a pure tone. A tone shows interference patterns that nobody hears and nobody measures with an
analyser; a band shows what is left of them.

## EASE Focus 3 reference

The mapping toolbar (§4.1) offers a centre frequency and a bandwidth: broadband, 1/3, 1 or 3
octaves. The guide does not say how many frequencies it computes inside a band.

## Behaviour

- The band list gains every ISO 1/3-octave centre from 25 Hz to 20 kHz (30 values). Existing keys
  (`hz-63`, `pink-A`…) keep their meaning. Two groups in the list: broadband, single band. The words
  "(Single Band)" disappear from the labels: `63 Hz`, `1.25 kHz`.
- A frequency that is not in the list (old file, `?band=70`) appears as an extra entry with its real
  value. Today such a scene shows "1 kHz", which is false.
- A new button next to the band list opens the **Analysis** popover, whose first control is
  **Bandwidth**: Pure tone, 1/3 octave, 1 octave, 3 octaves. The button always shows the setting in
  force: `Tone`, `1/3 oct`, `1 oct`, `3 oct`, or `Wide` for a broadband selection, in which case the
  control is disabled. F02 and F16 will add their controls to the same popover.
- The bandwidth stays in force when the centre frequency changes, also after passing through a
  broadband selection. It starts at "Pure tone".
- Undo, redo, reload and project files keep it. The page address gains `bw=third`, `bw=octave` or
  `bw=three`, absent for a pure tone; an unknown value is ignored.

## Data model

`AnalysisBandSelection`, kind `'single'`, gains `readonly bandwidthOctaves?: number`: width in octaves
of the band centred on `frequencyHz`. Absent, not finite, or `<= 0`: pure tone, exactly the previous
result. Values above 3 count as 3. Upstream WebSpeakerSim ignores the field and shows the tone.

A band stops at 20 Hz and at 20 kHz, where the loudspeaker data end: three octaves around 16 kHz go
from 5.7 to 20 kHz, not to 45 kHz. The mean is taken over what is left. When nothing is left, because
a file holds a centre outside these limits, the tone at that centre is shown.

**Level convention.** The map shows the _mean_ energy over the band, for a signal with equal energy
per octave (pink). A source with a flat response gives the same level as a tone or as a band of any
width, as if all its power went into that band. This is the convention of all existing maps. EASE
Focus 3 shows the share of a broadband signal that falls into the band, some 15 dB lower for 1/3
octave; F16 adds that reading.

## Contract

`src/physics/analysis-bands.ts` (no DOM, no Lit):

```ts
/** 0 for a pure tone, otherwise the width in octaves, at most 3. */
export function resolveBandwidthOctaves(selection: AnalysisBandSelection): number;

/** Edges of the band, `centre / 2^(width/2)` and `centre * 2^(width/2)`, kept within 20 Hz to 20 kHz. */
export function resolveBandEdgesHz(
  centerHz: number,
  bandwidthOctaves: number,
): { readonly lowHz: number; readonly highHz: number };
```

`evaluatePlanGrid(scene, speakerMap, stepM?, options?)` and `evaluateSectionGrid(...)` gain
`options?: { readonly maxBandSamples?: number }`: upper limit of the number of frequencies computed
in the band. The worker request `EVALUATE_SCENE` gains the same optional field; the controller sets it
for the coarse map only.

`src/ui/topbar/analysis-band-options.ts`: `SINGLE_BAND_FREQUENCIES_HZ` lists the 30 centres,
`BANDWIDTH_OPTIONS` lists `{ key: 'tone' | 'third' | 'octave' | 'three', label, octaves }`.
`ProjectStore.setAnalysisBandwidth(octaves: number)` changes the width of the current single band and
remembers it; `setBandSelection` applies the remembered width when it receives a single band without
one, from the interface. Test IDs: `btn-analysis-popover`, `analysis-bandwidth-select`.

## Reference method

For every receptor point, with `p(f)` the complex sum over all sources and ground images:

```
L = 10·log10( (1 / ln(f2/f1)) · ∫[f1..f2] |p(f)|² df/f )
```

computed in the test with a midpoint rule on at least 6000 frequencies, each weighted by the
logarithm of the ratio of its cell edges. `p(f) = Σ 10^(drive/20) · r⁻¹ · 10^(−α(f)·r/20) ·
e^(−j2πf·r/c)` for flat omnidirectional test loudspeakers. The speed of sound and the air absorption
are inputs of the comparison: take them from `stagebus/acoustics`.

**The trap.** Twelve frequencies per 1/3 octave look enough and are not: with two sources 10 m apart,
at 8 kHz, 15 % of the points are off by more than 0.5 dB, the worst by 13 dB, because the comb of
interference is finer than the sampling. The number of frequencies must follow the largest difference
of arrival time `Δt` between two contributions, electronic delays included. Measured on that case, a
midpoint rule at regular frequency steps with `N = max(14, width_Hz · Δt / 0.8)` stays within
0.15 dB. The rule holds for regular steps in hertz only: with logarithmic steps the largest step
decides, and 1 octave at 1 kHz misses the 0.5 dB.

**A way that meets the speed budget.** Split the band into sub-bands of equal logarithmic width.
Compute directivity, air loss and distance once per sub-band and per ray. Inside a sub-band, step the
frequency regularly and advance the phase by a complex multiplication instead of a sine and a cosine.
Compute the on-axis response with its DSP once per source and per frequency. The steps differ
slightly from one sub-band to the next, so when `N` has to be limited, the aliases of the different
sub-bands fall on different points and none stands out. Round `N` up in each sub-band. When it has to
be limited, give each sub-band the same number: about 300 frequencies in all then met AC5 in the six
cases tried, while shares proportional to the width in hertz still failed with 600.

## Acceptance criteria

- [x] AC1: without `bandwidthOctaves`, results are identical to upstream (legacy lock).
- [x] AC2: one flat source: tone, 1/3, 1 and 3 octaves give the same level within 0.05 dB at 63 Hz,
      1 kHz and 8 kHz, at short distance.
- [x] AC3: two sources 10 m apart, 1/3 octave, at 63, 250, 1000, 4000, 8000 and 16000 Hz: every point
      within 25 dB of the maximum is within 0.5 dB of the reference. Same with 1 octave at 1 kHz and
      3 octaves at 100 Hz and 1 kHz.
- [x] AC4: same with a 20 ms electronic delay on one source, at 4 kHz, 1/3 octave.
- [x] AC5: sources up to 60 m apart, any width, up to 16 kHz: at least 99 % of the points within 25 dB
      of the maximum are within 1 dB.
- [x] AC6: a loudspeaker with off-axis phase data, and a crossover inside the band, follow the
      reference within 0.5 dB.
- [x] AC7: speed, same machine, same scene: a fine map in any band width costs at most twice the
      broadband map; a coarse map at most the broadband coarse map. For all three demo venues.
- [x] AC8: interface: list, extra entry, popover, button text, disabled state, memory of the width,
      undo, reload, page address. Top bar 40 px high and on one line at 1280 px.
- [x] AC9: a project saved with a band opens again with the same map, and passes the
      `wss-project-v1` validator.
- [x] AC10: an equaliser filter as narrow as the editor allows (Q 30), on one of two sources: every
      point within 0.15 dB of the reference.

## Out of scope

Band-integrated broadband maps (they keep their 28 fixed frequencies), weighting of single bands,
share of the input signal (F16).

## Cycle log

| Step   | Result                                                                                                                                                 |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Spec   | Sampling rule checked against a dense integral                                                                                                         |
| Oracle | 86 reference tests and 7 speed tests                                                                                                                   |
| Build  | Gate passed. Worst gap 0.13 dB at 3,351 points of random scenes                                                                                        |
| Review | Cut by the usage limit, completed from its log. 1 major defect, fixed. About 2,500 random scenes, the speed, the interface, files and links were right |
| Cost   | About 9 units, tests of F02 included                                                                                                                   |

## Retrospective

Found by the review, after a green gate:

- A narrow equaliser filter was off by up to 1.9 dB, because the distance between two computed
  frequencies stopped at 1/48 octave. All reference tests used ordinary filters. Now three tests with
  narrow filters (AC10), a limit of 1/384 octave, which costs time only where a filter needs it, and a
  line in the oracle role: test the extremes of every setting that a user can enter.

Accepted:

- More than 24 dB below the loudest point, behind a cardioid array whose rear boxes have an equaliser of
  their own: up to 0.6 dB. Twice the precision would cost up to 1.8 times the time.
- The coarse map during a drag computes 8 frequencies at most. With 3 octaves it is up to 0.7 dB off in
  the demo venues, and up to 1.8 dB for subwoofers. The fine map that follows is right.
- A link without `bw` means a pure tone, as before. The remembered width is lost on a reload while a
  broadband spectrum is selected.
