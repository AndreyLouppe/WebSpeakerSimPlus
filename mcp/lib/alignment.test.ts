// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { afterAll, describe, expect, it } from 'vitest';
import { Workbench, openInApp, type AlignResult } from '../../tests/parity/F26-mcp-workbench.js';
import { DEMO_VENUE_PRESETS } from '../../src/library/demo-presets.js';
import { computeGroupAlignmentPreview } from '../../src/physics/group-alignment.js';

describe('align_groups for two groups and the button of the app (F28 AC6)', () => {
  const bench = new Workbench();
  afterAll(() => bench.dispose());

  it.each(DEMO_VENUE_PRESETS.map(({ id }) => id))('give the same setting in %s', async (preset) => {
    const file = `${preset}.wss-project.json`;
    await bench.call('create_project', { project: file, from: preset });
    const { scene, speakers } = openInApp(bench.text(file));
    const ids = scene.dspGroups.map(({ id }) => id);

    for (const mic of scene.virtualMics) {
      for (const [reference, target] of ids.flatMap((a) => ids.map((b) => [a, b]))) {
        if (reference === target) continue;
        const app = computeGroupAlignmentPreview(
          scene,
          speakers,
          reference,
          target,
          mic.position,
          null,
        );
        const result = await bench.run<AlignResult>('align_groups', {
          project: file,
          at: mic.id,
          groups: [reference, target],
          method: app.frequencyHz === null ? 'arrival' : 'phase',
        });
        const [a, b] = [reference, target].map((id) => ({
          delayMs: result.set[`${id}.dsp.delayMs`] as number,
          invertPolarity: result.set[`${id}.dsp.invertPolarity`] as boolean,
        }));
        // The tool keeps the group that arrives last, the button the reference: only what is between
        // the groups is the same. Two delays rounded, and a search that starts from the other group.
        const gapMs = app.after!.target.delayMs - app.after!.reference.delayMs;
        expect(Math.abs(b.delayMs - a.delayMs - gapMs)).toBeLessThan(0.021);
        expect(b.invertPolarity !== a.invertPolarity).toBe(
          app.after!.target.invertPolarity !== app.after!.reference.invertPolarity,
        );
        if (app.frequencyHz !== null && app.loss) {
          const [{ crossoverHz, lossBeforeDb, lossAfterDb }] = result.pairs;
          expect(crossoverHz).toBe(app.frequencyHz);
          expect(app.loss.beforeDb).toBeCloseTo(lossBeforeDb, 9);
          expect(Math.abs(app.loss.afterDb - lossAfterDb)).toBeLessThan(0.001);
        }
      }
    }
  });
});
