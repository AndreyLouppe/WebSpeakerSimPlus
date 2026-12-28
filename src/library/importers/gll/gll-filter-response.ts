// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT
// Filter definitions after gll-tools (https://github.com/cwBudde/gll-tools), Copyright (c) Christian-W. Budde (MIT)

/**
 * Frequency response of the filters in a GLL file: analog low-pass, high-pass, all-pass, peak and shelf, and
 * measured spectra ("FIR"), which often hold the whole crossover or processor of a box.
 */

import type { ComplexSample } from 'stagebus/dsp';
import type {
  GllBaseFilter,
  GllFilterGroup,
  GllIirFilterParams,
  GllLinearSpectrum,
} from './gll-container-parser.js';
import type { GllTransferFunction } from './gll-spectrum-parser.js';

const TWO_PI = 2 * Math.PI;
const UNITY: ComplexSample = { re: 1, im: 0 };

const multiply = (a: ComplexSample, b: ComplexSample): ComplexSample => ({
  re: a.re * b.re - a.im * b.im,
  im: a.re * b.im + a.im * b.re,
});

function divide(a: ComplexSample, b: ComplexSample): ComplexSample {
  const power = b.re * b.re + b.im * b.im;
  return { re: (a.re * b.re + a.im * b.im) / power, im: (a.im * b.re - a.re * b.im) / power };
}

const fromPolar = (magnitude: number, phaseRad: number): ComplexSample => ({
  re: magnitude * Math.cos(phaseRad),
  im: magnitude * Math.sin(phaseRad),
});

/** Reads a spectrum with logarithmic steps at one frequency. */
export function interpolateTfComplexAtHz(tf: GllTransferFunction, freqHz: number): ComplexSample {
  const n = tf.levelDb.length;
  if (n === 0 || tf.definition.bandsPerOctave <= 0 || tf.definition.startFreqHz <= 0) return UNITY;
  const idxFloat =
    tf.definition.bandsPerOctave * Math.log2(Math.max(1e-3, freqHz) / tf.definition.startFreqHz);
  const i0 = Math.max(0, Math.min(n - 1, Math.floor(idxFloat)));
  const i1 = Math.max(0, Math.min(n - 1, Math.ceil(idxFloat)));
  const frac = Math.max(0, Math.min(1, idxFloat - i0));
  const at = (i: number) =>
    fromPolar(
      Math.pow(10, tf.levelDb[i] / 20),
      (i < tf.phaseRad.length ? tf.phaseRad[i] : 0) - TWO_PI * freqHz * tf.delaySec,
    );
  const [a, b] = [at(i0), at(i1)];
  return { re: (1 - frac) * a.re + frac * b.re, im: (1 - frac) * a.im + frac * b.im };
}

/** Coefficients of the denominator of a low-pass, from the constant upwards; `s` = 1j at its frequency. */
function findLowPassPolynomial({ filterShape, order, alignment, qFactor }: GllIirFilterParams) {
  const n = Math.max(1, Math.min(8, order));
  if (filterShape === 3) return n === 1 ? [1, 1] : [1, 1 / (qFactor > 0 ? qFactor : 1), 1];
  if (filterShape === 2) return scaleBessel(n, alignment);
  // Butterworth; a Linkwitz-Riley is two of half the order, one behind the other
  let polynomial = n % 2 === 1 ? [1, 1] : [1];
  for (let k = 1; k <= Math.floor(n / 2); k++) {
    const damping = 2 * Math.sin(((2 * k - 1) * Math.PI) / (2 * n));
    const next = new Array<number>(polynomial.length + 2).fill(0);
    polynomial.forEach((c, i) => {
      next[i] += c;
      next[i + 1] += c * damping;
      next[i + 2] += c;
    });
    polynomial = next;
  }
  return polynomial;
}

/** Bessel low-pass, scaled so that its frequency lies at -3 dB, at -6 dB or where the slopes meet. */
function scaleBessel(order: number, alignment: number): number[] {
  const polynomial = [1];
  for (let k = 1; k <= order; k++) {
    polynomial.push((polynomial[k - 1] * 2 * (order - k + 1)) / (k * (2 * order - k + 1)));
  }
  const scaled = (scale: number) => polynomial.map((c, i) => c * scale ** i);
  if (alignment !== 1 && alignment !== 2) return scaled(polynomial[order] ** (-1 / order));
  const wanted = alignment === 1 ? 2 : 4;
  let [low, high] = [0.1, 20];
  for (let step = 0; step < 50; step++) {
    const middle = (low + high) / 2;
    const { re, im } = evaluatePolynomial(scaled(middle), 1);
    if (re * re + im * im < wanted) low = middle;
    else high = middle;
  }
  return scaled(low);
}

/** Value of a polynomial of `s` = j·`omega`. */
function evaluatePolynomial(coefficients: readonly number[], omega: number): ComplexSample {
  let [re, im] = [0, 0];
  for (let i = coefficients.length - 1; i >= 0; i--) {
    [re, im] = [coefficients[i] - im * omega, re * omega];
  }
  return { re, im };
}

/** Prepares an analog filter; null for a type that the format does not name. */
function compileAnalogFilter(
  params: GllIirFilterParams,
): ((freqHz: number) => ComplexSample) | null {
  const { filterType, filterShape, freqCritHz, parametricGainDb } = params;
  if (!(freqCritHz > 0) || filterType < 0 || filterType > 6) return null;
  const isLinkwitzRiley = filterShape === 1;
  const polynomial = findLowPassPolynomial(
    isLinkwitzRiley
      ? { ...params, filterShape: 0, order: Math.max(1, Math.floor(params.order / 2)) }
      : params,
  );
  const lowPass = (ratio: number) => divide(UNITY, evaluatePolynomial(polynomial, ratio));
  const highPass = (ratio: number) =>
    divide(UNITY, evaluatePolynomial(polynomial, -1 / Math.max(1e-9, ratio)));
  const gain = Math.pow(10, ((isLinkwitzRiley ? 0.5 : 1) * parametricGainDb) / 20);
  // A symmetric peak cuts with the mirror image of its boost; the plain one gets narrower as it cuts
  const isMirrored = filterType === 4 && gain < 1;
  // The two halves of a shelf of the second order meet in opposite phase
  const highSign = polynomial.length === 3 ? -1 : 1;

  const evaluateOnce = (ratio: number): ComplexSample => {
    if (filterType === 0) return lowPass(ratio);
    if (filterType === 1) return highPass(ratio);
    if (filterType === 2) return divide(lowPass(ratio), lowPass(-ratio));
    const [low, high] = [lowPass(ratio), highPass(ratio)];
    if (filterType <= 4) {
      const boost = (isMirrored ? 1 / gain : gain) - 1;
      const peak = { re: 1 + boost * (1 - low.re - high.re), im: -boost * (low.im + high.im) };
      return isMirrored ? divide(UNITY, peak) : peak;
    }
    const [lowGain, highGain] = filterType === 5 ? [gain, highSign] : [1, highSign * gain];
    return {
      re: lowGain * low.re + highGain * high.re,
      im: lowGain * low.im + highGain * high.im,
    };
  };
  return (freqHz) => {
    const once = evaluateOnce(freqHz / freqCritHz);
    return isLinkwitzRiley ? multiply(once, once) : once;
  };
}

/** A measured spectrum, and the delay that was taken out of it so that it can be read between its points. */
function compileLinearSpectrum({ isComplex, first, second, sampleRateHz }: GllLinearSpectrum): {
  readonly delaySec: number;
  readonly at: (freqHz: number) => ComplexSample;
} {
  const count = first.length;
  const stepHz = sampleRateHz / 2 / (count - 1);
  const pointAt = (i: number): ComplexSample =>
    isComplex ? { re: first[i], im: second[i] ?? 0 } : fromPolar(first[i], second[i] ?? 0);

  // The mean turn from one point to the next, by power, is the delay
  let [re, im] = [0, 0];
  let previous = pointAt(0);
  for (let i = 1; i < count && i * stepHz <= 20000; i++) {
    const point = pointAt(i);
    re += point.re * previous.re + point.im * previous.im;
    im += point.im * previous.re - point.re * previous.im;
    previous = point;
  }
  const delaySec = re === 0 && im === 0 ? 0 : -Math.atan2(im, re) / (TWO_PI * stepHz);

  const alignedAt = (i: number) =>
    multiply(pointAt(i), fromPolar(1, TWO_PI * i * stepHz * delaySec));
  return {
    delaySec,
    at: (freqHz) => {
      const place = Math.max(0, Math.min(count - 1, freqHz / stepHz));
      const i = Math.min(count - 2, Math.floor(place));
      const [a, b, frac] = [alignedAt(i), alignedAt(i + 1), place - i];
      return multiply(
        { re: (1 - frac) * a.re + frac * b.re, im: (1 - frac) * a.im + frac * b.im },
        fromPolar(1, -TWO_PI * freqHz * delaySec),
      );
    },
  };
}

/** What the filters between an input and a source do to the sound. */
export interface GllFilterResponse {
  /** Plain delay, contained in `at` as phase: of the bank, of each filter and of measured spectra. */
  readonly delaySec: number;
  /** Complex gain at one frequency. */
  readonly at: (freqHz: number) => ComplexSample;
}

/**
 * Prepares the filters that a user gets first: the definitions of a group are settings to choose from.
 * Null if they change nothing.
 */
export function compileFilterGroup(group: GllFilterGroup | undefined): GllFilterResponse | null {
  const bank = group?.filters[0]?.bank;
  if (!bank || bank.bypass) return null;
  if (bank.muteInput) return { delaySec: 0, at: () => ({ re: 0, im: 0 }) };

  const stages: ((freqHz: number) => ComplexSample)[] = [];
  let ownDelaySec = 0;
  let plainDelaySec = bank.delaySec;
  let gain = (bank.invertPolarity ? -1 : 1) * Math.pow(10, bank.gainDb / 20);
  const addShape = ({ logSpectrum, linearSpectrum, iirParams }: GllBaseFilter): void => {
    if (logSpectrum) stages.push((freqHz) => interpolateTfComplexAtHz(logSpectrum, freqHz));
    if (linearSpectrum) {
      const { at, delaySec } = compileLinearSpectrum(linearSpectrum);
      stages.push(at);
      ownDelaySec += delaySec;
    }
    const analog = iirParams && compileAnalogFilter(iirParams);
    if (analog) stages.push(analog);
  };
  for (const filter of bank.filters) {
    if (filter.bypass) continue;
    gain *= (filter.invertPolarity ? -1 : 1) * Math.pow(10, filter.gainDb / 20);
    plainDelaySec += filter.delaySec;
    addShape(filter);
  }
  return {
    delaySec: plainDelaySec + ownDelaySec,
    at: (freqHz) =>
      stages.reduce(
        (sum, stage) => multiply(sum, stage(freqHz)),
        fromPolar(gain, -TWO_PI * freqHz * plainDelaySec),
      ),
  };
}
