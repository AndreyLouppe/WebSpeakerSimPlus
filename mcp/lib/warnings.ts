// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Likely mistakes in a project: things the app accepts without a word and that spoil the figures. */

import type { SpeakerDefinition } from '../../src/library/speaker-schema.js';
import { readGroupDsp } from '../../src/model/filter-chain.js';
import { readLineArrays } from '../../src/model/line-arrays.js';
import { listSources, listSpeakerIds } from '../../src/model/object-sets.js';
import {
  evaluateSurfaceListenerZ,
  type DspGroup,
  type ProjectScene,
} from '../../src/model/project-types.js';
import {
  isArcZone,
  listOverlaps,
  readBreaks,
  resolveZoneShape,
  worldToZone,
} from '../../src/model/zone-geometry.js';
import { describeVenueCut } from '../../src/model/zone-text.js';
import { computeLineArrayFigures } from '../../src/physics/line-array-figures.js';
import { expandSceneRadiators } from '../../src/physics/radiator-expander.js';
import { checkSubArrayFit } from '../../src/physics/sub-array-designer.js';
import type { Vec3 } from '../../src/physics/transform3d.js';
import { listZoneCells } from './coverage.js';
import { earHeightAt } from './edit.js';
import { short } from './format.js';
import type { Project } from './project-file.js';

/** Two zones this far apart in height are a floor and its balcony. */
const BALCONY_HEIGHT_M = 2;
/** A box this close to the front edge of a zone stands in front of the listeners, not among them. */
const FRONT_EDGE_M = 0.5;

/** A source, with the place of each of its boxes that make a sound: twin and sub array included. */
interface SourceBoxes {
  readonly id: string;
  readonly places: readonly Vec3[];
}

/** Lists the likely mistakes of a project, the gravest first. */
export function findWarnings(project: Project): string[] {
  const { scene, speakers } = project;
  const radiators = expandSceneRadiators({ ...scene, reflectors: [] }, speakers);
  // One place for each cabinet, however many sources it has
  const boxes = [...new Map(radiators.map((box) => [box.boxId, box])).values()];
  const sources = listSources(scene).map(({ id }) => ({
    id,
    places: boxes
      .filter(
        ({ boxId }) =>
          boxId === id || boxId.startsWith(`${id}:`) || boxId.startsWith(`${id}-mirror:`),
      )
      .map(({ position }) => position),
  }));
  return [
    ...findSilentSources(scene, speakers),
    ...findZoneProblems(scene),
    ...findPlacementProblems(scene, speakers),
    ...findSubArrayProblems(scene, speakers),
    ...findLineArrayProblems(scene, speakers),
    ...findBoxesInOnePlace(sources),
    ...findBoxesAmongListeners(scene, sources),
    ...findFilterProblems(scene, speakers),
  ];
}

function findSilentSources(
  scene: ProjectScene,
  speakers: ReadonlyMap<string, SpeakerDefinition>,
): string[] {
  const sources = listSources(scene);
  if (sources.length === 0) return ['No loudspeaker in the project yet.'];

  const groups = new Map(scene.dspGroups.map((group) => [group.id, group]));
  return sources.flatMap((source) => {
    const group = groups.get(source.dspGroupId);
    const speakerIds = listSpeakerIds(source);
    // Of a line array that lacks some of its loudspeakers, the others play
    if (!speakerIds.some((id) => speakers.has(id))) {
      return `${source.id} makes no sound: the loudspeaker "${speakerIds[0]}" is neither built in nor stored in the file.`;
    }
    if (source.muted) return `${source.id} is muted.`;
    if (!group)
      return `${source.id} is not filtered: its group "${source.dspGroupId}" does not exist.`;
    return group.dsp.muted ? `${source.id} makes no sound: its group ${group.id} is muted.` : [];
  });
}

function findZoneProblems(scene: ProjectScene): string[] {
  const { planBounds: plan } = scene;
  const warnings: string[] = [];
  if (!scene.surfaces.some((zone) => zone.enabled && zone.role === 'audience')) {
    warnings.push('No audience zone: there is nothing to judge the coverage on.');
  }
  for (const zone of scene.surfaces) {
    if (!zone.enabled) {
      warnings.push(`The zone ${zone.id} is disabled.`);
      continue;
    }
    const shape = resolveZoneShape(zone);
    if (!isArcZone(shape) && Math.max(zone.widthStart, zone.widthEnd) <= 0) {
      warnings.push(`The zone ${zone.id} has no width.`);
    }
    const unused = readBreaks(zone).filter(({ d }) => d < 0 || d > shape.depthM);
    if (unused.length > 0) {
      const places = unused.map(({ d }) => short(d)).join(', ');
      warnings.push(
        `The zone ${zone.id} is ${short(shape.depthM)} m deep: its breaks at d = ${places} m count for nothing.`,
      );
    }
    const cut = describeVenueCut(zone, plan);
    if (cut) warnings.push(`The zone ${zone.id}: ${cut} Edges: venue.xMin, xMax, yMin, yMax.`);
  }
  for (const { ids, areaM2 } of listOverlaps(scene)) {
    const [a, b] = ids.map((id) => scene.surfaces.find((zone) => zone.id === id)!);
    const apartM = Math.abs(a.zStart + a.zEnd - b.zStart - b.zEnd) / 2;
    // A balcony over the floor is meant
    if (a.role !== 'audience' || b.role !== 'audience' || apartM > BALCONY_HEIGHT_M) continue;
    warnings.push(
      `The zones ${a.id} and ${b.id} share ${short(areaM2)} m²: there, only the higher one counts.`,
    );
  }
  const enabled = scene.surfaces.filter((zone) => zone.enabled).map((zone) => zone.id);
  for (const [id, points] of listZoneCells(scene, enabled).zones) {
    if (points.length === 0) {
      warnings.push(`The zone ${id} counts for nothing: no point of the map is in it.`);
    }
  }
  return warnings;
}

/** Boxes of two sources in one place: a copy, or a left and a right that both have a twin. */
function findBoxesInOnePlace(sources: readonly SourceBoxes[]): string[] {
  const owners = new Map<string, string>();
  const pairs = new Set<string>();
  for (const { id, places } of sources) {
    for (const { x, y, z } of places) {
      const place = [x, y, z].map((value) => value.toFixed(2)).join(' ');
      const owner = owners.get(place) ?? id;
      if (owner !== id) pairs.add(`${owner} and ${id} have a box in the same place.`);
      owners.set(place, owner);
    }
  }
  return [...pairs];
}

function findSubArrayProblems(
  scene: ProjectScene,
  speakers: ReadonlyMap<string, SpeakerDefinition>,
): string[] {
  return scene.subArrays.flatMap((subArray) => {
    const { id, speakerId } = subArray;
    const box = speakers.get(speakerId)?.dimensionsMeters;
    if (!box) return [];
    const { spacingGapM, depthGapM, layerGapM, undersideM } = checkSubArrayFit(subArray, box);
    const problems: string[] = [];
    if (spacingGapM !== null && spacingGapM < -0.001) {
      problems.push(
        `Boxes of ${id} overlap by ${short(-spacingGapM)} m: raise its spacing or width.`,
      );
    }
    if (depthGapM !== null && depthGapM < -0.001) {
      problems.push(
        `Front and back boxes of ${id} overlap by ${short(-depthGapM)} m: raise cardioidDepthOffsetM.`,
      );
    }
    if (layerGapM !== null && layerGapM < -0.001) {
      problems.push(
        `Boxes of ${id} overlap by ${short(-layerGapM)} m in height, as in old projects: set ${id}.boxesPerColumn to 1.`,
      );
    }
    if (undersideM < -0.01) {
      problems.push(
        `${id} is ${short(-undersideM)} m into the ground: origin.z is the centre of its lowest box.`,
      );
    }
    return problems;
  });
}

/** What the inspector of the app says about a line array, with its ID. */
function findLineArrayProblems(
  scene: ProjectScene,
  speakers: ReadonlyMap<string, SpeakerDefinition>,
): string[] {
  return readLineArrays(scene).flatMap((array) =>
    computeLineArrayFigures(array, speakers, scene).warnings.map(
      (warning) => `${array.id}: ${warning}`,
    ),
  );
}

/** Boxes on the floor of the audience, lower than the ears: a wrong origin or orientation, mostly. */
function findBoxesAmongListeners(scene: ProjectScene, sources: readonly SourceBoxes[]): string[] {
  const zones = scene.surfaces.filter((zone) => zone.enabled && zone.role === 'audience');
  const isIn = (zone: (typeof zones)[0], { x, y, z }: Vec3): boolean => {
    const earHeight = evaluateSurfaceListenerZ(zone, x, y);
    const isAtEdge = worldToZone(zone, x, y).d < FRONT_EDGE_M;
    return earHeight !== null && z < earHeight && !isAtEdge;
  };
  return sources.flatMap(({ id, places }) =>
    zones.flatMap((zone) => {
      const count = places.filter((place) => isIn(zone, place)).length;
      if (count === 0) return [];
      const who = places.length > 1 ? `${count} of the ${places.length} boxes of ${id}` : id;
      return `${who} ${count > 1 ? 'stand' : 'stands'} among the listeners of the zone ${zone.id}.`;
    }),
  );
}

function findPlacementProblems(
  scene: ProjectScene,
  speakers: ReadonlyMap<string, SpeakerDefinition>,
): string[] {
  const { planBounds: plan, sectionBounds: section } = scene;
  const warnings: string[] = [];
  const places = [
    ...scene.pointSources.map(({ id, position }) => ({ id, position })),
    ...scene.subArrays.map(({ id, origin }) => ({ id, position: origin })),
    ...readLineArrays(scene).map(({ id, position }) => ({ id, position })),
    ...scene.virtualMics.map(({ id, position }) => ({ id, position })),
  ];
  for (const { id, position: p } of places) {
    if (p.z < 0) warnings.push(`${id} is below the ground (z ${short(p.z)}).`);
    if (p.x < plan.xMin || p.x > plan.xMax || p.y < plan.yMin || p.y > plan.yMax) {
      warnings.push(`${id} is outside the venue: it counts, but stands outside the pictures.`);
    } else if (p.z > section.zMax) {
      warnings.push(`${id} is higher than the venue (venue.zMax ${short(section.zMax)}).`);
    }
  }
  for (const source of [...scene.pointSources, ...readLineArrays(scene)]) {
    const { y } = source.position;
    const widths = listSpeakerIds(source).map(
      (id) => speakers.get(id)?.dimensionsMeters.width ?? 0,
    );
    const width = Math.max(...widths);
    if (source.mirrorLeftRight && Math.abs(y) <= 1e-3) {
      warnings.push(
        `${source.id} is on the axis (y = 0): it has no twin, one ${'boxes' in source ? 'line array' : 'loudspeaker'} only.`,
      );
    } else if (source.mirrorLeftRight && Math.abs(y) * 2 < width * 0.95) {
      warnings.push(
        `${source.id} and its twin overlap: ${short(Math.abs(y) * 2)} m between centres.`,
      );
    }
  }
  for (const source of scene.pointSources) {
    const { x, y, z } = source.position;
    if (source.orientation.tiltDeg > 2 && z > earHeightAt(scene, x + 5, y) + 0.5) {
      warnings.push(
        `${source.id} aims up (tiltDeg ${short(source.orientation.tiltDeg)}) from above the listeners: negative values aim down.`,
      );
    }
  }
  return warnings;
}

function findFilterProblems(
  scene: ProjectScene,
  speakers: ReadonlyMap<string, SpeakerDefinition>,
): string[] {
  const sources = listSources(scene).filter((source) => !source.muted);
  const groupsWith = (category: SpeakerDefinition['category']): DspGroup[] =>
    scene.dspGroups.filter((group) =>
      sources.some(
        (source) =>
          source.dspGroupId === group.id &&
          listSpeakerIds(source).some((id) => speakers.get(id)?.category === category),
      ),
    );
  const subGroups = groupsWith('subwoofer');
  const topGroups = groupsWith('point-source');
  const warnings: string[] = [];

  for (const group of subGroups) {
    if (readGroupDsp(group).lowPass.topology === 'off' && topGroups.length > 0) {
      warnings.push(`The group ${group.id} feeds subwoofers without a low pass.`);
    }
    if (topGroups.includes(group)) {
      warnings.push(`The group ${group.id} feeds subwoofers and full-range loudspeakers together.`);
    }
  }
  for (const group of topGroups) {
    if (
      readGroupDsp(group).highPass.topology === 'off' &&
      subGroups.length > 0 &&
      !subGroups.includes(group)
    ) {
      warnings.push(`The group ${group.id} has no high pass, although there are subwoofers.`);
    }
  }
  return warnings;
}
