// Copyright (C) 2026 WebSpeakerSim Contributors
// Ported from gll-tools (https://github.com/cwBudde/gll-tools), Copyright (c) Christian-W. Budde (MIT)
// SPDX-License-Identifier: MIT

/**
 * Synthesizes `WebSpeakerSim` `SpeakerDefinition` models (including coherent multi-driver
 * `BoxType` summation, internal `FilterGroup` crossovers, `CaseGeometry` dimensions, and
 * measured `-6 dB` beamwidths) from parsed `EASE_GLL` containers.
 */

import { ISO_THIRD_OCTAVE_BANDS_HZ } from 'stagebus/acoustics';
import {
  DSP_REFERENCE_SAMPLE_RATE_HZ,
  type BiquadCoefficients,
  type ComplexSample,
  designBiquad,
  designCrossoverSections,
  evaluateBiquadCascade,
} from 'stagebus/dsp';
import {
  synthesizeParametricBalloon,
  type BalloonSymmetry,
  type DirectivityBalloon,
} from '../../../physics/directivity-balloon.js';
import {
  buildOrientationMatrix,
  DEG_TO_RAD,
  type EulerOrientationDeg,
  type Mat3,
  type Vec3,
} from '../../../physics/transform3d.js';
import {
  MAX_SPEAKER_ELEMENTS,
  type CabinetDimensionsMeters,
  type SpeakerCategory,
  type SpeakerDefinition,
  type SpeakerElements,
} from '../../speaker-schema.js';
import type {
  GllBoxInputConfig,
  GllBoxType,
  GllCaseGeometry,
  GllContainer,
  GllFilterGroup,
  GllIirFilterParams,
  GllSourceDefinitionItem,
} from './gll-container-parser.js';
import {
  GllSymmetryType,
  type GllTransferFunction,
  buildSpectrumFrequenciesHz,
  sampleGllBalloonComplexAtWssAngles,
} from './gll-spectrum-parser.js';

const SPEED_OF_SOUND_M_S = 343.0;

function interpolateTfComplexAtHz(tf: GllTransferFunction, freqHz: number): ComplexSample {
  const n = tf.levelDb.length;
  if (n === 0 || tf.definition.bandsPerOctave <= 0 || tf.definition.startFreqHz <= 0) {
    return { re: 1, im: 0 };
  }
  const idxFloat =
    tf.definition.bandsPerOctave * Math.log2(Math.max(1e-3, freqHz) / tf.definition.startFreqHz);
  const i0 = Math.max(0, Math.min(n - 1, Math.floor(idxFloat)));
  const i1 = Math.max(0, Math.min(n - 1, Math.ceil(idxFloat)));
  const frac = Math.max(0, Math.min(1, idxFloat - i0));

  const mag0 = Math.pow(10, tf.levelDb[i0] / 20);
  const mag1 = Math.pow(10, tf.levelDb[i1] / 20);
  const ph0 = (i0 < tf.phaseRad.length ? tf.phaseRad[i0] : 0) - 2 * Math.PI * freqHz * tf.delaySec;
  const ph1 = (i1 < tf.phaseRad.length ? tf.phaseRad[i1] : 0) - 2 * Math.PI * freqHz * tf.delaySec;

  const re = (1 - frac) * mag0 * Math.cos(ph0) + frac * mag1 * Math.cos(ph1);
  const im = (1 - frac) * mag0 * Math.sin(ph0) + frac * mag1 * Math.sin(ph1);
  return { re, im };
}

function compileIirSections(params: GllIirFilterParams): BiquadCoefficients[] {
  const sr = DSP_REFERENCE_SAMPLE_RATE_HZ;
  const fc = Math.max(10, Math.min(sr * 0.45, params.freqCritHz));
  const order = Math.max(1, Math.min(8, params.order));

  if (params.filterType === 0 || params.filterType === 1) {
    const mode = params.filterType === 0 ? 'lowpass' : 'highpass';
    const isLr = params.filterShape === 1;
    const topology = isLr
      ? order >= 6
        ? 'linkwitz-riley-48'
        : order >= 3
          ? 'linkwitz-riley-24'
          : 'linkwitz-riley-12'
      : order >= 6
        ? 'butterworth-48'
        : order === 4 || order === 5
          ? 'butterworth-24'
          : order === 3
            ? 'butterworth-18'
            : 'butterworth-12';
    return designCrossoverSections(mode, { topology, frequencyHz: fc }, sr);
  }

  const q = params.qFactor > 0 ? params.qFactor : Math.SQRT1_2;
  const gain = params.parametricGainDb;
  switch (params.filterType) {
    case 2:
      return [designBiquad('allpass', fc, q, 0, sr)];
    case 3:
    case 4:
      return [designBiquad('peaking', fc, q, gain, sr)];
    case 5:
      return [designBiquad('lowshelf', fc, q, gain, sr)];
    case 6:
      return [designBiquad('highshelf', fc, q, gain, sr)];
    default:
      return [];
  }
}

function evaluateFilterGroupAtHz(group: GllFilterGroup | undefined, freqHz: number): ComplexSample {
  if (!group) return { re: 1, im: 0 };
  let re = 1;
  let im = 0;

  // The definitions of a group are settings to choose from: the first is the one a user gets.
  for (const { bank } of group.filters.slice(0, 1)) {
    if (!bank || bank.bypass) continue;
    if (bank.muteInput) return { re: 0, im: 0 };

    const bankGain = (bank.invertPolarity ? -1 : 1) * Math.pow(10, bank.gainDb / 20);
    const bankPhase = -2 * Math.PI * freqHz * bank.delaySec;
    const bRe = bankGain * Math.cos(bankPhase);
    const bIm = bankGain * Math.sin(bankPhase);
    const nextRe = re * bRe - im * bIm;
    const nextIm = re * bIm + im * bRe;
    re = nextRe;
    im = nextIm;

    for (const f of bank.filters) {
      if (f.bypass) continue;
      const fGain = (f.invertPolarity ? -1 : 1) * Math.pow(10, f.gainDb / 20);
      const fPhase = -2 * Math.PI * freqHz * f.delaySec;
      let cRe = fGain * Math.cos(fPhase);
      let cIm = fGain * Math.sin(fPhase);

      if (f.kind === 0 && f.logSpectrum) {
        const s = interpolateTfComplexAtHz(f.logSpectrum, freqHz);
        const tRe = cRe * s.re - cIm * s.im;
        const tIm = cRe * s.im + cIm * s.re;
        cRe = tRe;
        cIm = tIm;
      } else if (f.kind === 1 && f.iirParams) {
        const sections = compileIirSections(f.iirParams);
        const s = evaluateBiquadCascade(sections, freqHz, DSP_REFERENCE_SAMPLE_RATE_HZ);
        const tRe = cRe * s.re - cIm * s.im;
        const tIm = cRe * s.im + cIm * s.re;
        cRe = tRe;
        cIm = tIm;
      }

      const outRe = re * cRe - im * cIm;
      const outIm = re * cIm + im * cRe;
      re = outRe;
      im = outIm;
    }
  }

  return { re, im };
}

function inferDimensionsMeters(
  geom: GllCaseGeometry | null,
  category: SpeakerCategory,
): CabinetDimensionsMeters & { readonly centerM: Vec3 | null } {
  const fallback =
    category === 'subwoofer'
      ? { width: 0.58, height: 0.62, depth: 0.68 }
      : { width: 0.36, height: 0.6, depth: 0.35 };
  if (!geom || geom.vertices.length < 4) return { ...fallback, centerM: null };

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;

  for (const v of geom.vertices) {
    if (v.x < minX) minX = v.x;
    if (v.x > maxX) maxX = v.x;
    if (v.y < minY) minY = v.y;
    if (v.y > maxY) maxY = v.y;
    if (v.z < minZ) minZ = v.z;
    if (v.z > maxZ) maxZ = v.z;
    if (geom.isSymmetric) {
      const mirroredX = 2 * geom.symmetryAxis - v.x;
      if (mirroredX < minX) minX = mirroredX;
      if (mirroredX > maxX) maxX = mirroredX;
    }
  }

  let spanX = maxX - minX;
  let spanY = maxY - minY;
  let spanZ = maxZ - minZ;
  const maxSpan = Math.max(spanX, spanY, spanZ);
  // Convert millimeters to meters if spans exceed 5 units
  const scale = maxSpan > 5.0 ? 0.001 : 1.0;
  spanX *= scale;
  spanY *= scale;
  spanZ *= scale;

  // A cabinet looks along -Y in the file, with +X on its left.
  return {
    depth: spanY >= 0.08 && spanY <= 3.0 ? Number(spanY.toFixed(3)) : fallback.depth,
    width: spanX >= 0.08 && spanX <= 3.0 ? Number(spanX.toFixed(3)) : fallback.width,
    height: spanZ >= 0.08 && spanZ <= 3.0 ? Number(spanZ.toFixed(3)) : fallback.height,
    centerM: {
      x: (-(minY + maxY) / 2) * scale,
      y: ((minX + maxX) / 2) * scale,
      z: ((minZ + maxZ) / 2) * scale,
    },
  };
}

function measureBeamwidthDeg(
  balloon: DirectivityBalloon,
  plane: 'horizontal' | 'vertical',
): number {
  // Measure -6 dB full beamwidth around 2 kHz (or midpoint band for subwoofers)
  let bandIdx = Math.floor(balloon.frequenciesHz.length / 2);
  let bestDist = Number.POSITIVE_INFINITY;
  for (let k = 0; k < balloon.frequenciesHz.length; k++) {
    const dist = Math.abs(Math.log2(balloon.frequenciesHz[k] / 2000));
    if (dist < bestDist) {
      bestDist = dist;
      bandIdx = k;
    }
  }

  const M = balloon.meridianAnglesDeg.length;
  const P = balloon.polarAnglesDeg.length;
  const targetMer = plane === 'horizontal' ? 0 : 90;
  let mIdx = 0;
  let bestMerDiff = Number.POSITIVE_INFINITY;
  for (let m = 0; m < M; m++) {
    const diff = Math.abs(balloon.meridianAnglesDeg[m] - targetMer);
    if (diff < bestMerDiff) {
      bestMerDiff = diff;
      mIdx = m;
    }
  }

  let halfAngle = 180;
  for (let p = 1; p < P; p++) {
    const att = balloon.attenuationDb[(bandIdx * M + mIdx) * P + p];
    if (att <= -6.0) {
      const prevAtt = balloon.attenuationDb[(bandIdx * M + mIdx) * P + (p - 1)];
      const p0 = balloon.polarAnglesDeg[p - 1];
      const p1 = balloon.polarAnglesDeg[p];
      const frac = prevAtt > att ? (prevAtt - -6.0) / (prevAtt - att) : 0;
      halfAngle = p0 + Math.max(0, Math.min(1, frac)) * (p1 - p0);
      break;
    }
  }

  return Math.min(360, Math.max(20, Math.round(halfAngle * 2)));
}

/** Plain delay of a filter group, which `evaluateFilterGroupAtHz` turns into phase. */
function sumFilterDelaySec(group: GllFilterGroup | undefined): number {
  const bank = group?.filters[0]?.bank;
  if (!bank || bank.bypass) return 0;
  return bank.filters.reduce(
    (sum, { bypass, delaySec }) => sum + (bypass ? 0 : delaySec),
    bank.delaySec,
  );
}

function mapWssSymmetry(
  sources: readonly GllSourceDefinitionItem[],
  multiDriver: boolean,
): BalloonSymmetry {
  if (multiDriver) {
    // Vertically offset LF + HF drivers break vertical symmetry -> full 360 meridian grid preserves exact lobing
    return 'none';
  }
  const sym = sources[0]?.balloonData?.angularResolution.symmetry;
  if (sym === GllSymmetryType.Axial) return 'axial';
  if (sym === GllSymmetryType.Quarter) return 'quadrant';
  return 'none';
}

interface PlacedSourceEntry {
  readonly def: GllSourceDefinitionItem;
  /** Place in the cabinet, in its own axes: `x` forward, `y` left, `z` up. */
  readonly offsetM: Vec3;
  /** Turns a direction of the source into one of the cabinet. */
  readonly basis: Mat3;
  readonly aim: EulerOrientationDeg;
  readonly filterGroup?: GllFilterGroup;
}

/** Between the third octaves where the horns end: their levels fall there by 10 dB from band to band. */
const EXTRA_HIGHS_HZ: readonly number[] = [11200, 14125, 17783].map(Math.fround);

const NO_AIM: EulerOrientationDeg = { azimuthDeg: 0, tiltDeg: 0, rollDeg: 0 };
const NO_ROTATION = buildOrientationMatrix(NO_AIM);

/** Rigging frames and spacers stand in a file as boxes whose source is flat in every direction. */
function hasMeasuredSound({ balloonData }: GllSourceDefinitionItem): boolean {
  const responses = balloonData?.responses ?? [];
  if (responses.length < 2) return responses.length === 1;
  const first = responses[0].levelDb[0] ?? 0;
  return responses.some((r) => r.levelDb.some((db) => Math.abs(db - first) > 0.05));
}

/** 1 W into 8 Ω: the voltage of a response that its file does not compensate. */
const USUAL_VOLTAGE = Math.sqrt(8);

/** Decibels between the measured level of a source and its maximum, or null if the file does not say. */
function findDriveReserveDb({ drive }: GllSourceDefinitionItem): number | null {
  if (!drive) return null;
  const { maxVoltage, isLevelCompensated, measuredVoltage, measuredDistanceM, measuredGainDb } =
    drive;
  const reserveDb = isLevelCompensated
    ? measuredGainDb + 20 * Math.log10((maxVoltage * measuredDistanceM) / measuredVoltage)
    : 20 * Math.log10(maxVoltage / USUAL_VOLTAGE);
  return reserveDb > 0.5 ? reserveDb : null;
}

/** Points per octave at which the noise that a filter lets through is added up. */
const NOISE_STEPS_PER_OCTAVE = 24;

/**
 * Decibels by which a filter lowers pink noise from 20 Hz to 20 kHz. The limit of a source holds behind its
 * filter, so the input may be that much higher.
 */
function measureFilterLossDb(group: GllFilterGroup | undefined): number {
  if (!group) return 0;
  const count = Math.round(Math.log2(1000) * NOISE_STEPS_PER_OCTAVE);
  let power = 0;
  for (let i = 0; i < count; i++) {
    const { re, im } = evaluateFilterGroupAtHz(group, 20 * 1000 ** ((i + 0.5) / count));
    power += re * re + im * im;
  }
  return -10 * Math.log10(Math.max(1e-6, power / count));
}

/** Finer figures would only make project files larger: 0.01 dB and 0.001 rad are far below any measurement. */
const roundTo = (value: number, steps: number): number => Math.round(value * steps) / steps + 0;

/** Decibels above its sensitivity that a loudspeaker of unknown power is taken to reach. */
const ESTIMATED_RESERVE_DB = 33;

function synthesizeCombinedBalloon(
  entries: readonly PlacedSourceEntry[],
  category: SpeakerCategory,
): {
  readonly balloon: DirectivityBalloon;
  readonly sensitivityDbSpl: number;
  /** False when the file has no believable level, and `sensitivityDbSpl` is made up. */
  readonly isLevelKnown: boolean;
  /** Continuous level that the file allows, null if it does not say. */
  readonly maxLevelDbSpl: number | null;
  /** Delay taken out of the phases: flight to the microphone and processor. */
  readonly delaySec: number;
  readonly low3dBHz: number;
  readonly high3dBHz: number;
} {
  const active = entries.filter((e) => e.def.balloonData && e.def.balloonData.responses.length > 0);
  if (active.length === 0) {
    const lowHz = entries[0]?.def.nominalBandwidthFromHz || (category === 'subwoofer' ? 35 : 55);
    const highHz = entries[0]?.def.nominalBandwidthToHz || (category === 'subwoofer' ? 120 : 20000);
    return {
      balloon: synthesizeParametricBalloon({
        category,
        horizontalDispersionDeg: category === 'subwoofer' ? 360 : 90,
        verticalDispersionDeg: category === 'subwoofer' ? 360 : 60,
        cabinetWidthM: category === 'subwoofer' ? 0.58 : 0.36,
        cabinetHeightM: category === 'subwoofer' ? 0.62 : 0.6,
        lowCutHz: lowHz,
        highCutHz: highHz,
      }),
      sensitivityDbSpl: entries[0]?.def.onAxisLevelDb > 40 ? entries[0].def.onAxisLevelDb : 98,
      isLevelKnown: false,
      maxLevelDbSpl: null,
      delaySec: 0,
      low3dBHz: lowHz,
      high3dBHz: highHz,
    };
  }

  // Choose target frequency grid: use primary source's native grid if <= 72 bands, else 1/3-octave ISO grid
  const primaryResp = active[0].def.balloonData!.responses[0];
  const nativeFreqs = buildSpectrumFrequenciesHz(primaryResp.definition);
  const useNative =
    active.length === 1 &&
    nativeFreqs.length >= 8 &&
    nativeFreqs.length <= 72 &&
    nativeFreqs[0] >= 10;
  const frequenciesHz = useNative
    ? Float32Array.from(nativeFreqs)
    : Float32Array.from([...ISO_THIRD_OCTAVE_BANDS_HZ, ...EXTRA_HIGHS_HZ].sort((a, b) => a - b));
  const F = frequenciesHz.length;

  const symmetry = mapWssSymmetry(
    active.map((a) => a.def),
    active.length > 1,
  );
  const merStep = 10;
  const polStep = 5;
  const M = symmetry === 'axial' ? 1 : symmetry === 'quadrant' ? 10 : 36;
  const P = Math.round(180 / polStep) + 1;

  const meridianAnglesDeg = new Float32Array(M);
  for (let m = 0; m < M; m++) meridianAnglesDeg[m] = m * merStep;
  const polarAnglesDeg = new Float32Array(P);
  for (let p = 0; p < P; p++) polarAnglesDeg[p] = p * polStep;

  // Pre-evaluate per-source native balloon scratch buffers
  const sourceScratch = active.map((entry) => {
    const bDef = entry.def.balloonData!.responses[0].definition;
    const nBands = bDef.pointCount;
    const onAxisMatch =
      entry.def.onAxisSpectrum &&
      entry.def.onAxisSpectrum.levelDb.length === nBands &&
      entry.def.onAxisSpectrum.definition.bandsPerOctave === bDef.bandsPerOctave &&
      Math.abs(entry.def.onAxisSpectrum.definition.startFreqHz - bDef.startFreqHz) < 1e-3;
    return {
      entry,
      bDef,
      nBands,
      onAxisMatch: Boolean(onAxisMatch),
      re: new Float64Array(nBands),
      im: new Float64Array(nBands),
    };
  });

  // Flight to the measuring microphone and delay of the processor: with them, the phase would turn
  // several times between two bands of the grid, and nothing between them could be read.
  const commonDelaySec = Math.min(
    ...active.map(
      ({ def, filterGroup }) =>
        (def.onAxisSpectrum?.delaySec ?? 0) + sumFilterDelaySec(filterGroup),
    ),
  );

  const gridMagDb = new Float32Array(F * M * P);
  const gridPhaseRad = new Float32Array(F * M * P);

  for (let m = 0; m < M; m++) {
    const merDeg = meridianAnglesDeg[m];
    const merRad = merDeg * DEG_TO_RAD;
    for (let p = 0; p < P; p++) {
      const polDeg = polarAnglesDeg[p];
      const polRad = polDeg * DEG_TO_RAD;

      // Unit direction vector in WSS local cabinet frame (+x_L forward, +y_L left, +z_L top)
      const ux = Math.cos(polRad);
      const uy = Math.sin(polRad) * Math.cos(merRad);
      const uz = Math.sin(polRad) * Math.sin(merRad);

      for (const s of sourceScratch) {
        const b = s.entry.basis;
        const fx = b[0] * ux + b[3] * uy + b[6] * uz;
        const fy = b[1] * ux + b[4] * uy + b[7] * uz;
        const fz = b[2] * ux + b[5] * uy + b[8] * uz;
        const isTurned = b !== NO_ROTATION;
        sampleGllBalloonComplexAtWssAngles(
          s.entry.def.balloonData!,
          isTurned ? Math.atan2(fz, fy) / DEG_TO_RAD : merDeg,
          isTurned ? Math.acos(Math.max(-1, Math.min(1, fx))) / DEG_TO_RAD : polDeg,
          s.re,
          s.im,
        );
      }

      for (let k = 0; k < F; k++) {
        const freq = frequenciesHz[k];
        let sumRe = 0;
        let sumIm = 0;

        for (const s of sourceScratch) {
          // Interpolate source balloon across frequency if needed
          const idxFloat =
            s.bDef.bandsPerOctave * Math.log2(Math.max(1e-3, freq) / s.bDef.startFreqHz);
          const b0 = Math.max(0, Math.min(s.nBands - 1, Math.floor(idxFloat)));
          const b1 = Math.max(0, Math.min(s.nBands - 1, Math.ceil(idxFloat)));
          const frac = Math.max(0, Math.min(1, idxFloat - b0));

          let cRe = (1 - frac) * s.re[b0] + frac * s.re[b1];
          let cIm = (1 - frac) * s.im[b0] + frac * s.im[b1];

          // Multiply by OnAxisSpectrum when present (GLL Convention A)
          if (s.entry.def.onAxisSpectrum) {
            const oa = interpolateTfComplexAtHz(s.entry.def.onAxisSpectrum, freq);
            // Guard against hybrid files where both balloon[0] and OnAxisSpectrum already sit at ~90 dB
            const balloonOnAxisDb = s.entry.def.balloonData!.responses[0]?.levelDb[b0] ?? 0;
            if (balloonOnAxisDb < 40) {
              const tRe = cRe * oa.re - cIm * oa.im;
              const tIm = cRe * oa.im + cIm * oa.re;
              cRe = tRe;
              cIm = tIm;
            }
          }

          // Multiply by linked internal FilterGroup
          if (s.entry.filterGroup) {
            const fg = evaluateFilterGroupAtHz(s.entry.filterGroup, freq);
            const tRe = cRe * fg.re - cIm * fg.im;
            const tIm = cRe * fg.im + cIm * fg.re;
            cRe = tRe;
            cIm = tIm;
          }

          // Apply geometric path-difference phase from driver placement offset
          const pathDeltaM =
            s.entry.offsetM.x * ux + s.entry.offsetM.y * uy + s.entry.offsetM.z * uz;
          if (Math.abs(pathDeltaM) > 1e-6) {
            const geomPhase = (2 * Math.PI * freq * pathDeltaM) / SPEED_OF_SOUND_M_S;
            const cosP = Math.cos(geomPhase);
            const sinP = Math.sin(geomPhase);
            const tRe = cRe * cosP - cIm * sinP;
            const tIm = cRe * sinP + cIm * cosP;
            cRe = tRe;
            cIm = tIm;
          }

          sumRe += cRe;
          sumIm += cIm;
        }

        if (commonDelaySec !== 0) {
          const back = 2 * Math.PI * freq * commonDelaySec;
          const re = sumRe * Math.cos(back) - sumIm * Math.sin(back);
          sumIm = sumRe * Math.sin(back) + sumIm * Math.cos(back);
          sumRe = re;
        }

        const mag = Math.hypot(sumRe, sumIm);
        const flatIdx = (k * M + m) * P + p;
        gridMagDb[flatIdx] = mag > 1e-10 ? 20 * Math.log10(mag) : -120;
        gridPhaseRad[flatIdx] = mag > 1e-10 ? Math.atan2(sumIm, sumRe) : 0;
      }
    }
  }

  // The range that the maker states, and the mean power in it: the level that pink noise gives there
  const lowHz = Math.min(...active.map(({ def }) => def.nominalBandwidthFromHz));
  const highHz = Math.max(...active.map(({ def }) => def.nominalBandwidthToHz));
  const isStated = lowHz >= 10 && highHz >= lowHz * 1.5 && highHz <= 30000;
  const onAxisDb = Array.from(frequenciesHz, (_, k) => gridMagDb[k * M * P]);
  const peakDb = Math.max(...onAxisDb);
  const inRange = onAxisDb.filter(
    (db, k) =>
      db > peakDb - 60 &&
      // The bands of pink noise carry the same power each: no weight for the frequencies between them
      (useNative || !EXTRA_HIGHS_HZ.includes(frequenciesHz[k])) &&
      (!isStated || (frequenciesHz[k] >= lowHz * 0.89 && frequenciesHz[k] <= highHz * 1.12)),
  );
  const powers = (inRange.length > 0 ? inRange : [peakDb]).map((db) => Math.pow(10, db / 10));
  const meanDb = 10 * Math.log10(powers.reduce((sum, power) => sum + power, 0) / powers.length);

  const onAxisMagDb = new Float32Array(F);
  const onAxisPhaseRad = new Float32Array(F);
  const attenuationDb = new Float32Array(F * M * P);
  const offAxisPhaseRad = new Float32Array(F * M * P);

  for (let k = 0; k < F; k++) {
    const rawPh = gridPhaseRad[k * M * P];
    onAxisMagDb[k] = roundTo(onAxisDb[k] - meanDb, 1000);
    onAxisPhaseRad[k] = roundTo(rawPh, 1000);
    for (let m = 0; m < M; m++) {
      for (let p = 0; p < P; p++) {
        const idx = (k * M + m) * P + p;
        attenuationDb[idx] = p === 0 ? 0 : roundTo(Math.min(60, gridMagDb[idx] - onAxisDb[k]), 100);
        let dPh = p === 0 ? 0 : gridPhaseRad[idx] - rawPh;
        while (dPh > Math.PI) dPh -= 2 * Math.PI;
        while (dPh < -Math.PI) dPh += 2 * Math.PI;
        offAxisPhaseRad[idx] = roundTo(dPh, 1000);
      }
    }
  }

  const heardHz = Array.from(frequenciesHz).filter((_, k) => onAxisMagDb[k] >= -3.5);
  const low3dBHz = isStated ? lowHz : (heardHz[0] ?? frequenciesHz[0]);
  const high3dBHz = isStated ? highHz : (heardHz.at(-1) ?? frequenciesHz[F - 1]);

  const isLevelKnown = meanDb > 45 && meanDb < 135;
  const sensitivityDbSpl = isLevelKnown
    ? Number(meanDb.toFixed(1))
    : entries[0]?.def.onAxisLevelDb > 45
      ? Number(entries[0].def.onAxisLevelDb.toFixed(1))
      : 98;

  // The parts of a box keep their balance: the first at its limit sets the level of all
  const reserves = active.map(({ def, filterGroup }) => {
    const reserveDb = findDriveReserveDb(def);
    return reserveDb === null ? null : reserveDb + measureFilterLossDb(filterGroup);
  });
  const reserveDb = Math.min(...reserves.map((db) => db ?? Number.POSITIVE_INFINITY));
  const maxLevelDbSpl =
    reserves.every((db) => db !== null) && meanDb > 45
      ? Number((meanDb + reserveDb).toFixed(1))
      : null;

  return {
    balloon: {
      frequenciesHz,
      symmetry,
      polarAnglesDeg,
      meridianAnglesDeg,
      onAxisMagDb,
      onAxisPhaseRad,
      attenuationDb,
      offAxisPhaseRad,
    },
    sensitivityDbSpl,
    isLevelKnown,
    maxLevelDbSpl,
    delaySec: commonDelaySec,
    low3dBHz: Math.round(low3dBHz),
    high3dBHz: Math.round(high3dBHz),
  };
}

function detectSpeakerCategory(
  name: string,
  container: GllContainer,
  sources: readonly GllSourceDefinitionItem[],
): SpeakerCategory {
  if (container.enableForSubArrays && /\b(sub|subwoofer|lf|b18|b21|sb|ks|800|900)\b/i.test(name)) {
    return 'subwoofer';
  }
  if (/\b(sub|subwoofer)\b/i.test(name)) {
    return 'subwoofer';
  }
  if (sources.length > 0) {
    const maxHigh = Math.max(...sources.map((s) => s.nominalBandwidthToHz || 0));
    if (maxHigh > 0 && maxHigh <= 250) {
      return 'subwoofer';
    }
  }
  return 'point-source';
}

/**
 * The sources of a box one by one, when they are equal and stand above each other: slices of a waveguide.
 * Different drivers of a box stay one pattern.
 */
function buildElements(
  sources: readonly PlacedSourceEntry[],
  category: SpeakerCategory,
  boxLevelDb: number,
): SpeakerElements | null {
  const [first] = sources;
  const areEqual =
    sources.length >= 2 &&
    sources.length <= MAX_SPEAKER_ELEMENTS &&
    sources.every(({ def, filterGroup }) => def === first.def && filterGroup === first.filterGroup);
  const areStacked =
    new Set(sources.map(({ offsetM }) => offsetM.z.toFixed(3))).size === sources.length &&
    sources.every(
      ({ offsetM, aim }) =>
        Math.abs(offsetM.y) < 0.005 &&
        Math.abs(aim.azimuthDeg) < 0.5 &&
        Math.abs(aim.rollDeg) < 0.5,
    );
  // Of a subwoofer, one pattern is right to 0.2 dB, and three times as fast
  if (category === 'subwoofer' || !areStacked) return null;
  if (!areEqual || !first.def.onAxisSpectrum) return null;
  const { balloon, isLevelKnown, sensitivityDbSpl } = synthesizeCombinedBalloon(
    [{ ...first, offsetM: { x: 0, y: 0, z: 0 }, basis: NO_ROTATION }],
    category,
  );
  // Without the level of one source, that of several cannot be shared out
  if (!isLevelKnown) return null;
  return {
    places: sources.map(({ offsetM, aim }) => ({
      forwardM: Number(offsetM.x.toFixed(4)),
      upM: Number(offsetM.z.toFixed(4)),
      tiltDeg: Number(aim.tiltDeg.toFixed(3)),
    })),
    balloon,
    levelDb: Number((sensitivityDbSpl - boxLevelDb).toFixed(2)),
  };
}

/**
 * What is left of the delay of a source without the way to the microphone. The maker lines up subwoofers
 * and tops with it, by up to 30 ms. More than a second is no processor.
 */
function toOwnDelayMs(delaySec: number, { drive }: GllSourceDefinitionItem): number {
  const flightSec = drive?.isDelayCompensated ? drive.measuredDistanceM / SPEED_OF_SOUND_M_S : 0;
  const delayMs = Number((Math.max(0, delaySec - flightSec) * 1000).toFixed(3));
  return delayMs <= 1000 ? delayMs : 0;
}

const estimateMaxLevelDb = (sensitivityDbSpl: number) =>
  Math.min(148, Math.round(sensitivityDbSpl + ESTIMATED_RESERVE_DB));

/** From here on, a delay in the file is worth a word: tops have about 3 ms of processor. */
const NOTABLE_DELAY_MS = 5;
/** Difference between the two sides from which a horn counts as lopsided. */
const LOPSIDED_DEG = 8;

/** Mean angle from the axis to -6 dB between 1.6 and 8 kHz on one meridian; null for a box without these bands. */
function measureReachDeg(
  { frequenciesHz, polarAnglesDeg, meridianAnglesDeg, attenuationDb }: DirectivityBalloon,
  meridianDeg: number,
): number | null {
  const [M, P] = [meridianAnglesDeg.length, polarAnglesDeg.length];
  const m = meridianAnglesDeg.indexOf(meridianDeg);
  const bands = [...frequenciesHz.keys()].filter(
    (k) => frequenciesHz[k] >= 1500 && frequenciesHz[k] <= 8500,
  );
  if (m < 0 || bands.length === 0) return null;
  const sum = bands.reduce((total, k) => {
    const row = attenuationDb.subarray((k * M + m) * P, (k * M + m + 1) * P);
    const edge = row.findIndex((db) => db <= -6);
    return total + Math.min(90, edge < 0 ? 90 : polarAnglesDeg[edge]);
  }, 0);
  return sum / bands.length;
}

/** The side to which a horn throws clearly wider, seen from behind it. */
function findWideSide(balloon: DirectivityBalloon): 'left' | 'right' | null {
  const [left, right] = [measureReachDeg(balloon, 0), measureReachDeg(balloon, 180)];
  if (left === null || right === null || Math.abs(left - right) < LOPSIDED_DEG) return null;
  return left > right ? 'left' : 'right';
}

/** The angle that the file states, unless the measured one says otherwise: some boxes carry that of another. */
function chooseAngleDeg(
  statedDeg: number,
  balloon: DirectivityBalloon,
  plane: 'horizontal' | 'vertical',
): number {
  if (statedDeg < 1) return measureBeamwidthDeg(balloon, plane);
  const [first, second] = plane === 'horizontal' ? [0, 180] : [90, 270];
  const reachDeg = measureReachDeg(balloon, first);
  if (reachDeg === null) return Math.round(statedDeg);
  const measuredDeg = reachDeg + (measureReachDeg(balloon, second) ?? reachDeg);
  return Math.round(Math.abs(measuredDeg / statedDeg - 1) < 0.3 ? statedDeg : measuredDeg);
}

/** What a file leaves out and the import had to make up, and what is not seen in the project. */
function describeGaps(
  isMeasured: boolean,
  maxLevelDbSpl: number | null,
  balloon: DirectivityBalloon,
  ownDelayMs: number,
  category: SpeakerCategory,
): Pick<SpeakerDefinition, 'importNotes'> {
  const wideSide = category === 'subwoofer' ? null : findWideSide(balloon);
  const notes = [
    ...(isMeasured ? [] : ['No measured pattern in the file: a simple one was made up.']),
    ...(maxLevelDbSpl === null ? ['No maximum level in the file: estimated.'] : []),
    ...(isMeasured && wideSide
      ? [
          `Throws wider to its ${wideSide}. A mirrored pair does not turn the horn round: place each side by itself, with the version that throws the other way.`,
        ]
      : []),
    ...(ownDelayMs >= NOTABLE_DELAY_MS
      ? [
          'Its file holds a delay, to line it up with the other boxes of its system. Your delays come on top.',
        ]
      : []),
  ];
  return notes.length > 0 ? { importNotes: notes } : {};
}

function buildBoxSpeaker(
  box: GllBoxType,
  container: GllContainer,
  sourceMap: ReadonlyMap<string, GllSourceDefinitionItem>,
  filterMap: ReadonlyMap<string, GllFilterGroup>,
  fallbackFileName: string,
  index: number,
  inputConfig: GllBoxInputConfig | undefined,
): SpeakerDefinition | null {
  const linkBySourceKey = new Map<string, GllFilterGroup>();
  for (const { sourceLinks } of inputConfig?.inputs ?? []) {
    for (const link of sourceLinks) {
      const fg = filterMap.get(link.filterGrpKey);
      if (fg) linkBySourceKey.set(link.sourceKey, fg);
    }
  }

  const maxCoord = box.sourcePlacements.reduce(
    (acc, sp) =>
      Math.max(acc, Math.abs(sp.position.x), Math.abs(sp.position.y), Math.abs(sp.position.z)),
    0,
  );
  const posScale = maxCoord > 5.0 ? 0.001 : 1.0;

  const placed: PlacedSourceEntry[] = [];
  for (const sp of box.sourcePlacements) {
    const def = sourceMap.get(sp.sourceDefKey);
    if (!def) continue;
    const { x: hRad, y: vRad, z: rRad } = sp.anglesRad;
    const aim = {
      azimuthDeg: hRad / DEG_TO_RAD,
      tiltDeg: vRad / DEG_TO_RAD,
      rollDeg: rRad / DEG_TO_RAD,
    };
    placed.push({
      def,
      // The cabinet of the file looks along -Y, with +X on its left
      offsetM: {
        x: -sp.position.y * posScale,
        y: sp.position.x * posScale,
        z: sp.position.z * posScale,
      },
      basis: hRad === 0 && vRad === 0 && rRad === 0 ? NO_ROTATION : buildOrientationMatrix(aim),
      aim,
      filterGroup: linkBySourceKey.get(sp.key),
    });
  }

  const heard = placed.filter(({ def }) => hasMeasuredSound(def));
  if (placed.length === 0 || (heard.length === 0 && placed.every(({ def }) => def.balloonData))) {
    return null;
  }

  // A loudspeaker stands in a project where its sound starts: the middle of its sources
  const middleOf = (axis: 'x' | 'y' | 'z') =>
    heard.reduce((sum, { offsetM }) => sum + offsetM[axis], 0) / Math.max(1, heard.length);
  const middle = { x: middleOf('x'), y: middleOf('y'), z: middleOf('z') };
  const sources = (heard.length > 0 ? heard : placed).map((entry) => ({
    ...entry,
    offsetM: {
      x: entry.offsetM.x - middle.x,
      y: entry.offsetM.y - middle.y,
      z: entry.offsetM.z - middle.z,
    },
  }));

  const boxName =
    container.boxTypes.length === 1 && container.label && box.label !== container.label
      ? `${container.label} (${box.label})`
      : box.label || container.label || fallbackFileName.replace(/\.gll$/i, '');
  const displayName =
    box.inputConfigs.length > 1 && inputConfig ? `${boxName}, ${inputConfig.label}` : boxName;

  const category = detectSpeakerCategory(
    `${container.label} ${box.label}`,
    container,
    sources.map((p) => p.def),
  );
  const { balloon, sensitivityDbSpl, maxLevelDbSpl, delaySec, low3dBHz, high3dBHz } =
    synthesizeCombinedBalloon(sources, category);
  const elements = buildElements(sources, category, sensitivityDbSpl);
  // The rigging of a box to another one of its kind
  const widestDeg = Math.max(
    0,
    ...container.connectors
      .filter(({ upperBoxKey, lowerBoxKey }) => upperBoxKey === box.key && lowerBoxKey === box.key)
      .flatMap(({ anglesRad }) => anglesRad.map((rad) => Math.abs(rad) / DEG_TO_RAD)),
  );
  const maxSplayDeg = Number(widestDeg.toFixed(2));

  const ownDelayMs = toOwnDelayMs(delaySec, sources[0].def);
  const { centerM, ...dimensionsMeters } = inferDimensionsMeters(box.caseGeometry, category);
  // A box stands in a project by its center
  const soundOffsetM = centerM &&
    heard.length > 0 && {
      x: Number((middle.x - centerM.x).toFixed(4)),
      y: Number((middle.y - centerM.y).toFixed(4)),
      z: Number((middle.z - centerM.z).toFixed(4)),
    };

  const hDeg =
    category === 'subwoofer'
      ? 360
      : chooseAngleDeg(box.horizontalOpeningDeg, balloon, 'horizontal');
  const vDeg =
    category === 'subwoofer' ? 360 : chooseAngleDeg(box.verticalOpeningDeg, balloon, 'vertical');

  const slug = (box.key || displayName)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return {
    id: `gll-${slug || 'box'}-${index + 1}`,
    name: displayName,
    manufacturer: container.company || placed[0].def.companyLabel || 'Imported GLL',
    category,
    origin: 'gll',
    ...describeGaps(heard.length > 0, maxLevelDbSpl, balloon, ownDelayMs, category),
    description:
      container.infoText?.replace(/\/n/g, ' ').trim() ||
      `Imported EASE_GLL v${container.formatVersion} (${placed.length} acoustic source${placed.length > 1 ? 's' : ''}) from ${fallbackFileName}`,
    dimensionsMeters,
    acousticCenterOffset: { x: 0, y: 0, z: 0 },
    ...(soundOffsetM && { soundOffsetM }),
    nominalDispersionDeg: {
      horizontal: hDeg,
      vertical: vDeg,
    },
    passbandHz: {
      low3dB: low3dBHz,
      high3dB: Math.max(low3dBHz + 40, high3dBHz),
    },
    sensitivity1W1mDbSpl: sensitivityDbSpl,
    maxContinuousSpl1mDb: maxLevelDbSpl ?? estimateMaxLevelDb(sensitivityDbSpl),
    balloon,
    ...(elements && { elements }),
    ...(ownDelayMs > 0 && { ownDelayMs }),
    ...(maxSplayDeg > 0 && { maxSplayDeg }),
  };
}

/** Builds `SpeakerDefinition` entries from a parsed `GllContainer`. */
export function buildSpeakersFromGllContainer(
  container: GllContainer,
  fallbackFileName: string,
): SpeakerDefinition[] {
  const sourceMap = new Map<string, GllSourceDefinitionItem>();
  for (const s of container.sourceDefinitions) {
    sourceMap.set(s.key, s);
  }
  const filterMap = new Map<string, GllFilterGroup>();
  for (const fg of container.filterGroups) {
    filterMap.set(fg.key, fg);
  }

  const speakers: SpeakerDefinition[] = [];
  for (const box of container.boxTypes) {
    for (const config of box.inputConfigs.length > 0 ? box.inputConfigs : [undefined]) {
      const spk = buildBoxSpeaker(
        box,
        container,
        sourceMap,
        filterMap,
        fallbackFileName,
        speakers.length,
        config,
      );
      if (spk) speakers.push(spk);
    }
  }

  if (speakers.length > 0) {
    return speakers;
  }

  // Fallback when a GLL defines standalone SourceDefinitions without BoxTypes
  for (let i = 0; i < container.sourceDefinitions.length; i++) {
    const src = container.sourceDefinitions[i];
    const name = src.label || container.label || fallbackFileName.replace(/\.gll$/i, '');
    const category = detectSpeakerCategory(name, container, [src]);
    const { balloon, sensitivityDbSpl, maxLevelDbSpl, delaySec, low3dBHz, high3dBHz } =
      synthesizeCombinedBalloon(
        [{ def: src, offsetM: { x: 0, y: 0, z: 0 }, basis: NO_ROTATION, aim: NO_AIM }],
        category,
      );
    const ownDelayMs = toOwnDelayMs(delaySec, src);
    const { centerM: _none, ...dimensionsMeters } = inferDimensionsMeters(null, category);
    const slug = (src.key || name)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    speakers.push({
      id: `gll-${slug || 'src'}-${i + 1}`,
      name,
      manufacturer: container.company || src.companyLabel || 'Imported GLL',
      category,
      origin: 'gll',
      ...describeGaps(hasMeasuredSound(src), maxLevelDbSpl, balloon, ownDelayMs, category),
      description:
        src.description ||
        container.infoText ||
        `Imported EASE_GLL v${container.formatVersion} source from ${fallbackFileName}`,
      dimensionsMeters,
      acousticCenterOffset: { x: 0, y: 0, z: 0 },
      nominalDispersionDeg: {
        horizontal: category === 'subwoofer' ? 360 : measureBeamwidthDeg(balloon, 'horizontal'),
        vertical: category === 'subwoofer' ? 360 : measureBeamwidthDeg(balloon, 'vertical'),
      },
      passbandHz: {
        low3dB: low3dBHz,
        high3dB: Math.max(low3dBHz + 40, high3dBHz),
      },
      sensitivity1W1mDbSpl: sensitivityDbSpl,
      maxContinuousSpl1mDb: maxLevelDbSpl ?? estimateMaxLevelDb(sensitivityDbSpl),
      balloon,
      ...(ownDelayMs > 0 && { ownDelayMs }),
    });
  }

  return speakers;
}
