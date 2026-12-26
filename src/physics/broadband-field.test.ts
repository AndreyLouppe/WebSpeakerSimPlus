// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it, vi } from 'vitest';
import { getBuiltinSpeakerMap } from '../library/builtin-speakers.js';
import { getDemoPresetById } from '../library/demo-presets.js';
import type { SpeakerDefinition } from '../library/speaker-schema.js';
import { ProjectStore } from '../model/project-store.js';
import type { ProjectScene } from '../model/project-types.js';
import { BROADBAND_PRECISIONS, resolveBroadbandPrecision } from './broadband-tones.js';
import { SimulationWorkerEngine } from './sim-worker-core.js';
import { SimulationController } from './sim-controller.js';
import { evaluatePlanGrid, evaluatePointLevels } from './summation-solver.js';
import type { Vec3 } from './transform3d.js';

const club = (): ProjectScene => getDemoPresetById('club-cardioid-pa').createScene();
const LINE_BOX = getBuiltinSpeakerMap().get('builtin-line-8-100')!;

describe('broadband precision of a project', () => {
  it('is one undo step, and the default is not stored', () => {
    const store = new ProjectStore(club());
    expect(resolveBroadbandPrecision(store.scene)).toBe(8);
    const before = store.scene;
    store.setBroadbandPrecision(8);
    expect(store.scene).toBe(before);
    store.setBroadbandPrecision(32);
    expect(store.scene.broadbandPrecision).toBe(32);
    store.setBroadbandPrecision(1);
    store.setBroadbandPrecision(8);
    expect(store.scene).not.toHaveProperty('broadbandPrecision');
    store.undo();
    expect(store.scene.broadbandPrecision).toBe(1);
    store.undo();
    store.undo();
    expect(store.scene).not.toHaveProperty('broadbandPrecision');
    store.redo();
    expect(store.scene.broadbandPrecision).toBe(32);
  });

  it('holds during a drag up to 4 tones, and in full afterwards', () => {
    vi.useFakeTimers();
    const messages = vi.spyOn(SimulationWorkerEngine.prototype, 'handleMessage');
    try {
      const controller = new SimulationController(new ProjectStore(club()), false);
      controller.scheduleEvaluation(true);
      vi.advanceTimersByTime(100);
      const limits = messages.mock.calls.map(([message]) =>
        message.type === 'EVALUATE_SCENE' ? message.maxTonesPerBand : null,
      );
      expect(limits).toEqual([undefined, 4, undefined]);
      controller.dispose();
    } finally {
      messages.mockRestore();
      vi.useRealTimers();
    }
  });
});

describe('broadband levels', () => {
  it('are silence without a loudspeaker', () => {
    const scene = { ...club(), pointSources: [], subArrays: [] };
    const [level] = evaluatePointLevels(scene, getBuiltinSpeakerMap(), [{ x: 3, y: 0, z: 1 }]);
    expect(level).toBe(-120);
  });

  /** Levels of boxes with these loudspeakers one above the other, without floor and subs. */
  const levelsOf = (
    speakers: readonly SpeakerDefinition[],
    points: readonly Vec3[],
    precision: ProjectScene['broadbandPrecision'],
  ) =>
    evaluatePointLevels(
      {
        ...club(),
        broadbandPrecision: precision,
        reflectors: [],
        subArrays: [],
        pointSources: speakers.map((_, i) => ({
          ...club().pointSources[0],
          id: `box-${i}`,
          speakerId: `own-${i}`,
          mirrorLeftRight: false,
          position: { x: 0, y: 0, z: 2 + i },
          orientation: { azimuthDeg: 0, tiltDeg: 0, rollDeg: 0 },
        })),
      },
      new Map(speakers.map((speaker, i) => [`own-${i}`, speaker])),
      points,
    );
  const line = { ...LINE_BOX, acousticCenterOffset: { x: 0, y: 0, z: 0 } };
  const { waveguideHeightM: _none, ...bare } = line;
  const spread = [-20, -7, 3, 12, 40].map((z) => ({ x: 15, y: 2, z }));

  it.each(BROADBAND_PRECISIONS)('are smooth through the plane of a line box, %i tones', (M) => {
    const precision = M === 8 ? undefined : M;
    // From exactly on the plane, where the factor is 0 / 0, to where it is still 1 at 16 kHz
    const heights = [0, 1e-12, 1e-9, 1e-7, 1e-5, 1e-4, 1e-3, -1e-3, -1e-7];
    const points = heights.map((dz) => ({ x: 10, y: 0, z: 2 + dz }));
    const [flat] = levelsOf([bare], points, precision);
    levelsOf([line], points, precision).forEach((level, i) => {
      expect(Math.abs(level - flat), `${heights[i]} m`).toBeLessThan(1e-3);
    });
  });

  it('keep the waveguide of a box with off-axis phase', () => {
    // Without attenuation, so that both ways between the angles of the table are the same
    const { balloon } = line;
    const zeros = balloon.attenuationDb.map(() => 0);
    const plain = { ...line, balloon: { ...balloon, attenuationDb: zeros } };
    const withPhase = { ...plain, balloon: { ...plain.balloon, offAxisPhaseRad: zeros } };
    const expected = levelsOf([plain], spread, undefined);
    levelsOf([withPhase], spread, undefined).forEach((level, i) => {
      // The air within 8 tones is a straight line in dB for one, exact for the other
      expect(level).toBeCloseTo(expected[i], 2);
    });
    expect(Math.abs(expected[0] - levelsOf([bare], spread, undefined)[0])).toBeGreaterThan(3);
  });

  it('keep a box with a waveguide apart from one with the same balloon without', () => {
    const copy = { ...bare, balloon: { ...bare.balloon } };
    const expected = levelsOf([line, copy], spread, undefined);
    levelsOf([line, bare], spread, undefined).forEach((level, i) => {
      expect(level).toBeCloseTo(expected[i], 4);
    });
  });

  it('take the limit of a request, but not more than the project asks', () => {
    const engine = new SimulationWorkerEngine(true);
    const planOf = (broadbandPrecision: 4 | 32, maxTonesPerBand?: number) =>
      engine.handleMessage({
        type: 'EVALUATE_SCENE',
        requestId: 1,
        scene: { ...club(), broadbandPrecision },
        planStepM: 3,
        sectionStepM: 3,
        maxTonesPerBand,
      })!.planGrid!.splDb;
    expect(planOf(32, 4)).toEqual(planOf(4));
    expect(planOf(4, 8)).toEqual(planOf(4));
    expect(planOf(32)).not.toEqual(planOf(4));
  });

  it('are the same in the first map as in a later one, and after another project', () => {
    const speakers = getBuiltinSpeakerMap();
    const first = evaluatePlanGrid(club(), speakers, 2).splDb;
    evaluatePlanGrid({ ...club(), broadbandPrecision: 32 }, speakers, 2);
    evaluatePlanGrid(getDemoPresetById('theater-raked-balcony').createScene(), speakers, 2);
    expect(evaluatePlanGrid(club(), speakers, 2).splDb).toEqual(first);
  });
});
