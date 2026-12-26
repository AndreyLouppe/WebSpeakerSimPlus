// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** The plane of the section, as the tools take it and name it: an object is named by its ID alone. */

import { readLineArrays } from '../../src/model/line-arrays.js';
import type { ProjectScene, SectionAttachment } from '../../src/model/project-types.js';
import {
  resolveSectionPlane,
  withSectionAttachment,
  withSectionPlane,
  type SectionPlane,
} from '../../src/model/section-plane.js';
import { ToolError, listForMessage } from './errors.js';
import { cleanName, short } from './format.js';

/** Where a tool wants the section. */
export interface SectionChoice {
  /** Alone, the plane along X at this y. */
  readonly y?: number | undefined;
  readonly x?: number | undefined;
  readonly angleDeg?: number | undefined;
  /** ID of an object, which gives the place and the angle. */
  readonly through?: string | undefined;
}

/** Lists whose objects a section can follow. */
const KINDS = {
  pointSources: 'source',
  subArrays: 'array',
  lineArrays: 'line-array',
  virtualMics: 'mic',
  surfaces: 'zone',
} as const;
const LISTS = ['pointSources', 'subArrays', 'lineArrays', 'virtualMics', 'surfaces'] as const;

/** The scene with its section where `choice` wants it; what is absent stays as in the project. */
export function chooseSection(scene: ProjectScene, choice: SectionChoice): ProjectScene {
  const { y, x, angleDeg, through } = choice;
  const hasPlace = [y, x, angleDeg].some((value) => value !== undefined);
  if (through !== undefined) {
    if (hasPlace) {
      throw new ToolError(
        'The section goes either through an object, at the angle of the object, or through a place at an angle: give one of them.',
      );
    }
    return withSectionAttachment(scene, findSectionObject(scene, through));
  }
  if (!hasPlace) return scene;
  if (x === undefined && angleDeg === undefined) {
    return withSectionPlane(scene, { sliceYM: y, angleDeg: 0, throughXM: 0 });
  }
  return withSectionPlane(scene, { sliceYM: y, angleDeg, throughXM: x });
}

function listObjects(
  scene: ProjectScene,
  list: (typeof LISTS)[number],
): readonly { readonly id: string }[] {
  return list === 'lineArrays' ? readLineArrays(scene) : scene[list];
}

/** The object with this ID, or `<list>:<id>` when an ID is used in several lists. */
export function findSectionObject(scene: ProjectScene, name: string): SectionAttachment {
  const objects = LISTS.flatMap((list) =>
    listObjects(scene, list).map(({ id }) => ({ list, ref: { kind: KINDS[list], id } })),
  );
  const found = objects.filter(({ list, ref }) => name === ref.id || name === `${list}:${ref.id}`);
  if (found.length === 1) return found[0].ref;
  if (found.length > 1) {
    const names = found.map(({ list, ref }) => `${list}:${ref.id}`);
    throw new ToolError(`"${name}" is the ID of several objects: ${names.join(', ')}.`);
  }
  throw new ToolError(
    `The section cannot go through "${name}": no loudspeaker, array, microphone or zone has this ID. ` +
      `IDs: ${listForMessage(objects.map(({ ref }) => ref.id))}.`,
  );
}

/** ID of the object that the section follows, or ''. */
export function nameSectionObject(scene: ProjectScene): string {
  const { attachedTo } = resolveSectionPlane(scene);
  if (!attachedTo) return '';
  const { kind, id } = attachedTo;
  const isShared = LISTS.filter((list) =>
    listObjects(scene, list).some((object) => object.id === id),
  );
  const own = isShared.find((list) => KINDS[list] === kind);
  return isShared.length > 1 ? `${own}:${id}` : id;
}

/** Where the section lies, after "section": `at y 3.5 m`, `at -12° through x 0.4, y 4.5 m, following tops (Main L)`. */
export function describeSection(scene: ProjectScene): string {
  const { xM, yM, angleDeg, attachedTo } = resolveSectionPlane(scene);
  const followed = attachedTo
    ? `, following ${nameSectionObject(scene)} (${cleanName(attachedTo.name, 40)})`
    : '';
  if (angleDeg === 0) return `at y ${short(yM)} m${followed}`;
  return `at ${short(angleDeg)}° through x ${short(xM)}, y ${short(yM)} m${followed}`;
}

/** The plane in the data of an answer. */
export function sectionData(scene: ProjectScene): object {
  const { xM, yM, angleDeg }: SectionPlane = resolveSectionPlane(scene);
  return { x: xM, y: yM, angleDeg, through: nameSectionObject(scene) || null };
}
