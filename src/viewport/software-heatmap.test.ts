// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { DEFAULT_COLORMAP_CONFIG } from '../model/colormap-config.js';
import { evaluateSplLutRgb } from './heatmap-palettes.js';
import { renderHeatmapPixels, type HeatmapGridInput } from './software-heatmap.js';
import { fitCameraToWorldBox } from './viewport-coords.js';

const RANGE = { minSplDb: 80, maxSplDb: 100 };
const FLAT = { ...DEFAULT_COLORMAP_CONFIG, isolineStepDb: 0 as const };

/** Level rising from 80 dB at u = 0 to 100 dB at u = 10, the same everywhere along v. */
function ramp(surfaceMask?: Uint8Array): HeatmapGridInput {
  const cols = 11;
  const rows = 6;
  const splDb = Float32Array.from({ length: cols * rows }, (_, i) => 80 + 2 * (i % cols));
  return { cols, rows, uMin: 0, uMax: 10, vMin: 0, vMax: 5, splDb, surfaceMask };
}

function pixelAt(image: ReturnType<typeof renderHeatmapPixels>, x: number, y: number): number[] {
  return [...image.data.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 4)];
}

describe('renderHeatmapPixels', () => {
  const camera = fitCameraToWorldBox(0, 10, 0, 5, 400, 200);

  it('gives the size in device pixels and the background when there is no grid', () => {
    const image = renderHeatmapPixels(null, camera, FLAT, RANGE, 400, 200, 1.5);
    expect([image.width, image.height, image.data.length]).toEqual([600, 300, 600 * 300 * 4]);
    expect(pixelAt(image, 300, 150)).toEqual([6, 9, 17, 255]);
  });

  it('colours the level under each pixel with the palette of the app', () => {
    const image = renderHeatmapPixels(ramp(), camera, FLAT, RANGE, 400, 200);
    const pixel = pixelAt(image, 200, 100);
    const palette = evaluateSplLutRgb(0.5, 'turbo');
    [6, 9, 17].forEach((background, i) => {
      expect(Math.abs(pixel[i] - (background * 0.1 + palette[i] * 0.9))).toBeLessThan(4);
    });
  });

  it('dims the outside of the zones, and hides it on request', () => {
    const mask = new Uint8Array(66).fill(0);
    const brightness = (showOutsideSurfaces: boolean, surfaceMask: Uint8Array): number =>
      pixelAt(
        renderHeatmapPixels(
          ramp(surfaceMask),
          camera,
          { ...FLAT, showOutsideSurfaces },
          RANGE,
          400,
          200,
        ),
        200,
        100,
      )
        .slice(0, 3)
        .reduce((a, b) => a + b, 0);
    const inside = brightness(
      true,
      mask.map(() => 1),
    );
    const outside = brightness(true, mask);
    const hidden = brightness(false, mask);
    expect(inside).toBeGreaterThan(outside * 1.5);
    expect(outside).toBeGreaterThan(hidden * 1.5);
  });

  it('draws a line where the level crosses a multiple of the isoline step', () => {
    const colormap = { ...DEFAULT_COLORMAP_CONFIG, isolineStepDb: 6 as const };
    const plain = renderHeatmapPixels(ramp(), camera, FLAT, RANGE, 400, 200);
    const lined = renderHeatmapPixels(ramp(), camera, colormap, RANGE, 400, 200);
    const changed: number[] = [];
    for (let x = 0; x < 400; x++) {
      if (pixelAt(plain, x, 100).some((v, i) => v !== pixelAt(lined, x, 100)[i])) changed.push(x);
    }
    // 84, 90 and 96 dB are at u = 2, 5 and 8.
    const lines = changed.filter((x, i) => i === 0 || x - changed[i - 1] > 3);
    expect(lines).toHaveLength(3);
  });

  it('leaves silent cells and the outside of the grid as background', () => {
    const grid = { ...ramp(), splDb: new Float32Array(66).fill(-120) };
    const image = renderHeatmapPixels(grid, camera, FLAT, RANGE, 400, 200);
    expect(pixelAt(image, 200, 100)).toEqual([6, 9, 17, 255]);
  });
});
