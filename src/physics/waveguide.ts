// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Vertical directivity of a line array box: a flat, evenly driven vertical line. A balloon table is
 * too coarse for it (first zero at 4° at 16 kHz), so the solvers multiply its pressure by this factor.
 */

import type { SpeakerDefinition } from '../library/speaker-schema.js';

/** Heights that count as a waveguide, in meters: outside, the value is a mistake, mostly of unit. */
export const MIN_WAVEGUIDE_HEIGHT_M = 0.05;
/** See the lower limit. */
export const MAX_WAVEGUIDE_HEIGHT_M = 1;

/** What a field says that was given another height. */
export const WAVEGUIDE_HEIGHT_HINT = 'Height in metres, 0.05 to 1: 25 cm is 0.25';

/** Height of the waveguide of a loudspeaker in meters, 0 without one or with a damaged value. */
export function resolveWaveguideHeightM({
  waveguideHeightM,
}: Pick<SpeakerDefinition, 'waveguideHeightM'>): number {
  return typeof waveguideHeightM === 'number' &&
    waveguideHeightM >= MIN_WAVEGUIDE_HEIGHT_M &&
    waveguideHeightM <= MAX_WAVEGUIDE_HEIGHT_M
    ? waveguideHeightM
    : 0;
}

/** Largest angle to the next box in degrees, null when the loudspeaker names none. */
export function resolveMaxSplayDeg({ maxSplayDeg }: SpeakerDefinition): number | null {
  return typeof maxSplayDeg === 'number' && maxSplayDeg > 0 && maxSplayDeg <= 90
    ? maxSplayDeg
    : null;
}

/**
 * Far-field pressure of a flat, evenly driven vertical line against that on its axis, with its sign:
 * `sin(u) / u` with `u = π · height · f / c · sin(ε)`, ε above or below the horizontal plane of the box.
 */
export function waveguideFactor(
  heightM: number,
  sinElevation: number,
  frequencyHz: number,
  speedMps: number,
): number {
  return computeLineFactor(((Math.PI * heightM * frequencyHz) / speedMps) * sinElevation);
}

/**
 * `sin(u) / u`, 1 at 0. In the inner loop of the maps, where `Math.sin` takes a third of the time of a
 * box: the sine is a series over half a turn instead, right to 1e-7.
 */
export function computeLineFactor(u: number): number {
  if (Math.abs(u) < 1e-9) return 1;
  const halfTurns = u * (1 / Math.PI);
  const whole = Math.floor(halfTurns + 0.5);
  return (signOfHalfTurns(whole) * sineOfHalfTurn(halfTurns - whole)) / u;
}

/** Sine of `r` half turns, from −0.5 to 0.5. */
function sineOfHalfTurn(r: number): number {
  const q = r * r;
  return (
    r *
    (3.141592653589793 +
      q *
        (-5.167712780049969 +
          q *
            (2.550164039877345 +
              q * (-0.5992645293207919 + q * (0.08214588661112822 + q * -0.007370430945714347)))))
  );
}

/** Cosine of `r` half turns, from −0.5 to 0.5. */
function cosineOfHalfTurn(r: number): number {
  const q = r * r;
  return (
    1 +
    q *
      (-4.934802200544679 +
        q *
          (4.058712126416768 +
            q *
              (-1.3352627688545893 +
                q * (0.2353306303588935 + q * (-0.02580689139001406 + q * 0.0019295743094039231)))))
  );
}

/** 1 for an even number, −1 for an odd one, without a branch, which a processor could not foresee. */
function signOfHalfTurns(whole: number): number {
  return 1 - 2 * (whole - 2 * Math.floor(whole * 0.5));
}

/** Writes sine and cosine at place `at`, right to 1e-7, in half the time of `Math.sin` and `Math.cos`. */
export function writeSineAndCosine(
  angleRad: number,
  sine: Float64Array,
  cosine: Float64Array,
  at: number,
): void {
  const halfTurns = angleRad * (1 / Math.PI);
  const whole = Math.floor(halfTurns + 0.5);
  const sign = signOfHalfTurns(whole);
  sine[at] = sign * sineOfHalfTurn(halfTurns - whole);
  cosine[at] = sign * cosineOfHalfTurn(halfTurns - whole);
}

/** `computeLineFactor` of `reach · wavenumber` for each wavenumber: in a loop of its own, it takes half the time. */
export function fillLineFactors(
  factors: Float64Array,
  wavenumbersRadPerM: Float32Array,
  reachM: number,
): void {
  for (let k = 0; k < factors.length; k++) {
    factors[k] = computeLineFactor(wavenumbersRadPerM[k] * reachM);
  }
}

/** The factor of one ray in its parts, at the nodes of a band: the argument `u`, its sine and its cosine. */
export interface LineFactorParts {
  readonly argument: Float64Array;
  readonly sine: Float64Array;
  readonly cosine: Float64Array;
}

/** Fills in the parts for `u = reach · wavenumber`, right to 1e-7. */
export function fillLineFactorParts(
  { argument, sine, cosine }: LineFactorParts,
  wavenumbersRadPerM: Float32Array,
  reachM: number,
): void {
  for (let n = 0; n < argument.length; n++) {
    argument[n] = wavenumbersRadPerM[n] * reachM;
    writeSineAndCosine(argument[n], sine, cosine, n);
  }
}
