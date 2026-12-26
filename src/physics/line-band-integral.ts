// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Mean energy of a sum of rays over a frequency band, where some rays come from line array boxes.
 *
 * The factor `sin(u) / u` of a waveguide has zeros and changes its sign: between two nodes it is no
 * complex exponential, so `band-integral.ts` is up to 8 dB off below an array. Here the rays are taken at
 * the nodes without that factor, and `u`, linear in frequency, carries it from one node to the next.
 *
 * The rays of an array through one reflector arrive close together, so they are added up at a few regular
 * points of each sub-band first. Such a group is a slow function times `e^(iφt)`, with `t` from 0 to 1 over
 * the sub-band and `φ` the middle of the phase advances of its rays. The energy of the sum is that of each
 * group, plus the product of every two groups: a slow function times `e^(iwt)`, integrated with `w` exact.
 */

import { BandRays, INAUDIBLE_ENERGY_RATIO } from './band-integral.js';
import { writeSineAndCosine, type LineFactorParts } from './waveguide.js';

/** Phase spread of a group in radians that one step between two points covers. */
const STEP_SPREAD_RAD = 2.75;
/** The same for a sum of lone rays. */
const LONE_STEP_SPREAD_RAD = 1;
/** Weight of a change of level against one of phase. */
const GAIN_WEIGHT = 3;
/** Added to the number of steps, which makes two at least: one alone is up to 0.08 dB off under a steep filter. */
const EXTRA_STEPS = 1.25;

/** Two groups are far apart from this phase on, in radians over the sub-band... */
const MIN_FAR_RAD = 20;
/** ...if it is also this many times the sum of their half-spreads. */
const FAR_SPREAD_RATIO = 2;

/** Up to this many boxes in every line array, two exponentials for each ray are faster than groups. */
const MAX_SHORT_ARRAY = 2;

/** Below this square of its exponent, a product of two rays counts as constant. */
const MIN_EXPONENT_SQUARE = 1e-8;

// Measured cost of a sub-band, to choose the number of steps
const RAY_STEP_COST = 5;
const LONE_PAIR_COST = 2;
const PAIR_COST = 12;
const PAIR_STEP_COST = 1;

/** Below this phase in radians, the weights of `fillStepWeights` come from a series. */
const MAX_SERIES_RAD = 0.7;
/** `∫ tᵏ (1 − 3t² + 2t³) dt` and `∫ tᵏ (t − 2t² + t³) dt` from 0 to 1. */
const VALUE_MOMENTS = Float64Array.from(
  { length: 9 },
  (_, k) => 1 / (k + 1) - 3 / (k + 3) + 2 / (k + 4),
);
const SLOPE_MOMENTS = Float64Array.from(
  { length: 9 },
  (_, k) => 1 / (k + 2) - 2 / (k + 3) + 1 / (k + 4),
);

/** Numbers of one point: `[re, im, slopeRe, slopeIm]`. */
const POINT_SIZE = 4;

/** Numbers of one pair of groups: `[a, b, 1 if far apart]`. */
const PAIR_SIZE = 3;

/** Rays of one source through one reflector, `[firstRay, endRay)`: they always share a group. */
export interface RayBundle {
  readonly firstRay: number;
  readonly endRay: number;
  readonly sourceIndex: number;
  /** Some of its rays may have a waveguide factor. */
  readonly isLineArray: boolean;
}

/**
 * Integrates the energy of the rays over the band covered by the nodes. For a ray that holds its whole
 * pressure, `lineFactors` stays at 0; for one without its waveguide factor, the caller fills it in.
 */
export class LineBandIntegrator extends BandRays {
  /** Factor of ray `r` at node `n` that its pressure leaves out, at `[r * nodeCount + n]`; `u` = 0 for none. */
  public readonly lineFactors: LineFactorParts;
  /**
   * `computeBulge` of the loudspeaker of ray `r` between nodes `n` and `n + 1`, at `[r * nodeCount + n]`: its
   * pressure is the log-linear one times `1 + 4 · bulge · t (1 − t)`.
   */
  public readonly bulge: Float64Array;

  private readonly bundles: readonly RayBundle[];
  /** Every line array is short enough for `listAllRays`. */
  private readonly hasFewRays: boolean;
  /** Group of each bundle in the current sub-band, −1 when none of its rays is audible. */
  private readonly groupOfBundle: Int32Array;
  /** Range of the phase advances of each bundle, widened by the change of `u` and of the level. */
  private readonly minTurnRad: Float64Array;
  private readonly maxTurnRad: Float64Array;

  // Groups of the current sub-band
  private readonly sourceOfGroup: Int32Array;
  /** The only ray of the group, if it is a complex exponential: then a closed form exists. −1 otherwise. */
  private readonly loneRay: Int32Array;
  private readonly middleTurnRad: Float64Array;
  private readonly halfSpreadRad: Float64Array;
  /** 1 for a group whose slopes are needed between the ends, for a pair that is not far apart. */
  private readonly needsSlopes: Uint8Array;
  /** The rotation of the phase of the group from one point to the next. */
  private readonly stepCosine: Float64Array;
  private readonly stepSine: Float64Array;
  private steps = 1;
  /**
   * Value of group `g` at point `j` and slope of its slow part, both turned by the phase of the group, at
   * `[(g * (steps + 1) + j) * POINT_SIZE]`. Grows with the number of steps.
   */
  private points = new Float64Array(0);

  /** Source of each exponential that `listExponentials` gives. */
  private readonly sourceOfExponential: Int32Array;
  /** The last group before each one that is no lone ray, −1 for none. */
  private readonly previousJoint: Int32Array;
  /** The pairs of groups of the current sub-band, `PAIR_SIZE` numbers each. */
  private readonly pairs: Int32Array;
  // Of the pair at hand: products at both ends, and weights `[valueRe, valueIm, slopeRe, slopeIm]`
  private readonly startProduct = new Float64Array(POINT_SIZE);
  private readonly endProduct = new Float64Array(POINT_SIZE);
  private readonly weights = new Float64Array(POINT_SIZE);

  constructor(frequenciesHz: ArrayLike<number>, bundles: readonly RayBundle[]) {
    const rayCount = bundles.reduce((max, { endRay }) => Math.max(max, endRay), 0);
    super(frequenciesHz, rayCount, 2 * rayCount, LONE_STEP_SPREAD_RAD);
    const size = rayCount * frequenciesHz.length;
    this.lineFactors = {
      argument: new Float64Array(size),
      sine: new Float64Array(size),
      cosine: new Float64Array(size),
    };
    this.bulge = new Float64Array(size);
    this.bundles = bundles;
    this.hasFewRays = bundles.every(
      ({ firstRay, endRay, isLineArray }) => !isLineArray || endRay - firstRay <= MAX_SHORT_ARRAY,
    );
    this.groupOfBundle = new Int32Array(bundles.length);
    this.minTurnRad = new Float64Array(bundles.length);
    this.maxTurnRad = new Float64Array(bundles.length);
    this.sourceOfGroup = new Int32Array(rayCount);
    this.loneRay = new Int32Array(rayCount);
    this.middleTurnRad = new Float64Array(bundles.length);
    this.halfSpreadRad = new Float64Array(bundles.length);
    this.needsSlopes = new Uint8Array(bundles.length);
    this.previousJoint = new Int32Array(bundles.length);
    this.sourceOfExponential = new Int32Array(2 * rayCount);
    this.pairs = new Int32Array(((bundles.length * (bundles.length - 1)) / 2) * PAIR_SIZE);
    this.stepCosine = new Float64Array(bundles.length);
    this.stepSine = new Float64Array(bundles.length);
  }

  /**
   * Mean of `|sum of the rays|²` over the band, for a signal with equal energy per octave. With
   * `coherentShares`, one for each node, two sources add with their phase to that share only.
   */
  public computeMeanEnergy(coherentShares?: ArrayLike<number>): number {
    this.measureRays();
    let total = 0;
    for (let n = 0; n + 1 < this.nodeCount; n++) {
      const startShare = coherentShares ? coherentShares[n] : 1;
      const endShare = coherentShares ? coherentShares[n + 1] : 1;
      total += this.widthHz[n] * this.integrateSubBand(n, startShare, endShare);
    }
    return total / this.bandWeight;
  }

  /** Energy of the sum of all rays, integrated from node `n` to the next one. */
  private integrateSubBand(n: number, startShare: number, endShare: number): number {
    if (this.hasFewRays) {
      const count = this.listAllRays(n);
      if (count >= 0) return this.integrateLoneRays(n, count, startShare, endShare);
    }
    const groupCount = this.formGroups(n, startShare === 1 && endShare === 1);
    const pairCount = this.listPairs(groupCount, startShare, endShare);
    this.sumGroups(n, groupCount);

    const { loneRay, sourceOfGroup, pairs } = this;
    let total = this.integrateLoneRays(n, groupCount, startShare, endShare);
    for (let g = 0; g < groupCount; g++) {
      if (loneRay[g] < 0) total += this.integrateGroup(g);
    }
    for (let i = 0; i < pairCount; i += PAIR_SIZE) {
      const a = pairs[i];
      const b = pairs[i + 1];
      const isSameSource = sourceOfGroup[a] === sourceOfGroup[b];
      const start = isSameSource ? 1 : startShare;
      const end = isSameSource ? 1 : endShare;
      total +=
        2 *
        (pairs[i + 2] === 1
          ? this.integrateFarPair(a, b, start, end)
          : this.integrateNearPair(a, b, start, end));
    }
    return total;
  }

  /**
   * Makes every ray a lone one, also with a waveguide, and returns their number: −1 when one is no
   * exponential for another reason.
   */
  private listAllRays(n: number): number {
    const { bundles, nodeCount, bulge, loneRay, sourceOfGroup } = this;
    let count = 0;
    for (const { firstRay, endRay, sourceIndex } of bundles) {
      for (let r = firstRay; r < endRay; r++) {
        const at = r * nodeCount + n;
        if (this.isSilent(at, n)) continue;
        if (bulge[at] !== 0) return -1;
        loneRay[count] = r;
        sourceOfGroup[count] = sourceIndex;
        count++;
      }
    }
    return count;
  }

  /**
   * Makes a group of each bundle, or of all that lie close together where `chooseSteps` finds that cheaper,
   * and returns the number of groups.
   */
  private formGroups(n: number, mixesSources: boolean): number {
    const { bundles, groupOfBundle, minTurnRad, maxTurnRad, sourceOfGroup, loneRay } = this;
    // Range of a group until its last bundle is known
    const { middleTurnRad: min, halfSpreadRad: max } = this;
    const isMerging = this.chooseSteps(n, mixesSources);
    const widest = (this.steps - EXTRA_STEPS) * STEP_SPREAD_RAD;

    let groupCount = 0;
    for (let i = 0; i < bundles.length; i++) {
      const from = minTurnRad[i];
      const to = maxTurnRad[i];
      groupOfBundle[i] = -1;
      if (from > to) continue;

      const { sourceIndex, firstRay } = bundles[i];
      let g = isMerging ? 0 : groupCount;
      while (g < groupCount && Math.max(max[g], to) - Math.min(min[g], from) > widest) {
        g++;
      }
      groupOfBundle[i] = g;
      if (g === groupCount) {
        groupCount++;
        min[g] = from;
        max[g] = to;
        sourceOfGroup[g] = sourceIndex;
        loneRay[g] = this.isLone(bundles[i], n) ? firstRay : -1;
      } else {
        min[g] = Math.min(min[g], from);
        max[g] = Math.max(max[g], to);
        loneRay[g] = -1;
      }
    }

    for (let g = 0; g < groupCount; g++) {
      const from = min[g];
      const to = max[g];
      this.middleTurnRad[g] = 0.5 * (from + to);
      this.halfSpreadRad[g] = 0.5 * (to - from);
    }
    return groupCount;
  }

  /** Whether a bundle is one ray that is a complex exponential from node `n` to the next one. */
  private isLone({ firstRay, endRay }: RayBundle, n: number): boolean {
    const at = firstRay * this.nodeCount + n;
    return endRay - firstRay === 1 && this.lineFactors.argument[at] === 0 && this.bulge[at] === 0;
  }

  /**
   * Finds the range of each bundle, then what costs least: each bundle a group of its own, at as many steps
   * as the widest one needs, or groups of several, fewer with more steps. Returns whether to merge them,
   * which only sources that add with their phase can do.
   */
  private chooseSteps(n: number, mixesSources: boolean): boolean {
    const { bundles, nodeCount, phaseStepRad, logGainStep, minTurnRad, maxTurnRad } = this;
    const { argument } = this.lineFactors;
    let audibleRays = 0;
    let audibleBundles = 0;
    let loneRays = 0;
    let widest = 0;
    let first = Infinity;
    let last = -Infinity;
    for (let i = 0; i < bundles.length; i++) {
      const { firstRay, endRay } = bundles[i];
      let from = Infinity;
      let to = -Infinity;
      for (let r = firstRay; r < endRay; r++) {
        const at = r * nodeCount + n;
        if (this.isSilent(at, n)) continue;
        // sin(u) is half the difference of two waves, whose phases advance by ± the change of u. A change
        // of level needs as many steps as one of phase.
        const change =
          Math.abs(argument[at + 1] - argument[at]) + GAIN_WEIGHT * Math.abs(logGainStep[at]);
        from = Math.min(from, phaseStepRad[at] - change);
        to = Math.max(to, phaseStepRad[at] + change);
        audibleRays++;
      }
      minTurnRad[i] = from;
      maxTurnRad[i] = to;
      if (from > to) continue;
      audibleBundles++;
      if (this.isLone(bundles[i], n)) loneRays++;
      widest = Math.max(widest, to - from);
      first = Math.min(first, from);
      last = Math.max(last, to);
    }

    const fewest = countSteps(widest);
    this.steps = fewest;
    if (!mixesSources || audibleBundles < 2) return false;

    const lonePairs = 0.5 * loneRays * loneRays;
    let lowestCost =
      (audibleRays - loneRays) * fewest * RAY_STEP_COST +
      lonePairs * LONE_PAIR_COST +
      (0.5 * audibleBundles * audibleBundles - lonePairs) * (PAIR_COST + fewest * PAIR_STEP_COST);
    let isMerging = false;
    // As many as one group of all rays needs
    const most = countSteps(last - first);
    for (let steps = fewest; ; steps = Math.min(most, 2 * steps)) {
      const groups = Math.min(audibleBundles, 1 + (last - first) / (steps * STEP_SPREAD_RAD));
      const cost =
        audibleRays * steps * RAY_STEP_COST +
        0.5 * groups * groups * (PAIR_COST + steps * PAIR_STEP_COST);
      if (cost < lowestCost) {
        lowestCost = cost;
        this.steps = steps;
        isMerging = true;
      }
      if (steps >= most) return isMerging;
    }
  }

  /** Whether a ray is too weak to count from node `n` to the next one; `at` is its place at node `n`. */
  private isSilent(at: number, n: number): boolean {
    const { energy, loudestEnergy } = this;
    return (
      energy[at] < loudestEnergy[n] * INAUDIBLE_ENERGY_RATIO &&
      energy[at + 1] < loudestEnergy[n + 1] * INAUDIBLE_ENERGY_RATIO
    );
  }

  private isFarApart(a: number, b: number): boolean {
    const apart = Math.abs(this.middleTurnRad[a] - this.middleTurnRad[b]);
    const spread = this.halfSpreadRad[a] + this.halfSpreadRad[b];
    return apart >= MIN_FAR_RAD && apart >= FAR_SPREAD_RATIO * spread;
  }

  /**
   * Lists the pairs of groups that `integrateLoneRays` leaves out and marks the groups whose slopes the near
   * ones need. Returns the length of the list.
   */
  private listPairs(groupCount: number, startShare: number, endShare: number): number {
    const { pairs, needsSlopes, sourceOfGroup, loneRay, previousJoint } = this;
    needsSlopes.fill(0, 0, groupCount);
    const isApart = startShare === 0 && endShare === 0;
    let count = 0;
    let lastJoint = -1;
    for (let a = 0; a < groupCount; a++) {
      const isLone = loneRay[a] >= 0;
      // The pairs of two lone rays are added up by `integrateLoneRays`
      for (let b = isLone ? lastJoint : a - 1; b >= 0; b = isLone ? previousJoint[b] : b - 1) {
        const isSameSource = sourceOfGroup[b] === sourceOfGroup[a];
        // The groups of a source follow each other
        if (isApart && !isSameSource) break;
        const isFar = this.isFarApart(a, b);
        if (!isFar) {
          needsSlopes[a] = 1;
          needsSlopes[b] = 1;
        }
        pairs[count] = a;
        pairs[count + 1] = b;
        pairs[count + 2] = isFar ? 1 : 0;
        count += PAIR_SIZE;
      }
      previousJoint[a] = lastJoint;
      if (!isLone) lastJoint = a;
    }
    return count;
  }

  /** Adds up the rays of each group at its points, from their pressures at node `n` and at the next one. */
  private sumGroups(n: number, groupCount: number): void {
    const { bundles, groupOfBundle, middleTurnRad, steps } = this;
    const size = groupCount * (steps + 1) * POINT_SIZE;
    if (this.points.length < size) {
      this.points = new Float64Array(2 * size);
    }
    for (let g = 0; g < groupCount; g++) {
      if (!this.hasInnerPoints(g)) continue;
      const start = g * (steps + 1) * POINT_SIZE;
      for (let p = start; p < start + (steps + 1) * POINT_SIZE; p++) this.points[p] = 0;
      writeSineAndCosine(middleTurnRad[g] / steps, this.stepSine, this.stepCosine, g);
    }

    this.placeLoneRays(n, groupCount);
    for (let i = 0; i < bundles.length; i++) {
      if (groupOfBundle[i] >= 0 && this.hasInnerPoints(groupOfBundle[i])) this.addBundle(n, i);
    }
  }

  /** Whether a group is needed between the ends of the sub-band too. */
  private hasInnerPoints(g: number): boolean {
    return this.needsSlopes[g] === 1 || this.loneRay[g] < 0;
  }

  /** Writes the first and the last point of the groups that need no others; their slow part does not turn. */
  private placeLoneRays(n: number, groupCount: number): void {
    const { points, steps, loneRay, nodeCount, pressureRe, pressureIm, logGainStep } = this;
    const startScale = this.nodeScale[n];
    const endScale = this.nodeScale[n + 1];
    for (let g = 0; g < groupCount; g++) {
      if (this.hasInnerPoints(g)) continue;
      const at = loneRay[g] * nodeCount + n;
      const start = g * (steps + 1) * POINT_SIZE;
      const end = start + steps * POINT_SIZE;
      points[start] = pressureRe[at] * startScale;
      points[start + 1] = pressureIm[at] * startScale;
      points[start + 2] = points[start] * logGainStep[at];
      points[start + 3] = points[start + 1] * logGainStep[at];
      points[end] = pressureRe[at + 1] * endScale;
      points[end + 1] = pressureIm[at + 1] * endScale;
      points[end + 2] = points[end] * logGainStep[at];
      points[end + 3] = points[end + 1] * logGainStep[at];
    }
  }

  /**
   * Adds the rays of bundle `i` to the points of its group. The innermost loop of the maps: a method of its
   * own, for V8 stops to inline the helpers in a longer one, and one call per bundle, not per ray.
   */
  private addBundle(n: number, i: number): void {
    const { points, steps, nodeCount, pressureRe, pressureIm, logGainStep, phaseStepRad } = this;
    const { energy, bulge } = this;
    const { argument, sine, cosine } = this.lineFactors;
    const { firstRay, endRay } = this.bundles[i];
    const g = this.groupOfBundle[i];
    const start = g * (steps + 1) * POINT_SIZE;
    const end = start + steps * POINT_SIZE;
    const perStep = 1 / steps;
    const middleTurn = this.middleTurnRad[g];
    const turnCos = this.stepCosine[g];
    const turnSin = this.stepSine[g];
    const hasSlopes = this.needsSlopes[g] === 1;
    const startScale = this.nodeScale[n];
    const endScale = this.nodeScale[n + 1];
    const startSilence = this.loudestEnergy[n] * INAUDIBLE_ENERGY_RATIO;
    const endSilence = this.loudestEnergy[n + 1] * INAUDIBLE_ENERGY_RATIO;

    for (let r = firstRay; r < endRay; r++) {
      const at = r * nodeCount + n;
      if (energy[at] < startSilence && energy[at + 1] < endSilence) continue;
      const curve = 4 * bulge[at];
      const gain = logGainStep[at];
      const turn = phaseStepRad[at] - middleTurn;
      const startU = argument[at];
      const uTurn = argument[at + 1] - startU;
      let re = pressureRe[at] * startScale;
      let im = pressureIm[at] * startScale;

      let factor = 1;
      let endFactor = 1;
      let factorSlope = 0;
      let endFactorSlope = 0;
      if (startU !== 0) {
        const perU = 1 / startU;
        factor = sine[at] * perU;
        factorSlope = (cosine[at] - factor) * perU * uTurn;
        const perEndU = 1 / argument[at + 1];
        endFactor = sine[at + 1] * perEndU;
        endFactorSlope = (cosine[at + 1] - endFactor) * perEndU * uTurn;
      }
      let slopeRe = (gain + curve) * factor + factorSlope;
      let slopeIm = turn * factor;
      points[start] += re * factor;
      points[start + 1] += im * factor;
      points[start + 2] += re * slopeRe - im * slopeIm;
      points[start + 3] += im * slopeRe + re * slopeIm;

      const endRe = pressureRe[at + 1] * endScale;
      const endIm = pressureIm[at + 1] * endScale;
      slopeRe = (gain - curve) * endFactor + endFactorSlope;
      slopeIm = turn * endFactor;
      points[end] += endRe * endFactor;
      points[end + 1] += endIm * endFactor;
      points[end + 2] += endRe * slopeRe - endIm * slopeIm;
      points[end + 3] += endIm * slopeRe + endRe * slopeIm;

      // From one point to the next, the ray turns and grows by the same amount
      const cos = cosineOfSmall(turn * perStep);
      const sin = sineOfSmall(turn * perStep);
      const growth = exponentialOfSmall(gain * perStep);
      const rotationRe = growth * (cos * turnCos - sin * turnSin);
      const rotationIm = growth * (sin * turnCos + cos * turnSin);
      if (startU === 0 && !hasSlopes && curve === 0) {
        for (let p = start + POINT_SIZE; p < end; p += POINT_SIZE) {
          const previousRe = re;
          re = re * rotationRe - im * rotationIm;
          im = previousRe * rotationIm + im * rotationRe;
          points[p] += re;
          points[p + 1] += im;
        }
        continue;
      }
      if (startU === 0) {
        let t = perStep;
        for (let p = start + POINT_SIZE; p < end; p += POINT_SIZE, t += perStep) {
          const previousRe = re;
          re = re * rotationRe - im * rotationIm;
          im = previousRe * rotationIm + im * rotationRe;
          factor = 1 + curve * t * (1 - t);
          slopeRe = gain * factor + curve * (1 - 2 * t);
          slopeIm = turn * factor;
          points[p] += re * factor;
          points[p + 1] += im * factor;
          points[p + 2] += re * slopeRe - im * slopeIm;
          points[p + 3] += im * slopeRe + re * slopeIm;
        }
        continue;
      }

      const uStep = uTurn * perStep;
      const uCos = cosineOfSmall(uStep);
      const uSin = sineOfSmall(uStep);
      let u = startU;
      let s = sine[at];
      let c = cosine[at];
      let t = perStep;
      for (let p = start + POINT_SIZE; p < end; p += POINT_SIZE, t += perStep) {
        const previousRe = re;
        re = re * rotationRe - im * rotationIm;
        im = previousRe * rotationIm + im * rotationRe;
        const previousSine = s;
        s = s * uCos + c * uSin;
        c = c * uCos - previousSine * uSin;
        u += uStep;
        const perU = 1 / u;
        factor = s * perU;
        slopeRe = gain * factor + (c - factor) * perU * uTurn;
        if (curve !== 0) {
          const swell = 1 + curve * t * (1 - t);
          slopeRe = slopeRe * swell + factor * curve * (1 - 2 * t);
          factor *= swell;
        }
        points[p] += re * factor;
        points[p + 1] += im * factor;
        if (hasSlopes) {
          slopeIm = turn * factor;
          points[p + 2] += re * slopeRe - im * slopeIm;
          points[p + 3] += im * slopeRe + re * slopeIm;
        }
      }
    }
  }

  /**
   * Energy of one group. The sum over its points, the ends counting half, is off by the difference of the
   * slopes at the two ends (Euler and Maclaurin); what remains is far smaller at this step.
   */
  private integrateGroup(g: number): number {
    const { points, steps } = this;
    const start = g * (steps + 1) * POINT_SIZE;
    const end = start + steps * POINT_SIZE;
    let sum =
      0.5 *
      (points[start] * points[start] +
        points[start + 1] * points[start + 1] +
        points[end] * points[end] +
        points[end + 1] * points[end + 1]);
    for (let p = start + POINT_SIZE; p < end; p += POINT_SIZE) {
      sum += points[p] * points[p] + points[p + 1] * points[p + 1];
    }
    // Half the slope of the energy
    const startSlope = points[start] * points[start + 2] + points[start + 1] * points[start + 3];
    const endSlope = points[end] * points[end + 2] + points[end + 1] * points[end + 3];
    return sum / steps + (startSlope - endSlope) / (6 * steps * steps);
  }

  /** Energy of all lone rays and of their pairs. */
  private integrateLoneRays(
    n: number,
    groupCount: number,
    startShare: number,
    endShare: number,
  ): number {
    if (startShare !== endShare) {
      const count = this.listExponentials(n, 0, groupCount);
      return this.integrateSharedPairs(count, startShare, endShare);
    }
    let total = startShare > 0 ? startShare * this.integrateLoneRaysOf(n, 0, groupCount) : 0;
    if (startShare === 1) return total;
    const { sourceOfGroup } = this;
    let first = 0;
    for (let g = 1; g <= groupCount; g++) {
      if (g < groupCount && sourceOfGroup[g] === sourceOfGroup[first]) continue;
      total += (1 - startShare) * this.integrateLoneRaysOf(n, first, g);
      first = g;
    }
    return total;
  }

  /** Energy of the sum of the lone rays among the groups `[firstGroup, endGroup)`. */
  private integrateLoneRaysOf(n: number, firstGroup: number, endGroup: number): number {
    const count = this.listExponentials(n, firstGroup, endGroup);
    if (count === 0) return 0;
    const { turnRad, logGain } = this;
    let minTurn = turnRad[0];
    let maxTurn = turnRad[0];
    let maxLogGain = 0;
    for (let i = 0; i < count; i++) {
      if (turnRad[i] < minTurn) minTurn = turnRad[i];
      if (turnRad[i] > maxTurn) maxTurn = turnRad[i];
      maxLogGain = Math.max(maxLogGain, Math.abs(logGain[i]));
    }
    return this.integrateExponentials(count, minTurn, maxTurn, maxLogGain);
  }

  /**
   * Energy of `count` exponentials where the product of two sources has a share that is linear in frequency:
   * `∫ (s + s't) D e^(zt) dt = [(s + s't) D e^(zt) / z − s' D e^(zt) / z²]`.
   */
  private integrateSharedPairs(count: number, startShare: number, endShare: number): number {
    const { startRe, startIm, endRe, endIm, logGain, turnRad, sourceOfExponential } = this;
    let total = 0;
    for (let i = 0; i < count; i++) {
      const aRe = startRe[i];
      const aIm = startIm[i];
      const bRe = endRe[i];
      const bIm = endIm[i];
      const gain = logGain[i];
      const turn = turnRad[i];
      const source = sourceOfExponential[i];
      for (let k = 0; k <= i; k++) {
        const isSameSource = sourceOfExponential[k] === source;
        const start = isSameSource ? 1 : startShare;
        const end = isSameSource ? 1 : endShare;
        const startProductRe = aRe * startRe[k] + aIm * startIm[k];
        const startProductIm = aIm * startRe[k] - aRe * startIm[k];
        const endProductRe = bRe * endRe[k] + bIm * endIm[k];
        const endProductIm = bIm * endRe[k] - bRe * endIm[k];
        const weight = k < i ? 2 : 1;
        const x = gain + logGain[k];
        const y = turn - turnRad[k];
        const square = x * x + y * y;
        if (square < MIN_EXPONENT_SQUARE) {
          total += weight * 0.5 * (start + end) * startProductRe;
          continue;
        }
        const perSquare = 1 / square;
        // Divided by z once, then the part of the slope of the share once more
        const riseRe =
          ((endProductRe - startProductRe) * x + (endProductIm - startProductIm) * y) * perSquare;
        const riseIm =
          ((endProductIm - startProductIm) * x - (endProductRe - startProductRe) * y) * perSquare;
        const re = end * endProductRe - start * startProductRe - (end - start) * riseRe;
        const im = end * endProductIm - start * startProductIm - (end - start) * riseIm;
        total += weight * (re * x + im * y) * perSquare;
      }
    }
    return total;
  }

  /**
   * Lists the lone rays among the groups `[firstGroup, endGroup)` as exponentials and returns their number. One
   * with a waveguide is two, since `sin(u) / u = (e^(iu) − e^(−iu)) / 2iu`; `1 / u` is close enough to one.
   */
  private listExponentials(n: number, firstGroup: number, endGroup: number): number {
    const { loneRay, pressureRe, pressureIm, logGainStep, phaseStepRad, nodeCount } = this;
    const { startRe, startIm, endRe, endIm, logGain, turnRad } = this;
    const { sourceOfGroup, sourceOfExponential } = this;
    const { argument, sine, cosine } = this.lineFactors;
    const startScale = this.nodeScale[n];
    const endScale = this.nodeScale[n + 1];
    // Between two nodes, `1 / u` lies under its exponential: this moves the exponential to its mean
    const halfMean = 0.5 - this.logNodeScaleStep[n] ** 2 / 6;
    let count = 0;
    for (let g = firstGroup; g < endGroup; g++) {
      if (loneRay[g] < 0) continue;
      const at = loneRay[g] * nodeCount + n;
      const turn = phaseStepRad[at];
      const u = argument[at];
      if (u !== 0) {
        const gain = logGainStep[at] + 2 * this.logNodeScaleStep[n];
        const uTurn = argument[at + 1] - u;
        const start = (halfMean * startScale) / u;
        const end = (halfMean * endScale) / argument[at + 1];
        for (let sign = -1; sign <= 1; sign += 2) {
          // Times e^(±iu) / ±i
          const startSine = start * sine[at];
          const startCosine = start * sign * cosine[at];
          const endSine = end * sine[at + 1];
          const endCosine = end * sign * cosine[at + 1];
          startRe[count] = pressureRe[at] * startSine + pressureIm[at] * startCosine;
          startIm[count] = pressureIm[at] * startSine - pressureRe[at] * startCosine;
          endRe[count] = pressureRe[at + 1] * endSine + pressureIm[at + 1] * endCosine;
          endIm[count] = pressureIm[at + 1] * endSine - pressureRe[at + 1] * endCosine;
          logGain[count] = gain;
          turnRad[count] = turn + sign * uTurn;
          sourceOfExponential[count] = sourceOfGroup[g];
          count++;
        }
        continue;
      }
      const gain = logGainStep[at];
      startRe[count] = pressureRe[at] * startScale;
      startIm[count] = pressureIm[at] * startScale;
      endRe[count] = pressureRe[at + 1] * endScale;
      endIm[count] = pressureIm[at + 1] * endScale;
      logGain[count] = gain;
      turnRad[count] = turn;
      sourceOfExponential[count] = sourceOfGroup[g];
      count++;
    }
    return count;
  }

  /**
   * Real part of the integral of `D · e^(iwt)`, `D · e^(iwt)` being the share of `A · conj(B)`. By parts,
   * `∫ D e^(iwt) = [D e^(iwt) / (iw) + D' e^(iwt) / w²] − ∫ D'' e^(iwt) / w²`: with a fast phase the middle
   * cancels itself out, so the two ends are enough.
   */
  private integrateFarPair(a: number, b: number, startShare: number, endShare: number): number {
    const w = this.middleTurnRad[a] - this.middleTurnRad[b];
    const shareTurn = endShare - startShare;
    return (
      (this.computeFarEnd(a, b, this.steps, endShare, shareTurn, w) -
        this.computeFarEnd(a, b, 0, startShare, shareTurn, w)) /
      w
    );
  }

  /** `Re(D / i + D' / w)` at point `j`. */
  private computeFarEnd(
    a: number,
    b: number,
    j: number,
    share: number,
    shareTurn: number,
    w: number,
  ): number {
    const { points, steps } = this;
    const pa = (a * (steps + 1) + j) * POINT_SIZE;
    const pb = (b * (steps + 1) + j) * POINT_SIZE;
    const aRe = points[pa];
    const aIm = points[pa + 1];
    const bRe = points[pb];
    const bIm = points[pb + 1];
    const slope =
      points[pa + 2] * bRe + points[pa + 3] * bIm + aRe * points[pb + 2] + aIm * points[pb + 3];
    return (
      share * (aIm * bRe - aRe * bIm) + (share * slope + shareTurn * (aRe * bRe + aIm * bIm)) / w
    );
  }

  /**
   * The same for two groups that are not far apart: `D` is a cubic from one point to the next. A point
   * between two steps gets the weights of the left one and, mirrored, those of the right one: their sum is
   * real for the value and imaginary for the slope.
   */
  private integrateNearPair(a: number, b: number, startShare: number, endShare: number): number {
    const { points, steps, startProduct, endProduct, weights } = this;
    const shareTurn = endShare - startShare;
    fillStepWeights(weights, (this.middleTurnRad[a] - this.middleTurnRad[b]) / steps);
    const valueRe = weights[0];
    const valueIm = weights[1];
    const slopeRe = weights[2] / steps;
    const slopeIm = weights[3] / steps;

    let values = 0;
    let slopes = 0;
    let pa = a * (steps + 1) * POINT_SIZE;
    let pb = b * (steps + 1) * POINT_SIZE;
    for (let j = 1; j < steps; j++) {
      pa += POINT_SIZE;
      pb += POINT_SIZE;
      const aRe = points[pa];
      const aIm = points[pa + 1];
      const bRe = points[pb];
      const bIm = points[pb + 1];
      const share = startShare + (shareTurn * j) / steps;
      values += share * (aRe * bRe + aIm * bIm);
      slopes +=
        share *
          (points[pa + 3] * bRe -
            points[pa + 2] * bIm +
            aIm * points[pb + 2] -
            aRe * points[pb + 3]) +
        shareTurn * (aIm * bRe - aRe * bIm);
    }

    this.multiplyGroups(startProduct, a, b, 0, startShare, shareTurn);
    this.multiplyGroups(endProduct, a, b, steps, endShare, shareTurn);
    const total =
      2 * (values * valueRe - slopes * slopeIm) +
      (startProduct[0] + endProduct[0]) * valueRe -
      (startProduct[1] - endProduct[1]) * valueIm +
      (startProduct[2] - endProduct[2]) * slopeRe -
      (startProduct[3] + endProduct[3]) * slopeIm;
    return total / steps;
  }

  /**
   * Writes the share of `A · conj(B)` at point `j` into `product`, with its slope, both turned by the
   * phase between the two groups.
   */
  private multiplyGroups(
    product: Float64Array,
    a: number,
    b: number,
    j: number,
    share: number,
    shareTurn: number,
  ): void {
    const { points, steps } = this;
    const pa = (a * (steps + 1) + j) * POINT_SIZE;
    const pb = (b * (steps + 1) + j) * POINT_SIZE;
    const aRe = points[pa];
    const aIm = points[pa + 1];
    const aSlopeRe = points[pa + 2];
    const aSlopeIm = points[pa + 3];
    const bRe = points[pb];
    const bIm = points[pb + 1];
    const bSlopeRe = points[pb + 2];
    const bSlopeIm = points[pb + 3];
    const re = aRe * bRe + aIm * bIm;
    const im = aIm * bRe - aRe * bIm;
    product[0] = share * re;
    product[1] = share * im;
    product[2] =
      share * (aSlopeRe * bRe + aSlopeIm * bIm + aRe * bSlopeRe + aIm * bSlopeIm) + shareTurn * re;
    product[3] =
      share * (aSlopeIm * bRe - aSlopeRe * bIm + aIm * bSlopeRe - aRe * bSlopeIm) + shareTurn * im;
  }
}

/** Steps that a group of this phase spread needs. */
function countSteps(spreadRad: number): number {
  return Math.ceil(spreadRad / STEP_SPREAD_RAD + EXTRA_STEPS);
}

/** `e^x` up to 0.5, which no step exceeds since `GAIN_WEIGHT` counts a change of level, right to 1e-7. */
function exponentialOfSmall(x: number): number {
  return (
    1 +
    x * (1 + x * (1 / 2 + x * (1 / 6 + x * (1 / 24 + x * (1 / 120 + x * (1 / 720 + x / 5040))))))
  );
}

/** Cosine up to 1.5 rad, which no step exceeds, right to 3e-7: a third of the time of `Math.cos`. */
function cosineOfSmall(angleRad: number): number {
  const q = angleRad * angleRad;
  return 1 + q * (-1 / 2 + q * (1 / 24 + q * (-1 / 720 + q * (1 / 40320 + q * (-1 / 3628800)))));
}

/** Sine up to 1.5 rad, right to 3e-6. */
function sineOfSmall(angleRad: number): number {
  const q = angleRad * angleRad;
  return angleRad * (1 + q * (-1 / 6 + q * (1 / 120 + q * (-1 / 5040 + q * (1 / 362880)))));
}

/**
 * Weights of the value and of the slope at the start of a step for a cubic times `e^(iwt)`: the integrals
 * of `(1 − 3t² + 2t³) e^(iwt)` and `(t − 2t² + t³) e^(iwt)`, `t` from 0 to 1. At its end they are the same,
 * mirrored: conjugate, times `e^(iw)`, and the slope with a minus.
 */
function fillStepWeights(weights: Float64Array, w: number): void {
  if (Math.abs(w) < MAX_SERIES_RAD) {
    // Σ (iw)ᵏ / k! times the moments: the closed form below loses its digits here
    weights.fill(0);
    let re = 1;
    let im = 0;
    for (let k = 0; k < VALUE_MOMENTS.length; k++) {
      weights[0] += re * VALUE_MOMENTS[k];
      weights[1] += im * VALUE_MOMENTS[k];
      weights[2] += re * SLOPE_MOMENTS[k];
      weights[3] += im * SLOPE_MOMENTS[k];
      const previousRe = re;
      re = (-im * w) / (k + 1);
      im = (previousRe * w) / (k + 1);
    }
    return;
  }
  const i1 = 1 / w;
  const i2 = i1 * i1;
  const i3 = i2 * i1;
  const i4 = i2 * i2;
  const cos = Math.cos(w);
  const sin = Math.sin(w);
  weights[0] = 12 * i4 * (1 - cos) - 6 * i3 * sin;
  weights[1] = i1 - 12 * i4 * sin + 6 * i3 * (1 + cos);
  weights[2] = 6 * i4 * (1 - cos) - 2 * i3 * sin - i2;
  weights[3] = i3 * (4 + 2 * cos) - 6 * i4 * sin;
}
