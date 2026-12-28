// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * What the reference tests of F15 leave out: levels of real loudspeakers against those of the maps, the
 * tables and the boxes kept between two settings, places on several zones, and unusual arrays.
 */

import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { getBuiltinSpeakerMap } from '../library/builtin-speakers.js';
import { DEMO_VENUE_PRESETS } from '../library/demo-presets.js';
import type { SpeakerDefinition } from '../library/speaker-schema.js';
import type { AudienceSurface, LineArrayInstance, ProjectScene } from '../model/project-types.js';
import {
  evaluateSplay,
  listSplayPlaces,
  proposeSplay,
  type SplayFigures,
  type SplayPlace,
} from './auto-splay.js';
import { synthesizeParametricBalloon } from './directivity-balloon.js';
import { SplaySolver } from './splay-level.js';
import { findSplayObstacle, listSplayRemarks } from './splay-texts.js';
import { evaluatePointLevels } from './summation-solver.js';

// A search takes a second, and more next to the other tests
vi.setConfig({ testTimeout: 30_000 });

const SMALL = 'builtin-line-8-100';
const LARGE = 'builtin-line-12-90';
const club = DEMO_VENUE_PRESETS[0].createScene();
const GROUP = club.dspGroups[0];

const zone = (
  id: string,
  xStart: number,
  xEnd: number,
  patch: Partial<AudienceSurface> = {},
): AudienceSurface => ({
  id,
  name: id,
  role: 'audience',
  enabled: true,
  xStart,
  xEnd,
  yCenter: 0,
  widthStart: 20,
  widthEnd: 20,
  zStart: 0,
  zEnd: 0,
  earHeightM: 1.65,
  ...patch,
});

function arrayOf(
  gaps: readonly number[],
  patch: Partial<LineArrayInstance> = {},
  ids: readonly string[] = [SMALL],
): LineArrayInstance {
  return {
    id: 'main',
    name: 'Main',
    dspGroupId: GROUP.id,
    setup: 'flown',
    position: { x: 0, y: 0, z: 6 },
    azimuthDeg: 0,
    tiltDeg: -5,
    mirrorLeftRight: false,
    trimGainDb: 0,
    trimDelayMs: 0,
    invertPolarity: false,
    muted: false,
    boxes: [0, ...gaps].map((splayDeg, i) => ({ speakerId: ids[i % ids.length], splayDeg })),
    ...patch,
  };
}

const sceneOf = (
  array: LineArrayInstance,
  surfaces: readonly AudienceSurface[],
  dsp: Partial<typeof GROUP.dsp> = {},
): ProjectScene => ({
  ...club,
  reflectors: [],
  pointSources: [],
  subArrays: [],
  surfaces,
  lineArrays: [array],
  dspGroups: [{ ...GROUP, dsp: { ...GROUP.dsp, ...dsp } }],
});

/** Mean levels of the four bands by the solver of the maps, tone by tone. */
function mapLevels(
  scene: ProjectScene,
  speakers: ReadonlyMap<string, SpeakerDefinition>,
  places: readonly SplayPlace[],
): number[][] {
  return [1000, 2000, 4000, 8000].map((centerHz) => {
    const energies = new Float64Array(places.length);
    for (let i = -2; i <= 2; i++) {
      const levels = evaluatePointLevels(
        {
          ...scene,
          bandSelection: {
            kind: 'single',
            frequencyHz: centerHz * 2 ** (i / 15),
            bandwidthOctaves: 0,
          },
        },
        speakers,
        places.map(({ point }) => point),
      );
      levels.forEach((db, p) => (energies[p] += 10 ** (db / 10) / 5));
    }
    return Array.from(energies, (energy) => 10 * Math.log10(energy));
  });
}

function expectAsMaps(figures: SplayFigures, levels: readonly (readonly number[])[]): void {
  figures.bands.forEach(({ meanDb, spreadDb, weakest }, band) => {
    const own = levels[band];
    const mean = own.reduce((sum, db) => sum + db, 0) / own.length;
    const spread = Math.sqrt(own.reduce((sum, db) => sum + (db - mean) ** 2, 0) / own.length);
    // The maps store frequencies and levels in 32 bits
    expect(Math.abs(meanDb - mean), `band ${band} mean`).toBeLessThan(0.02);
    expect(Math.abs(spreadDb - spread), `band ${band} spread`).toBeLessThan(0.02);
    expect(Math.abs(weakest.db - Math.min(...own)), `band ${band} weakest`).toBeLessThan(0.05);
  });
}

/** A loudspeaker whose phase depends on the direction, as an imported one may have. */
function withPhase(speaker: SpeakerDefinition): SpeakerDefinition {
  const { balloon } = speaker;
  const angles = balloon.polarAnglesDeg.length;
  return {
    ...speaker,
    balloon: {
      ...balloon,
      offAxisPhaseRad: balloon.attenuationDb.map((_, i) => ((i % angles) / angles) * 3),
    },
  };
}

describe('levels as in the maps', () => {
  const builtin = getBuiltinSpeakerMap();
  const small = builtin.get(SMALL) as SpeakerDefinition;
  /** Quieter upwards than downwards, as a horn that looks down. */
  const leaning: SpeakerDefinition = {
    ...small,
    id: 'leaning',
    balloon: synthesizeParametricBalloon({
      category: 'point-source',
      horizontalDispersionDeg: 90,
      verticalDispersionDeg: 40,
      asymmetricVerticalDeg: { upDeg: 10, downDeg: 50 },
      cabinetWidthM: 0.4,
      cabinetHeightM: 0.25,
      lowCutHz: 60,
      highCutHz: 18_000,
    }),
  };
  const speakers = new Map([
    ...builtin,
    ['phase', { ...withPhase(small), id: 'phase' }],
    ['deep', { ...withPhase(small), id: 'deep', soundOffsetM: { x: -0.4, y: 0, z: 0.05 } }],
    [leaning.id, leaning],
  ]);
  const highPass = { topology: 'linkwitz-riley-24', frequencyHz: 1500 } as const;
  const top = [...builtin.keys()].find((id) => id.startsWith('builtin-top')) as string;

  it.each([
    ['one loudspeaker', arrayOf([1, 2, 4, 8])],
    ['two kinds and one without waveguide', arrayOf([1, 2, 4, 8], {}, [LARGE, SMALL, top])],
    ['a phase for each direction', arrayOf([1, 2, 4], {}, ['phase', SMALL])],
    ['the sound far behind the front', arrayOf([10, 15], {}, ['deep', SMALL])],
    ['another pattern upwards than downwards', arrayOf([5, 10], {}, ['leaning'])],
    [
      'stacked, turned, with gains',
      arrayOf([2, 3], {
        setup: 'stacked',
        position: { x: -2, y: 1, z: 0.4 },
        azimuthDeg: 20,
        tiltDeg: 3,
        trimGainDb: -3,
        trimDelayMs: 4,
        invertPolarity: true,
        boxes: [0, 2, 3].map((splayDeg, i) => ({ speakerId: SMALL, splayDeg, gainDb: -i })),
      }),
    ],
    // Some places lie behind the lower boxes, and closer than the maps count
    ['ears among the boxes', arrayOf([10, 10, 10], { position: { x: 0, y: 0, z: 2 }, tiltDeg: 0 })],
  ])('%s', (_name, array) => {
    const scene = sceneOf(array, [zone('a', -3, 25, { zEnd: 2 })], { highPass, delayMs: 3 });
    const places = listSplayPlaces(scene, array, ['a']);
    expect(places.length).toBeGreaterThan(40);
    expectAsMaps(evaluateSplay(scene, array, speakers, places), mapLevels(scene, speakers, places));
  });

  it('a muted group is judged like a heard one', () => {
    const array = arrayOf([1, 2]);
    const surfaces = [zone('a', 3, 20)];
    const places = listSplayPlaces({ surfaces }, array, ['a']);
    const heard = evaluateSplay(sceneOf(array, surfaces), array, speakers, places);
    const muted = sceneOf({ ...array, muted: true }, surfaces, { muted: true });
    expect(evaluateSplay(muted, array, speakers, places)).toEqual(heard);
  });

  it.each(['flown', 'stacked'] as const)(
    '%s: boxes that stay give the same as all anew',
    (setup) => {
      const array = arrayOf([0, 0, 0, 0], { setup, position: { x: 0, y: 0, z: 3 } });
      const scene = sceneOf(array, [zone('a', 2, 25)]);
      const places = listSplayPlaces(scene, array, ['a']);
      const solver = new SplaySolver(scene, array, speakers, places);
      const settings: [number, number[]][] = [
        [-4, [1, 2, 3, 4]],
        [-4, [1, 2, 3, 4.5]],
        [-4, [1.5, 2, 3, 4]],
        [-4, [1, 2.5, 2.5, 4]],
        [-4.5, [1, 2, 3, 4]],
        [-4, [1, 2, 3, 4]],
      ];
      for (const [keptTilt, keptGaps] of settings) {
        solver.keep(keptTilt, keptGaps);
        for (const [tiltDeg, gapsDeg] of settings) {
          const fresh = new SplaySolver(scene, array, speakers, places).evaluate(tiltDeg, gapsDeg);
          expect(solver.evaluate(tiltDeg, gapsDeg).cost).toBeCloseTo(fresh.cost, 9);
        }
      }
    },
  );
});

describe('places', () => {
  const array = arrayOf([1]);
  const list = (...surfaces: AudienceSurface[]): (readonly [number, number])[] =>
    listSplayPlaces(
      { surfaces },
      array,
      surfaces.map(({ id }) => id),
    ).map(({ distanceM, point }) => [distanceM, point.z] as const);

  it('counts the edge of two zones once, and both sides of a step between them', () => {
    expect(list(zone('a', 3, 4), zone('b', 4, 5)).map(([d]) => d)).toEqual([3, 3.5, 4, 4.5, 5]);
    const step = list(zone('a', 3, 4), zone('b', 4, 4.5, { zStart: 1, zEnd: 1 }));
    expect(step.filter(([d]) => d === 4)).toEqual([
      [4, 1.65],
      [4, 2.65],
    ]);
  });

  it('hears a balcony and the seats under it', () => {
    const balcony = zone('balcony', 10, 11, { zStart: 5, zEnd: 5 });
    expect(list(zone('a', 9.5, 10.5), balcony).map(([d, z]) => `${d}/${z}`)).toEqual([
      '9.5/1.65',
      '10/1.65',
      '10/6.65',
      '10.5/1.65',
      '10.5/6.65',
      '11/6.65',
    ]);
  });

  it('takes audience only, and a ring where the axis crosses it', () => {
    expect(list(zone('stage', 3, 5, { role: 'stage' }))).toEqual([]);
    const ring = zone('ring', 6, 8, { shape: 'ring', sweepDeg: 180, innerRadiusM: 4 });
    const distances = list(ring).map(([d]) => d);
    expect(distances).toEqual([6, 6.5, 7, 7.5, 8]);
  });
});

describe('proposals', () => {
  const speakers = getBuiltinSpeakerMap();
  const options = { zoneIds: ['a'], strategy: 'free', keepTilt: false } as const;

  it('does not stop at the first best setting on a deep audience', () => {
    // From the best spiral and a straight array alone, the search ends at −48.58
    const array = arrayOf(new Array<number>(11).fill(0), { position: { x: 0, y: 0, z: 8 } });
    const scene = sceneOf(array, [zone('a', 3, 60)]);
    const spiral = proposeSplay(scene, array, speakers, { ...options, strategy: 'spiral' });
    const free = proposeSplay(scene, array, speakers, options);
    expect((free?.after.cost ?? 0) - (spiral?.after.cost ?? 0)).toBeLessThan(-1.3);
  });

  it('searches from the present angles too', () => {
    const costFrom = (present: readonly number[], tiltDeg: number): number => {
      const array = arrayOf(present, { tiltDeg, position: { x: 0, y: 0, z: 8 } });
      const scene = sceneOf(array, [zone('a', 3, 60)]);
      return proposeSplay(scene, array, speakers, options)?.after.cost ?? 0;
    };
    const gaps = [0.5, 0.5, 2, 3, 3, 4, 5, 5.5, 6, 6.5, 8];
    expect(costFrom(gaps, -7)).toBeLessThan(costFrom(new Array<number>(11).fill(0), 0) - 0.01);
  });

  it('proposes a smaller angle than the one above only where the box itself allows no more', async () => {
    // The limits differ from box to box, so that a lower gap may allow less than the one above it
    const small = speakers.get(SMALL) as SpeakerDefinition;
    const library = new Map(
      [2, 4.3, 7, 10].map((maxSplayDeg) => {
        const id = `max-${maxSplayDeg}`;
        return [id, { ...small, id, maxSplayDeg }] as const;
      }),
    );
    let changed = 0;
    await fc.assert(
      fc.property(
        fc.array(
          fc.record({
            speakerId: fc.constantFrom(...library.keys()),
            splayDeg: fc.integer({ min: 0, max: 48 }).map((n) => n / 4),
          }),
          { minLength: 3, maxLength: 9 },
        ),
        fc.boolean(),
        fc.integer({ min: 2, max: 10 }),
        fc.integer({ min: 8, max: 50 }),
        fc.boolean(),
        (boxes, isStacked, z, far, keepTilt) => {
          const array = arrayOf([], {
            boxes: boxes.map((box, i) => (i === 0 ? { ...box, splayDeg: 0 } : box)),
            setup: isStacked ? 'stacked' : 'flown',
            position: { x: 0, y: 0, z: isStacked ? 0 : z },
          });
          const scene = sceneOf(array, [zone('a', 2, far)]);
          const costs = (['free', 'spiral', 'arcuate'] as const).map((strategy) => {
            const own = { ...options, strategy, keepTilt };
            const proposal = proposeSplay(scene, array, library, own);
            if (!proposal) throw new Error('no proposal');
            if (proposal.array !== array) {
              changed++;
              proposal.array.boxes.slice(1).forEach(({ speakerId, splayDeg }, i, all) => {
                const limits = [speakerId, proposal.array.boxes[i].speakerId].map(
                  (id) => library.get(id)?.maxSplayDeg ?? 0,
                );
                const own = Math.floor(2 * Math.min(...limits)) / 2;
                expect(splayDeg).toBeGreaterThanOrEqual(Math.min(all[i - 1]?.splayDeg ?? 0, own));
                expect(splayDeg).toBeLessThanOrEqual(own);
              });
            }
            return proposal.after.cost;
          });
          expect(costs[0]).toBeLessThanOrEqual(Math.min(...costs) + 1e-5);
        },
      ),
      { numRuns: 25, seed: 1516 },
    );
    expect(changed).toBeGreaterThan(50);
  });

  it('opens several gaps at once where one alone cannot open', () => {
    // With one gap at a time, the search ends at −51.09
    const array = arrayOf(new Array<number>(9).fill(0), {
      tiltDeg: -4,
      position: { x: 0, y: 0, z: 8 },
    });
    const scene = sceneOf(array, [zone('a', 3, 20)]);
    const result = proposeSplay(scene, array, speakers, { ...options, keepTilt: true });
    expect(result?.after.cost).toBeLessThan(-51.6);
  });

  it('keeps a present setting that breaks this rule when it is better', () => {
    // Without the rule, the search ends here; with it, 0.03 higher
    const array = arrayOf([1.5, 0, 0.5, 1.5, 2, 7, 10], { tiltDeg: -6.5 });
    const scene = sceneOf(array, [zone('a', 3, 30)]);
    expect(proposeSplay(scene, array, speakers, options)?.array).toBe(array);
  });

  it('takes present angles off the steps and beyond the limits as they may be', () => {
    const array = arrayOf([0.2, 14, 3.3], { tiltDeg: -30.3 });
    const result = proposeSplay(sceneOf(array, [zone('a', 3, 25)]), array, speakers, options);
    const gaps = result?.array.boxes.slice(1).map(({ splayDeg }) => splayDeg) ?? [];
    expect(gaps.every((gap) => Number.isInteger(2 * gap) && gap <= 10)).toBe(true);
    expect(result?.after.cost).toBeLessThan(result?.before.cost ?? -Infinity);
  });

  it('allows the widest angle of the application when the loudspeaker names none', () => {
    const { maxSplayDeg: _none, ...unlimited } = speakers.get(SMALL) as SpeakerDefinition;
    const library = new Map([[SMALL, unlimited]]);
    const array = arrayOf([0, 0], { position: { x: 0, y: 0, z: 9 } });
    const result = proposeSplay(sceneOf(array, [zone('a', 0, 60)]), array, library, options);
    const widest = Math.max(...(result?.array.boxes.map(({ splayDeg }) => splayDeg) ?? []));
    expect(widest).toBeGreaterThan(10);
    expect(widest).toBeLessThanOrEqual(15);
  });

  it('sets the tilt of a single box, and gives back the same array when nothing is better', () => {
    const array = arrayOf([], { tiltDeg: 0 });
    const scene = sceneOf(array, [zone('a', 3, 25)]);
    for (const strategy of ['free', 'spiral', 'arcuate'] as const) {
      const first = proposeSplay(scene, array, speakers, { ...options, strategy });
      expect(first?.array.tiltDeg).toBeLessThan(0);
      if (!first) continue;
      const again = proposeSplay(scene, first.array, speakers, { ...options, strategy });
      expect(again?.array).toBe(first.array);
      expect(again?.after).toBe(again?.before);
    }
  });

  it('reports a progress that only grows, up to 1', () => {
    const array = arrayOf(new Array<number>(7).fill(1));
    const shares: number[] = [];
    proposeSplay(sceneOf(array, [zone('a', 3, 25)]), array, speakers, options, (share) =>
      shares.push(share),
    );
    expect(shares.length).toBeGreaterThan(8);
    shares.forEach((share, i) => {
      expect(share).toBeGreaterThan(shares[i - 1] ?? 0);
      expect(share).toBeLessThan(1 + 1e-9);
    });
    expect(shares.at(-1)).toBeCloseTo(1, 9);
  });
});

describe('a mixed array with a narrow box at the bottom', () => {
  const builtin = getBuiltinSpeakerMap();
  const small = builtin.get(SMALL);
  if (!small) throw new Error('no box');
  const speakers = new Map(builtin).set('narrow', { ...small, id: 'narrow', maxSplayDeg: 3 });

  it('lets only the angle of that box be smaller than the one above it', () => {
    const array = arrayOf(new Array<number>(7).fill(0), {
      position: { x: 0, y: 0, z: 7 },
      tiltDeg: 0,
      boxes: [...new Array<string>(7).fill(SMALL), 'narrow'].map((speakerId) => ({
        speakerId,
        splayDeg: 0,
      })),
    });
    const scene = sceneOf(array, [zone('a', 4, 40)]);
    const options = { zoneIds: ['a'], strategy: 'free', keepTilt: false } as const;
    const proposal = proposeSplay(scene, array, speakers, options);
    if (!proposal) throw new Error('no proposal');

    const byHand = arrayOf([], {
      ...array,
      tiltDeg: -6,
      boxes: array.boxes.map((box, i) => ({ ...box, splayDeg: [0, 0.5, 1, 1.5, 2, 8, 10, 3][i] })),
    });
    const hand = evaluateSplay(scene, byHand, speakers, listSplayPlaces(scene, array, ['a']));
    expect(proposal.after.cost).toBeLessThan(hand.cost);
    // With every angle held at 3° it was 8 dB and more: no hole is left now
    for (const { meanDb, weakest } of proposal.after.bands) {
      expect(meanDb - weakest.db).toBeLessThan(6);
    }
    const gaps = proposal.array.boxes.slice(1).map(({ splayDeg }) => splayDeg);
    expect(gaps[6]).toBeLessThanOrEqual(3);
    expect(gaps[5]).toBeGreaterThan(3);
    gaps.slice(0, 6).forEach((gap, i) => expect(gap).toBeGreaterThanOrEqual(gaps[i - 1] ?? 0));
  });
});

describe('what is said beside the figures', () => {
  const speakers = getBuiltinSpeakerMap();
  const surfaces = [zone('a', 3, 30)];
  const options = { zoneIds: ['a'], strategy: 'free', keepTilt: false } as const;

  it('names what is in the way', () => {
    const array = arrayOf([1]);
    const scene = sceneOf(array, surfaces);
    const obstacle = (of: LineArrayInstance, patch: Partial<typeof options> | object = {}) =>
      findSplayObstacle(scene, of, speakers, { ...options, ...patch });
    expect(obstacle(array)).toBeNull();
    expect(obstacle(array, { zoneIds: [] })).toBe('No audience zone on the axis of this array');
    expect(obstacle({ ...array, azimuthDeg: 180 })).toMatch(/^No audience zone/);
    expect(obstacle(arrayOf([]), { keepTilt: true })).toMatch(/^One box/);
    expect(obstacle(arrayOf([]))).toBeNull();
    expect(obstacle(arrayOf([1], {}, ['gone']))).toMatch(/library/);
  });

  /** The proposal for `boxes` flown at `heightM` over a flat floor, and what is said of it. */
  function advise(
    boxes: number,
    heightM: number,
    fromM: number,
    toM: number,
    patch: Partial<LineArrayInstance> = {},
    keepTilt = false,
  ) {
    const array = arrayOf(new Array<number>(boxes - 1).fill(0), {
      position: { x: 0, y: 0, z: heightM },
      tiltDeg: 0,
      ...patch,
    });
    const scene = sceneOf(array, [zone('a', fromM, toM)]);
    const chosen = { ...options, keepTilt };
    const proposal = proposeSplay(scene, array, speakers, chosen);
    if (!proposal) throw new Error('no proposal');
    const depths = proposal.after.bands.map(({ meanDb, weakest }) => meanDb - weakest.db);
    const holeDb = Math.max(...depths);
    const band = proposal.after.bands[depths.indexOf(holeDb)];
    return {
      holeDb,
      weakestDb: band.weakest.db,
      atM: band.weakest.distanceM,
      remarks: listSplayRemarks(scene, array, speakers, proposal, chosen),
      proposal,
      again: (): string[] => {
        const next = proposeSplay(scene, proposal.array, speakers, chosen);
        if (!next) throw new Error('no proposal');
        return listSplayRemarks(scene, proposal.array, speakers, next, chosen);
      },
    };
  }

  it('never says higher for a weak place near the array, and what it says helps', () => {
    const weak = advise(3, 10, 4, 40);
    expect(weak.atM).toBeLessThan(13);
    expect(weak.remarks).toEqual([
      expect.stringMatching(/near the array \(4 m\): a lower array, more boxes, or a front fill$/),
    ]);
    expect(advise(3, 8, 4, 40).holeDb).toBeLessThan(weak.holeDb - 0.5);
    expect(advise(5, 10, 4, 40).holeDb).toBeLessThan(weak.holeDb - 0.5);
    // An array that hangs low cannot be lowered
    expect(advise(3, 4, 4, 40).remarks.join()).not.toContain('lower array');
  });

  it('says higher for a weak place far away, which helps there', () => {
    const weak = advise(3, 3, 5, 150);
    expect(weak.atM).toBe(150);
    expect(weak.remarks).toEqual([
      expect.stringMatching(/far from the array \(150 m\): a higher array$/),
    ]);
    expect(advise(3, 5, 5, 150).holeDb).toBeLessThan(weak.holeDb - 2);
    expect(advise(5, 3, 5, 150).weakestDb).toBeGreaterThan(weak.weakestDb + 1);
  });

  it('names a kept tilt first, and an array already as even', () => {
    const kept = advise(8, 7, 4, 40, { tiltDeg: -15 }, true);
    expect(kept.remarks[0]).toMatch(/^With the tilt kept/);
    expect(kept.remarks.at(-1)).toMatch(
      /^With the tilt kept at -15°, the weakest place stays \d+ dB.*may change the tilt$/,
    );
    expect(kept.remarks.join()).not.toContain('higher');
    expect(kept.again()[0]).toBe('With the tilt kept, the present angles are already as even');
    expect(advise(8, 7, 4, 40, { tiltDeg: -15 }).holeDb).toBeLessThan(kept.holeDb - 5);
    expect(advise(3, 10, 4, 40).again()[0]).toBe('The present angles are already as even');
  });

  it('warns of an array too low', () => {
    const { remarks } = advise(3, 2.6, 3, 30, { position: { x: 5, y: 0, z: 2.6 } });
    expect(remarks.join()).toContain('lowest edge');
  });
});
