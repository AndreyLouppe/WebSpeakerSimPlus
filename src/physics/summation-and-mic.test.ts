// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { DEFAULT_SOURCE_DSP_CONFIG } from 'stagebus/dsp';
import { describe, expect, it } from 'vitest';
import { getBuiltinSpeakerMap } from '../library/builtin-speakers.js';
import type { AnalysisBandSelection, ProjectScene } from '../model/project-types.js';
import { evaluatePlanGrid, evaluatePointLevels, evaluateSectionGrid } from './summation-solver.js';
import { DEFAULT_GROUND_REFLECTOR } from './transform3d.js';
import { evaluateVirtualMic, exportVirtualMicToFrd } from './virtual-mic-solver.js';

function createBasePointScene(): ProjectScene {
  return {
    id: 'base',
    name: 'Base',
    driveOffsetDb: 0,
    atmosphere: {
      temperatureCelsius: 20,
      relativeHumidityPercent: 50,
      pressureKpa: 101.325,
    },
    reflectors: [],
    bandSelection: { kind: 'single', frequencyHz: 250 },
    planBounds: { xMin: 0, xMax: 20, yMin: -5, yMax: 5 },
    sectionBounds: { xMin: 0, xMax: 20, zMin: 0, zMax: 5, sliceYM: 0 },
    defaultListenerHeightM: 1.5,
    surfaces: [
      {
        id: 'aud',
        name: 'Audience',
        role: 'audience',
        enabled: true,
        xStart: 2,
        xEnd: 18,
        yCenter: 0,
        widthStart: 8,
        widthEnd: 8,
        zStart: 0,
        zEnd: 0,
        earHeightM: 1.5,
      },
    ],
    dspGroups: [{ id: 'g1', name: 'Mains', color: '#38bdf8', dsp: DEFAULT_SOURCE_DSP_CONFIG }],
    pointSources: [
      {
        id: 's1',
        name: 'Main C',
        speakerId: 'builtin-top-12-90x60',
        dspGroupId: 'g1',
        position: { x: 0, y: 0, z: 1.5 },
        orientation: { azimuthDeg: 0, tiltDeg: 0, rollDeg: 0 },
        mirrorLeftRight: false,
        trimGainDb: 0,
        trimDelayMs: 0,
        invertPolarity: false,
        muted: false,
      },
    ],
    subArrays: [],
    virtualMics: [],
  };
}

describe('summation-solver & virtual-mic-solver', () => {
  const speakerMap = getBuiltinSpeakerMap();

  it('obeys free-field inverse-square law (-6.02 dB per distance doubling)', () => {
    const scene = createBasePointScene();
    const fGrid = new Float32Array([250]);
    const mic5m = evaluateVirtualMic(
      { id: 'm5', name: '5m', color: '#fff', position: { x: 5, y: 0, z: 1.5 }, enabled: true },
      scene,
      speakerMap,
      fGrid,
    );
    const mic10m = evaluateVirtualMic(
      { id: 'm10', name: '10m', color: '#fff', position: { x: 10, y: 0, z: 1.5 }, enabled: true },
      scene,
      speakerMap,
      fGrid,
    );

    // Including ~0.005 dB air loss difference over 5 m at 250 Hz:
    expect(mic5m.magnitudeDbSpl[0] - mic10m.magnitudeDbSpl[0]).toBeCloseTo(6.02, 1);
  });

  it('sums two co-located sources to +6.02 dB in-phase and cancels when polarity-inverted', () => {
    const base = createBasePointScene();
    const fGrid = new Float32Array([500]);
    const mic = {
      id: 'm',
      name: 'M',
      color: '#fff',
      position: { x: 8, y: 0, z: 1.5 },
      enabled: true,
    };

    const singleDb = evaluateVirtualMic(mic, base, speakerMap, fGrid).magnitudeDbSpl[0];

    const inPhaseScene: ProjectScene = {
      ...base,
      pointSources: [base.pointSources[0], { ...base.pointSources[0], id: 's2', name: 'Main C2' }],
    };
    const sumDb = evaluateVirtualMic(mic, inPhaseScene, speakerMap, fGrid).magnitudeDbSpl[0];
    expect(sumDb - singleDb).toBeCloseTo(6.0206, 2);

    const outOfPhaseScene: ProjectScene = {
      ...base,
      pointSources: [
        base.pointSources[0],
        { ...base.pointSources[0], id: 's2', name: 'Main C2', invertPolarity: true },
      ],
    };
    const cancelDb = evaluateVirtualMic(mic, outOfPhaseScene, speakerMap, fGrid).magnitudeDbSpl[0];
    expect(cancelDb).toBeLessThan(-100);
  });

  it('produces ~ +6.0 dB half-space loading for ground-stacked subwoofer over rigid floor', () => {
    const freeSubScene: ProjectScene = {
      ...createBasePointScene(),
      reflectors: [],
      pointSources: [
        {
          id: 'sub1',
          name: 'Sub',
          speakerId: 'builtin-sub-18-reflex',
          dspGroupId: 'g1',
          position: { x: 0, y: 0, z: 0.2 },
          orientation: { azimuthDeg: 0, tiltDeg: 0, rollDeg: 0 },
          mirrorLeftRight: false,
          trimGainDb: 0,
          trimDelayMs: 0,
          invertPolarity: false,
          muted: false,
        },
      ],
    };
    const groundSubScene: ProjectScene = {
      ...freeSubScene,
      reflectors: [{ ...DEFAULT_GROUND_REFLECTOR, reflectionFactor: 1.0, enabled: true }],
    };

    const f50 = new Float32Array([50]);
    const farMic = {
      id: 'm',
      name: 'M',
      color: '#fff',
      position: { x: 20, y: 0, z: 1.2 },
      enabled: true,
    };

    const freeSpl = evaluateVirtualMic(farMic, freeSubScene, speakerMap, f50).magnitudeDbSpl[0];
    const groundSpl = evaluateVirtualMic(farMic, groundSubScene, speakerMap, f50).magnitudeDbSpl[0];
    expect(groundSpl - freeSpl).toBeGreaterThan(5.85);
    expect(groundSpl - freeSpl).toBeLessThan(6.05);
  });

  it('predicts exact comb-filter peaks (1 kHz) and nulls (500 Hz, 1.5 kHz) for 1.0 ms offset', () => {
    const base = createBasePointScene();
    const combScene: ProjectScene = {
      ...base,
      pointSources: [
        base.pointSources[0],
        { ...base.pointSources[0], id: 's2', name: 'Delayed 1ms', trimDelayMs: 1.0 },
      ],
    };

    const freqs = new Float32Array([500, 1000, 1500, 2000]);
    const mic = {
      id: 'm',
      name: 'M',
      color: '#fff',
      position: { x: 8, y: 0, z: 1.5 },
      enabled: true,
    };
    const single = evaluateVirtualMic(mic, base, speakerMap, freqs);
    const comb = evaluateVirtualMic(mic, combScene, speakerMap, freqs);

    // 500 Hz & 1500 Hz are half-wavelength destructive nulls; 1000 Hz & 2000 Hz are +6.02 dB constructive peaks!
    expect(comb.magnitudeDbSpl[0]).toBeLessThan(single.magnitudeDbSpl[0] - 40);
    expect(comb.magnitudeDbSpl[1] - single.magnitudeDbSpl[1]).toBeCloseTo(6.02, 1);
    expect(comb.magnitudeDbSpl[2]).toBeLessThan(single.magnitudeDbSpl[2] - 40);
    expect(comb.magnitudeDbSpl[3] - single.magnitudeDbSpl[3]).toBeCloseTo(6.02, 1);
  });

  it('evaluates Plan grid with audience surface masking and coverage statistics', () => {
    const scene = createBasePointScene();
    const res = evaluatePlanGrid(scene, speakerMap, 1.0);
    expect(res.cols).toBe(21);
    expect(res.rows).toBe(11);
    expect(res.stats.audienceSampleCount).toBeGreaterThan(100);
    expect(res.stats.maxAudienceSplDb).toBeGreaterThan(res.stats.minAudienceSplDb);

    const micRes = evaluateVirtualMic(
      {
        id: 'foh',
        name: 'FOH Center',
        color: '#fff',
        position: { x: 10, y: 0, z: 1.5 },
        enabled: true,
      },
      scene,
      speakerMap,
      new Float32Array([100, 1000, 10000]),
    );
    const frd = exportVirtualMicToFrd(micRes);
    expect(frd).toContain('WebSpeakerSim Predicted Response — FOH Center');
    expect(frd).toContain('1000.00\t');
  });
});

describe('evaluatePointLevels', () => {
  const speakerMap = getBuiltinSpeakerMap();
  const withBand = (bandSelection: AnalysisBandSelection): ProjectScene => ({
    ...createBasePointScene(),
    reflectors: [DEFAULT_GROUND_REFLECTOR],
    bandSelection,
  });

  it.each<[string, AnalysisBandSelection]>([
    ['a pure tone', { kind: 'single', frequencyHz: 1000 }],
    ['a band of 1/3 octave', { kind: 'single', frequencyHz: 1000, bandwidthOctaves: 1 / 3 }],
    ['a band of 3 octaves', { kind: 'single', frequencyHz: 1000, bandwidthOctaves: 3 }],
    [
      'a broadband selection',
      {
        kind: 'band-average',
        label: 'Broadband',
        minHz: 31.5,
        maxHz: 16000,
        weighting: 'A',
        spectrumShape: 'pink',
      },
    ],
  ])('returns the value of a map cell at the centre of that cell: %s', (_name, bandSelection) => {
    const scene = withBand(bandSelection);
    for (const options of [undefined, { maxBandSamples: 4 }]) {
      const plan = evaluatePlanGrid(scene, speakerMap, 2, options);
      const planPoints = Array.from(plan.splDb, (_, i) => ({
        x: plan.bounds.xMin + ((i % plan.cols) / (plan.cols - 1)) * 20,
        y: plan.bounds.yMin + (Math.floor(i / plan.cols) / (plan.rows - 1)) * 10,
        z: 1.5,
      }));
      expect(evaluatePointLevels(scene, speakerMap, planPoints, options)).toEqual(plan.splDb);

      const section = evaluateSectionGrid(scene, speakerMap, 1, options);
      const sectionPoints = Array.from(section.splDb, (_, i) => ({
        x: section.bounds.xMin + ((i % section.cols) / (section.cols - 1)) * 20,
        y: section.bounds.sliceYM,
        z: section.bounds.zMin + (Math.floor(i / section.cols) / (section.rows - 1)) * 5,
      }));
      expect(evaluatePointLevels(scene, speakerMap, sectionPoints, options)).toEqual(section.splDb);
    }
  });

  it.each([
    [5, 1],
    [30000, 1 / 3],
    // One edge misses the limit by a rounding error only
    [14.142135623730951, 1],
    [28284.2712474619, 1],
  ])('shows the pure tone when nothing is left of a band: %d Hz, %d octave', (hz, octaves) => {
    const points = [
      { x: 8, y: 1, z: 1.5 },
      { x: 3, y: -2, z: 1.5 },
    ];
    const tone = withBand({ kind: 'single', frequencyHz: hz });
    const band = withBand({ kind: 'single', frequencyHz: hz, bandwidthOctaves: octaves });

    const toneDb = evaluatePointLevels(tone, speakerMap, points);
    expect(toneDb.every((level) => Number.isFinite(level))).toBe(true);
    expect(evaluatePointLevels(band, speakerMap, points)).toEqual(toneDb);
  });
});
