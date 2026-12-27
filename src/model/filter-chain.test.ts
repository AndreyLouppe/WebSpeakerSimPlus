// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import * as fc from 'fast-check';
import { compileDspChain, evaluateCompiledDspAtFrequency } from 'stagebus/dsp';
import { describe, expect, it } from 'vitest';
import { getDemoPresetById } from '../library/demo-presets.js';
import {
  NEUTRAL_GLOBAL_FILTER,
  compileGroupChain,
  readActiveGlobalFilter,
  readGlobalFilter,
  repairGlobalFilter,
  withGlobalFilter,
} from './filter-chain.js';
import { ProjectStore } from './project-store.js';
import type { ProjectScene } from './project-types.js';

const club = (): ProjectScene => getDemoPresetById('club-cardioid-pa').createScene();
const damaged = (globalFilter: unknown): ProjectScene =>
  ({ ...club(), globalFilter }) as ProjectScene;
const BAND = {
  id: 'a',
  enabled: true,
  type: 'peaking',
  frequencyHz: 100,
  gainDb: 3,
  q: 1,
} as const;

describe('global filter in a project', () => {
  it('AC1: without the field, the chain of a group is the old one to the last bit', () => {
    const scene = club();
    const trim = { gainDb: -1.3, delayMs: 0.7, invertPolarity: true };
    for (const group of scene.dspGroups) {
      expect(compileGroupChain(scene, group, trim)).toEqual(compileDspChain(group.dsp, trim));
      const flat = { ...scene, globalFilter: { eqBands: [{ ...BAND, enabled: false }] } };
      expect(compileGroupChain(flat, group, trim)).toEqual(compileDspChain(group.dsp, trim));
    }
  });

  it('keeps no default, and no field once everything has its default', () => {
    const store = new ProjectStore(club());
    store.updateGlobalFilter({ gainDb: -3 });
    expect(store.scene.globalFilter).toEqual({ gainDb: -3 });
    store.updateGlobalFilter({ bypassed: true });
    expect(store.scene.globalFilter).toEqual({ gainDb: -3, bypassed: true });
    // A frequency that is typed before the slope is chosen must not get lost
    store.updateGlobalFilter({
      gainDb: 0,
      bypassed: false,
      highPass: { topology: 'off', frequencyHz: 35 },
    });
    expect(store.scene.globalFilter).toEqual({ highPass: { topology: 'off', frequencyHz: 35 } });
    store.updateGlobalFilter({ highPass: NEUTRAL_GLOBAL_FILTER.highPass });
    expect('globalFilter' in store.scene).toBe(false);
    store.setGroupBypassed(store.scene.dspGroups[0].id, true);
    store.setGroupBypassed(store.scene.dspGroups[0].id, false);
    expect('bypassed' in store.scene.dspGroups[0]).toBe(false);
  });

  it('counts as absent what cannot be computed', () => {
    for (const nonsense of [
      null,
      'x',
      7,
      [],
      {},
      { gainDb: '3' },
      { gainDb: 1e9 },
      { eqBands: {} },
    ]) {
      expect(readActiveGlobalFilter(damaged(nonsense))).toBeNull();
      expect(readGlobalFilter(damaged(nonsense))).toEqual(NEUTRAL_GLOBAL_FILTER);
    }
    const filter = readGlobalFilter(
      damaged({
        gainDb: -2,
        highPass: { topology: 'constructor', frequencyHz: 50 },
        lowPass: { topology: 'butterworth-24', frequencyHz: null },
        eqBands: [
          BAND,
          { ...BAND, gainDb: 5 },
          null,
          { ...BAND, q: 0 },
          { ...BAND, type: 'toString' },
          { ...BAND, frequencyHz: -5 },
          { ...BAND, id: 4 },
          ...Array.from({ length: 20 }, () => BAND),
        ],
        bypassed: 'yes',
      }),
    );
    expect(filter.gainDb).toBe(-2);
    expect(filter.highPass.topology).toBe('off');
    expect(filter.lowPass.topology).toBe('off');
    expect(filter.eqBands).toHaveLength(8);
    // Edited by their IDs, two of the same would move together
    expect(new Set(filter.eqBands.map(({ id }) => id)).size).toBe(8);
    expect(filter.bypassed).toBe(false);
  });

  it('never gives a level that is no number, whatever the file holds', async () => {
    await fc.assert(
      fc.property(
        fc.record(
          {
            gainDb: fc.anything(),
            highPass: fc.oneof(
              fc.anything(),
              fc.record({ topology: fc.constant('butterworth-24'), frequencyHz: fc.double() }),
            ),
            eqBands: fc.array(
              fc.record({
                ...{ id: fc.string(), enabled: fc.boolean(), type: fc.constant('lowshelf') },
                ...{ frequencyHz: fc.double(), gainDb: fc.double(), q: fc.double() },
              }),
            ),
            bypassed: fc.anything(),
          },
          { requiredKeys: [] },
        ),
        (raw) => {
          const scene = damaged(raw);
          const { re, im } = evaluateCompiledDspAtFrequency(
            compileGroupChain(scene, undefined),
            1000,
          );
          expect(Number.isFinite(re) && Number.isFinite(im)).toBe(true);
          const repaired = repairGlobalFilter(scene);
          expect(readGlobalFilter(repaired)).toEqual(readGlobalFilter(scene));
          expect(repairGlobalFilter(repaired)).toBe(repaired);
        },
      ),
      { examples: [[{ gainDb: -0 }]] },
    );
  });

  it('acts on a loudspeaker without a group, and adds its gain to that of the group', () => {
    const scene = withGlobalFilter(club(), { ...NEUTRAL_GLOBAL_FILTER, gainDb: -6 });
    expect(compileGroupChain(scene, undefined).linearGainSigned).toBeCloseTo(10 ** (-6 / 20), 9);
    const [group] = scene.dspGroups;
    const loud = { ...group, dsp: { ...group.dsp, gainDb: 2 } };
    expect(compileGroupChain(scene, loud, { gainDb: 1 }).linearGainSigned).toBeCloseTo(
      10 ** (-3 / 20),
      9,
    );
  });
});
