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
import type { SpeakerRecipe } from './recipe/recipe.js';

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

/** Largest number of sources in one cabinet: each costs as much time as a loudspeaker. */
export const MAX_SPEAKER_ELEMENTS = 8;

/** Place and aim of one sound source inside a cabinet, seen from the acoustic centre of the cabinet. */
export interface SpeakerElementPlace {
  readonly forwardM: number;
  readonly upM: number;
  /** Aim above (+) or below (-) that of the cabinet. */
  readonly tiltDeg: number;
}

/**
 * Equal sources above each other in one cabinet, such as the slices of a line array box. The solvers sum
 * them one by one: a single pattern for the box holds only far from it, and is too coarse in the highs.
 */
export interface SpeakerElements {
  readonly places: readonly SpeakerElementPlace[];
  readonly balloon: DirectivityBalloon;
  /** Level of one of them on its axis against `maxContinuousSpl1mDb` of the cabinet. */
  readonly levelDb: number;
}

/** Where a figure of a loudspeaker comes from. */
export type SpeakerDataSource = 'measured' | 'simulated' | 'datasheet' | 'estimated' | 'maker-file';

/** Parts of a loudspeaker that can come from different places. */
export type SpeakerDataPart = 'response' | 'coverage' | 'maxLevel';

/** Origin of each part; one that is left out is not known. */
export type SpeakerDataSources = Readonly<Partial<Record<SpeakerDataPart, SpeakerDataSource>>>;

/** Complete loudspeaker acoustic, physical, and directivity balloon model. */
export interface SpeakerDefinition {
  readonly id: string;
  readonly name: string;
  readonly manufacturer: string;
  readonly category: SpeakerCategory;
  readonly origin: SpeakerOriginKind;
  readonly description?: string;
  /** What its file left out and the import had to make up, in sentences. */
  readonly importNotes?: readonly string[];
  /** Read it with `resolveDataSources`: older loudspeakers have none. */
  readonly dataSources?: SpeakerDataSources;
  readonly dimensionsMeters: CabinetDimensionsMeters;
  readonly acousticCenterOffset: Vec3;
  /**
   * Where the sound starts, from the center of the cabinet, as its file says. For a loudspeaker that stands by
   * itself or in a line array: in a subwoofer array, distances and delays are those between the sounds.
   */
  readonly soundOffsetM?: Vec3;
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
  /** Delay that its processor adds by itself, in milliseconds: the phases of `balloon` are without it. */
  readonly ownDelayMs?: number;
  /** Sources that make up the sound of `balloon`. Absent: the cabinet is one source. */
  readonly elements?: SpeakerElements;
  readonly balloon: DirectivityBalloon;
  /** Plan that the loudspeaker was calculated from, to change it later. */
  readonly recipe?: SpeakerRecipe;
}
