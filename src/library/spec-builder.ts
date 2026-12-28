// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Datasheet Spec Builder (`src/library/spec-builder.ts`) — synthesizes a complete
 * `SpeakerDefinition` with 3D `DirectivityBalloon` from published loudspeaker specifications.
 */

import { slugify } from 'stagebus/utils';
import { synthesizeParametricBalloon } from '../physics/directivity-balloon.js';
import { resolveWaveguideHeightM } from '../physics/waveguide.js';
import type {
  CabinetDimensionsMeters,
  SpeakerCategory,
  SpeakerDataSources,
  SpeakerDefinition,
  SpeakerOriginKind,
  SpeakerPresetEntry,
} from './speaker-schema.js';

/** Published datasheet parameters used to synthesize a parametric loudspeaker model. */
export interface DatasheetSpecInput {
  readonly id?: string;
  readonly name: string;
  readonly manufacturer?: string;
  readonly category: SpeakerCategory;
  readonly origin?: SpeakerOriginKind;
  readonly description?: string;
  readonly horizontalDispersionDeg?: number;
  readonly verticalDispersionDeg?: number;
  readonly asymmetricVerticalDeg?: { readonly upDeg: number; readonly downDeg: number };
  readonly low3dBHz: number;
  readonly high3dBHz: number;
  readonly maxContinuousSpl1mDb: number;
  readonly sensitivity1W1mDbSpl?: number;
  readonly lfPattern?: 'omni' | 'cardioid';
  readonly dimensionsMeters?: CabinetDimensionsMeters;
  readonly hornControlHz?: number;
  readonly presets?: readonly SpeakerPresetEntry[];
  /** Of a line array box: its vertical pattern then comes from the waveguide, not from the dispersion. */
  readonly waveguideHeightM?: number;
  readonly maxSplayDeg?: number;
  /** Without them, the angles and the level count as those of a data sheet. */
  readonly dataSources?: SpeakerDataSources;
  readonly importNotes?: readonly string[];
}

function slugifyId(name: string): string {
  return `spk-${slugify(name, 'custom')}`;
}

/** Synthesizes a `SpeakerDefinition` and 3D directivity balloon from datasheet specs. */
export function buildSpeakerFromSpec(spec: DatasheetSpecInput): SpeakerDefinition {
  const isSub = spec.category === 'subwoofer';
  const waveguideHeightM = resolveWaveguideHeightM(spec) || undefined;
  const defaultDims: CabinetDimensionsMeters = isSub
    ? { width: 0.58, height: 0.62, depth: 0.68 }
    : { width: 0.36, height: 0.6, depth: 0.35 };
  const dims =
    spec.dimensionsMeters ??
    (waveguideHeightM === undefined
      ? defaultDims
      : { width: 0.7, height: waveguideHeightM, depth: 0.42 });

  const hDeg = isSub ? 360 : Math.max(15, Math.min(180, spec.horizontalDispersionDeg ?? 90));
  const vDeg = isSub ? 360 : Math.max(10, Math.min(180, spec.verticalDispersionDeg ?? 60));

  const low3dB = Math.max(18, Math.min(500, spec.low3dBHz));
  const high3dB = Math.max(low3dB + 30, Math.min(24000, spec.high3dBHz));

  const balloon = synthesizeParametricBalloon({
    category: spec.category,
    horizontalDispersionDeg: hDeg,
    verticalDispersionDeg: vDeg,
    asymmetricVerticalDeg: spec.asymmetricVerticalDeg,
    cabinetWidthM: dims.width,
    cabinetHeightM: dims.height,
    lowCutHz: low3dB,
    highCutHz: high3dB,
    lfPattern: spec.lfPattern ?? 'omni',
    hornControlHz: spec.hornControlHz,
    hasWaveguide: waveguideHeightM !== undefined,
  });

  return {
    id: spec.id ?? slugifyId(spec.name),
    name: spec.name.trim() || 'Custom Loudspeaker',
    manufacturer: spec.manufacturer?.trim() || 'Generic',
    category: spec.category,
    origin: spec.origin ?? 'spec-builder',
    description: spec.description,
    dimensionsMeters: dims,
    acousticCenterOffset: { x: 0, y: 0, z: 0 },
    nominalDispersionDeg: {
      horizontal: hDeg,
      vertical: vDeg,
      asymmetricVertical: spec.asymmetricVerticalDeg,
    },
    passbandHz: { low3dB, high3dB },
    sensitivity1W1mDbSpl: spec.sensitivity1W1mDbSpl ?? (isSub ? 97 : 98),
    maxContinuousSpl1mDb: spec.maxContinuousSpl1mDb,
    presets: spec.presets,
    ...(waveguideHeightM !== undefined && { waveguideHeightM }),
    ...(spec.maxSplayDeg !== undefined && { maxSplayDeg: spec.maxSplayDeg }),
    ...(spec.dataSources && { dataSources: spec.dataSources }),
    ...(spec.importNotes?.length && { importNotes: spec.importNotes }),
    balloon,
  };
}
