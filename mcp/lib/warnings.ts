// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Likely mistakes in a project: things the app accepts without a word and that spoil the figures. */

import type { SpeakerDefinition } from '../../src/library/speaker-schema.js';
import type { DspGroup, ProjectScene } from '../../src/model/project-types.js';
import { short } from './format.js';
import { earHeightAt } from './edit.js';
import type { Project } from './project-file.js';

/** Lists the likely mistakes of a project, the gravest first. */
export function findWarnings(project: Project): string[] {
  const { scene, speakers } = project;
  return [
    ...findSilentSources(scene, speakers),
    ...findZoneProblems(scene),
    ...findPlacementProblems(scene, speakers),
    ...findFilterProblems(scene, speakers),
  ];
}

function findSilentSources(
  scene: ProjectScene,
  speakers: ReadonlyMap<string, SpeakerDefinition>,
): string[] {
  const sources = [...scene.pointSources, ...scene.subArrays];
  if (sources.length === 0) return ['No loudspeaker in the project yet.'];

  const groups = new Map(scene.dspGroups.map((group) => [group.id, group]));
  return sources.flatMap((source) => {
    const group = groups.get(source.dspGroupId);
    if (!speakers.has(source.speakerId)) {
      return `${source.id} makes no sound: the loudspeaker "${source.speakerId}" is neither built in nor stored in the file.`;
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
    const halfWidth = Math.max(zone.widthStart, zone.widthEnd) / 2;
    if (halfWidth <= 0) warnings.push(`The zone ${zone.id} has no width.`);
    if (
      Math.min(zone.xStart, zone.xEnd) < plan.xMin - 1e-6 ||
      Math.max(zone.xStart, zone.xEnd) > plan.xMax + 1e-6 ||
      zone.yCenter - halfWidth < plan.yMin - 1e-6 ||
      zone.yCenter + halfWidth > plan.yMax + 1e-6
    ) {
      warnings.push(
        `The zone ${zone.id} goes beyond the venue: that part is not computed. Move the edges with venue.xMin, xMax, yMin, yMax.`,
      );
    }
  }
  return warnings;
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
    ...scene.virtualMics.map(({ id, position }) => ({ id, position })),
  ];
  for (const { id, position: p } of places) {
    if (p.z < 0) warnings.push(`${id} is below the ground (z ${short(p.z)}).`);
    if (p.x < plan.xMin || p.x > plan.xMax || p.y < plan.yMin || p.y > plan.yMax) {
      warnings.push(`${id} is outside the venue: it counts, but the pictures do not show it.`);
    } else if (p.z > section.zMax) {
      warnings.push(`${id} is higher than the venue (venue.zMax ${short(section.zMax)}).`);
    }
  }
  const seen = new Map<string, string>();
  for (const { id, position: p } of [...places].slice(
    0,
    scene.pointSources.length + scene.subArrays.length,
  )) {
    const key = [p.x, p.y, p.z].map((v) => v.toFixed(2)).join(' ');
    const other = seen.get(key);
    if (other) warnings.push(`${other} and ${id} are at the same place.`);
    else seen.set(key, id);
  }

  for (const source of scene.pointSources) {
    const { x, y, z } = source.position;
    const width = speakers.get(source.speakerId)?.dimensionsMeters.width ?? 0;
    if (source.mirrorLeftRight && Math.abs(y) <= 1e-3) {
      warnings.push(`${source.id} is on the axis (y = 0): it has no twin, one loudspeaker only.`);
    } else if (source.mirrorLeftRight && Math.abs(y) * 2 < width * 0.95) {
      warnings.push(
        `${source.id} and its twin overlap: ${short(Math.abs(y) * 2)} m between centres.`,
      );
    }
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
  const sources = [...scene.pointSources, ...scene.subArrays].filter((source) => !source.muted);
  const groupsWith = (category: SpeakerDefinition['category']): DspGroup[] =>
    scene.dspGroups.filter((group) =>
      sources.some(
        (source) =>
          source.dspGroupId === group.id && speakers.get(source.speakerId)?.category === category,
      ),
    );
  const subGroups = groupsWith('subwoofer');
  const topGroups = groupsWith('point-source');
  const warnings: string[] = [];

  for (const group of subGroups) {
    if (group.dsp.lowPass.topology === 'off' && topGroups.length > 0) {
      warnings.push(`The group ${group.id} feeds subwoofers without a low pass.`);
    }
    if (topGroups.includes(group)) {
      warnings.push(`The group ${group.id} feeds subwoofers and full-range loudspeakers together.`);
    }
  }
  for (const group of topGroups) {
    if (
      group.dsp.highPass.topology === 'off' &&
      subGroups.length > 0 &&
      !subGroups.includes(group)
    ) {
      warnings.push(`The group ${group.id} has no high pass, although there are subwoofers.`);
    }
  }
  return warnings;
}
