// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { getBuiltinSpeakerById } from '../library/builtin-speakers.js';
import type { SpeakerDefinition } from '../library/speaker-schema.js';
import { buildOrientationMatrix, computeLocalDirection } from './transform3d.js';
import {
  computeLineFactor,
  fillLineFactorParts,
  fillLineFactors,
  resolveWaveguideHeightM,
} from './waveguide.js';

describe('waveguide', () => {
  it('counts a damaged or giant height as none', () => {
    const top = getBuiltinSpeakerById('builtin-top-8-90x70')!;
    const heightOf = (waveguideHeightM: unknown): number =>
      resolveWaveguideHeightM({ ...top, waveguideHeightM } as SpeakerDefinition);
    expect(heightOf(0.25)).toBe(0.25);
    for (const damaged of [undefined, null, 0, -1, NaN, Infinity, 250, '0.25']) {
      expect(heightOf(damaged)).toBe(0);
    }
  });

  it('is 1 on the axis, 0 at the first zero and −0.217 at the bottom of the side lobe', () => {
    expect(computeLineFactor(0)).toBe(1);
    expect(computeLineFactor(1e-12)).toBe(1);
    expect(computeLineFactor(Math.PI)).toBeCloseTo(0, 12);
    expect(computeLineFactor(4.4934)).toBeCloseTo(-0.2172, 4);
  });

  it('is sin(u) / u to 1e-7, up to 24 kHz for the tallest box, one by one and in a row', () => {
    const wavenumbers = Float32Array.from({ length: 4001 }, (_, i) => i / 10);
    for (const reachM of [0.13, -0.18]) {
      const factors = new Float64Array(wavenumbers.length);
      fillLineFactors(factors, wavenumbers, reachM);
      const errors = factors.map((factor, i) => {
        const u = wavenumbers[i] * reachM;
        expect(computeLineFactor(u)).toBe(factor);
        return Math.abs(factor - (u === 0 ? 1 : Math.sin(u) / u));
      });
      expect(Math.max(...errors)).toBeLessThan(1e-7);
    }
  });

  it('measures the height above the plane of the box, not the vertical angle of the front', () => {
    const basis = buildOrientationMatrix({ azimuthDeg: 0, tiltDeg: 30, rollDeg: 0 });
    const towards = (x: number, y: number, z: number): number =>
      computeLocalDirection({ x: 1, y: 1, z: 1 }, basis, { x: 1 + x, y: 1 + y, z: 1 + z })
        .sinElevation;
    expect(towards(2, 0, 0)).toBeCloseTo(-0.5, 12);
    expect(towards(0, 0, 3)).toBeCloseTo(Math.cos(Math.PI / 6), 12);
    // Straight to the side
    expect(towards(0, 4, 0)).toBeCloseTo(0, 12);
    expect(towards(0, 0, 0)).toBe(0);
  });

  it('takes the factor apart into its argument, sine and cosine, to 1e-7', () => {
    const wavenumbers = Float32Array.from({ length: 4001 }, (_, i) => i / 10);
    const createParts = () => new Float64Array(wavenumbers.length).fill(Number.NaN);
    const parts = { argument: createParts(), sine: createParts(), cosine: createParts() };
    for (const reachM of [0.13, -0.18]) {
      fillLineFactorParts(parts, wavenumbers, reachM);
      wavenumbers.forEach((k, i) => {
        expect(parts.argument[i]).toBe(k * reachM);
        expect(Math.abs(parts.sine[i] - Math.sin(k * reachM))).toBeLessThan(1e-7);
        expect(Math.abs(parts.cosine[i] - Math.cos(k * reachM))).toBeLessThan(1e-7);
      });
    }
  });
});
