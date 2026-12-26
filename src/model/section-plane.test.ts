// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** What the reference tests of F09 leave open: texts, stored fields, drags and the edges of the venue. */

import { describe, expect, it } from 'vitest';
import { DEMO_VENUE_PRESETS } from '../library/demo-presets.js';
import { activateMembers } from './object-sets.js';
import { layOutAxis, resolveGridSteps } from '../physics/grid-steps.js';
import { ProjectStore } from './project-store.js';
import type { ProjectScene } from './project-types.js';
import {
  describeSectionPlane,
  formatSectionPlane,
  moveInView,
  placeInView,
  resolveSectionPlane,
  withSectionPlane,
  worldToSection,
} from './section-plane.js';

const planeOf = (store: ProjectStore) => resolveSectionPlane(store.scene);

describe('the plane of the section', () => {
  it('is named by Y at 0°, else by its angle and what it goes through', () => {
    const store = new ProjectStore();
    store.setSliceYM(3.5);
    expect(formatSectionPlane(planeOf(store))).toBe('Y = 3.5 m');
    expect(describeSectionPlane(planeOf(store))).toBe('at Y = 3.5 m');
    store.setSectionPlane({ angleDeg: -7.25, throughXM: -2 });
    expect(formatSectionPlane(planeOf(store))).toBe('−7.25°');
    expect(describeSectionPlane(planeOf(store))).toBe('at −7.25° through X = −2 m, Y = 3.5 m');
    store.attachSection({ kind: 'source', id: 'ps-main-l' });
    expect(formatSectionPlane(planeOf(store))).toBe('−12° · Main L');
    expect(describeSectionPlane(planeOf(store))).toBe('at −12° through Main L');
  });

  it('stores no field that holds a default', () => {
    const store = new ProjectStore();
    const before = store.scene.sectionBounds;
    store.setSectionPlane({ angleDeg: 20, throughXM: 4 });
    expect(store.scene.sectionBounds).toEqual({ ...before, angleDeg: 20, throughXM: 4 });
    store.setSectionPlane({ angleDeg: 360, throughXM: 0 });
    expect(store.scene.sectionBounds).toStrictEqual(before);
  });

  it('moved by its Y alone, one that follows an object becomes free where it was', () => {
    const store = new ProjectStore();
    store.attachSection({ kind: 'source', id: 'ps-main-l' });
    store.updatePointSource('ps-main-l', { position: { x: 3, y: 2, z: 4 } });
    store.setSliceYM(1);
    expect(planeOf(store)).toMatchObject({ xM: 3, yM: 1, angleDeg: -12, attachedTo: null });
  });

  it('attaching to what is not there, or to the same object again, is no step', () => {
    const store = new ProjectStore();
    store.attachSection({ kind: 'mic', id: 'gone' });
    expect(store.canUndo).toBe(false);
    store.attachSection({ kind: 'mic', id: 'mic-foh' });
    const { scene } = store;
    store.attachSection({ kind: 'mic', id: 'mic-foh' });
    expect(store.scene).toBe(scene);
  });

  it('leaves the venue only at an angle or with its object', () => {
    const store = new ProjectStore();
    store.setSliceYM(6);
    store.setVenueBounds({ yMax: 5 });
    expect(planeOf(store).yM).toBe(5);
    store.setSectionPlane({ angleDeg: 45, sliceYM: 9 });
    store.setVenueBounds({ yMax: 4 });
    expect(planeOf(store)).toMatchObject({ yM: 9, angleDeg: 45 });
  });

  it.each([-150, -90, -12, 0, 60, 180])(
    'at %s°, a drag in the section keeps the distance from the plane',
    (angleDeg) => {
      const { scene } = new ProjectStore();
      const plane = resolveSectionPlane(
        withSectionPlane(scene, { angleDeg, throughXM: 3, sliceYM: -2 }),
      );
      const from = { x: 7.3, y: 4.1, z: 2 };
      const to = moveInView('section', plane, from, { u: 5, v: 3 });
      expect(placeInView('section', plane, to).u).toBeCloseTo(5, 9);
      expect(to.z).toBe(3);
      expect(worldToSection(plane, to).offM).toBeCloseTo(worldToSection(plane, from).offM, 9);
    },
  );

  it('has a map of no more points at an angle than at 0°', () => {
    for (const { createScene } of DEMO_VENUE_PRESETS) {
      const scene = createScene();
      const count = (from: ProjectScene): number => {
        const { dMin, dMax, zMin, zMax } = resolveSectionPlane(from);
        const step = resolveGridSteps(from, 'fine').sectionStepM;
        return layOutAxis(dMin, dMax, step).length * layOutAxis(zMin, zMax, step).length;
      };
      for (const angleDeg of [1, 20, 40, 60, 90, -35]) {
        const angled = withSectionPlane(scene, { angleDeg, throughXM: 5 });
        expect(count(angled)).toBeLessThanOrEqual(count(scene) * 1.05);
      }
    }
  });
});

describe('a section that follows an object', () => {
  it('stays on it when a set switches it off', () => {
    const store = new ProjectStore();
    store.attachSection({ kind: 'source', id: 'ps-main-l' });
    const before = planeOf(store);
    const others = store.scene.subArrays.map(({ id }) => id);
    store.updateScene((scene) => activateMembers(scene, 'source', others));
    expect(store.scene.pointSources.find(({ id }) => id === 'ps-main-l')?.muted).toBe(true);
    expect(planeOf(store)).toEqual(before);
  });

  it('is left behind by another file, which has its own', () => {
    const store = new ProjectStore();
    store.attachSection({ kind: 'source', id: 'ps-main-l' });
    const other = new ProjectStore().scene;
    store.replaceProject(withSectionPlane(other, { angleDeg: 40, throughXM: 3, sliceYM: 1 }));
    expect(planeOf(store)).toMatchObject({ angleDeg: 40, xM: 3, yM: 1, attachedTo: null });
    store.replaceProject(other);
    expect(planeOf(store)).toMatchObject({ angleDeg: 0, attachedTo: null });
  });
});
