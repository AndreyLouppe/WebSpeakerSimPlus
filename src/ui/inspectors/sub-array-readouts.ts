// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Texts of the subwoofer array inspector: number of boxes, clearance, usable frequency,
 * and how to read the enclosure schedule.
 */

import type { CrossoverFilterConfig, SourceDspConfig } from 'stagebus/dsp';
import type { CabinetDimensionsMeters } from '../../library/speaker-schema.js';
import type { SubArrayInstance, SubArrayMode } from '../../model/project-types.js';
import {
  computeSubArrayFrequencyLimit,
  isOverlap,
  resolveSubArrayLayout,
  type SubArrayFit,
} from '../../physics/sub-array-designer.js';

/** Array modes and their names on the screen. */
export const SUB_ARRAY_MODES: readonly { readonly value: SubArrayMode; readonly label: string }[] =
  [
    { value: 'broadside', label: 'Broadside Line' },
    { value: 'cardioid-csa', label: 'Cardioid Stack (CSA)' },
    { value: 'end-fire', label: 'End-Fire Gradient' },
    { value: 'delay-arc', label: 'Electronic Delay Arc' },
  ];

/** One line of the inspector, with its state. */
export interface SubArrayReadout {
  readonly text: string;
  readonly warning: boolean;
}

const WAVELENGTH_SHARE_SYMBOLS = new Map([
  [2 / 3, '⅔'],
  [1 / 2, '½'],
  [1 / 3, '⅓'],
]);

/**
 * Writes a number with fixed decimals. Halves go away from zero, so that equal steps stay equal
 * and front and rear boxes stay symmetrical. Never writes `-0.00`.
 */
export function formatFixed(value: number, decimals: number): string {
  // 0.425 is stored as a little less, and would become 0.42
  const text = (value + Math.sign(value) * 1e-9).toFixed(decimals);
  return Number(text) === 0 ? (0).toFixed(decimals) : text;
}

function formatCount(count: number, one: string, many: string = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** Counts the boxes of an array, for example `4 columns × 3 high = 12 boxes`. */
export function describeSubArrayCount(subArray: SubArrayInstance): string {
  const layout = resolveSubArrayLayout(subArray);
  const total = formatCount(layout.totalBoxes, 'box', 'boxes');
  if (layout.stacksOfThree) return `${formatCount(layout.places, 'stack')} of three = ${total}`;

  const columns =
    subArray.mode === 'cardioid-csa' && layout.boxesPerLayer > 1
      ? describePairs(layout.boxesPerLayer)
      : formatCount(layout.places, 'column');
  return `${columns} × ${layout.boxesPerColumn} high = ${total}`;
}

function describePairs(boxesPerLayer: number): string {
  const pairs = formatCount(Math.floor(boxesPerLayer / 2), 'front/rear pair');
  return boxesPerLayer % 2 === 0 ? pairs : `(${pairs} + 1 column)`;
}

/** Says how much room the boxes have. What is wrong comes first. */
export function describeSubArrayFit(fit: SubArrayFit): SubArrayReadout {
  const gaps = [
    { gapM: fit.spacingGapM, free: 'gap', overlap: 'boxes overlap' },
    { gapM: fit.depthGapM, free: 'front/rear', overlap: 'front and rear boxes overlap' },
    { gapM: fit.layerGapM, free: null, overlap: 'stacked boxes overlap' },
  ];
  const overlaps: string[] = [];
  const freeGaps: string[] = [];
  for (const { gapM, free, overlap } of gaps) {
    if (isOverlap(gapM)) {
      // A few millimeters are an overlap too, and must not read as 0.00 m
      overlaps.push(`${overlap} by ${Math.max(0.01, -gapM).toFixed(2)} m`);
    } else if (gapM !== null && free) {
      freeGaps.push(`${free} ${formatFixed(gapM, 2)} m`);
    }
  }

  const undersideM = Number(formatFixed(fit.undersideM, 2));
  const belowGround = undersideM < 0;
  const height = Math.abs(undersideM).toFixed(2);
  const underside = `underside ${height} m ${belowGround ? 'below' : 'above'} ground`;

  const text = [...overlaps, ...freeGaps, underside].join(' · ');
  return {
    text: text[0].toUpperCase() + text.slice(1),
    warning: overlaps.length > 0 || belowGround,
  };
}

/** Says up to which frequency the pattern holds. Null for a single box or column: it has no limit. */
export function describeSubArrayLimit(
  subArray: SubArrayInstance,
  speedOfSoundMpS: number,
  lowPass: CrossoverFilterConfig,
): (SubArrayReadout & { readonly tooltip: string }) | null {
  const limit = computeSubArrayFrequencyLimit(subArray, speedOfSoundMpS);
  if (limit.limitHz === null || limit.wavelengthShare === null) return null;

  const distance = limit.setBy === 'depth' ? 'front/rear distance' : 'spacing';
  const share = WAVELENGTH_SHARE_SYMBOLS.get(limit.wavelengthShare);
  const held = `Pattern held up to ${limit.limitHz.toFixed(0)} Hz (${distance}, ${share} of a wavelength)`;
  const tooltip = describeSubArrayLimitTooltip(subArray, speedOfSoundMpS);

  // A distance right at the limit is good, whatever its last binary digit
  const warning = lowPass.topology !== 'off' && lowPass.frequencyHz - limit.limitHz > 1e-6;
  if (!warning) return { text: held, warning, tooltip };

  // Rounded down, so that typing this distance is enough
  const maxDistanceM = (limit.wavelengthShare * speedOfSoundMpS) / lowPass.frequencyHz;
  const atMost = (Math.floor(maxDistanceM * 100 + 1e-6) / 100).toFixed(2);
  const lowPassHz = Number(lowPass.frequencyHz.toFixed(1));
  return {
    text: `${held}, below the ${lowPassHz} Hz low-pass: ${atMost} m at most`,
    warning,
    tooltip,
  };
}

function describeSubArrayLimitTooltip(subArray: SubArrayInstance, speedOfSoundMpS: number): string {
  const { places, spacingM } = resolveSubArrayLayout(subArray);
  const meaning = 'Above this frequency, the array also sends sound to the sides or to the rear.';
  if (places === 1) return meaning;
  const halfWaveHz = speedOfSoundMpS / (2 * spacingM);
  return `${meaning} EASE Focus 3 shows half a wavelength of the spacing: ${halfWaveHz.toFixed(0)} Hz.`;
}

/** Says from where the enclosure schedule counts, and what the DSP group adds to every box. */
export function describeSubArrayReference(
  subArray: SubArrayInstance,
  groupDsp: SourceDspConfig,
): string {
  const { origin, azimuthDeg } = subArray;
  const x = formatFixed(origin.x, 2);
  const y = formatFixed(origin.y, 2);
  const azimuth = Number(formatFixed(azimuthDeg, 1));
  const delay = `${formatFixed(groupDsp.delayMs, 2)} ms`;
  const gain = `${formatFixed(groupDsp.gainDb, 1)} dB`;
  const polarity = `polarity ${formatPolarity(groupDsp.invertPolarity)}`;
  return (
    `Reference point: origin X ${x} m, Y ${y} m, azimuth ${azimuth}°. ` +
    `The DSP group adds ${delay}, ${gain}, ${polarity} to every box.`
  );
}

/** Says how the front and rear boxes of a cardioid array have to stand on site. */
export function describeSubArrayGrilles(box: CabinetDimensionsMeters): string {
  return (
    'Fwd is the place of the sound source. On site, set this distance between the grilles. ' +
    `Back to back, grilles are at least ${formatFixed(2 * box.depth, 2)} m apart; ` +
    `stacked, ${formatFixed(box.depth, 2)} m.`
  );
}

/** `Ø` for inverted, `+` for normal. */
export function formatPolarity(inverted: boolean): string {
  return inverted ? 'Ø' : '+';
}
