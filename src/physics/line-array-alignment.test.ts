// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** F28 with line arrays: a line array and a sub array, each as the reference and as the aligned group. */

import { DEFAULT_SOURCE_DSP_CONFIG, type SourceDspConfig } from 'stagebus/dsp';
import { describe, expect, it } from 'vitest';
import { getBuiltinSpeakerMap } from '../library/builtin-speakers.js';
import { DEMO_VENUE_PRESETS } from '../library/demo-presets.js';
import type { ProjectScene } from '../model/project-types.js';
import { computeGroupAlignmentPreview } from './group-alignment.js';
import { applySplayPreset } from './line-array.js';
import { evaluateVirtualMic } from './virtual-mic-solver.js';

const CLUB = DEMO_VENUE_PRESETS[0].createScene();
const SPEAKERS = getBuiltinSpeakerMap();
const MIC = { x: 16, y: 1, z: 1.6 };
const CROSSOVER_HZ = 90;
const FILTER = { topology: 'linkwitz-riley-24', frequencyHz: CROSSOVER_HZ } as const;
const BOX = { speakerId: 'builtin-line-8-100', splayDeg: 0 };

/** A pair of eight boxes in J and a cardioid sub array, over a floor that reflects. */
function system(line: Partial<SourceDspConfig>, subs: Partial<SourceDspConfig>): ProjectScene {
  const group = (id: string, dsp: Partial<SourceDspConfig>) => ({
    id,
    name: id,
    color: '#ffffff',
    dsp: { ...DEFAULT_SOURCE_DSP_CONFIG, ...dsp },
  });
  return {
    ...CLUB,
    dspGroups: [
      group('line', { highPass: FILTER, ...line }),
      group('subs', { lowPass: FILTER, ...subs }),
    ],
    pointSources: [],
    subArrays: [{ ...CLUB.subArrays[0], dspGroupId: 'subs', muted: false }],
    lineArrays: [
      {
        id: 'main',
        name: 'main',
        dspGroupId: 'line',
        setup: 'flown',
        position: { x: 0.5, y: 4.5, z: 6.5 },
        azimuthDeg: -4,
        tiltDeg: -3,
        mirrorLeftRight: true,
        trimGainDb: 0,
        trimDelayMs: 0,
        invertPolarity: false,
        muted: false,
        boxes: applySplayPreset(new Array<typeof BOX>(8).fill(BOX), 'J', 20),
      },
    ],
  };
}

/** Levels at the microphone, over the octave around the crossover, of the scene with these groups alone. */
function levelsOf(scene: ProjectScene, ids: readonly string[]): number[] {
  const frequenciesHz = Float32Array.from(
    { length: 25 },
    (_, k) => CROSSOVER_HZ * 2 ** (k / 24 - 0.5),
  );
  const alone = {
    ...scene,
    subArrays: scene.subArrays.filter(({ dspGroupId }) => ids.includes(dspGroupId)),
    lineArrays: scene.lineArrays?.filter(({ dspGroupId }) => ids.includes(dspGroupId)),
  };
  const mic = { id: 'm', name: 'm', color: '#fff', position: MIC, enabled: true };
  return [...evaluateVirtualMic(mic, alone, SPEAKERS, frequenciesHz).complexMagnitudeDbSpl];
}

/** What the measured sum lacks against a sum in phase, in dB: energy over the octave, and at the crossover alone. */
function lossOf(scene: ProjectScene): { readonly octaveDb: number; readonly crossoverDb: number } {
  const [line, subs, sum] = [['line'], ['subs'], ['line', 'subs']].map((ids) =>
    levelsOf(scene, ids),
  );
  const inPhase = line.map((db, i) => 20 * Math.log10(10 ** (db / 20) + 10 ** (subs[i] / 20)));
  const energy = (levels: readonly number[]): number =>
    10 * Math.log10(levels.reduce((total, db) => total + 10 ** (db / 10), 0));
  return { octaveDb: energy(sum) - energy(inPhase), crossoverDb: sum[12] - inPhase[12] };
}

const settings = {
  'subs late': [{}, { delayMs: 9 }],
  'line late': [{ delayMs: 14 }, {}],
  'subs inverted': [{ delayMs: 4 }, { invertPolarity: true }],
} as const;

describe.each(Object.entries(settings))(
  'a line array and subwoofers, %s',
  (_name, [line, subs]) => {
    it.each([
      ['line', 'subs'],
      ['subs', 'line'],
    ])('with %s as the reference, %s comes in phase at the crossover', (reference, target) => {
      const scene = system(line, subs);
      const preview = computeGroupAlignmentPreview(scene, SPEAKERS, reference, target, MIC, null);
      expect(preview.obstacle).toBeNull();
      expect(preview.frequencyHz).toBeCloseTo(CROSSOVER_HZ, 3);
      const after = { [reference]: preview.after!.reference, [target]: preview.after!.target };
      const aligned: ProjectScene = {
        ...scene,
        dspGroups: scene.dspGroups.map((g) => ({ ...g, dsp: { ...g.dsp, ...after[g.id] } })),
      };
      const [before, now] = [lossOf(scene), lossOf(aligned)];
      expect(preview.loss!.beforeDb).toBeCloseTo(before.octaveDb, 1);
      expect(preview.loss!.afterDb).toBeCloseTo(now.octaveDb, 1);
      expect(before.octaveDb).toBeLessThan(-1);
      expect(now.octaveDb).toBeGreaterThan(-0.3);
      expect(now.crossoverDb).toBeGreaterThan(-0.1);
      const again = computeGroupAlignmentPreview(aligned, SPEAKERS, reference, target, MIC, null);
      expect(again.obstacle).toBe('aligned');
    });
  },
);
