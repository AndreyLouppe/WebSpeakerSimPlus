// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Mean energy of a sum of rays over a frequency band, without sampling the interference.
 *
 * A ray is one loudspeaker heard directly or through one reflector. It is computed at a few
 * frequencies only, the nodes, and its phase advance from one node to the next follows from its
 * arrival time. Between two nodes its level in dB and its phase are taken as linear in frequency, so
 * the ray is a complex exponential there and the energy of the sum has an exact integral. The result
 * stays right for two rays that arrive 200 ms apart, where a sampled sum needs thousands of
 * frequencies.
 *
 * Scenes with a line array box take `line-band-integral.ts` instead, on the same nodes.
 */

import type { ComplexSample } from 'stagebus/dsp';

/** Widest step between two nodes in octaves: half of a 1/3-octave step between ISO centres. */
const MAX_NODE_STEP_OCT = 0.2;
/** Narrowest step between two nodes in octaves: a filter of Q 30 is only 1/20 octave wide. */
const MIN_NODE_STEP_OCT = 1 / 384;
/** A corner of the loudspeaker data this close to another node, in octaves, gets no node. */
const MIN_CORNER_STEP_OCT = 1 / 48;
/** Largest relative error accepted half-way between two nodes on the response of a loudspeaker. */
const NODE_TOLERANCE = 0.02;
/** A smaller bulge, 0.02 dB in the mean, counts as none: the closed form of a lone ray is worth more. */
const MIN_BULGE = 0.003;
/** Above this bulge, a node lies in a notch: next to nothing there, the model says nothing about the middle. */
const MAX_BULGE = 0.5;
/** Share of the loudest response (-60 dB) below which the accepted error shrinks no further. */
const NODE_TOLERANCE_FLOOR = 1e-3;

/** A ray this far below the loudest one (-70 dB in energy) at both ends of a sub-band is left out. */
export const INAUDIBLE_ENERGY_RATIO = 1e-7;
/** Widest spread in radians that `integrateSum` covers in one step, for an error below 0.06 dB. */
const MAX_STEP_SPREAD_RAD = 3;
/** Keeps the closed form defined when the phase of two rays advances by the same amount. */
const PAIR_EPSILON = 1e-8;
/** Keeps the logarithm of an energy ratio finite. */
const ENERGY_EPSILON = 1e-30;

/**
 * Places the nodes of a band: its edges, the frequencies `breakpointsHz` where the loudspeaker data
 * have a corner, and as many others as the responses need to be log-linear between two nodes. The
 * responses are given without their electronic delay. Above `maxNodes`, the nodes are spread evenly
 * over the band instead.
 */
export function placeBandNodes(
  lowHz: number,
  highHz: number,
  breakpointsHz: Iterable<number>,
  responses: ReadonlyArray<(frequencyHz: number) => ComplexSample>,
  maxNodes: number = Infinity,
): Float32Array {
  const computed = new Map<number, ComplexSample[]>();
  const respond = (hz: number): ComplexSample[] => {
    let samples = computed.get(hz);
    if (!samples) {
      samples = responses.map((response) => response(hz));
      computed.set(hz, samples);
    }
    return samples;
  };

  const minRatio = Math.pow(2, MIN_CORNER_STEP_OCT);
  const fixed = [lowHz];
  for (const hz of [...breakpointsHz].sort((a, b) => a - b)) {
    if (hz > fixed[fixed.length - 1] * minRatio && hz * minRatio < highHz) fixed.push(hz);
  }
  fixed.push(highHz);

  // The next node is on top; one that is too far from the last accepted node gets another before it.
  const pending = fixed.reverse();
  const nodes = [pending.pop()!];
  while (pending.length > 0 && nodes.length + pending.length <= maxNodes) {
    const from = nodes[nodes.length - 1];
    const to = pending[pending.length - 1];
    if (needsNodeBetween(from, to, respond)) {
      pending.push(Math.sqrt(from * to));
    } else {
      nodes.push(pending.pop()!);
    }
  }
  if (pending.length === 0) {
    return Float32Array.from(nodes);
  }
  return Float32Array.from(
    { length: maxNodes },
    (_, i) => lowHz * Math.pow(highHz / lowHz, i / (maxNodes - 1)),
  );
}

function needsNodeBetween(
  fromHz: number,
  toHz: number,
  respond: (frequencyHz: number) => ComplexSample[],
): boolean {
  const octaves = Math.log2(toHz / fromHz);
  if (octaves > MAX_NODE_STEP_OCT) return true;
  if (octaves < 2 * MIN_NODE_STEP_OCT) return false;

  const middleHz = Math.sqrt(fromHz * toHz);
  const position = (middleHz - fromHz) / (toHz - fromHz);
  const start = respond(fromHz);
  const end = respond(toHz);
  const middle = respond(middleHz);
  const loudest = middle.reduce((max, h) => Math.max(max, Math.hypot(h.re, h.im)), 0);

  return middle.some((h, i) => {
    const a = start[i];
    const b = end[i];
    const modelLevel =
      Math.pow(Math.hypot(a.re, a.im), 1 - position) * Math.pow(Math.hypot(b.re, b.im), position);
    const modelPhase = Math.atan2(a.im, a.re) + position * computePhaseStepRad(a, b);
    const error = Math.hypot(
      h.re - modelLevel * Math.cos(modelPhase),
      h.im - modelLevel * Math.sin(modelPhase),
    );
    return error > NODE_TOLERANCE * Math.max(modelLevel, loudest * NODE_TOLERANCE_FLOOR);
  });
}

/** Phase from `a` to `b` in radians by the shortest arc, within ±π. */
export function computePhaseStepRad(a: ComplexSample, b: ComplexSample): number {
  return Math.atan2(b.im * a.re - b.re * a.im, b.re * a.re + b.im * a.im);
}

/**
 * How far the level of a response lies above its log-linear model half-way between two nodes, as a share of
 * the model; negative below it. 0 where the model does not hold: a notch has a zero.
 */
export function computeBulge(
  start: ComplexSample,
  middle: ComplexSample,
  end: ComplexSample,
): number {
  const model = Math.sqrt(Math.hypot(start.re, start.im) * Math.hypot(end.re, end.im));
  if (!(model > 0)) return 0;
  const bulge = Math.hypot(middle.re, middle.im) / model - 1;
  return Math.abs(bulge) < MIN_BULGE || bulge > MAX_BULGE ? 0 : bulge;
}

/** Rays that add with their phase inside each source, and only in part between sources. */
export interface PartialCoherence {
  /** Index after the last ray of each source, in order; the rays of a source follow each other. */
  readonly sourceEnds: readonly number[];
  /** Share of the energy computed with phase between sources, from node `n` to node `n + 1`. */
  readonly coherentShares: ArrayLike<number>;
}

/**
 * The rays of one receptor at the nodes of a band, with the constants of each sub-band. The caller fills
 * `pressureRe`, `pressureIm` and `phaseStepRad`, then calls `computeMeanEnergy` of the integrator.
 */
export abstract class BandRays {
  /** Complex pressure of ray `r` at node `n`, at `[r * nodeCount + n]`. */
  public readonly pressureRe: Float64Array;
  public readonly pressureIm: Float64Array;
  /** Phase advance in radians of ray `r` from node `n` to node `n + 1`, at `[r * nodeCount + n]`. */
  public readonly phaseStepRad: Float64Array;

  protected readonly nodeCount: number;
  protected readonly rayCount: number;

  // Constants of each sub-band. Rays are scaled by 1/√f, which turns df/f into df.
  protected readonly widthHz: Float64Array;
  protected readonly nodeScale: Float64Array;
  protected readonly logNodeScaleStep: Float64Array;
  protected readonly bandWeight: number;

  protected readonly energy: Float64Array;
  /** Log of the amplitude ratio of ray `r` from node `n` to node `n + 1`, at `[r * nodeCount + n]`. */
  protected readonly logGainStep: Float64Array;
  protected readonly loudestEnergy: Float64Array;

  // Audible rays of the current sub-band: value at both ends, log of their ratio, phase advance.
  protected readonly startRe: Float64Array;
  protected readonly startIm: Float64Array;
  protected readonly endRe: Float64Array;
  protected readonly endIm: Float64Array;
  protected readonly logGain: Float64Array;
  protected readonly turnRad: Float64Array;
  protected readonly rotationRe: Float64Array;
  protected readonly rotationIm: Float64Array;
  /** Sum of the rays, then its derivative: `[re, im, dRe, dIm]`. */
  protected readonly sum = new Float64Array(4);

  /** `maxExponentials` is the most that `integrateExponentials` will get. */
  constructor(
    frequenciesHz: ArrayLike<number>,
    rayCount: number,
    maxExponentials: number = rayCount,
    private readonly maxStepSpreadRad: number = MAX_STEP_SPREAD_RAD,
  ) {
    const nodeCount = frequenciesHz.length;
    this.nodeCount = nodeCount;
    this.rayCount = rayCount;

    this.pressureRe = new Float64Array(rayCount * nodeCount);
    this.pressureIm = new Float64Array(rayCount * nodeCount);
    this.phaseStepRad = new Float64Array(rayCount * nodeCount);
    this.energy = new Float64Array(rayCount * nodeCount);
    this.logGainStep = new Float64Array(rayCount * nodeCount);
    this.loudestEnergy = new Float64Array(nodeCount);

    this.widthHz = new Float64Array(nodeCount);
    this.nodeScale = new Float64Array(nodeCount);
    this.logNodeScaleStep = new Float64Array(nodeCount);
    let bandWeight = 0;
    for (let n = 0; n < nodeCount; n++) {
      const hz = frequenciesHz[n];
      this.nodeScale[n] = 1 / Math.sqrt(hz);
      if (n + 1 < nodeCount) {
        const nextHz = frequenciesHz[n + 1];
        const logRatio = Math.log(nextHz / hz);
        this.widthHz[n] = nextHz - hz;
        this.logNodeScaleStep[n] = -0.5 * logRatio;
        // Integral of 1/f by the same model, so that a flat response gives exactly its own level
        bandWeight += (this.widthHz[n] * (1 / hz - 1 / nextHz)) / logRatio;
      }
    }
    this.bandWeight = bandWeight;

    this.startRe = new Float64Array(maxExponentials);
    this.startIm = new Float64Array(maxExponentials);
    this.endRe = new Float64Array(maxExponentials);
    this.endIm = new Float64Array(maxExponentials);
    this.logGain = new Float64Array(maxExponentials);
    this.turnRad = new Float64Array(maxExponentials);
    this.rotationRe = new Float64Array(maxExponentials);
    this.rotationIm = new Float64Array(maxExponentials);
  }

  /** Energy of every ray at each node, the loudest at each node, and the change of level between nodes. */
  protected measureRays(): void {
    const { pressureRe, pressureIm, energy, logGainStep, loudestEnergy, nodeCount, rayCount } =
      this;
    loudestEnergy.fill(0);
    for (let r = 0, at = 0; r < rayCount; r++) {
      for (let n = 0; n < nodeCount; n++, at++) {
        const e = pressureRe[at] * pressureRe[at] + pressureIm[at] * pressureIm[at];
        energy[at] = e;
        if (e > loudestEnergy[n]) loudestEnergy[n] = e;
        if (n > 0) {
          logGainStep[at - 1] =
            0.5 * Math.log((e + ENERGY_EPSILON) / (energy[at - 1] + ENERGY_EPSILON)) +
            this.logNodeScaleStep[n - 1];
        }
      }
    }
  }

  /**
   * Energy of the sum of the first `count` audible rays over the current sub-band. `minTurn` and `maxTurn`
   * bound their phase advances, `maxLogGain` their changes of level.
   */
  protected integrateExponentials(
    count: number,
    minTurn: number,
    maxTurn: number,
    maxLogGain: number,
  ): number {
    const spread = Math.max(maxTurn - minTurn, 2 * maxLogGain);
    const steps = Math.max(1, Math.ceil(spread / this.maxStepSpreadRad));
    // Measured cost of both ways, in units of one pair
    const sumCost = count * (steps === 1 ? 2 : 4 + steps);
    return sumCost < 0.5 * count * count
      ? this.integrateSum(count, steps, 0.5 * (minTurn + maxTurn))
      : this.integratePairs(count);
  }

  /**
   * Exact integral of every product of two rays, itself a complex exponential. The cost does not
   * depend on the arrival times, but grows with the square of the number of rays.
   */
  private integratePairs(count: number): number {
    const { startRe, startIm, endRe, endIm, logGain, turnRad } = this;
    let total = 0;
    for (let i = 0; i < count; i++) {
      const aRe = startRe[i];
      const aIm = startIm[i];
      const bRe = endRe[i];
      const bIm = endIm[i];
      const gain = logGain[i];
      const turn = turnRad[i];

      let cross = 0;
      for (let k = 0; k < i; k++) {
        const startProductRe = aRe * startRe[k] + aIm * startIm[k];
        const startProductIm = aIm * startRe[k] - aRe * startIm[k];
        const endProductRe = bRe * endRe[k] + bIm * endIm[k];
        const endProductIm = bIm * endRe[k] - bRe * endIm[k];
        const x = gain + logGain[k];
        const y = turn - turnRad[k];
        cross +=
          ((endProductRe - startProductRe) * x +
            (endProductIm - startProductIm) * y +
            startProductRe * PAIR_EPSILON) /
          (x * x + y * y + PAIR_EPSILON);
      }

      const startEnergy = aRe * aRe + aIm * aIm;
      const endEnergy = bRe * bRe + bIm * bIm;
      const x = 2 * gain;
      const own =
        ((endEnergy - startEnergy) * x + startEnergy * PAIR_EPSILON) / (x * x + PAIR_EPSILON);
      total += 2 * cross + own;
    }
    return total;
  }

  /**
   * Sums the rays at `steps + 1` regular frequencies, with the derivative of the sum, and integrates
   * the energy of the cubic that joins them. The phase is counted from `middleTurnRad`, the middle of
   * the spread. The cost grows with the number of rays and with the spread of their arrival times.
   */
  private integrateSum(count: number, steps: number, middleTurnRad: number): number {
    const { startRe, startIm, logGain, turnRad, rotationRe, rotationIm, sum } = this;
    const step = 1 / steps;
    if (steps > 1) {
      for (let i = 0; i < count; i++) {
        const gain = Math.exp(logGain[i] * step);
        const turn = (turnRad[i] - middleTurnRad) * step;
        rotationRe[i] = gain * Math.cos(turn);
        rotationIm[i] = gain * Math.sin(turn);
      }
    }

    this.sumRays(startRe, startIm, count, step, middleTurnRad);
    let pRe = sum[0];
    let pIm = sum[1];
    let dRe = sum[2];
    let dIm = sum[3];
    let total = 0;
    for (let s = 1; s <= steps; s++) {
      if (s < steps) {
        for (let i = 0; i < count; i++) {
          const re = startRe[i];
          const im = startIm[i];
          startRe[i] = re * rotationRe[i] - im * rotationIm[i];
          startIm[i] = re * rotationIm[i] + im * rotationRe[i];
        }
        this.sumRays(startRe, startIm, count, step, middleTurnRad);
      } else {
        this.sumRays(this.endRe, this.endIm, count, step, middleTurnRad);
        this.rotateSum(-middleTurnRad);
      }

      const qRe = sum[0];
      const qIm = sum[1];
      const eRe = sum[2];
      const eIm = sum[3];
      // Integral of |cubic|² over the step, from both values and both derivatives
      total +=
        156 * (pRe * pRe + pIm * pIm + qRe * qRe + qIm * qIm) +
        108 * (pRe * qRe + pIm * qIm) +
        44 * (pRe * dRe + pIm * dIm - qRe * eRe - qIm * eIm) +
        26 * (dRe * qRe + dIm * qIm - pRe * eRe - pIm * eIm) +
        4 * (dRe * dRe + dIm * dIm + eRe * eRe + eIm * eIm) -
        6 * (dRe * eRe + dIm * eIm);
      pRe = qRe;
      pIm = qIm;
      dRe = eRe;
      dIm = eIm;
    }
    return (total * step) / 420;
  }

  /** Writes the sum of the rays into `sum`, and its derivative over one step. */
  private sumRays(
    re: Float64Array,
    im: Float64Array,
    count: number,
    step: number,
    middleTurnRad: number,
  ): void {
    const { logGain, turnRad, sum } = this;
    let pRe = 0;
    let pIm = 0;
    let dRe = 0;
    let dIm = 0;
    for (let i = 0; i < count; i++) {
      const a = re[i];
      const b = im[i];
      const gain = logGain[i];
      const turn = turnRad[i] - middleTurnRad;
      pRe += a;
      pIm += b;
      dRe += a * gain - b * turn;
      dIm += b * gain + a * turn;
    }
    sum[0] = pRe;
    sum[1] = pIm;
    sum[2] = dRe * step;
    sum[3] = dIm * step;
  }

  private rotateSum(angleRad: number): void {
    const { sum } = this;
    const cos = Math.cos(angleRad);
    const sin = Math.sin(angleRad);
    for (let i = 0; i < 4; i += 2) {
      const re = sum[i];
      const im = sum[i + 1];
      sum[i] = re * cos - im * sin;
      sum[i + 1] = re * sin + im * cos;
    }
  }
}

/** Integrates the energy of the rays over the band covered by the nodes, each a complex exponential between two. */
export class RayBandIntegrator extends BandRays {
  /**
   * Mean of `|sum of the rays|²` over the band, for a signal with equal energy per octave. With
   * `coherence`, part of it is replaced by the sum of the energies of each source alone.
   */
  public computeMeanEnergy(coherence?: PartialCoherence): number {
    const { nodeCount, rayCount } = this;
    this.measureRays();

    let total = 0;
    for (let n = 0; n + 1 < nodeCount; n++) {
      const share = coherence ? coherence.coherentShares[n] : 1;
      let subBand = share > 0 ? share * this.integrateSubBand(n, 0, rayCount) : 0;
      if (coherence && share < 1) {
        let firstRay = 0;
        for (const endRay of coherence.sourceEnds) {
          subBand += (1 - share) * this.integrateSubBand(n, firstRay, endRay);
          firstRay = endRay;
        }
      }
      total += this.widthHz[n] * subBand;
    }
    return total / this.bandWeight;
  }

  /** Energy of the sum of the rays `[firstRay, endRay)`, integrated from node `n` to the next one. */
  private integrateSubBand(n: number, firstRay: number, endRay: number): number {
    const { pressureRe, pressureIm, phaseStepRad, energy, logGainStep, nodeCount } = this;
    const { startRe, startIm, endRe, endIm, logGain, turnRad } = this;
    const startScale = this.nodeScale[n];
    const endScale = this.nodeScale[n + 1];
    const startFloor = this.loudestEnergy[n] * INAUDIBLE_ENERGY_RATIO;
    const endFloor = this.loudestEnergy[n + 1] * INAUDIBLE_ENERGY_RATIO;

    let count = 0;
    let minTurn = Infinity;
    let maxTurn = -Infinity;
    let maxLogGain = 0;
    for (let r = firstRay; r < endRay; r++) {
      const at = r * nodeCount + n;
      if (energy[at] < startFloor && energy[at + 1] < endFloor) continue;

      const gain = logGainStep[at];
      const turn = phaseStepRad[at];
      startRe[count] = pressureRe[at] * startScale;
      startIm[count] = pressureIm[at] * startScale;
      endRe[count] = pressureRe[at + 1] * endScale;
      endIm[count] = pressureIm[at + 1] * endScale;
      logGain[count] = gain;
      turnRad[count] = turn;
      count++;

      if (turn < minTurn) minTurn = turn;
      if (turn > maxTurn) maxTurn = turn;
      maxLogGain = Math.max(maxLogGain, Math.abs(gain));
    }

    return this.integrateExponentials(count, minTurn, maxTurn, maxLogGain);
  }
}
