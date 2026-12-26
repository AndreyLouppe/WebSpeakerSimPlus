// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Sections of the report about the venue: conditions, coverage, zones and microphones. */

import { formatShort } from '../model/format-number.js';
import { computeSpeedOfSoundMpS } from 'stagebus/acoustics';
import { describeMicrophoneGap, describePrecision } from '../ui/topbar/precision-options.js';
import { formatBandText, levelUnit } from '../export/picture-caption.js';
import {
  formatPlaneNumber,
  formatSectionAngle,
  resolveSectionPlane,
  type SectionPlane,
} from '../model/section-plane.js';
import type { AudienceSurface } from '../model/project-types.js';
import { isArcZone, resolveZoneShape } from '../model/zone-geometry.js';
import {
  describeFloor,
  describeVenueCut,
  describeZone,
  describeZoneShape,
} from '../model/zone-text.js';
import { DEFAULT_GROUND_REFLECTOR } from '../physics/transform3d.js';
import {
  formatReportDate,
  itemTable,
  markOff,
  one,
  plainTable,
  two,
  whole,
  withUnit,
} from './report-format.js';
import type { ReportSource, ReportTable } from './report-model.js';

/** Section `project`. */
export function buildProjectTables({ scene, now }: ReportSource): ReportTable[] {
  return [
    itemTable([
      ['Project', scene.name],
      ['Date', formatReportDate(now)],
    ]),
  ];
}

/** Section `conditions`. */
export function buildConditionTables({ scene }: ReportSource): ReportTable[] {
  const { atmosphere, reflectors } = scene;
  const ground = reflectors.find((r) => r.id === DEFAULT_GROUND_REFLECTOR.id);
  return [
    itemTable([
      ['Analysed band', formatBandText(scene)],
      ['Drive offset', withUnit(one(scene.driveOffsetDb), 'dB')],
      ['Temperature', withUnit(one(atmosphere.temperatureCelsius), '°C')],
      ['Relative humidity', withUnit(whole(atmosphere.relativeHumidityPercent), '%')],
      ['Air pressure', withUnit(one(atmosphere.pressureKpa), 'kPa')],
      ['Speed of sound', withUnit(one(computeSpeedOfSoundMpS(atmosphere)), 'm/s')],
      ['Ground reflection', ground?.enabled ? `On, factor ${two(ground.reflectionFactor)}` : 'Off'],
      ['Section plane', describePlane(resolveSectionPlane(scene))],
    ]),
  ];
}

function describePlane({ xM, yM, angleDeg, attachedTo }: SectionPlane): string {
  const through = attachedTo ? ` through ${attachedTo.name}` : '';
  if (angleDeg === 0) return `Y = ${formatShort(yM, 1)} m${through}`;
  const [x, y] = [xM, yM].map(formatPlaneNumber);
  return `${formatSectionAngle(angleDeg)}${through}, X = ${x} m, Y = ${y} m`;
}

/** Section `coverage`. */
export function buildCoverageTables({ scene, snapshot }: ReportSource): ReportTable[] {
  const stats = snapshot.planGrid?.stats;
  const audience = stats && stats.audienceSampleCount > 0 ? stats : null;
  const unit = levelUnit(scene.bandSelection);
  const level = (value: number | null | undefined): string => withUnit(one(value), unit);
  return [
    itemTable([
      ['Mean level', level(audience?.meanAudienceSplDb)],
      ['Lowest level', level(audience?.minAudienceSplDb)],
      ['Highest level', level(audience?.maxAudienceSplDb)],
      ['Standard deviation', withUnit(one(audience?.stdDevAudienceDb), 'dB')],
      ['Within ±3 dB of the mean', withUnit(whole(audience?.homogeneityPlusMinus3DbPercent), '%')],
      ['Mean level on stage', level(stats?.meanStageSplDb)],
      ['Audience minus stage', withUnit(one(audience?.audienceToStageRejectionDb), 'dB')],
      // Here and not under the conditions, which can be left out of the report
      ...(scene.bandSelection.kind === 'single'
        ? []
        : [['Precision', `${describePrecision(scene)}. ${describeMicrophoneGap(scene)}`] as const]),
    ]),
  ];
}

/** Section `zones`. */
export function buildZoneTables({ scene }: ReportSource): ReportTable[] {
  const columns = [
    'Name',
    'Use',
    'X start (m)',
    'X end (m)',
    'Centre Y (m)',
    'Width at start (m)',
    'Width at end (m)',
    'Z start (m)',
    'Z end (m)',
    'Ear height (m)',
  ];
  const rows = scene.surfaces.map((s) => [
    markOff(s.name, !s.enabled),
    s.role === 'stage' ? 'Stage' : 'Audience',
    ...listPlace(s).map(two),
    ...[s.zStart, s.zEnd, s.earHeightM].map(two),
  ]);
  const special = scene.surfaces.filter((s) => describeZone(s) !== null);
  const cut = scene.surfaces.flatMap((s) => {
    const text = describeVenueCut(s, scene.planBounds);
    return text === null ? [] : [`${s.name}: ${text}`];
  });
  const places = plainTable(columns, rows, null, cut.length > 0 ? cut.join(' ') : null);
  if (special.length === 0) return [places];
  const shapeColumns = ['Name', 'Shape', 'Front X, Y (m)', 'Direction', 'Depth (m)', 'Floor'];
  const shapes = special.map((s) => {
    const { front, orientationDeg, depthM } = resolveZoneShape(s);
    return [
      s.name,
      describeZoneShape(s),
      `${two(front.x)}, ${two(front.y)}`,
      formatSectionAngle(orientationDeg),
      two(depthM),
      describeFloor(s),
    ];
  });
  const note =
    'Direction: seen from above, 0° away from the stage, positive towards stage left. Depth and floor: from the front.';
  return [places, plainTable(shapeColumns, shapes, 'Shape, direction and floor', note)];
}

/** X of start and end, Y and both widths; what a turned or curved zone does not have is left out. */
function listPlace(zone: AudienceSurface): (number | null)[] {
  const { xStart, xEnd, yCenter, widthStart, widthEnd } = zone;
  const shape = resolveZoneShape(zone);
  const widths = isArcZone(shape) ? [null, null] : [widthStart, widthEnd];
  const isAlongX = shape.orientationDeg === 0 && !isArcZone(shape);
  return isAlongX ? [xStart, xEnd, yCenter, ...widths] : [null, null, null, ...widths];
}

/** Section `microphones`. */
export function buildMicrophoneTables({ scene, snapshot }: ReportSource): ReportTable[] {
  const columns = [
    'Name',
    'X (m)',
    'Y (m)',
    'Z (m)',
    'Level (dBA)',
    'Level (dBC)',
    'First arrival (ms)',
  ];
  const rows = scene.virtualMics.map((mic) => {
    const response = mic.enabled ? snapshot.virtualMics.find((r) => r.micId === mic.id) : undefined;
    return [
      markOff(mic.name, !mic.enabled),
      two(mic.position.x),
      two(mic.position.y),
      two(mic.position.z),
      one(response?.broadbandSplADb),
      one(response?.broadbandSplCDb),
      two(response?.referenceDelayMs),
    ];
  });
  return [plainTable(columns, rows)];
}
