// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * 3D direct-field + planar image-source complex acoustic summation solver for 2D Plan
 * and Side Section receptor grids.
 */

import {
  ISO_THIRD_OCTAVE_BANDS_HZ,
  computeAirAbsorptionTable,
  computeFrequencyWeightingDb,
  computeSpeedOfSoundMpS,
} from 'stagebus/acoustics';
import { evaluateCompiledDspAtFrequency, type ComplexSample } from 'stagebus/dsp';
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
  computeBulge,
  computePhaseStepRad,
  placeBandNodes,
  type BandRays,
  type PartialCoherence,
} from './band-integral.js';
import {
  CELL_MASK_AUDIENCE,
  CELL_MASK_BACKGROUND,
  CELL_MASK_STAGE,
  computeCoverageStatistics,
  preparePlanSurfaces,
  type CoverageStatistics,
} from './coverage-stats.js';
import { sampleDirectivityBalloon } from './directivity-balloon.js';
import { layOutAxis } from './grid-steps.js';
import { LineBandIntegrator, type RayBundle } from './line-band-integral.js';
import { expandSceneRadiators, type ActiveRadiator } from './radiator-expander.js';
import {
  computeCoherentShare,
  computeMeanCoherentShare,
  resolveSummationSettings,
} from './summation-mode.js';
import { computeLocalDirection, type Mat3, type Vec3 } from './transform3d.js';
import { fillLineFactorParts, fillLineFactors, type LineFactorParts } from './waveguide.js';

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
/** Up to this argument, the factor of a waveguide is close enough to log-linear between two nodes (0.002 dB). */
const MAX_SMOOTH_LINE_ARGUMENT = 0.5;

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
  let freqs: number[];
  let weights: number[];

  if (selection.kind === 'single') {
    freqs = [selection.frequencyHz];
    weights = [1.0];
  } else {
    freqs = ISO_THIRD_OCTAVE_BANDS_HZ.filter(
      (f) => f >= selection.minHz * 0.98 && f <= selection.maxHz * 1.02,
    );
    if (freqs.length === 0) {
      freqs = [1000];
    }
    const bandNorm = 1 / freqs.length;
    weights = freqs.map((f) => {
      let progDb = 0;
      if (selection.spectrumShape === 'music') {
        if (f <= 100) progDb = 3.0;
        else if (f > 2000) progDb = -3.0 * Math.log2(f / 2000);
      }
      const iecDb = computeFrequencyWeightingDb(f, selection.weighting);
      return bandNorm * Math.pow(10, (progDb + iecDb) / 10);
    });
  }

  return tabulateBands(Float32Array.from(freqs), Float32Array.from(weights), scene);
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
  const sources = groupBySource(radiators);
  return sources.length > 1 ? { sources, settings } : null;
}

function groupBySource(radiators: readonly ActiveRadiator[]): ActiveRadiator[][] {
  const sources = new Map<string, ActiveRadiator[]>();
  for (const rad of radiators) {
    const source = sources.get(rad.sourceId);
    if (source) source.push(rad);
    else sources.set(rad.sourceId, [rad]);
  }
  return [...sources.values()];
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
  /** Takes the factor of the waveguide apart from the pressure; only in scenes with a waveguide. */
  readonly lineFactors?: LineFactorParts;
}

/** `phaseRad` plus the whole number of turns that brings it closest to `expectedRad`. */
function unwrapPhaseNear(phaseRad: number, expectedRad: number): number {
  return phaseRad + 2 * Math.PI * Math.round((expectedRad - phaseRad) / (2 * Math.PI));
}

function computeSourcePhaseSteps(
  entry: PrecomputedRadiatorFreqTable,
  frequenciesHz: Float32Array,
): Float64Array {
  const { dspChain } = entry.radiator;
  // With off-axis phase data the whole phase of the balloon depends on the direction: DSP only here
  const responses = Array.from(frequenciesHz, (hz, n) =>
    entry.hasOffAxisPhase
      ? evaluateCompiledDspAtFrequency(dspChain, hz)
      : { re: entry.onAxisDriveReIm[n * 2], im: entry.onAxisDriveReIm[n * 2 + 1] },
  );
  const steps = new Float64Array(frequenciesHz.length);
  for (let n = 0; n + 1 < frequenciesHz.length; n++) {
    const delayStep =
      -2 * Math.PI * (frequenciesHz[n + 1] - frequenciesHz[n]) * dspChain.delaySeconds;
    steps[n] = unwrapPhaseNear(computePhaseStepRad(responses[n], responses[n + 1]), delayStep);
  }
  return steps;
}

/** One way of the sound: the loudspeaker itself, or its image behind a reflector. */
type RayPose = Pick<BandRay, 'position' | 'basis' | 'reflectionFactor'>;

function listRayPoses({ position, basis, imagePoses }: ActiveRadiator): RayPose[] {
  return [
    { position, basis, reflectionFactor: 1 },
    ...imagePoses.map(({ pose, reflectionFactor }) => ({ ...pose, reflectionFactor })),
  ];
}

/** Ray number `index` of the integrator `rays`. */
function createBandRay(
  entry: PrecomputedRadiatorFreqTable,
  pose: RayPose,
  sourcePhaseStepRad: Float64Array,
  rays: BandRays,
  index: number,
): BandRay {
  const nodeCount = sourcePhaseStepRad.length;
  const viewOf = (values: Float64Array): Float64Array =>
    values.subarray(index * nodeCount, (index + 1) * nodeCount);
  return {
    entry,
    ...pose,
    sourcePhaseStepRad,
    pressureRe: viewOf(rays.pressureRe),
    pressureIm: viewOf(rays.pressureIm),
    phaseStepRad: viewOf(rays.phaseStepRad),
    ...(rays instanceof LineBandIntegrator && {
      lineFactors: {
        argument: viewOf(rays.lineFactors.argument),
        sine: viewOf(rays.lineFactors.sine),
        cosine: viewOf(rays.lineFactors.cosine),
      },
    }),
  };
}

function computeRayAtNodes(ray: BandRay, receptor: Vec3, bands: EvaluationBands): void {
  const { entry, sourcePhaseStepRad, pressureRe, pressureIm, phaseStepRad, lineFactors } = ray;
  const dir = computeLocalDirection(ray.position, ray.basis, receptor);
  const wavenumbers = bands.wavenumbersRadPerM;
  let { sinElevation } = dir;
  if (lineFactors) {
    const reachM = 0.5 * entry.radiator.waveguideHeightM * sinElevation;
    if (Math.abs(reachM) * wavenumbers[wavenumbers.length - 1] > MAX_SMOOTH_LINE_ARGUMENT) {
      fillLineFactorParts(lineFactors, wavenumbers, reachM);
      // On the axis the factor is 1: the pressure is then the one without it
      sinElevation = 0;
    } else {
      lineFactors.argument.fill(0);
    }
  }
  pressureRe.fill(0);
  pressureIm.fill(0);
  accumulateRayContribution(
    entry,
    dir.distanceM,
    dir.polarDeg,
    dir.meridianDeg,
    sinElevation,
    ray.reflectionFactor,
    bands,
    pressureRe,
    pressureIm,
  );

  for (let n = 0; n + 1 < wavenumbers.length; n++) {
    const expected = sourcePhaseStepRad[n] - (wavenumbers[n + 1] - wavenumbers[n]) * dir.distanceM;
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
  const hasWaveguide = radiators.some((rad) => rad.waveguideHeightM > 0);
  const nodesHz = placeBandNodes(
    lowHz,
    highHz,
    new Set(radiators.flatMap((rad) => Array.from(rad.balloon.frequenciesHz))),
    radiators.map(createUndelayedResponse),
    maxNodes,
  );
  const bands = tabulateBands(nodesHz, new Float32Array(nodesHz.length), scene);
  const { rays, computeMeanEnergy } = hasWaveguide
    ? prepareLineBand(radiators, nodesHz, mix)
    : prepareRayBand(radiators, nodesHz, mix);
  return (receptor) => {
    for (const ray of rays) {
      computeRayAtNodes(ray, receptor, bands);
    }
    return energyToSplDb(computeMeanEnergy());
  };
}

/** Response of a loudspeaker on its axis with its processing, without the electronic delay. */
function createUndelayedResponse(rad: ActiveRadiator): (frequencyHz: number) => ComplexSample {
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
}

/** Rays to compute at the nodes for each receptor, then the mean energy of their sum over the band. */
interface PreparedBand {
  readonly rays: readonly BandRay[];
  readonly computeMeanEnergy: () => number;
}

function prepareRayBand(
  radiators: readonly ActiveRadiator[],
  nodesHz: Float32Array,
  mix: SourceMix | null,
): PreparedBand {
  const rayCount = radiators.reduce((sum, rad) => sum + 1 + rad.imagePoses.length, 0);
  const integrator = new RayBandIntegrator(nodesHz, rayCount);
  const rays: BandRay[] = [];
  // The integrator needs the rays of a source side by side
  const orderedRadiators = mix ? mix.sources.flat() : radiators;
  for (const entry of precomputeRadiatorTables(orderedRadiators, nodesHz)) {
    const phaseSteps = computeSourcePhaseSteps(entry, nodesHz);
    for (const pose of listRayPoses(entry.radiator)) {
      rays.push(createBandRay(entry, pose, phaseSteps, integrator, rays.length));
    }
  }
  const coherence = mix ? tabulateCoherence(mix, nodesHz) : undefined;
  return { rays, computeMeanEnergy: () => integrator.computeMeanEnergy(coherence) };
}

/** The same with the integrator for waveguides, which needs the rays of a source reflector by reflector. */
function prepareLineBand(
  radiators: readonly ActiveRadiator[],
  nodesHz: Float32Array,
  mix: SourceMix | null,
): PreparedBand {
  const bundles: RayBundle[] = [];
  const ways: Array<{
    entry: PrecomputedRadiatorFreqTable;
    pose: RayPose;
    phaseSteps: Float64Array;
    bulges: readonly number[];
  }> = [];
  groupBySource(radiators).forEach((source, sourceIndex) => {
    const boxes = precomputeRadiatorTables(source, nodesHz).map((entry) => ({
      entry,
      poses: listRayPoses(entry.radiator),
      phaseSteps: computeSourcePhaseSteps(entry, nodesHz),
      bulges: tabulateBulges(entry.radiator, nodesHz),
    }));
    const isLineArray = source.some(({ speaker }) => (speaker.waveguideHeightM ?? 0) > 0);
    // Every loudspeaker has an image behind each reflector, in the same order
    for (let i = 0; i < boxes[0].poses.length; i++) {
      const firstRay = ways.length;
      for (const { poses, ...box } of boxes) {
        ways.push({ ...box, pose: poses[i] });
      }
      bundles.push({ firstRay, endRay: ways.length, sourceIndex, isLineArray });
    }
  });

  const integrator = new LineBandIntegrator(nodesHz, bundles);
  ways.forEach(({ bulges }, r) => integrator.bulge.set(bulges, r * nodesHz.length));
  const shares = mix && Float64Array.from(nodesHz, (hz) => computeCoherentShare(hz, mix.settings));
  return {
    rays: ways.map(({ entry, pose, phaseSteps }, index) =>
      createBandRay(entry, pose, phaseSteps, integrator, index),
    ),
    computeMeanEnergy: () => integrator.computeMeanEnergy(shares ?? undefined),
  };
}

/** `computeBulge` of a loudspeaker from each node to the next one. */
function tabulateBulges(rad: ActiveRadiator, nodesHz: Float32Array): number[] {
  const respond = createUndelayedResponse(rad);
  const atNodes = Array.from(nodesHz, respond);
  return atNodes
    .slice(1)
    .map((end, n) => computeBulge(atNodes[n], respond(0.5 * (nodesHz[n] + nodesHz[n + 1])), end));
}

function tabulateCoherence(mix: SourceMix, nodesHz: Float32Array): PartialCoherence {
  let end = 0;
  return {
    sourceEnds: mix.sources.map(
      (rads) => (end += rads.reduce((sum, rad) => sum + 1 + rad.imagePoses.length, 0)),
    ),
    coherentShares: Float64Array.from(nodesHz.subarray(1), (hz, n) =>
      computeMeanCoherentShare(nodesHz[n], hz, mix.settings),
    ),
  };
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
  return Float32Array.from(points, (point) => evaluateLevel(point));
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
