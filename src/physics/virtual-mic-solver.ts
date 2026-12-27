// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * High-resolution virtual measurement microphone solver (`src/physics/virtual-mic-solver.ts`).
 * Computes 20 Hz - 20 kHz complex pressure response, wrapped phase (normalized to first arrival),
 * group delay, broadband SPL, and discrete ray arrival impulses.
 */

import {
  computeAWeightingDb,
  computeAirAbsorptionTable,
  computeCWeightingDb,
  computeSpeedOfSoundMpS,
  createLogFrequencyGrid,
  serializeFrdText,
} from 'stagebus/acoustics';
import { computeGroupDelayFromPhasorsMs, evaluateCompiledDspAtFrequency } from 'stagebus/dsp';
import type { SpeakerDefinition } from '../library/speaker-schema.js';
import type { ProjectScene, VirtualMicInstance } from '../model/project-types.js';
import { sampleDirectivityBalloon } from './directivity-balloon.js';
import { computeCoherentShare, resolveSummationSettings } from './summation-mode.js';
import { expandSceneRadiators, type ActiveRadiator } from './summation-solver.js';
import { RAD_TO_DEG, computeLocalDirection } from './transform3d.js';
import { waveguideFactor } from './waveguide.js';

/** Single direct or reflected ray arrival impulse recorded at a virtual microphone. */
export interface DiscreteArrivalImpulse {
  readonly radiatorId: string;
  readonly label: string;
  readonly dspGroupId: string;
  readonly isReflection: boolean;
  readonly arrivalTimeMs: number;
  readonly distanceM: number;
  /** Broadband 1 kHz / passband arrival level in dB SPL. */
  readonly levelDbSpl: number;
  readonly polaritySign: 1 | -1;
}

/** Full complex transfer response, arrival impulses, and weighted broadband SPLs for a virtual mic. */
export interface VirtualMicResponse {
  readonly micId: string;
  readonly micName: string;
  readonly frequenciesHz: Float32Array;
  /** Predicted SPL per bin in dB, with the summation between sources of the scene. */
  readonly magnitudeDbSpl: Float32Array;
  /** Magnitude in dB of the complex sum, to which the phase and the group delay belong. */
  readonly complexMagnitudeDbSpl: Float32Array;
  /** Phase in [-180, 180] degrees compensated for `referenceDelayMs` (first arrival time) so curves are readable without steep flight-time wrap! */
  readonly phaseDeg: Float32Array;
  /** Group delay in ms relative to `referenceDelayMs`. */
  readonly groupDelayMs: Float32Array;
  /** Time-of-flight + electronic delay of the earliest arriving wave in ms (used as phase reference t = 0). */
  readonly referenceDelayMs: number;
  readonly broadbandSplZDb: number;
  readonly broadbandSplADb: number;
  readonly broadbandSplCDb: number;
  /** A-weighted level of the complex sum, quoted next to its curve in the `.frd` export. */
  readonly complexBroadbandSplADb: number;
  readonly arrivals: readonly DiscreteArrivalImpulse[];
}

/** Default number of log-spaced frequency bins evaluated for virtual microphone plots. */
export const DEFAULT_VIRTUAL_MIC_BIN_COUNT = 241;

/** Expands `scene` radiators and evaluates the full frequency-domain response at `mic`. */
export function evaluateVirtualMic(
  mic: VirtualMicInstance,
  scene: ProjectScene,
  speakerMap: ReadonlyMap<string, SpeakerDefinition>,
  frequenciesHz: Float32Array = createLogFrequencyGrid(DEFAULT_VIRTUAL_MIC_BIN_COUNT, 20, 20000),
): VirtualMicResponse {
  const radiators = expandSceneRadiators(scene, speakerMap);
  return evaluateVirtualMicFromRadiators(mic, scene, radiators, frequenciesHz);
}

/** Evaluates frequency response, compensated phase, group delay, broadband SPL, and arrivals from pre-expanded `radiators`. */
export function evaluateVirtualMicFromRadiators(
  mic: VirtualMicInstance,
  scene: ProjectScene,
  radiators: readonly ActiveRadiator[],
  frequenciesHz: Float32Array = createLogFrequencyGrid(DEFAULT_VIRTUAL_MIC_BIN_COUNT, 20, 20000),
): VirtualMicResponse {
  const F = frequenciesHz.length;
  const magnitudeDbSpl = new Float32Array(F);
  const complexMagnitudeDbSpl = new Float32Array(F);
  const phaseDeg = new Float32Array(F);
  const groupDelayMs = new Float32Array(F);

  if (radiators.length === 0) {
    magnitudeDbSpl.fill(-120);
    complexMagnitudeDbSpl.fill(-120);
    return {
      micId: mic.id,
      micName: mic.name,
      frequenciesHz,
      magnitudeDbSpl,
      complexMagnitudeDbSpl,
      phaseDeg,
      groupDelayMs,
      referenceDelayMs: 0,
      broadbandSplZDb: -120,
      broadbandSplADb: -120,
      broadbandSplCDb: -120,
      complexBroadbandSplADb: -120,
      arrivals: [],
    };
  }

  const c = computeSpeedOfSoundMpS(scene.atmosphere);
  const airAlpha = computeAirAbsorptionTable(frequenciesHz, scene.atmosphere);

  const arrivals: DiscreteArrivalImpulse[] = [];
  let minArrivalSec = Number.POSITIVE_INFINITY;

  // Pre-collect paths (direct + reflections) for this mic
  interface RayPath {
    readonly rad: ActiveRadiator;
    readonly distanceM: number;
    readonly polarDeg: number;
    readonly meridianDeg: number;
    readonly sinElevation: number;
    readonly scaleFactor: number;
    readonly flightSec: number;
    readonly isReflection: boolean;
    readonly label: string;
  }

  const paths: RayPath[] = [];

  /** Factor of the waveguide of `rad` towards a local direction; 1 without one. */
  const lineFactor = (
    rad: ActiveRadiator,
    { sinElevation }: { readonly sinElevation: number },
    frequencyHz: number,
  ): number =>
    rad.waveguideHeightM > 0
      ? waveguideFactor(rad.waveguideHeightM, sinElevation, frequencyHz, c)
      : 1;
  const lineLossDb = (...args: Parameters<typeof lineFactor>): number =>
    20 * Math.log10(Math.max(1e-6, Math.abs(lineFactor(...args))));

  /** Pressure of the arrivals of a cabinet with several sources: one line in the lists, not three. */
  const shared = new Map<string, { at: number; re: number; im: number }>();
  const addArrival = (
    rad: ActiveRadiator,
    way: string,
    arrival: DiscreteArrivalImpulse,
    phaseRad: number,
  ): void => {
    if (!rad.speaker.elements) {
      arrivals.push(arrival);
      return;
    }
    const key = `${rad.boxId} ${way}`;
    const level = 10 ** (arrival.levelDbSpl / 20);
    const known = shared.get(key);
    const at = known?.at ?? arrivals.push(arrival) - 1;
    const re = (known?.re ?? 0) + level * Math.cos(phaseRad);
    const im = (known?.im ?? 0) + level * Math.sin(phaseRad);
    shared.set(key, { at, re, im });
    const first = arrivals[at];
    arrivals[at] = {
      ...(arrival.distanceM < first.distanceM ? arrival : first),
      levelDbSpl: 20 * Math.log10(Math.max(1e-6, Math.hypot(re, im))),
    };
  };

  for (const rad of radiators) {
    const dir = computeLocalDirection(rad.position, rad.basis, mic.position);
    const flightSec = dir.distanceM / c;
    const totalArrivalSec = flightSec + rad.dspChain.delaySeconds;
    if (totalArrivalSec < minArrivalSec) {
      minArrivalSec = totalArrivalSec;
    }

    paths.push({
      rad,
      distanceM: dir.distanceM,
      polarDeg: dir.polarDeg,
      meridianDeg: dir.meridianDeg,
      sinElevation: dir.sinElevation,
      scaleFactor: 1 / dir.distanceM,
      flightSec,
      isReflection: false,
      label: rad.label,
    });

    // Representative passband frequency (80 Hz for sub, 1000 Hz for top) for impulse stem readout
    const repFreq = rad.speaker.category === 'subwoofer' ? 63 : 1000;
    const repBalloon = sampleDirectivityBalloon(
      rad.balloon,
      dir.polarDeg,
      dir.meridianDeg,
      repFreq,
    );
    const repDsp = evaluateCompiledDspAtFrequency(rad.dspChain, repFreq);
    const repDspMagDb = 20 * Math.log10(Math.max(1e-9, Math.hypot(repDsp.re, repDsp.im)));
    const repAirLossDb = airAlpha[Math.floor(F / 2)] * dir.distanceM;
    const repSpl =
      rad.drive1mDbSpl +
      repBalloon.magnitudeDb +
      repDspMagDb +
      lineLossDb(rad, dir, repFreq) -
      20 * Math.log10(dir.distanceM) -
      repAirLossDb;

    const direct = {
      radiatorId: rad.boxId,
      label: rad.label,
      dspGroupId: rad.dspGroupId,
      isReflection: false,
      arrivalTimeMs: totalArrivalSec * 1000,
      distanceM: dir.distanceM,
      levelDbSpl: repSpl,
      polaritySign: rad.dspChain.linearGainSigned < 0 ? -1 : 1,
    } as const;
    addArrival(rad, '', direct, repBalloon.phaseRad - 2 * Math.PI * repFreq * flightSec);

    for (const img of rad.imagePoses) {
      const imgDir = computeLocalDirection(img.pose.position, img.pose.basis, mic.position);
      const imgFlightSec = imgDir.distanceM / c;
      const imgTotalSec = imgFlightSec + rad.dspChain.delaySeconds;
      if (imgTotalSec < minArrivalSec) {
        minArrivalSec = imgTotalSec;
      }

      paths.push({
        rad,
        distanceM: imgDir.distanceM,
        polarDeg: imgDir.polarDeg,
        meridianDeg: imgDir.meridianDeg,
        sinElevation: imgDir.sinElevation,
        scaleFactor: img.reflectionFactor / imgDir.distanceM,
        flightSec: imgFlightSec,
        isReflection: true,
        label: `${rad.label} (${img.reflectorId})`,
      });

      const imgBalloon = sampleDirectivityBalloon(
        rad.balloon,
        imgDir.polarDeg,
        imgDir.meridianDeg,
        repFreq,
      );
      const imgSpl =
        rad.drive1mDbSpl +
        imgBalloon.magnitudeDb +
        repDspMagDb +
        lineLossDb(rad, imgDir, repFreq) +
        20 * Math.log10(img.reflectionFactor / imgDir.distanceM);

      const reflected = {
        radiatorId: rad.boxId,
        label: `${rad.label} (ground)`,
        dspGroupId: rad.dspGroupId,
        isReflection: true,
        arrivalTimeMs: imgTotalSec * 1000,
        distanceM: imgDir.distanceM,
        levelDbSpl: imgSpl,
        polaritySign: rad.dspChain.linearGainSigned < 0 ? -1 : 1,
      } as const;
      const phaseRad = imgBalloon.phaseRad - 2 * Math.PI * repFreq * imgFlightSec;
      addArrival(rad, img.reflectorId, reflected, phaseRad);
    }
  }

  arrivals.sort((a, b) => a.arrivalTimeMs - b.arrivalTimeMs);
  const refSec = Number.isFinite(minArrivalSec) ? minArrivalSec : 0;

  const totalRe = new Float64Array(F);
  const totalIm = new Float64Array(F);
  const settings = resolveSummationSettings(scene);
  /** Complex sum of each source alone, needed when the sources do not simply add with phase. */
  const sourceSums = new Map<string, { readonly re: Float64Array; readonly im: Float64Array }>();

  for (let pIdx = 0; pIdx < paths.length; pIdx++) {
    const path = paths[pIdx];
    const driveLin = Math.pow(10, path.rad.drive1mDbSpl / 20) * path.scaleFactor;
    const { sourceId } = path.rad;
    let source = sourceSums.get(sourceId);
    if (!source && settings.mode !== 'coherent') {
      source = { re: new Float64Array(F), im: new Float64Array(F) };
      sourceSums.set(sourceId, source);
    }

    for (let k = 0; k < F; k++) {
      const freq = frequenciesHz[k];
      const bSample = sampleDirectivityBalloon(
        path.rad.balloon,
        path.polarDeg,
        path.meridianDeg,
        freq,
      );
      const hDsp = evaluateCompiledDspAtFrequency(path.rad.dspChain, freq);
      const airGain =
        Math.pow(10, (-airAlpha[k] * path.distanceM) / 20) * lineFactor(path.rad, path, freq);

      // Compensate propagation phase by earliest arrival `refSec` (equivalent to measurement delay sync!)
      // Note: hDsp already includes `-2*pi*f*delaySeconds`, so compensate flight by `(path.flightSec - refSec)`!
      const relFlightPhase = -2 * Math.PI * freq * (path.flightSec - refSec);
      const pRe = Math.cos(relFlightPhase) * driveLin * airGain;
      const pIm = Math.sin(relFlightPhase) * driveLin * airGain;

      const dRe = bSample.linearComplex.re * hDsp.re - bSample.linearComplex.im * hDsp.im;
      const dIm = bSample.linearComplex.re * hDsp.im + bSample.linearComplex.im * hDsp.re;

      const re = dRe * pRe - dIm * pIm;
      const im = dRe * pIm + dIm * pRe;
      totalRe[k] += re;
      totalIm[k] += im;
      if (source) {
        source.re[k] += re;
        source.im[k] += im;
      }
    }
  }

  let sumZ = 0;
  let sumA = 0;
  let sumC = 0;
  let sumComplexA = 0;
  const invBinNorm = 1 / F;

  for (let k = 0; k < F; k++) {
    const re = totalRe[k];
    const im = totalIm[k];
    const complexMagSq = re * re + im * im;
    complexMagnitudeDbSpl[k] = energyToSplDb(complexMagSq);

    const share = computeCoherentShare(frequenciesHz[k], settings);
    let magSq = share * complexMagSq;
    if (share < 1) {
      for (const source of sourceSums.values()) {
        magSq += (1 - share) * (source.re[k] * source.re[k] + source.im[k] * source.im[k]);
      }
    }
    magnitudeDbSpl[k] = energyToSplDb(magSq);
    phaseDeg[k] = Math.atan2(im, re) * RAD_TO_DEG;

    const wA = Math.pow(10, computeAWeightingDb(frequenciesHz[k]) / 10);
    const wC = Math.pow(10, computeCWeightingDb(frequenciesHz[k]) / 10);
    sumZ += magSq * invBinNorm;
    sumA += magSq * wA * invBinNorm;
    sumC += magSq * wC * invBinNorm;
    sumComplexA += complexMagSq * wA * invBinNorm;
  }

  computeGroupDelayFromPhasorsMs(frequenciesHz, totalRe, totalIm, groupDelayMs);

  return {
    micId: mic.id,
    micName: mic.name,
    frequenciesHz,
    magnitudeDbSpl,
    complexMagnitudeDbSpl,
    phaseDeg,
    groupDelayMs,
    referenceDelayMs: refSec * 1000,
    broadbandSplZDb: energyToSplDb(sumZ),
    broadbandSplADb: energyToSplDb(sumA),
    broadbandSplCDb: energyToSplDb(sumC),
    complexBroadbandSplADb: energyToSplDb(sumComplexA),
    arrivals,
  };
}

function energyToSplDb(energy: number): number {
  return energy > 1e-18 ? 10 * Math.log10(energy) : -120;
}

/**
 * Exports a `VirtualMicResponse` as standard 3-column `.frd` text (`FreqHz\tMagDb\tPhaseDeg`)
 * so predicted responses can be imported directly into WebSoundMeter as Stored Traces. Always the
 * complex sum, whatever the summation between sources: it is compared with measurements.
 */
export function exportVirtualMicToFrd(micResponse: VirtualMicResponse): string {
  return serializeFrdText(
    micResponse.frequenciesHz,
    micResponse.complexMagnitudeDbSpl,
    micResponse.phaseDeg,
    `WebSpeakerSim Predicted Response — ${micResponse.micName} (ref arrival ${micResponse.referenceDelayMs.toFixed(2)} ms, ${micResponse.complexBroadbandSplADb.toFixed(1)} dBA)`,
  );
}
