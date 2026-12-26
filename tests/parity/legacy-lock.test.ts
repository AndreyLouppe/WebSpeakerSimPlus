// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Legacy lock: scenes and project files made before this fork must keep opening and must keep
 * giving the same numbers. The fixtures were computed once with the untouched upstream commit
 * recorded in `legacy-lock.json`. Never regenerate them to make a test pass: a difference here
 * means that a default changed.
 */

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getBuiltinSpeakerMap } from '../../src/library/builtin-speakers.js';
import { DEMO_VENUE_PRESETS } from '../../src/library/demo-presets.js';
import type { SpeakerDefinition } from '../../src/library/speaker-schema.js';
import type { ProjectScene } from '../../src/model/project-types.js';
import {
  deserializeProjectBundle,
  serializeProjectBundle,
} from '../../src/model/session-storage.js';
import { evaluatePlanGrid, evaluateSectionGrid } from '../../src/physics/summation-solver.js';
import { evaluateVirtualMic } from '../../src/physics/virtual-mic-solver.js';
import { ANALYSIS_BAND_OPTIONS } from '../../src/ui/topbar/analysis-band-options.js';

interface LegacyGridCase {
  readonly scene: string;
  readonly band: string;
  readonly planCols: number;
  readonly planRows: number;
  readonly planMask: readonly number[];
  readonly planSplDb: readonly number[];
  readonly meanAudienceSplDb: number;
  readonly homogeneityPlusMinus3DbPercent: number;
  readonly sectionCols: number;
  readonly sectionRows: number;
  readonly sectionSplDb: readonly number[];
}

interface LegacyMicCase {
  readonly scene: string;
  readonly micId: string;
  readonly magnitudeDbSpl: readonly number[];
  readonly phaseDeg: readonly number[];
  readonly referenceDelayMs: number;
  readonly broadbandSplZDb: number;
  readonly broadbandSplADb: number;
  readonly broadbandSplCDb: number;
  readonly arrivals: number;
}

interface LegacyLock {
  readonly planStepM: number;
  readonly sectionStepM: number;
  readonly cases: readonly LegacyGridCase[];
  readonly mics: readonly LegacyMicCase[];
}

const FIXTURES = path.join(import.meta.dirname, 'fixtures');
const PROJECT_FILE = 'legacy.wss-project.json';
/** Two hundredths of a dB: rounding of the fixture plus differences between JavaScript engines. */
const TOLERANCE_DB = 0.02;
const TOLERANCE_PHASE_DEG = 0.2;

const lock = JSON.parse(
  fs.readFileSync(path.join(FIXTURES, 'legacy-lock.json'), 'utf8'),
) as LegacyLock;
const projectText = fs.readFileSync(path.join(FIXTURES, PROJECT_FILE), 'utf8');

function loadScene(key: string): ProjectScene {
  if (key === `file:${PROJECT_FILE}`) return deserializeProjectBundle(projectText).scene;
  const preset = DEMO_VENUE_PRESETS.find((p) => `preset:${p.id}` === key);
  if (!preset) throw new Error(`Unknown legacy scene ${key}`);
  return preset.createScene();
}

const speakers = new Map<string, SpeakerDefinition>(getBuiltinSpeakerMap());
for (const speaker of deserializeProjectBundle(projectText).customSpeakers) {
  speakers.set(speaker.id, speaker);
}

/** Same sampling as the frozen fixture: `count` cells spread evenly over the array. */
function pick(values: ArrayLike<number>, count: number): number[] {
  return Array.from(
    { length: count },
    (_, i) => values[Math.floor(((i + 0.5) * values.length) / count)],
  );
}

function largestGap(
  actual: readonly number[],
  expected: readonly number[],
  wrapDeg = false,
): number {
  let worst = 0;
  for (let i = 0; i < expected.length; i++) {
    let gap = Math.abs(actual[i] - expected[i]);
    if (wrapDeg && gap > 180) gap = 360 - gap;
    if (!(gap <= worst)) worst = gap;
  }
  return worst;
}

describe('Legacy lock: maps computed before the fork', () => {
  it.each(lock.cases.map((c) => [c.scene, c.band, c] as const))('%s · %s', (_scene, _band, c) => {
    const option = ANALYSIS_BAND_OPTIONS.find((o) => o.key === c.band);
    expect(option, `band option ${c.band} must keep existing`).toBeDefined();
    const scene = {
      ...loadScene(c.scene),
      bandSelection: option!.selection,
      broadbandPrecision: 1 as const,
    };

    const plan = evaluatePlanGrid(scene, speakers, lock.planStepM);
    expect([plan.cols, plan.rows]).toEqual([c.planCols, c.planRows]);
    expect(pick(plan.surfaceMask, c.planMask.length)).toEqual(c.planMask);
    expect(largestGap(pick(plan.splDb, c.planSplDb.length), c.planSplDb)).toBeLessThan(
      TOLERANCE_DB,
    );
    expect(Math.abs(plan.stats.meanAudienceSplDb - c.meanAudienceSplDb)).toBeLessThan(TOLERANCE_DB);
    expect(
      Math.abs(plan.stats.homogeneityPlusMinus3DbPercent - c.homogeneityPlusMinus3DbPercent),
    ).toBeLessThan(0.3);

    const section = evaluateSectionGrid(scene, speakers, lock.sectionStepM);
    expect([section.cols, section.rows]).toEqual([c.sectionCols, c.sectionRows]);
    expect(largestGap(pick(section.splDb, c.sectionSplDb.length), c.sectionSplDb)).toBeLessThan(
      TOLERANCE_DB,
    );
  });
});

describe('Legacy lock: virtual microphones computed before the fork', () => {
  it.each(lock.mics.map((m) => [m.scene, m.micId, m] as const))('%s · %s', (_scene, _mic, m) => {
    const scene = loadScene(m.scene);
    const mic = scene.virtualMics.find((v) => v.id === m.micId);
    expect(mic).toBeDefined();
    const res = evaluateVirtualMic(mic!, scene, speakers);
    const n = m.magnitudeDbSpl.length;
    expect(largestGap(pick(res.magnitudeDbSpl, n), m.magnitudeDbSpl)).toBeLessThan(TOLERANCE_DB);
    expect(largestGap(pick(res.phaseDeg, n), m.phaseDeg, true)).toBeLessThan(TOLERANCE_PHASE_DEG);
    expect(Math.abs(res.referenceDelayMs - m.referenceDelayMs)).toBeLessThan(TOLERANCE_DB);
    expect(Math.abs(res.broadbandSplZDb - m.broadbandSplZDb)).toBeLessThan(TOLERANCE_DB);
    expect(Math.abs(res.broadbandSplADb - m.broadbandSplADb)).toBeLessThan(TOLERANCE_DB);
    expect(Math.abs(res.broadbandSplCDb - m.broadbandSplCDb)).toBeLessThan(TOLERANCE_DB);
    expect(res.arrivals.length).toBe(m.arrivals);
  });
});

describe('Legacy lock: project file saved before the fork', () => {
  it('opens and saves back without losing or changing a field', () => {
    const before = JSON.parse(projectText) as Record<string, unknown>;
    const bundle = deserializeProjectBundle(projectText);
    const after = JSON.parse(
      serializeProjectBundle(bundle.scene, bundle.colormap, bundle.customSpeakers),
    ) as Record<string, unknown>;
    expect(after.scene).toEqual(before.scene);
    expect(after.colormap).toEqual(before.colormap);
    expect(after.format).toBe('wss-project-v1');
  });
});
