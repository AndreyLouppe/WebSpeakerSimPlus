// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Reader and writer of `.wss-speaker.json` files (`src/library/importers/frd-importer.ts`). */

import { resolveWaveguideHeightM } from '../../physics/waveguide.js';
import type { Vec3 } from '../../physics/transform3d.js';
import type { WssSpeakerJson } from 'stagebus/contracts';
import { createId } from 'stagebus/utils';
import { isUsableBalloon, type DirectivityBalloon } from '../../physics/directivity-balloon.js';
import { readDataSources, resolveDataSources } from '../data-sources.js';
import { readRecipe, type SpeakerRecipe } from '../recipe/recipe.js';
import {
  MAX_SPEAKER_ELEMENTS,
  type SpeakerDefinition,
  type SpeakerElements,
} from '../speaker-schema.js';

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

/** The plan of a calculated loudspeaker, or nothing when it is damaged: the loudspeaker still holds. */
function readOwnRecipe(raw: unknown): SpeakerRecipe | undefined {
  if (raw === undefined) return undefined;
  try {
    return readRecipe(raw);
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

/**
 * Lossless JSON serialization for custom/imported `SpeakerDefinition` objects. The labels are written
 * out: who opens the file no longer sees how the loudspeaker first came in.
 */
export function serializeSpeakerToJson(speaker: SpeakerDefinition): string {
  const labelled = { ...speaker, dataSources: resolveDataSources(speaker) };
  return JSON.stringify(toWssSpeakerJson(labelled), null, 2);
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
  const dataSources = readDataSources(raw.dataSources);
  const recipe = readOwnRecipe(raw.recipe);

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
    ...(dataSources && { dataSources }),
    ...(recipe && { recipe }),
  };
}
