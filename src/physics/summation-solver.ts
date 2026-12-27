// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * 3D direct-field + planar image-source complex acoustic summation solver for 2D Plan
 * and Side Section receptor grids.
 */

import { computeAirAbsorptionTable, computeSpeedOfSoundMpS } from 'stagebus/acoustics';
import { evaluateCompiledDspAtFrequency } from 'stagebus/dsp';
import type { SpeakerDefinition } from '../library/speaker-schema.js';
import type {
  AnalysisBandSelection,
  ProjectScene,
  SectionBounds2D,
  SummationSettings,
  ViewportBounds2D,
} from '../model/project-types.js';
import { resolveSectionPlane, sectionToWorld, type SectionPlane } from '../model/section-plane.js';
import { resolveBandEdgesHz, resolveBandwidthOctaves } from './analysis-bands.js';
import {
  RayBandIntegrator,
  computePhaseStepRad,
  placeBandNodes,
  type PartialCoherence,
} from './band-integral.js';
import { createBroadbandLevelEvaluator } from './broadband-field.js';
import {
  BROADBAND_PRECISIONS,
  listBroadbandTones,
  resolveBroadbandPrecision,
} from './broadband-tones.js';
import {
  CELL_MASK_AUDIENCE,
  CELL_MASK_BACKGROUND,
  CELL_MASK_STAGE,
  computeCoverageStatistics,
  preparePlanSurfaces,
  type CoverageStatistics,
} from './coverage-stats.js';
import { sampleDirectivityBalloon, shorterTurnRad } from './directivity-balloon.js';
import { layOutAxis } from './grid-steps.js';
import { expandSceneRadiators, type ActiveRadiator } from './radiator-expander.js';
import {
  computeCoherentShare,
  computeMeanCoherentShare,
  resolveSummationSettings,
} from './summation-mode.js';
import { computeLocalDirection, type Mat3, type Vec3 } from './transform3d.js';
import { computeLineFactor, fillLineFactors } from './waveguide.js';
import { isInPart, type WorkPart } from './work-part.js';

export {
  CELL_MASK_AUDIENCE,
  CELL_MASK_BACKGROUND,
  CELL_MASK_STAGE,
  computeCoverageStatistics,
  expandSceneRadiators,
  type ActiveRadiator,
  type CoverageStatistics,
};

const LN10_OVER_20 = Math.LN10 / 20;

/** Evaluated horizontal Plan view SPL grid, surface mask, and coverage statistics. */
export interface PlanGridResult {
  readonly cols: number;
  readonly rows: number;
  readonly bounds: ViewportBounds2D;
  readonly stepM: number;
  /** Row-major `[row * cols + col]` SPL in dB (`row = 0` at `yMin`, `col = 0` at `xMin`). */
  readonly splDb: Float32Array;
  /** Row-major cell classification (`0` background, `1` audience, `2` stage). */
  readonly surfaceMask: Uint8Array;
  readonly stats: CoverageStatistics;
}

/** Evaluated vertical Side Section SPL grid in `plane`. */
export interface SectionGridResult {
  readonly cols: number;
  readonly rows: number;
  /** `xMin` and `xMax` are distances along the plane, which are those along X at 0°. */
  readonly bounds: SectionBounds2D;
  readonly plane: SectionPlane;
  readonly stepM: number;
  /** Row-major `[row * cols + col]` SPL in dB (`row = 0` at `zMin`, `col = 0` at `xMin`). */
  readonly splDb: Float32Array;
}

/** Accuracy settings of a level evaluation. */
export interface LevelEvaluationOptions {
  /** Upper limit of the number of frequencies computed in the band; as many as needed when absent. */
  readonly maxBandSamples?: number;
  /** Upper limit of the tones per 1/3 octave of a broadband selection; those of the project when absent. */
  readonly maxTonesPerBand?: number;
  /** Computes only these rows or points and leaves 0 at the others; everything when absent. */
  readonly part?: WorkPart;
  /** Called before each row of a map and each line of points: a sign that the work goes on. */
  readonly onProgress?: () => void;
}

interface EvaluationBands {
  readonly frequenciesHz: Float32Array;
  readonly energyWeights: Float32Array;
  readonly airAbsorptionDbPerM: Float32Array;
  readonly wavenumbersRadPerM: Float32Array;
}

function buildEvaluationBands(
  selection: AnalysisBandSelection,
  scene: ProjectScene,
): EvaluationBands {
  const { frequenciesHz, energyWeights } = listBroadbandTones(selection, 1);
  return tabulateBands(Float32Array.from(frequenciesHz), Float32Array.from(energyWeights), scene);
}

function tabulateBands(
  frequenciesHz: Float32Array,
  energyWeights: Float32Array,
  scene: ProjectScene,
): EvaluationBands {
  const c = computeSpeedOfSoundMpS(scene.atmosphere);
  const airAbsorptionDbPerM = computeAirAbsorptionTable(frequenciesHz, scene.atmosphere);
  const wavenumbersRadPerM = new Float32Array(frequenciesHz.length);
  for (let k = 0; k < frequenciesHz.length; k++) {
    wavenumbersRadPerM[k] = (2 * Math.PI * frequenciesHz[k]) / c;
  }

  return {
    frequenciesHz,
    energyWeights,
    airAbsorptionDbPerM,
    wavenumbersRadPerM,
  };
}

interface PrecomputedRadiatorFreqTable {
  readonly radiator: ActiveRadiator;
  readonly onAxisDriveReIm: Float64Array;
  readonly offAxisLinGain: Float32Array;
  readonly hasOffAxisPhase: boolean;
  /** Factors of the waveguide towards the present point, one for each frequency. */
  readonly lineFactors: Float64Array;
}

function precomputeRadiatorTables(
  radiators: readonly ActiveRadiator[],
  frequenciesHz: Float32Array,
): PrecomputedRadiatorFreqTable[] {
  const fCount = frequenciesHz.length;

  return radiators.map((rad) => {
    const balloon = rad.balloon;
    const mCount = balloon.meridianAnglesDeg.length;
    const pCount = balloon.polarAnglesDeg.length;
    const sliceSize = mCount * pCount;
    const driveLin = Math.exp(rad.drive1mDbSpl * LN10_OVER_20);

    const onAxisDriveReIm = new Float64Array(fCount * 2);
    const offAxisLinGain = new Float32Array(fCount * sliceSize);

    for (let k = 0; k < fCount; k++) {
      const freq = frequenciesHz[k];
      const hDsp = evaluateCompiledDspAtFrequency(rad.dspChain, freq);
      const onAxis = sampleDirectivityBalloon(balloon, 0, 0, freq);

      onAxisDriveReIm[k * 2] =
        (hDsp.re * onAxis.linearComplex.re - hDsp.im * onAxis.linearComplex.im) * driveLin;
      onAxisDriveReIm[k * 2 + 1] =
        (hDsp.re * onAxis.linearComplex.im + hDsp.im * onAxis.linearComplex.re) * driveLin;

      const bFreqs = balloon.frequenciesHz;
      const bN = bFreqs.length;
      let f0 = 0;
      let f1 = 0;
      let tf = 0;
      if (bN > 1 && freq > bFreqs[0]) {
        if (freq >= bFreqs[bN - 1]) {
          f0 = bN - 1;
          f1 = bN - 1;
        } else {
          let lo = 0;
          let hi = bN - 1;
          while (hi - lo > 1) {
            const mid = (lo + hi) >>> 1;
            if (bFreqs[mid] <= freq) lo = mid;
            else hi = mid;
          }
          f0 = lo;
          f1 = hi;
          const span = Math.log(bFreqs[hi] / bFreqs[lo]);
          tf = span > 1e-9 ? Math.log(freq / bFreqs[lo]) / span : 0;
        }
      }

      const base0 = f0 * sliceSize;
      const base1 = f1 * sliceSize;
      const dstBase = k * sliceSize;
      const att = balloon.attenuationDb;

      for (let idx = 0; idx < sliceSize; idx++) {
        const a0 = att[base0 + idx];
        const attDb = f0 === f1 ? a0 : a0 + (att[base1 + idx] - a0) * tf;
        offAxisLinGain[dstBase + idx] = Math.exp(attDb * LN10_OVER_20);
      }
    }

    return {
      radiator: rad,
      onAxisDriveReIm,
      offAxisLinGain,
      hasOffAxisPhase: Boolean(balloon.offAxisPhaseRad),
      lineFactors: new Float64Array(fCount),
    };
  });
}

function findGridInterp(grid: Float32Array, val: number): { i0: number; i1: number; t: number } {
  const n = grid.length;
  if (n <= 1 || val <= grid[0]) return { i0: 0, i1: 0, t: 0 };
  if (val >= grid[n - 1]) return { i0: n - 1, i1: n - 1, t: 0 };

  const step = (grid[n - 1] - grid[0]) / (n - 1);
  if (step > 1e-6) {
    const pos = (val - grid[0]) / step;
    const idx = Math.min(n - 2, Math.max(0, Math.floor(pos)));
    if (grid[idx] <= val && val <= grid[idx + 1]) {
      const span = grid[idx + 1] - grid[idx];
      return { i0: idx, i1: idx + 1, t: span > 1e-9 ? (val - grid[idx]) / span : 0 };
    }
  }

  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (grid[mid] <= val) lo = mid;
    else hi = mid;
  }
  const span = grid[hi] - grid[lo];
  return { i0: lo, i1: hi, t: span > 1e-9 ? (val - grid[lo]) / span : 0 };
}

function accumulateRayContribution(
  entry: PrecomputedRadiatorFreqTable,
  distanceM: number,
  polarDeg: number,
  meridianDeg: number,
  sinElevation: number,
  reflectionScale: number,
  bands: EvaluationBands,
  sumScratchRe: Float64Array,
  sumScratchIm: Float64Array,
): void {
  const rad = entry.radiator;
  const balloon = rad.balloon;
  const fCount = bands.frequenciesHz.length;
  const invDist = reflectionScale / distanceM;
  // Times the wavenumber, the argument of the factor of the waveguide; 0 without one
  const lineReachM = rad.waveguideHeightM > 0 ? 0.5 * rad.waveguideHeightM * sinElevation : 0;
  const { lineFactors } = entry;
  if (lineReachM !== 0) fillLineFactors(lineFactors, bands.wavenumbersRadPerM, lineReachM);

  if (entry.hasOffAxisPhase) {
    const driveLin = Math.exp(rad.drive1mDbSpl * LN10_OVER_20);
    for (let k = 0; k < fCount; k++) {
      const freq = bands.frequenciesHz[k];
      const bSample = sampleDirectivityBalloon(balloon, polarDeg, meridianDeg, freq);
      const hDsp = evaluateCompiledDspAtFrequency(rad.dspChain, freq);
      const airGain = Math.exp(-bands.airAbsorptionDbPerM[k] * distanceM * LN10_OVER_20);
      let pathScale = invDist * airGain * driveLin;
      if (lineReachM !== 0) {
        pathScale *= lineFactors[k];
      }

      const kDist = -bands.wavenumbersRadPerM[k] * distanceM;
      const propRe = Math.cos(kDist) * pathScale;
      const propIm = Math.sin(kDist) * pathScale;

      const dhRe = bSample.linearComplex.re * hDsp.re - bSample.linearComplex.im * hDsp.im;
      const dhIm = bSample.linearComplex.re * hDsp.im + bSample.linearComplex.im * hDsp.re;
      sumScratchRe[k] += dhRe * propRe - dhIm * propIm;
      sumScratchIm[k] += dhRe * propIm + dhIm * propRe;
    }
    return;
  }

  const clampedPolar = Math.max(0, Math.min(180, polarDeg));
  const { i0: p0, i1: p1, t: tp } = findGridInterp(balloon.polarAnglesDeg, clampedPolar);

  let foldedM = meridianDeg % 360;
  if (foldedM < 0) foldedM += 360;
  if (balloon.symmetry === 'axial') {
    foldedM = 0;
  } else if (balloon.symmetry === 'quadrant') {
    if (foldedM > 270) foldedM = 360 - foldedM;
    else if (foldedM > 180) foldedM = foldedM - 180;
    else if (foldedM > 90) foldedM = 180 - foldedM;
  }

  const mGrid = balloon.meridianAnglesDeg;
  const mCount = mGrid.length;
  const pCount = balloon.polarAnglesDeg.length;
  let m0 = 0;
  let m1 = 0;
  let tm = 0;
  if (mCount > 1) {
    if (balloon.symmetry === 'none' && foldedM > mGrid[mCount - 1]) {
      m0 = mCount - 1;
      m1 = 0;
      const span = 360 - mGrid[mCount - 1] + mGrid[0];
      tm = span > 1e-9 ? (foldedM - mGrid[mCount - 1]) / span : 0;
    } else {
      const mb = findGridInterp(mGrid, foldedM);
      m0 = mb.i0;
      m1 = mb.i1;
      tm = mb.t;
    }
  }

  const w00 = (1 - tm) * (1 - tp);
  const w01 = (1 - tm) * tp;
  const w10 = tm * (1 - tp);
  const w11 = tm * tp;
  const off00 = m0 * pCount + p0;
  const off01 = m0 * pCount + p1;
  const off10 = m1 * pCount + p0;
  const off11 = m1 * pCount + p1;
  const sliceSize = mCount * pCount;

  const onAxisReIm = entry.onAxisDriveReIm;
  const offLin = entry.offAxisLinGain;

  for (let k = 0; k < fCount; k++) {
    const base = k * sliceSize;
    const dirGain =
      w00 * offLin[base + off00] +
      w01 * offLin[base + off01] +
      w10 * offLin[base + off10] +
      w11 * offLin[base + off11];

    const airGain = Math.exp(-bands.airAbsorptionDbPerM[k] * distanceM * LN10_OVER_20);
    let scale = invDist * airGain * dirGain;
    if (lineReachM !== 0) {
      scale *= lineFactors[k];
    }

    const phase = -bands.wavenumbersRadPerM[k] * distanceM;
    const propRe = Math.cos(phase) * scale;
    const propIm = Math.sin(phase) * scale;

    const sRe = onAxisReIm[k * 2];
    const sIm = onAxisReIm[k * 2 + 1];
    sumScratchRe[k] += sRe * propRe - sIm * propIm;
    sumScratchIm[k] += sRe * propIm + sIm * propRe;
  }
}

/** Adds one loudspeaker, direct and through every reflector, to the complex sums per frequency. */
function accumulateRadiator(
  entry: PrecomputedRadiatorFreqTable,
  receptor: Vec3,
  bands: EvaluationBands,
  sumRe: Float64Array,
  sumIm: Float64Array,
): void {
  const rad = entry.radiator;
  const dir = computeLocalDirection(rad.position, rad.basis, receptor);
  accumulateRayContribution(
    entry,
    dir.distanceM,
    dir.polarDeg,
    dir.meridianDeg,
    dir.sinElevation,
    1.0,
    bands,
    sumRe,
    sumIm,
  );

  for (let m = 0; m < rad.imagePoses.length; m++) {
    const img = rad.imagePoses[m];
    const imgDir = computeLocalDirection(img.pose.position, img.pose.basis, receptor);
    accumulateRayContribution(
      entry,
      imgDir.distanceM,
      imgDir.polarDeg,
      imgDir.meridianDeg,
      imgDir.sinElevation,
      img.reflectionFactor,
      bands,
      sumRe,
      sumIm,
    );
  }
}

/** Evaluates complex acoustic summation SPL in dB at a single 3D receptor coordinate. */
export function evaluatePointSplDb(
  receptor: Vec3,
  tables: readonly PrecomputedRadiatorFreqTable[],
  bands: EvaluationBands,
  sumScratchRe: Float64Array,
  sumScratchIm: Float64Array,
): number {
  if (tables.length === 0) {
    return -120;
  }

  const fCount = bands.frequenciesHz.length;
  sumScratchRe.fill(0);
  sumScratchIm.fill(0);

  for (let rIdx = 0; rIdx < tables.length; rIdx++) {
    accumulateRadiator(tables[rIdx], receptor, bands, sumScratchRe, sumScratchIm);
  }

  let totalWeightedEnergy = 0;
  for (let k = 0; k < fCount; k++) {
    const magSq = sumScratchRe[k] * sumScratchRe[k] + sumScratchIm[k] * sumScratchIm[k];
    totalWeightedEnergy += magSq * bands.energyWeights[k];
  }

  return energyToSplDb(totalWeightedEnergy);
}

/** Radiators of each source, and the part of the energy that keeps the phase between sources. */
interface SourceMix {
  readonly sources: ReadonlyArray<readonly ActiveRadiator[]>;
  readonly settings: SummationSettings;
}

/** Returns how the sources add up, or `null` when the plain complex sum gives the result. */
function resolveSourceMix(
  scene: ProjectScene,
  radiators: readonly ActiveRadiator[],
): SourceMix | null {
  const settings = resolveSummationSettings(scene);
  if (settings.mode === 'coherent') return null;
  const sources = new Map<string, ActiveRadiator[]>();
  for (const rad of radiators) {
    const source = sources.get(rad.sourceId);
    if (source) source.push(rad);
    else sources.set(rad.sourceId, [rad]);
  }
  return sources.size > 1 ? { sources: [...sources.values()], settings } : null;
}

/** Level evaluator at the frequencies of `bands`, for sources that do not simply add with phase. */
function createMixedLevelEvaluator(
  mix: SourceMix,
  bands: EvaluationBands,
): (receptor: Vec3) => number {
  const sources = mix.sources.map((rads) => precomputeRadiatorTables(rads, bands.frequenciesHz));
  const shares = Float64Array.from(bands.frequenciesHz, (hz) =>
    computeCoherentShare(hz, mix.settings),
  );
  const fCount = shares.length;
  const totalRe = new Float64Array(fCount);
  const totalIm = new Float64Array(fCount);
  const sourceRe = new Float64Array(fCount);
  const sourceIm = new Float64Array(fCount);

  return (receptor) => {
    totalRe.fill(0);
    totalIm.fill(0);
    let energy = 0;
    for (const tables of sources) {
      sourceRe.fill(0);
      sourceIm.fill(0);
      for (const entry of tables) {
        accumulateRadiator(entry, receptor, bands, sourceRe, sourceIm);
      }
      for (let k = 0; k < fCount; k++) {
        const re = sourceRe[k];
        const im = sourceIm[k];
        totalRe[k] += re;
        totalIm[k] += im;
        energy += (1 - shares[k]) * (re * re + im * im) * bands.energyWeights[k];
      }
    }
    for (let k = 0; k < fCount; k++) {
      const magSq = totalRe[k] * totalRe[k] + totalIm[k] * totalIm[k];
      energy += shares[k] * magSq * bands.energyWeights[k];
    }
    return energyToSplDb(energy);
  };
}

function energyToSplDb(energy: number): number {
  if (energy <= 1e-18) {
    return -120;
  }
  return 10 * Math.log10(energy);
}

/** One loudspeaker heard directly or through one reflector, computed at the nodes of a band. */
interface BandRay {
  readonly entry: PrecomputedRadiatorFreqTable;
  readonly position: Vec3;
  readonly basis: Mat3;
  readonly reflectionFactor: number;
  /** Phase advance of the loudspeaker and its DSP from each node to the next one, in radians. */
  readonly sourcePhaseStepRad: Float64Array;
  /** Views on this ray in the arrays of the integrator. */
  readonly pressureRe: Float64Array;
  readonly pressureIm: Float64Array;
  readonly phaseStepRad: Float64Array;
  /** Only for a box with a waveguide: the second ray, for its lower end. See `applyWaveguide`. */
  readonly lowerEnd?: Pick<BandRay, 'pressureRe' | 'pressureIm' | 'phaseStepRad'>;
}

/**
 * Up to this argument at the top of the band, `sin(u) / u` is smooth enough to be one ray. Its first zero is at
 * π; beyond this, the two ends of the line are a ray each.
 */
const MAX_WHOLE_LINE_ARG = 2;

/** `phaseRad` plus the whole number of turns that brings it closest to `expectedRad`. */
function unwrapPhaseNear(phaseRad: number, expectedRad: number): number {
  return phaseRad + 2 * Math.PI * Math.round((expectedRad - phaseRad) / (2 * Math.PI));
}

function computeSourcePhaseSteps(
  entry: PrecomputedRadiatorFreqTable,
  frequenciesHz: Float32Array,
): Float64Array {
  const { dspChain } = entry.radiator;
  // With off-axis phase data, the phase of the balloon stands apart from that of the DSP
  const responses = Array.from(frequenciesHz, (hz, n) =>
    entry.hasOffAxisPhase
      ? evaluateCompiledDspAtFrequency(dspChain, hz)
      : { re: entry.onAxisDriveReIm[n * 2], im: entry.onAxisDriveReIm[n * 2 + 1] },
  );
  // Its phase on the axis goes on by itself, as at single tones: the direction only adds its difference
  const axisPhases = Array.from(frequenciesHz, (hz) =>
    entry.hasOffAxisPhase ? sampleDirectivityBalloon(entry.radiator.balloon, 0, 0, hz).phaseRad : 0,
  );
  const steps = new Float64Array(frequenciesHz.length);
  for (let n = 0; n + 1 < frequenciesHz.length; n++) {
    const delayStep =
      -2 * Math.PI * (frequenciesHz[n + 1] - frequenciesHz[n]) * dspChain.delaySeconds;
    steps[n] =
      unwrapPhaseNear(computePhaseStepRad(responses[n], responses[n + 1]), delayStep) +
      (entry.hasOffAxisPhase ? shorterTurnRad(axisPhases[n + 1] - axisPhases[n]) : 0);
  }
  return steps;
}

function computeRayAtNodes(ray: BandRay, receptor: Vec3, bands: EvaluationBands): void {
  const { entry, sourcePhaseStepRad, pressureRe, pressureIm, phaseStepRad } = ray;
  const dir = computeLocalDirection(ray.position, ray.basis, receptor);
  const lineReachM = ray.lowerEnd ? 0.5 * entry.radiator.waveguideHeightM * dir.sinElevation : 0;
  pressureRe.fill(0);
  pressureIm.fill(0);
  accumulateRayContribution(
    entry,
    dir.distanceM,
    dir.polarDeg,
    dir.meridianDeg,
    // The waveguide comes below
    0,
    ray.reflectionFactor,
    bands,
    pressureRe,
    pressureIm,
  );

  const { wavenumbersRadPerM } = bands;
  for (let n = 0; n + 1 < wavenumbersRadPerM.length; n++) {
    const expected =
      sourcePhaseStepRad[n] - (wavenumbersRadPerM[n + 1] - wavenumbersRadPerM[n]) * dir.distanceM;
    phaseStepRad[n] = entry.hasOffAxisPhase
      ? unwrapPhaseNear(
          Math.atan2(
            pressureIm[n + 1] * pressureRe[n] - pressureRe[n + 1] * pressureIm[n],
            pressureRe[n + 1] * pressureRe[n] + pressureIm[n + 1] * pressureIm[n],
          ),
          expected,
        )
      : expected;
  }
  if (ray.lowerEnd) {
    applyWaveguide(ray, ray.lowerEnd, wavenumbersRadPerM, lineReachM);
  }
}

/**
 * Multiplies the ray of a point by the factor of the waveguide, `sin(u) / u` with `u = wavenumber · reachM`. The
 * level of that factor drops to nothing at each zero, which no straight line between two nodes follows. Its two
 * halves, `±e^(±iu) / 2iu`, are the sound of both ends of the line: their level is smooth and their phase a
 * straight line, so the integral over the band stays exact with the zeros in it.
 */
function applyWaveguide(
  { pressureRe, pressureIm, phaseStepRad }: BandRay,
  lower: NonNullable<BandRay['lowerEnd']>,
  wavenumbersRadPerM: Float32Array,
  reachM: number,
): void {
  const nodeCount = wavenumbersRadPerM.length;
  if (Math.abs(reachM) * wavenumbersRadPerM[nodeCount - 1] <= MAX_WHOLE_LINE_ARG) {
    lower.pressureRe.fill(0);
    lower.pressureIm.fill(0);
    lower.phaseStepRad.fill(0);
    for (let n = 0; n < nodeCount; n++) {
      const factor = computeLineFactor(wavenumbersRadPerM[n] * reachM);
      pressureRe[n] *= factor;
      pressureIm[n] *= factor;
    }
    return;
  }
  for (let n = 0; n < nodeCount; n++) {
    const u = wavenumbersRadPerM[n] * reachM;
    const cos = Math.cos(u) / (2 * u);
    const sin = Math.sin(u) / (2 * u);
    const re = pressureRe[n];
    const im = pressureIm[n];
    // e^(iu) / 2iu = (sin u − i cos u) / 2u, and its conjugate
    pressureRe[n] = re * sin + im * cos;
    pressureIm[n] = im * sin - re * cos;
    lower.pressureRe[n] = re * sin - im * cos;
    lower.pressureIm[n] = im * sin + re * cos;
    if (n + 1 < nodeCount) {
      const turn = (wavenumbersRadPerM[n + 1] - wavenumbersRadPerM[n]) * reachM;
      lower.phaseStepRad[n] = phaseStepRad[n] - turn;
      phaseStepRad[n] += turn;
    }
  }
}

/** Direct and reflected, twice with a waveguide: see `applyWaveguide`. */
function countRays({ imagePoses, waveguideHeightM }: ActiveRadiator): number {
  return (1 + imagePoses.length) * (waveguideHeightM > 0 ? 2 : 1);
}

/** Level evaluator for a band of pink noise from `lowHz` to `highHz`. */
function createBandLevelEvaluator(
  scene: ProjectScene,
  radiators: readonly ActiveRadiator[],
  lowHz: number,
  highHz: number,
  maxNodes: number,
  mix: SourceMix | null,
): (receptor: Vec3) => number {
  const nodesHz = placeBandNodes(
    lowHz,
    highHz,
    new Set(radiators.flatMap((rad) => Array.from(rad.balloon.frequenciesHz))),
    radiators.map((rad) => {
      const undelayedDsp = { ...rad.dspChain, delaySeconds: 0 };
      const driveLin = Math.exp(rad.drive1mDbSpl * LN10_OVER_20);
      return (hz) => {
        const h = evaluateCompiledDspAtFrequency(undelayedDsp, hz);
        const onAxis = sampleDirectivityBalloon(rad.balloon, 0, 0, hz).linearComplex;
        return {
          re: (h.re * onAxis.re - h.im * onAxis.im) * driveLin,
          im: (h.re * onAxis.im + h.im * onAxis.re) * driveLin,
        };
      };
    }),
    maxNodes,
  );
  const nodeCount = nodesHz.length;
  const bands = tabulateBands(nodesHz, new Float32Array(nodeCount), scene);
  const rayCount = radiators.reduce((sum, rad) => sum + countRays(rad), 0);
  const integrator = new RayBandIntegrator(nodesHz, rayCount);

  let start = -nodeCount;
  const takeRay = (): Pick<BandRay, 'pressureRe' | 'pressureIm' | 'phaseStepRad'> => {
    start += nodeCount;
    return {
      pressureRe: integrator.pressureRe.subarray(start, start + nodeCount),
      pressureIm: integrator.pressureIm.subarray(start, start + nodeCount),
      phaseStepRad: integrator.phaseStepRad.subarray(start, start + nodeCount),
    };
  };
  const rays: BandRay[] = [];
  // The integrator needs the rays of a source side by side
  const orderedRadiators = mix ? mix.sources.flat() : radiators;
  for (const entry of precomputeRadiatorTables(orderedRadiators, nodesHz)) {
    const { position, basis, imagePoses } = entry.radiator;
    const sourcePhaseStepRad = computeSourcePhaseSteps(entry, nodesHz);
    const direct = { position, basis, reflectionFactor: 1 };
    const images = imagePoses.map((img) => ({
      ...img.pose,
      reflectionFactor: img.reflectionFactor,
    }));
    for (const pose of [direct, ...images]) {
      rays.push({
        entry,
        ...pose,
        sourcePhaseStepRad,
        ...takeRay(),
        ...(entry.radiator.waveguideHeightM > 0 && { lowerEnd: takeRay() }),
      });
    }
  }

  const coherence = mix ? tabulateCoherence(mix, nodesHz) : undefined;
  return (receptor) => {
    for (const ray of rays) {
      computeRayAtNodes(ray, receptor, bands);
    }
    return energyToSplDb(integrator.computeMeanEnergy(coherence));
  };
}

function tabulateCoherence(mix: SourceMix, nodesHz: Float32Array): PartialCoherence {
  let end = 0;
  return {
    sourceEnds: mix.sources.map(
      (rads) => (end += rads.reduce((sum, rad) => sum + countRays(rad), 0)),
    ),
    coherentShares: Float64Array.from(nodesHz.subarray(1), (hz, n) =>
      computeMeanCoherentShare(nodesHz[n], hz, mix.settings),
    ),
  };
}

/** The precision of the project, or the next one below that keeps within the limit. */
function resolveTonesPerBand(
  scene: ProjectScene,
  { maxTonesPerBand = Infinity }: LevelEvaluationOptions,
): number {
  const allowed = BROADBAND_PRECISIONS.filter((tones) => tones <= maxTonesPerBand);
  return Math.min(resolveBroadbandPrecision(scene), Math.max(1, ...allowed));
}

/** Prepares `scene` once and returns the level in dB of its band selection at any point. */
function createLevelEvaluator(
  scene: ProjectScene,
  speakerMap: ReadonlyMap<string, SpeakerDefinition>,
  options: LevelEvaluationOptions = {},
): (receptor: Vec3) => number {
  const radiators = expandSceneRadiators(scene, speakerMap);
  const selection = scene.bandSelection;
  const bandwidthOctaves = resolveBandwidthOctaves(selection);
  const maxNodes = Math.floor(options.maxBandSamples ?? Infinity);
  const mix = resolveSourceMix(scene, radiators);

  // A band needs its two edges at least: with less, or outside the audible range, it is a tone
  if (
    selection.kind === 'single' &&
    bandwidthOctaves > 0 &&
    radiators.length > 0 &&
    maxNodes >= 2
  ) {
    const { lowHz, highHz } = resolveBandEdgesHz(selection.frequencyHz, bandwidthOctaves);
    // Compared as 32-bit floats, the way the nodes are stored: two equal nodes have no mean
    if (Math.fround(highHz) > Math.fround(lowHz)) {
      return createBandLevelEvaluator(scene, radiators, lowHz, highHz, maxNodes, mix);
    }
  }

  const tonesPerBand = resolveTonesPerBand(scene, options);
  if (selection.kind === 'band-average' && tonesPerBand > 1 && radiators.length > 0) {
    const tones = listBroadbandTones(selection, tonesPerBand);
    return createBroadbandLevelEvaluator(scene, radiators, tones, tonesPerBand, mix);
  }

  const bands = buildEvaluationBands(selection, scene);
  if (mix) return createMixedLevelEvaluator(mix, bands);
  const tables = precomputeRadiatorTables(radiators, bands.frequenciesHz);
  const scratchRe = new Float64Array(bands.frequenciesHz.length);
  const scratchIm = new Float64Array(bands.frequenciesHz.length);
  return (receptor) => evaluatePointSplDb(receptor, tables, bands, scratchRe, scratchIm);
}

/** Level of `scene.bandSelection` at each of `points`, computed exactly like the maps. */
export function evaluatePointLevels(
  scene: ProjectScene,
  speakerMap: ReadonlyMap<string, SpeakerDefinition>,
  points: readonly Vec3[],
  options?: LevelEvaluationOptions,
): Float32Array {
  const evaluateLevel = createLevelEvaluator(scene, speakerMap, options);
  const part = options?.part;
  options?.onProgress?.();
  return Float32Array.from(points, (point, i) => (isInPart(i, part) ? evaluateLevel(point) : 0));
}

/** Evaluates the 2D Plan view SPL grid across `scene.planBounds` and computes audience coverage statistics. */
export function evaluatePlanGrid(
  scene: ProjectScene,
  speakerMap: ReadonlyMap<string, SpeakerDefinition>,
  stepM: number = 0.5,
  options?: LevelEvaluationOptions,
): PlanGridResult {
  const safeStep = Math.max(0.1, stepM);
  const { xMin, xMax, yMin, yMax } = scene.planBounds;
  const xs = layOutAxis(xMin, xMax, safeStep);
  const ys = layOutAxis(yMin, yMax, safeStep);
  const [cols, rows] = [xs.length, ys.length];

  const evaluateLevel = createLevelEvaluator(scene, speakerMap, options);
  const findSurface = preparePlanSurfaces(scene.surfaces, scene.defaultListenerHeightM);
  const splDb = new Float32Array(rows * cols);
  const surfaceMask = new Uint8Array(rows * cols);

  for (let r = 0; r < rows; r++) {
    if (!isInPart(r, options?.part)) continue;
    options?.onProgress?.();
    const y = ys[r];
    for (let c = 0; c < cols; c++) {
      const x = xs[c];
      const { z, mask } = findSurface(x, y);
      const idx = r * cols + c;
      surfaceMask[idx] = mask;
      splDb[idx] = evaluateLevel({ x, y, z });
    }
  }

  return {
    cols,
    rows,
    bounds: scene.planBounds,
    stepM: safeStep,
    splDb,
    surfaceMask,
    stats: computeCoverageStatistics(splDb, surfaceMask),
  };
}

/** Evaluates the 2D Side Section SPL grid in the plane of `resolveSectionPlane`. */
export function evaluateSectionGrid(
  scene: ProjectScene,
  speakerMap: ReadonlyMap<string, SpeakerDefinition>,
  stepM: number = 0.5,
  options?: LevelEvaluationOptions,
): SectionGridResult {
  const safeStep = Math.max(0.1, stepM);
  const plane = resolveSectionPlane(scene);
  const ds = layOutAxis(plane.dMin, plane.dMax, safeStep);
  const zs = layOutAxis(plane.zMin, plane.zMax, safeStep);
  const [cols, rows] = [ds.length, zs.length];

  const evaluateLevel = createLevelEvaluator(scene, speakerMap, options);
  const splDb = new Float32Array(rows * cols);

  for (let r = 0; r < rows; r++) {
    if (!isInPart(r, options?.part)) continue;
    options?.onProgress?.();
    for (let c = 0; c < cols; c++) {
      splDb[r * cols + c] = evaluateLevel(sectionToWorld(plane, ds[c], zs[r]));
    }
  }

  return {
    cols,
    rows,
    bounds: {
      ...scene.sectionBounds,
      xMin: plane.dMin,
      xMax: plane.dMax,
      sliceYM: plane.yM,
    },
    plane,
    stepM: safeStep,
    splDb,
  };
}
