// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { RayBandIntegrator, placeBandNodes } from './band-integral.js';

/** A ray of constant level over the band. */
interface TestRay {
  readonly level: number;
  readonly arrivalS: number;
}

const flat = () => ({ re: 1, im: 0 });

/** `count` rays of different levels, evenly spread over `spreadS` seconds. */
function createRays(count: number, spreadS: number): TestRay[] {
  return Array.from({ length: count }, (_, i) => ({
    level: 1 + 0.6 * Math.sin(3 * i),
    arrivalS: 0.03 + (spreadS * i) / (count - 1),
  }));
}

function integrateLevelDb(rays: readonly TestRay[], lowHz: number, highHz: number): number {
  const nodes = placeBandNodes(lowHz, highHz, [], [flat]);
  const integrator = new RayBandIntegrator(nodes, rays.length);
  rays.forEach(({ level, arrivalS }, r) => {
    nodes.forEach((hz, n) => {
      const at = r * nodes.length + n;
      const nextHz = nodes[n + 1] ?? hz;
      integrator.pressureRe[at] = level * Math.cos(2 * Math.PI * hz * arrivalS);
      integrator.pressureIm[at] = -level * Math.sin(2 * Math.PI * hz * arrivalS);
      integrator.phaseStepRad[at] = -2 * Math.PI * (nextHz - hz) * arrivalS;
    });
  });
  return 10 * Math.log10(integrator.computeMeanEnergy());
}

/** The same level from the sum of the rays at a great number of frequencies. */
function sampleLevelDb(rays: readonly TestRay[], lowHz: number, highHz: number): number {
  const count = 20000;
  let energy = 0;
  for (let i = 0; i < count; i++) {
    const hz = lowHz * Math.pow(highHz / lowHz, (i + 0.5) / count);
    let re = 0;
    let im = 0;
    for (const { level, arrivalS } of rays) {
      re += level * Math.cos(2 * Math.PI * hz * arrivalS);
      im -= level * Math.sin(2 * Math.PI * hz * arrivalS);
    }
    energy += re * re + im * im;
  }
  return 10 * Math.log10(energy / count);
}

describe('band-integral', () => {
  it('places nodes at both edges, at the corners of the data, and at most 0.2 octave apart', () => {
    // 503 Hz is too close to the edge, 100 Hz and 8 kHz are outside the band
    const nodes = Array.from(placeBandNodes(500, 2000, [8000, 1600, 100, 503, 1000], [flat]));

    expect(nodes[0]).toBe(500);
    expect(nodes.at(-1)).toBe(2000);
    expect(nodes).toEqual(expect.arrayContaining([1000, 1600]));
    expect(nodes).not.toContain(503);
    for (let i = 1; i < nodes.length; i++) {
      const octaves = Math.log2(nodes[i] / nodes[i - 1]);
      expect(octaves).toBeGreaterThan(0);
      expect(octaves).toBeLessThan(0.2001);
    }
  });

  it('adds nodes where a response bends, unless that response is far below the others', () => {
    const notch = (level: number) => (hz: number) => ({
      re: level * Math.abs(Math.log2(hz / 1000)),
      im: 0,
    });
    const flatCount = placeBandNodes(500, 2000, [], [flat]).length;

    expect(placeBandNodes(500, 2000, [], [flat, notch(1)]).length).toBeGreaterThan(flatCount);
    expect(placeBandNodes(500, 2000, [], [flat, notch(1e-5)]).length).toBe(flatCount);
  });

  it('spreads the nodes evenly over the band when there are too many', () => {
    const nodes = Array.from(placeBandNodes(500, 2000, [1600], [flat], 5));

    expect(nodes.map(Math.round)).toEqual([500, 707, 1000, 1414, 2000]);
  });

  it.each([
    // The first two go through the pairs of rays, the others through the sum of the rays
    ['2 rays that arrive 200 ms apart', createRays(2, 0.2)],
    ['5 rays over 30 ms', createRays(5, 0.03)],
    ['24 rays over 5 ms', createRays(24, 0.005)],
    ['24 rays over 1 ms', createRays(24, 0.001)],
  ])('gives the mean energy of a finely sampled band: %s', (_name, rays) => {
    for (const [lowHz, highHz] of [
      [891, 1122],
      [500, 2000],
    ]) {
      const expectedDb = sampleLevelDb(rays, lowHz, highHz);
      expect(Math.abs(integrateLevelDb(rays, lowHz, highHz) - expectedDb)).toBeLessThan(0.06);
    }
  });
});
