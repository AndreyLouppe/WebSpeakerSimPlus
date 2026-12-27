// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * `.frd` / `.csv` frequency & polar response importer + `.wss-speaker.json` serializer
 * (`src/library/importers/frd-importer.ts`).
 */

import { resolveWaveguideHeightM } from '../../physics/waveguide.js';
import { FrdCurve, interpolateFrdCurveLogFreq, parseFrdCurveText } from 'stagebus/acoustics';
import type { Vec3 } from '../../physics/transform3d.js';
import type { WssSpeakerJson } from 'stagebus/contracts';
import { createId, slugify } from 'stagebus/utils';
import {
  isUsableBalloon,
  synthesizeParametricBalloon,
  type DirectivityBalloon,
} from '../../physics/directivity-balloon.js';
import {
  MAX_SPEAKER_ELEMENTS,
  type SpeakerCategory,
  type SpeakerDefinition,
  type SpeakerElements,
} from '../speaker-schema.js';

export { type FrdCurve, parseFrdCurveText };

/** Options controlling metadata and nominal dispersion when importing an `.frd` curve. */
export interface FrdImportOptions {
  readonly name: string;
  readonly manufacturer?: string;
  readonly category?: SpeakerCategory;
  readonly horizontalDispersionDeg?: number;
  readonly verticalDispersionDeg?: number;
  readonly maxContinuousSpl1mDb?: number;
}

/**
 * Builds a `SpeakerDefinition` combining a measured `.frd` on-axis Magnitude + Phase curve
 * with a calibrated 3D constant-directivity / piston off-axis balloon.
 */
export function buildSpeakerFromFrdText(
  frdText: string,
  options: FrdImportOptions,
): SpeakerDefinition {
  const curve = parseFrdCurveText(frdText);
  const category = options.category ?? 'point-source';
  const hDeg = category === 'subwoofer' ? 360 : (options.horizontalDispersionDeg ?? 90);
  const vDeg = category === 'subwoofer' ? 360 : (options.verticalDispersionDeg ?? 60);

  const baseBalloon = synthesizeParametricBalloon({
    category,
    horizontalDispersionDeg: hDeg,
    verticalDispersionDeg: vDeg,
    cabinetWidthM: category === 'subwoofer' ? 0.56 : 0.36,
    cabinetHeightM: category === 'subwoofer' ? 0.62 : 0.6,
    lowCutHz: curve.frequenciesHz[0],
    highCutHz: curve.frequenciesHz[curve.frequenciesHz.length - 1],
  });

  // Replace synthetic on-axis curve with actual measured .frd response (normalized to passband max = 0 dB)
  const F = baseBalloon.frequenciesHz.length;
  const onAxisMagDb = new Float32Array(F);
  const onAxisPhaseRad = new Float32Array(F);
  let maxDb = Number.NEGATIVE_INFINITY;

  for (let k = 0; k < F; k++) {
    const pt = interpolateFrdCurveLogFreq(curve, baseBalloon.frequenciesHz[k]);
    onAxisMagDb[k] = pt.magDb;
    onAxisPhaseRad[k] = pt.phaseRad;
    if (pt.magDb > maxDb) maxDb = pt.magDb;
  }
  for (let k = 0; k < F; k++) {
    onAxisMagDb[k] -= maxDb;
  }

  const balloon: DirectivityBalloon = {
    ...baseBalloon,
    onAxisMagDb,
    onAxisPhaseRad,
  };

  const slug = slugify(options.name, 'speaker');

  return {
    id: createId(`frd-${slug}`),
    name: options.name,
    manufacturer: options.manufacturer ?? 'Imported FRD',
    category,
    origin: 'frd',
    description: 'Imported measured .frd magnitude & phase response',
    dimensionsMeters:
      category === 'subwoofer'
        ? { width: 0.56, height: 0.62, depth: 0.66 }
        : { width: 0.36, height: 0.6, depth: 0.35 },
    acousticCenterOffset: { x: 0, y: 0, z: 0 },
    nominalDispersionDeg: { horizontal: hDeg, vertical: vDeg },
    passbandHz: {
      low3dB: curve.frequenciesHz[0],
      high3dB: curve.frequenciesHz[curve.frequenciesHz.length - 1],
    },
    sensitivity1W1mDbSpl: Number.isFinite(maxDb) && maxDb > 60 && maxDb < 120 ? maxDb : 98,
    maxContinuousSpl1mDb: options.maxContinuousSpl1mDb ?? (category === 'subwoofer' ? 134 : 130),
    balloon,
  };
}

/** The shortest numbers that give the same 32 bits back: a third of the digits of `Array.from`. */
const toShortNumbers = (values: Float32Array): number[] =>
  Array.from(values, (value) => {
    const short = Math.round(value * 1000) / 1000;
    if (Math.fround(short) === value) return short;
    return Number.isFinite(value) ? Number(value.toPrecision(9)) : value;
  });

function toPlainBalloon(balloon: DirectivityBalloon) {
  return {
    frequenciesHz: Array.from(balloon.frequenciesHz),
    symmetry: balloon.symmetry,
    polarAnglesDeg: Array.from(balloon.polarAnglesDeg),
    meridianAnglesDeg: Array.from(balloon.meridianAnglesDeg),
    onAxisMagDb: toShortNumbers(balloon.onAxisMagDb),
    onAxisPhaseRad: toShortNumbers(balloon.onAxisPhaseRad),
    attenuationDb: toShortNumbers(balloon.attenuationDb),
    offAxisPhaseRad: balloon.offAxisPhaseRad ? toShortNumbers(balloon.offAxisPhaseRad) : undefined,
  };
}

function fromPlainBalloon(b: Record<string, unknown>): DirectivityBalloon {
  return {
    frequenciesHz: Float32Array.from(b.frequenciesHz as number[]),
    symmetry: (b.symmetry as DirectivityBalloon['symmetry']) ?? 'quadrant',
    polarAnglesDeg: Float32Array.from(b.polarAnglesDeg as number[]),
    meridianAnglesDeg: Float32Array.from(b.meridianAnglesDeg as number[]),
    onAxisMagDb: Float32Array.from(b.onAxisMagDb as number[]),
    onAxisPhaseRad: Float32Array.from(b.onAxisPhaseRad as number[]),
    attenuationDb: Float32Array.from(b.attenuationDb as number[]),
    offAxisPhaseRad: Array.isArray(b.offAxisPhaseRad)
      ? Float32Array.from(b.offAxisPhaseRad as number[])
      : undefined,
  };
}

const isWithinSecond = (delayMs: unknown): delayMs is number =>
  typeof delayMs === 'number' && delayMs > 0 && delayMs <= 1000;

const isWithin = (value: unknown, limit: number): boolean =>
  typeof value === 'number' && Math.abs(value) <= limit;

const isPlaceInBox = (raw: unknown): raw is Vec3 => {
  const { x, y, z } = (raw ?? {}) as Partial<Vec3>;
  return isWithin(x, 3) && isWithin(y, 3) && isWithin(z, 3);
};

/** Sources of a cabinet out of a file, or nothing when any figure is damaged: the balloon still holds. */
function readElements(raw: unknown): SpeakerElements | undefined {
  try {
    const { places, balloon, levelDb } = raw as SpeakerElements;
    const isWhole =
      isWithin(levelDb, 40) &&
      places.length >= 2 &&
      places.length <= MAX_SPEAKER_ELEMENTS &&
      places.every(
        (place) =>
          isWithin(place.forwardM, 3) && isWithin(place.upM, 3) && isWithin(place.tiltDeg, 90),
      );
    const read = fromPlainBalloon(balloon as unknown as Record<string, unknown>);
    return isWhole && isUsableBalloon(read) ? { places, balloon: read, levelDb } : undefined;
  } catch {
    return undefined;
  }
}

/** Converts a `SpeakerDefinition` into its portable `WssSpeakerJson` (`wss-speaker-v1`) payload. */
export function toWssSpeakerJson(speaker: SpeakerDefinition): WssSpeakerJson {
  return {
    format: 'wss-speaker-v1',
    ...speaker,
    balloon: toPlainBalloon(speaker.balloon),
    ...(speaker.elements && {
      elements: { ...speaker.elements, balloon: toPlainBalloon(speaker.elements.balloon) },
    }),
  };
}

/** Lossless JSON serialization for custom/imported `SpeakerDefinition` objects. */
export function serializeSpeakerToJson(speaker: SpeakerDefinition): string {
  return JSON.stringify(toWssSpeakerJson(speaker), null, 2);
}

/** Parses a serialized `.wss-speaker.json` string back into a `SpeakerDefinition`. */
export function deserializeSpeakerFromJson(
  jsonText: string,
  preserveOrigin: boolean = false,
): SpeakerDefinition {
  const raw = JSON.parse(jsonText) as Record<string, unknown>;
  if (!raw || typeof raw !== 'object' || typeof raw.name !== 'string' || !raw.balloon) {
    throw new Error('Invalid .json speaker definition.');
  }
  const balloon = fromPlainBalloon(raw.balloon as Record<string, unknown>);
  const elements = readElements(raw.elements);

  const validOrigins = new Set(['builtin', 'spec-builder', 'gll', 'clf', 'frd', 'json']);
  const origin =
    preserveOrigin && typeof raw.origin === 'string' && validOrigins.has(raw.origin)
      ? (raw.origin as SpeakerDefinition['origin'])
      : 'json';

  return {
    id: typeof raw.id === 'string' ? raw.id : createId('json-spk'),
    name: raw.name,
    manufacturer: typeof raw.manufacturer === 'string' ? raw.manufacturer : 'Custom JSON',
    category: raw.category === 'subwoofer' ? 'subwoofer' : 'point-source',
    origin,
    description: typeof raw.description === 'string' ? raw.description : undefined,
    ...(Array.isArray(raw.importNotes) && {
      importNotes: raw.importNotes.filter((note) => typeof note === 'string'),
    }),
    dimensionsMeters: (raw.dimensionsMeters as SpeakerDefinition['dimensionsMeters']) ?? {
      width: 0.36,
      height: 0.6,
      depth: 0.35,
    },
    ...(isPlaceInBox(raw.soundOffsetM) && { soundOffsetM: raw.soundOffsetM }),
    acousticCenterOffset:
      (raw.acousticCenterOffset as SpeakerDefinition['acousticCenterOffset']) ?? {
        x: 0,
        y: 0,
        z: 0,
      },
    nominalDispersionDeg:
      (raw.nominalDispersionDeg as SpeakerDefinition['nominalDispersionDeg']) ?? {
        horizontal: 90,
        vertical: 60,
      },
    passbandHz: (raw.passbandHz as SpeakerDefinition['passbandHz']) ?? {
      low3dB: 50,
      high3dB: 20000,
    },
    sensitivity1W1mDbSpl:
      typeof raw.sensitivity1W1mDbSpl === 'number' ? raw.sensitivity1W1mDbSpl : 98,
    maxContinuousSpl1mDb:
      typeof raw.maxContinuousSpl1mDb === 'number' ? raw.maxContinuousSpl1mDb : 130,
    ...(resolveWaveguideHeightM(raw as Pick<SpeakerDefinition, 'waveguideHeightM'>) > 0 && {
      waveguideHeightM: raw.waveguideHeightM as number,
    }),
    ...(typeof raw.maxSplayDeg === 'number' && { maxSplayDeg: raw.maxSplayDeg }),
    ...(isWithinSecond(raw.ownDelayMs) && { ownDelayMs: raw.ownDelayMs }),
    ...(elements && { elements }),
    balloon,
  };
}
