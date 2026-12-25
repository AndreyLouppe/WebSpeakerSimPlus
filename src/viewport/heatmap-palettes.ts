// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Colour palettes of the SPL heatmap, shared by the WebGL2 and software renderers and the legend. */

import { evaluateColorStopsRgb, type ColorStopRgb } from 'stagebus/canvas';
import type { ColormapPaletteId } from '../model/colormap-config.js';

/** A palette of the menu, or the colours of the relative map. */
export type ColorTableId = ColormapPaletteId | 'relative';

const CALM = { r: 112, g: 140, b: 120 }; // Grey-green: within the tolerance

const PALETTE_STOPS: Readonly<Record<ColorTableId, readonly ColorStopRgb[]>> = {
  // Over twice the tolerance on each side of the average: blue and orange stay apart without colour
  // vision, and the two borders, at one and at three quarters, are steps
  relative: [
    { t: 0.0, r: 16, g: 42, b: 122 }, // Dark blue
    { t: 0.125, r: 52, g: 108, b: 208 },
    { t: 0.25, r: 156, g: 202, b: 246 }, // Light blue
    { t: 0.25, ...CALM },
    { t: 0.75, ...CALM },
    { t: 0.75, r: 253, g: 196, b: 120 }, // Light orange
    { t: 0.875, r: 232, g: 112, b: 32 },
    { t: 1.0, r: 150, g: 44, b: 8 }, // Dark red-orange
  ],
  // High-discrimination multi-hue spectrum (ideal for spotting 1-2 dB differences)
  turbo: [
    { t: 0.0, r: 24, g: 28, b: 84 }, // Deep indigo
    { t: 0.16, r: 30, g: 96, b: 214 }, // Cobalt blue
    { t: 0.34, r: 12, g: 188, b: 216 }, // Bright cyan
    { t: 0.52, r: 42, g: 208, b: 112 }, // Emerald green
    { t: 0.68, r: 218, g: 218, b: 36 }, // Chartreuse / yellow
    { t: 0.84, r: 250, g: 126, b: 24 }, // Vivid orange
    { t: 0.95, r: 226, g: 38, b: 42 }, // Crimson red
    { t: 1.0, r: 158, g: 14, b: 66 }, // Deep ruby peak
  ],
  // Perceptually uniform monotonic luminance (louder is strictly brighter)
  inferno: [
    { t: 0.0, r: 12, g: 8, b: 38 }, // Near-black violet
    { t: 0.2, r: 66, g: 14, b: 104 }, // Deep plum
    { t: 0.4, r: 138, g: 34, b: 106 }, // Magenta-crimson
    { t: 0.6, r: 204, g: 68, b: 58 }, // Fiery red-orange
    { t: 0.8, r: 246, g: 142, b: 24 }, // Amber-gold
    { t: 0.94, r: 252, g: 218, b: 86 }, // Bright yellow
    { t: 1.0, r: 252, g: 252, b: 186 }, // White-hot peak
  ],
  // Colorblind-safe scientific perceptual scale
  viridis: [
    { t: 0.0, r: 44, g: 12, b: 78 }, // Deep purple
    { t: 0.22, r: 59, g: 82, b: 139 }, // Slate blue
    { t: 0.45, r: 33, g: 145, b: 140 }, // Teal
    { t: 0.68, r: 68, g: 191, b: 112 }, // Leaf green
    { t: 0.86, r: 168, g: 219, b: 56 }, // Lime
    { t: 1.0, r: 253, g: 231, b: 37 }, // Sunlit yellow
  ],
};

/** Evaluates RGB [0..255] for normalized SPL t in [0, 1] on the chosen palette. */
export function evaluateSplLutRgb(
  t: number,
  palette: ColorTableId = 'turbo',
): [number, number, number] {
  return evaluateColorStopsRgb(getPaletteStops(palette), t);
}

/** Colour stops of `palette`, or those of `turbo` when it is unknown. */
export function getPaletteStops(palette: ColorTableId): readonly ColorStopRgb[] {
  return PALETTE_STOPS[palette] ?? PALETTE_STOPS.turbo;
}
