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

  it.each([
    ['audience', 1, true, 0.95],
    ['stage', 2, true, 0.8],
    ['outside', 0, true, 0.48],
    ['hidden outside', 0, false, 0.07],
    ['section', null, true, 0.9],
  ] as const)('lets a picture through the map: %s', (_name, mask, showOutsideSurfaces, c) => {
    const grid = ramp(mask === null ? undefined : new Uint8Array(66).fill(mask));
    const colormap = { ...FLAT, showOutsideSurfaces };
    const draw = (mapOpacity?: number) =>
      renderHeatmapPixels(grid, camera, colormap, RANGE, 400, 200, 1, mapOpacity);
    const today = pixelAt(draw(), 200, 100);
    for (const o of [0, 0.3, 0.6, 1]) {
      const [r, g, b, alpha] = pixelAt(draw(o), 200, 100);
      expect(Math.abs(alpha / 255 - c * o)).toBeLessThanOrEqual(1 / 255);
      // Over a white picture at half opacity
      [r, g, b].forEach((value, i) => {
        const under = 0.5 * 255 + 0.5 * [6, 9, 17][i];
        const expected = (today[i] - (1 - c) * [6, 9, 17][i]) * o + under * (1 - c * o);
        expect(Math.abs((value * alpha + under * (255 - alpha)) / 255 - expected)).toBeLessThan(3);
      });
    }
    expect(pixelAt(draw(1), 2, 2)[3]).toBe(0);
    expect(pixelAt(renderHeatmapPixels(null, camera, FLAT, RANGE, 40, 20, 1, 1), 2, 2)[3]).toBe(0);
  });

  it('keeps the contours at the strength of the map', () => {
    const colormap = { ...DEFAULT_COLORMAP_CONFIG, isolineStepDb: 6 as const };
    const draw = (mapOpacity?: number) =>
      renderHeatmapPixels(ramp(), camera, colormap, RANGE, 400, 200, 1, mapOpacity);
    const today = draw();
    const full = draw(1);
    const half = draw(0.5);
    let strongest = 0;
    for (let x = 0; x < 400; x++) {
      const [r, g, b, alpha] = pixelAt(full, x, 100);
      const ink = alpha > 0 ? 1 - (1 - alpha / 255) / (1 - 0.9) : 0;
      strongest = Math.max(strongest, ink);
      [r, g, b].forEach((value, i) => {
        const shown = (value * alpha + [6, 9, 17][i] * (255 - alpha)) / 255;
        expect(Math.abs(shown - pixelAt(today, x, 100)[i])).toBeLessThan(2);
      });
      if (alpha > 0) {
        const expected = 1 - (1 - 0.9 * 0.5) * (1 - ink * 0.5);
        expect(Math.abs(pixelAt(half, x, 100)[3] / 255 - expected)).toBeLessThan(0.015);
      }
    }
    expect(strongest).toBeGreaterThan(0.5);
  });
});
