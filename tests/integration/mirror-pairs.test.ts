// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { DEMO_VENUE_PRESETS } from '../../src/library/demo-presets.js';
import { copyToOtherSide, type SceneObjectRef } from '../../src/model/group-edit.js';
import type { ProjectScene } from '../../src/model/project-types.js';
import { SimulationWorkerEngine } from '../../src/physics/sim-worker-core.js';

const worker = new SimulationWorkerEngine(true);

function planLevels(scene: ProjectScene): Float32Array {
  const response = worker.handleMessage({
    type: 'EVALUATE_SCENE',
    requestId: 1,
    scene,
    planStepM: 1.5,
    sectionStepM: 1.0,
  });
  return Float32Array.from(response!.planGrid!.splDb);
}

describe('F27 AC3: separating the left/right pairs of the demo venues', () => {
  it.each(DEMO_VENUE_PRESETS.map((preset) => [preset.id, preset] as const))(
    'changes no point of the map on %s',
    (_, preset) => {
      const scene = preset.createScene();
      const pairs: SceneObjectRef[] = scene.pointSources
        .filter((s) => s.mirrorLeftRight)
        .map(({ id }) => ({ kind: 'point-source', id }));
      expect(pairs.length).toBeGreaterThan(0);
      const separated = copyToOtherSide(scene, pairs).scene;
      expect(separated.pointSources).toHaveLength(scene.pointSources.length + pairs.length);

      const bands = [
        { kind: 'single' as const, frequencyHz: 63 },
        { kind: 'single' as const, frequencyHz: 1000 },
        scene.bandSelection,
      ];
      for (const bandSelection of bands) {
        const before = planLevels({ ...scene, bandSelection });
        const after = planLevels({ ...separated, bandSelection });
        expect(after).toHaveLength(before.length);
        const worst = before.reduce((max, v, i) => Math.max(max, Math.abs(after[i] - v)), 0);
        expect(worst).toBeLessThanOrEqual(0.001);
      }
    },
  );
});
