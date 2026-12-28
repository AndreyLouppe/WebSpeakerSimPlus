// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Checks recipes from the plan to the level that the app calculates for a box on the ground. */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getDemoPresetById } from '../../library/demo-presets.js';
import type { ProjectScene } from '../../model/project-types.js';
import { evaluatePointLevels } from '../../physics/summation-solver.js';
import { deserializeSpeakerFromJson, serializeSpeakerToJson } from '../importers/frd-importer.js';
import { solveBox } from './box-model.js';
import { buildSpeakerFromRecipe, type SpeakerRecipe, toBoxNetwork } from './recipe.js';

const read = (name: string): SpeakerRecipe =>
  JSON.parse(
    readFileSync(new URL(`./examples/${name}.recipe.json`, import.meta.url), 'utf8'),
  ) as SpeakerRecipe;

describe('speaker recipes', () => {
  it('gives the level that Hornresp prints for the TH18 at 36.75 Hz', () => {
    const { powerDb } = solveBox(toBoxNetwork(read('th18')), 36.75, 2.83);
    expect(Math.abs(powerDb - 96.344)).toBeLessThan(0.05);
  });

  it.each(['th18', 'front-horn-18'])('sounds in the app like the calculation: %s', (name) => {
    const { speaker, curve, bandLevelDb } = buildSpeakerFromRecipe(read(name));
    const back = deserializeSpeakerFromJson(serializeSpeakerToJson(speaker));
    const preset = getDemoPresetById('club-cardioid-pa').createScene();
    const [source] = preset.pointSources;
    const [ground] = preset.reflectors;
    const { depth, height } = back.dimensionsMeters;
    const scene: ProjectScene = {
      ...preset,
      driveOffsetDb: 0,
      globalFilter: undefined,
      dspGroups: preset.dspGroups.map((group) => ({
        ...group,
        bypassed: true,
        dsp: { ...group.dsp, gainDb: 0, delayMs: 0, muted: false, polarityInverted: false },
      })),
      subArrays: [],
      reflectors: [{ ...ground, enabled: true, reflectionFactor: 1 }],
      pointSources: [
        {
          ...source,
          speakerId: back.id,
          position: { x: -depth / 2, y: 0, z: height / 2 },
          orientation: { azimuthDeg: 0, tiltDeg: 0, rollDeg: 0 },
          mirrorLeftRight: false,
          trimGainDb: 0,
          trimDelayMs: 0,
          invertPolarity: false,
          muted: false,
        },
      ],
    };
    const rows: [number, number][] = [];
    for (const r of curve
      .filter((_, i) => i % 6 === 0)
      .filter((r) => r.frequencyHz > 35 && r.frequencyHz < 200)) {
      const [level] = evaluatePointLevels(
        { ...scene, bandSelection: { kind: 'single', frequencyHz: r.frequencyHz } },
        new Map([[back.id, back]]),
        [{ x: 10, y: 0, z: 0 }],
      );
      // The published level with the box on the ground, driven to its limit, 10 m away
      const drive = back.maxContinuousSpl1mDb - (bandLevelDb - 20 * Math.log10(2));
      rows.push([
        Math.round(r.frequencyHz),
        Number((level - (r.pressureDb + drive - 20)).toFixed(2)),
      ]);
    }
    expect(rows.filter(([, off]) => !(Math.abs(off) < 0.3))).toEqual([]);
  });

  it('refuses a recipe without a usable curve', () => {
    const recipe = read('th18');
    const broken = { ...recipe, driver: { ...recipe.driver, sdCm2: 0 } };
    expect(() => buildSpeakerFromRecipe(broken)).toThrow('no usable curve');
  });
});
