// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { RayBandIntegrator, computeBulge, placeBandNodes } from './band-integral.js';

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

function fillIntegrator(
  rays: readonly TestRay[],
  lowHz: number,
  highHz: number,
): { readonly nodes: Float32Array; readonly integrator: RayBandIntegrator } {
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
  return { nodes, integrator };
}

function integrateLevelDb(rays: readonly TestRay[], lowHz: number, highHz: number): number {
  return 10 * Math.log10(fillIntegrator(rays, lowHz, highHz).integrator.computeMeanEnergy());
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

  it('mixes the sum of all rays with the sum of the energies of each source', () => {
    // A short spread: with a long one, the interference averages out over the band
    const rays = createRays(24, 0.004);
    const sourceEnds = [1, 9, 24];
    const { nodes, integrator } = fillIntegrator(rays, 200, 800);
    const mix = (share: number): number =>
      integrator.computeMeanEnergy({
        sourceEnds,
        coherentShares: new Float64Array(nodes.length - 1).fill(share),
      });

    const together = integrator.computeMeanEnergy();
    const apart = [rays.slice(0, 1), rays.slice(1, 9), rays.slice(9)].reduce(
      (sum, source) => sum + Math.pow(10, sampleLevelDb(source, 200, 800) / 10),
      0,
    );
    expect(Math.abs(10 * Math.log10(apart / together))).toBeGreaterThan(0.2);
    expect(mix(1)).toBe(together);
    expect(Math.abs(10 * Math.log10(mix(0) / apart))).toBeLessThan(0.1);
    expect(mix(0.3)).toBeCloseTo(0.3 * together + 0.7 * mix(0), 9);
  });

  it('measures how far a response lies above its log-linear model half-way between two nodes', () => {
    const at = (re: number, im = 0) => ({ re, im });
    // The model is the geometric mean, 2, whatever the phase
    expect(computeBulge(at(1), at(0, 2.1), at(-4))).toBeCloseTo(0.05, 12);
    expect(computeBulge(at(1), at(1.9), at(4))).toBeCloseTo(-0.05, 12);
    expect(computeBulge(at(1), at(2.005), at(4))).toBe(0);
    expect(computeBulge(at(0), at(2), at(4))).toBe(0);
    // A node in the zero of a notch
    expect(computeBulge(at(1e-9), at(2), at(4))).toBe(0);
    expect(computeBulge(at(4), at(1e-9), at(4))).toBeCloseTo(-1, 6);
  });
});
