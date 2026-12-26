// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Loudspeaker data structures (`src/library/speaker-schema.ts`).
 */

import type {
  WssCabinetDimensionsMeters,
  WssNominalDispersionDeg,
  WssSpeakerCategory,
  WssSpeakerOriginKind,
  WssSpeakerPassbandHz,
} from 'stagebus/contracts';
import type { SourceDspConfig } from 'stagebus/dsp';
import type { DirectivityBalloon } from '../physics/directivity-balloon.js';
import type { Vec3 } from '../physics/transform3d.js';

/** Acoustic loudspeaker category for placement and defaults. */
export type SpeakerCategory = WssSpeakerCategory;

/** Provenance of a loudspeaker definition in the catalog. */
export type SpeakerOriginKind = WssSpeakerOriginKind;

/** Physical loudspeaker enclosure dimensions in meters. */
export type CabinetDimensionsMeters = WssCabinetDimensionsMeters;

/** Nominal -6 dB horizontal and vertical dispersion angles in degrees. */
export type NominalDispersionDeg = WssNominalDispersionDeg;

/** Usable -3 dB low and high passband frequency limits in hertz. */
export type SpeakerPassbandHz = WssSpeakerPassbandHz;

/** Factory or user DSP preset associated with a loudspeaker model. */
export interface SpeakerPresetEntry {
  readonly id: string;
  readonly label: string;
  readonly dsp: Partial<SourceDspConfig>;
}

/** Complete loudspeaker acoustic, physical, and directivity balloon model. */
export interface SpeakerDefinition {
  readonly id: string;
  readonly name: string;
  readonly manufacturer: string;
  readonly category: SpeakerCategory;
  readonly origin: SpeakerOriginKind;
  readonly description?: string;
  readonly dimensionsMeters: CabinetDimensionsMeters;
  readonly acousticCenterOffset: Vec3;
  readonly nominalDispersionDeg: NominalDispersionDeg;
  readonly passbandHz: SpeakerPassbandHz;
  /** Free-field (or half-space normalized to 1 m) sensitivity at 1 W / 2.83 V in dB SPL. */
  readonly sensitivity1W1mDbSpl: number;
  /** Maximum continuous broadband output level at 1 m in dB SPL (used as nominal reference drive ceiling). */
  readonly maxContinuousSpl1mDb: number;
  readonly presets?: readonly SpeakerPresetEntry[];
  /** Height of a flat, evenly driven vertical line, whose pattern the balloon leaves out. Read it with `resolveWaveguideHeightM`. */
  readonly waveguideHeightM?: number;
  /** Largest angle to the next box of a line array. Read it with `resolveMaxSplayDeg`. */
  readonly maxSplayDeg?: number;
  readonly balloon: DirectivityBalloon;
}
