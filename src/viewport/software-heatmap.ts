// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * SPL heatmap computed without a GPU, with the same colours as the WebGL2 shader of
 * `gl-heatmap-renderer.ts`: used when WebGL2 is missing, and by the MCP server, which has no browser.
 * Keep the two in step: `tests/e2e/mcp-parity.spec.ts` compares them pixel by pixel.
 */

import { buildRgbaLutBytes } from 'stagebus/canvas';
import { resolveMapColors, type ColormapConfig, type SplRange } from '../model/colormap-config.js';
import { CELL_MASK_AUDIENCE, CELL_MASK_BACKGROUND } from '../physics/coverage-stats.js';
import { sectionToWorld, worldToSection, type SectionPlane } from '../model/section-plane.js';
import type { SimulationSnapshot } from '../physics/sim-controller.js';
import type { ViewportMode } from './cad-grid-ruler.js';
import { getPaletteStops } from './heatmap-palettes.js';
import { screenToWorld, type ViewportCamera2D } from './viewport-coords.js';

const LUT_SIZE = 256;
const BACKGROUND_RGB = [0.024, 0.035, 0.067] as const;
const DARK_INK_RGB = [0.03, 0.05, 0.09] as const;
const LIGHT_INK_RGB = [0.86, 0.91, 0.97] as const;

/** Regular 2D scalar SPL grid and optional surface mask uploaded to the heatmap renderer. */
export interface HeatmapGridInput {
  readonly cols: number;
  readonly rows: number;
  readonly uMin: number;
  readonly uMax: number;
  readonly vMin: number;
  readonly vMax: number;
  readonly splDb: Float32Array;
  readonly surfaceMask?: Uint8Array;
}

/**
 * Levels that the plan or the section shows, `null` until they are computed. `plane` is where the
 * section is now: levels that come after a move are placed where they were computed.
 */
export function selectHeatmapGrid(
  snapshot: SimulationSnapshot | null,
  mode: ViewportMode,
  plane?: SectionPlane,
): HeatmapGridInput | null {
  if (mode === 'plan' && snapshot?.planGrid) {
    const { cols, rows, bounds, splDb, surfaceMask } = snapshot.planGrid;
    const { xMin, xMax, yMin, yMax } = bounds;
    return { cols, rows, uMin: xMin, uMax: xMax, vMin: yMin, vMax: yMax, splDb, surfaceMask };
  }
  if (mode === 'section' && snapshot?.sectionGrid) {
    const { cols, rows, bounds, splDb } = snapshot.sectionGrid;
    const { xMin, xMax, zMin, zMax } = bounds;
    const computed = snapshot.sectionGrid.plane;
    const [from, to] = [xMin, xMax].map((d) =>
      plane ? worldToSection(plane, sectionToWorld(computed, d, 0)).d : d,
    );
    // Turned by more than a right angle, the old levels would come out mirrored
    const isMoved =
      plane &&
      to > from &&
      (['xM', 'yM', 'angleDeg'] as const).some((key) => plane[key] !== computed[key]);
    const [uMin, uMax] = isMoved ? [from, to] : [xMin, xMax];
    return { cols, rows, uMin, uMax, vMin: zMin, vMax: zMax, splDb };
  }
  return null;
}

/** RGBA pixels, row by row from the top left. Opaque, except those of a map drawn over a picture. */
export interface HeatmapPixels {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray<ArrayBuffer>;
}

/** Grid indices and weight of a bilinear lookup along one axis, for one column or row of pixels. */
interface AxisLookup {
  readonly inside: Uint8Array;
  readonly lower: Uint32Array;
  readonly upper: Uint32Array;
  readonly weight: Float64Array;
  readonly nearest: Uint32Array;
}

/**
 * Draws `grid` as seen by `camera` in a view of `cssWidth` × `cssHeight`, at `pixelRatio` device pixels
 * per CSS pixel. With `mapOpacity`, 0 to 1, the pixels carry their opacity instead of the background, to
 * be laid over a layout picture; at 1 over the bare background, they give the same colours as without.
 */
export function renderHeatmapPixels(
  grid: HeatmapGridInput | null,
  camera: ViewportCamera2D,
  colormap: ColormapConfig,
  effectiveRange: SplRange,
  cssWidth: number,
  cssHeight: number,
  pixelRatio: number = 1,
  mapOpacity?: number,
): HeatmapPixels {
  const width = Math.max(1, Math.round(cssWidth * pixelRatio));
  const height = Math.max(1, Math.round(cssHeight * pixelRatio));
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = BACKGROUND_RGB[0] * 255;
    data[i + 1] = BACKGROUND_RGB[1] * 255;
    data[i + 2] = BACKGROUND_RGB[2] * 255;
    data[i + 3] = mapOpacity === undefined ? 255 : 0;
  }
  if (!grid || grid.cols < 2 || grid.rows < 2) return { width, height, data };

  const columns = buildAxisLookup(width, grid.cols, grid.uMin, grid.uMax, (i) => {
    return screenToWorld(camera, cssWidth, cssHeight, ((i + 0.5) * cssWidth) / width, 0).u;
  });
  const rows = buildAxisLookup(height, grid.rows, grid.vMin, grid.vMax, (j) => {
    return screenToWorld(camera, cssWidth, cssHeight, 0, ((j + 0.5) * cssHeight) / height).v;
  });
  const levels = sampleLevels(grid, columns, rows, width, height);

  const minDb = effectiveRange.minSplDb;
  const spanDb = Math.max(0.5, effectiveRange.maxSplDb - minDb);
  const { palette, stepped, isolineStepDb: isoStep } = resolveMapColors(colormap, effectiveRange);
  const bandStep = isoStep > 0.5 ? isoStep : 1.5;
  const lut = buildRgbaLutBytes(getPaletteStops(palette), LUT_SIZE);

  for (let y = 0; y < height; y++) {
    const maskRow = rows.nearest[y] * grid.cols;
    for (let x = 0; x < width; x++) {
      const at = y * width + x;
      const spl = levels[at];
      if (!(spl > -110)) continue;

      const opacity = grid.surfaceMask
        ? zoneOpacity(grid.surfaceMask[maskRow + columns.nearest[x]], colormap.showOutsideSurfaces)
        : 0.9;
      const colorSpl = stepped ? Math.floor(spl / bandStep) * bandStep + 0.5 * bandStep : spl;
      const t = Math.max(0, Math.min(1, (colorSpl - minDb) / spanDb));

      // Same lookup as a linearly filtered, edge-clamped 256-texel texture.
      const texel = t * LUT_SIZE - 0.5;
      const lower = Math.max(0, Math.floor(texel));
      const upper = Math.min(LUT_SIZE - 1, Math.floor(texel) + 1);
      const f = texel - Math.floor(texel);
      const lutChannel = (channel: number): number =>
        (lut[lower * 4 + channel] * (1 - f) + lut[upper * 4 + channel] * f) / 255;
      let r = BACKGROUND_RGB[0] + (lutChannel(0) - BACKGROUND_RGB[0]) * opacity;
      let g = BACKGROUND_RGB[1] + (lutChannel(1) - BACKGROUND_RGB[1]) * opacity;
      let b = BACKGROUND_RGB[2] + (lutChannel(2) - BACKGROUND_RGB[2]) * opacity;
      let ink: readonly number[] = DARK_INK_RGB;
      let inkOpacity = 0;

      if (isoStep > 0.5) {
        const line = contourCoverage(levels, x, y, width, height, isoStep);
        if (line > 0) {
          const isBright = r * 0.299 + g * 0.587 + b * 0.114 > 0.34;
          ink = isBright ? DARK_INK_RGB : LIGHT_INK_RGB;
          inkOpacity = line * (isBright ? 0.78 : 0.62) * Math.min(1, opacity * 1.2);
          r += (ink[0] - r) * inkOpacity;
          g += (ink[1] - g) * inkOpacity;
          b += (ink[2] - b) * inkOpacity;
        }
      }

      if (mapOpacity !== undefined) {
        // The colour of the map alone, with the ink over it, each as strong as `mapOpacity` leaves it
        const base = opacity * mapOpacity * (1 - inkOpacity * mapOpacity);
        const line = inkOpacity * mapOpacity;
        const alpha = base + line;
        if (alpha <= 0) continue;
        r = (lutChannel(0) * base + ink[0] * line) / alpha;
        g = (lutChannel(1) * base + ink[1] * line) / alpha;
        b = (lutChannel(2) * base + ink[2] * line) / alpha;
        data[at * 4 + 3] = alpha * 255;
      }

      data[at * 4] = r * 255;
      data[at * 4 + 1] = g * 255;
      data[at * 4 + 2] = b * 255;
    }
  }
  return { width, height, data };
}

function zoneOpacity(mask: number, showOutsideSurfaces: boolean): number {
  if (mask === CELL_MASK_BACKGROUND) return showOutsideSurfaces ? 0.48 : 0.07;
  return mask === CELL_MASK_AUDIENCE ? 0.95 : 0.8;
}

function buildAxisLookup(
  pixelCount: number,
  cellCount: number,
  min: number,
  max: number,
  worldAt: (pixel: number) => number,
): AxisLookup {
  const lookup: AxisLookup = {
    inside: new Uint8Array(pixelCount),
    lower: new Uint32Array(pixelCount),
    upper: new Uint32Array(pixelCount),
    weight: new Float64Array(pixelCount),
    nearest: new Uint32Array(pixelCount),
  };
  for (let i = 0; i < pixelCount; i++) {
    const world = worldAt(i);
    if (world < min || world > max) continue;
    const position = ((world - min) / Math.max(1e-5, max - min)) * (cellCount - 1);
    const lower = Math.floor(position);
    lookup.inside[i] = 1;
    lookup.lower[i] = lower;
    lookup.upper[i] = Math.min(cellCount - 1, lower + 1);
    lookup.weight[i] = position - lower;
    lookup.nearest[i] = Math.round(position);
  }
  return lookup;
}

/** Bilinear level of every pixel, `NaN` outside the grid. */
function sampleLevels(
  grid: HeatmapGridInput,
  columns: AxisLookup,
  rows: AxisLookup,
  width: number,
  height: number,
): Float32Array {
  const { cols, splDb } = grid;
  const levels = new Float32Array(width * height).fill(Number.NaN);
  for (let y = 0; y < height; y++) {
    if (!rows.inside[y]) continue;
    const near = rows.lower[y] * cols;
    const far = rows.upper[y] * cols;
    const ty = rows.weight[y];
    for (let x = 0; x < width; x++) {
      if (!columns.inside[x]) continue;
      const left = columns.lower[x];
      const right = columns.upper[x];
      const tx = columns.weight[x];
      const a = splDb[near + left] + (splDb[near + right] - splDb[near + left]) * tx;
      const b = splDb[far + left] + (splDb[far + right] - splDb[far + left]) * tx;
      levels[y * width + x] = a + (b - a) * ty;
    }
  }
  return levels;
}

/**
 * Share of the pixel covered by an isoline. As `fwidth` does on a GPU, the variation of the level is
 * the same for the four pixels of a 2 × 2 block, taken from its lower left pixel, and the blocks are
 * counted from the bottom row.
 */
function contourCoverage(
  levels: Float32Array,
  x: number,
  y: number,
  width: number,
  height: number,
  stepDb: number,
): number {
  const scaled = levels[y * width + x] / stepDb;
  const distance = Math.abs(fract(scaled + 0.5) - 0.5);
  if (distance > 0.45 * 1.45) return 0;

  const x0 = x & ~1;
  const y0 = height - 1 - ((height - 1 - y) & ~1);
  const corner = levels[y0 * width + x0];
  const dx = x0 + 1 < width ? levels[y0 * width + x0 + 1] - corner : 0;
  const dy = y0 > 0 ? levels[(y0 - 1) * width + x0] - corner : 0;
  const variation = ((Math.abs(dx) || 0) + (Math.abs(dy) || 0)) / stepDb;
  const lineWidth = Math.max(1e-4, Math.min(0.45, variation)) * 1.45;
  const t = Math.min(1, distance / lineWidth);
  return 1 - t * t * (3 - 2 * t);
}

function fract(value: number): number {
  return value - Math.floor(value);
}
