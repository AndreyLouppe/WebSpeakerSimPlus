// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Core project scene types: audience surfaces, point sources, subwoofer arrays,
 * DSP groups, virtual measurement microphones, and simulation settings (`src/model/project-types.ts`).
 */

import type { AtmosphericConditions, FrequencyWeighting } from 'stagebus/acoustics';
import type { SourceDspConfig } from 'stagebus/dsp';
import type { EulerOrientationDeg, PlanarReflector, Vec3 } from '../physics/transform3d.js';
import type { StoredGlobalFilter } from './filter-chain.js';
import type { GroupSolo } from './group-solo.js';
import type { LayoutPictures } from './layout-pictures.js';
import type { ObjectSet } from './object-sets.js';
import { prepareEarHeight } from './zone-geometry.js';

/** Acoustic role of a planar surface used for coverage and stage rejection statistics. */
export type SurfaceRole = 'audience' | 'stage';

/** A point of the floor of a zone, `d` behind its front in meters. */
export interface ZoneBreak {
  readonly d: number;
  readonly z: number;
}

/**
 * Zone of the floor (supports flat floors, raked seating, elevated balconies, and stage rejection
 * zones). Without the optional fields, a trapezoid along +X with one slope. Read them with
 * `resolveZoneShape` (`zone-geometry.ts`).
 */
export interface AudienceSurface {
  readonly id: string;
  readonly name: string;
  readonly role: SurfaceRole;
  readonly enabled: boolean;
  /** Start X coordinate in meters. */
  readonly xStart: number;
  /** End X coordinate in meters (must be > xStart). */
  readonly xEnd: number;
  /** Lateral center Y coordinate in meters (0 = venue centerline). */
  readonly yCenter: number;
  /** Total lateral width along Y at xStart in meters. */
  readonly widthStart: number;
  /** Total lateral width along Y at xEnd in meters. */
  readonly widthEnd: number;
  /** Floor/deck elevation Z at xStart in meters. */
  readonly zStart: number;
  /** Floor/deck elevation Z at xEnd in meters. */
  readonly zEnd: number;
  /** Listener ear height above the surface deck in meters (e.g. 1.65 standing, 1.20 seated). */
  readonly earHeightM: number;
  /** Direction of the depth, seen from above: 0 along +X, positive towards +Y. Turns around (`xStart`, `yCenter`). */
  readonly orientationDeg?: number;
  /** Absent: a trapezoid. */
  readonly shape?: 'right-trapezoid' | 'sector' | 'ring';
  /** Of a right-angled trapezoid, seen from the front along the depth. Absent: left. */
  readonly straightSide?: 'left' | 'right';
  /** Of a sector or a ring, over 0 to 360. Absent: 90. */
  readonly sweepDeg?: number;
  /** Of a ring, over 0. Absent: 5 m. */
  readonly innerRadiusM?: number;
  /** Points of the floor between front and back; two with the same `d` make a step. */
  readonly breaks?: readonly ZoneBreak[];
}

/** Named DSP processing channel shared by one or more point sources or subwoofer arrays. */
export interface DspGroup {
  readonly id: string;
  readonly name: string;
  readonly color: string;
  readonly dsp: SourceDspConfig;
  /** High-pass, low-pass and equaliser off; gain, delay, polarity and mute stay. Absent: they are on. */
  readonly bypassed?: true;
}

/** Placed full-range point-source loudspeaker instance in the 3D venue scene. */
export interface PointSourceInstance {
  readonly id: string;
  readonly name: string;
  readonly speakerId: string;
  readonly dspGroupId: string;
  readonly position: Vec3;
  readonly orientation: EulerOrientationDeg;
  /** When true, automatically spawns a symmetric counterpart across Y = 0 (at -y, -azimuthDeg, -rollDeg). */
  readonly mirrorLeftRight: boolean;
  readonly trimGainDb: number;
  readonly trimDelayMs: number;
  readonly invertPolarity: boolean;
  readonly muted: boolean;
}

/** Supported subwoofer array geometry and electronic steering topologies. */
export type SubArrayMode = 'broadside' | 'cardioid-csa' | 'end-fire' | 'delay-arc';

/** Where a row stands relative to the array origin, seen from behind it, facing the audience. */
export type SubArrayRowPlacement = 'centered' | 'left' | 'right';

/** Parameterized subwoofer array instance expanded into individual cabinets during simulation. */
export interface SubArrayInstance {
  readonly id: string;
  readonly name: string;
  readonly speakerId: string;
  readonly dspGroupId: string;
  readonly mode: SubArrayMode;
  /** Number of subwoofer enclosures in one layer (1..24). */
  readonly boxCount: number;
  /** Layers of boxes, 1 to 6. Absent: one layer, laid out exactly as before the fork. */
  readonly boxesPerColumn?: number;
  /** Absent or unknown: 'centered'. Ignored in end-fire mode. */
  readonly rowPlacement?: SubArrayRowPlacement;
  /** Array reference point in world meters: center of the row, or first place when one-sided or end-fire. */
  readonly origin: Vec3;
  /** Array throw azimuth in degrees (0 = +X). */
  readonly azimuthDeg: number;
  /** Lateral center-to-center spacing (broadside/arc/cardioid stacks) or longitudinal spacing (end-fire) in meters. */
  readonly spacingM: number;
  /** Center of the first place to center of the last one, in meters. Replaces `spacingM`. */
  readonly arrayWidthM?: number;
  /** Front-to-rear acoustic center offset in meters for cardioid-csa mode (e.g. 0.75 m). */
  readonly cardioidDepthOffsetM: number;
  /** Target cancellation/alignment frequency in Hz for end-fire / cardioid presets (e.g. 63 Hz). */
  readonly tuningFrequencyHz: number;
  /** Desired horizontal coverage splay angle in degrees for delay-arc mode (e.g. 90 deg). */
  readonly arcAngleDeg: number;
  readonly muted: boolean;
}

/** How a line array hangs or stands, and which edge its position means. */
export type LineArraySetup = 'flown' | 'stacked';

/** One box of a line array. */
export interface LineArrayBox {
  readonly speakerId: string;
  /** Angle to the box above, 0 to 15 degrees: it always opens the array. Ignored for the top box. */
  readonly splayDeg: number;
  readonly gainDb?: number;
}

/** A flown or ground-stacked line array: one source, whose boxes share their front edges. */
export interface LineArrayInstance {
  readonly id: string;
  readonly name: string;
  readonly dspGroupId: string;
  readonly setup: LineArraySetup;
  /** Flown: front top edge of the top box. Stacked: front bottom edge of the lowest box. */
  readonly position: Vec3;
  readonly azimuthDeg: number;
  /** Of the top box (flown) or of the lowest box (stacked); positive is up. */
  readonly tiltDeg: number;
  /** When true, adds a symmetric counterpart across Y = 0. */
  readonly mirrorLeftRight: boolean;
  readonly trimGainDb: number;
  readonly trimDelayMs: number;
  readonly invertPolarity: boolean;
  readonly muted: boolean;
  /** From top to bottom, 1 to 24. */
  readonly boxes: readonly LineArrayBox[];
}

/** Virtual measurement microphone position used for transfer function and arrival analysis. */
export interface VirtualMicInstance {
  readonly id: string;
  readonly name: string;
  readonly color: string;
  readonly position: Vec3;
  readonly enabled: boolean;
}

/** Frequency or weighted broadband stimulus selection used to evaluate SPL maps. */
export type AnalysisBandSelection =
  | {
      readonly kind: 'single';
      readonly frequencyHz: number;
      /** Width in octaves of the band of pink noise centred on `frequencyHz`, up to 3; a pure tone when absent. */
      readonly bandwidthOctaves?: number;
    }
  | {
      readonly kind: 'band-average';
      readonly label: string;
      readonly minHz: number;
      readonly maxHz: number;
      readonly weighting: FrequencyWeighting;
      /** Spectral stimulus shape: 'pink' = flat energy per 1/3-octave band, 'music' = -3 dB/oct above 2 kHz + +3 dB sub contour. */
      readonly spectrumShape: 'pink' | 'music';
    };

/**
 * How separate sources add up: with their phase, as power, or with their phase in the low end only.
 * A mirrored twin is a source of its own; the boxes of one sub array are a single source.
 */
export type SummationMode = 'coherent' | 'hybrid' | 'power';

/** Summation between sources; read it through `resolveSummationSettings`. */
export interface SummationSettings {
  readonly mode: SummationMode;
  /** Centre of the one-octave change from complex to power summation, in hertz. */
  readonly transitionHz: number;
}

/** Horizontal X/Y extent of the Plan view grid in world meters. */
export interface ViewportBounds2D {
  readonly xMin: number;
  readonly xMax: number;
  readonly yMin: number;
  readonly yMax: number;
}

/** What the section can go through. */
export interface SectionAttachment {
  readonly kind: 'source' | 'array' | 'line-array' | 'mic' | 'zone';
  readonly id: string;
}

/** Vertical X/Z extent and lateral Y slice coordinate of the Side Section view in meters. */
export interface SectionBounds2D {
  readonly xMin: number;
  readonly xMax: number;
  readonly zMin: number;
  readonly zMax: number;
  /** Lateral Y coordinate sliced by the Side Section view in meters. */
  readonly sliceYM: number;
  // Read the optional ones with `resolveSectionPlane` only
  /** Direction of the section seen from above: 0° along +X, positive towards +Y. */
  readonly angleDeg?: number;
  /** X of the point (`throughXM`, `sliceYM`) that the section goes through. */
  readonly throughXM?: number;
  /** The object that the section follows, instead of the point and the angle. */
  readonly attachedTo?: SectionAttachment;
}

/** Complete serializable acoustic venue, speaker placement, DSP, and viewport state. */
export interface ProjectScene {
  readonly id: string;
  readonly name: string;
  /** Global drive headroom offset below each enclosure's maxContinuousSpl1mDb (e.g. -6 dB nominal operating level). */
  readonly driveOffsetDb: number;
  readonly atmosphere: AtmosphericConditions;
  readonly reflectors: readonly PlanarReflector[];
  readonly bandSelection: AnalysisBandSelection;
  /** Summation between sources; with their phase when absent. */
  readonly summation?: SummationSettings;
  /** Tones per 1/3 octave of a broadband map, 8 when absent. Read it with `resolveBroadbandPrecision`. */
  readonly broadbandPrecision?: 1 | 4 | 16 | 32;
  readonly planBounds: ViewportBounds2D;
  readonly sectionBounds: SectionBounds2D;
  readonly defaultListenerHeightM: number;
  readonly surfaces: readonly AudienceSurface[];
  readonly dspGroups: readonly DspGroup[];
  readonly pointSources: readonly PointSourceInstance[];
  readonly subArrays: readonly SubArrayInstance[];
  readonly virtualMics: readonly VirtualMicInstance[];
  /** Absent without any. Read them with `readLineArrays`. */
  readonly lineArrays?: readonly LineArrayInstance[];
  /** Pictures behind the views, without their bytes. Read them with `resolveLayoutPicture`. */
  readonly layoutPictures?: LayoutPictures;
  /** Sets of point sources, sub arrays and line arrays. Read them with `readObjectSets`. */
  readonly sourceSets?: readonly ObjectSet[];
  /** Sets of audience zones. Read them with `readObjectSets`. */
  readonly areaSets?: readonly ObjectSet[];
  /** On top of the filter of every group. Read it with `readGlobalFilter`. */
  readonly globalFilter?: StoredGlobalFilter;
  /** Groups heard alone. No calculation reads it, only the mute switches. Read it with `readSolo`. */
  readonly solo?: GroupSolo;
}

/**
 * Evaluates listener ear Z elevation at world `(x, y)` if `(x, y)` lies inside `surface`'s
 * horizontal projection, or returns `null` if outside. For many places, use `prepareEarHeight()`.
 */
export function evaluateSurfaceListenerZ(
  surface: AudienceSurface,
  x: number,
  y: number,
): number | null {
  return prepareEarHeight(surface)(x, y);
}
