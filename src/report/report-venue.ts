// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Sections of the report about the venue: conditions, coverage, zones and microphones. */

import { formatShort } from '../model/format-number.js';
import { computeSpeedOfSoundMpS } from 'stagebus/acoustics';
import { formatBandText, levelUnit } from '../export/picture-caption.js';
import {
  formatPlaneNumber,
  formatSectionAngle,
  resolveSectionPlane,
  type SectionPlane,
} from '../model/section-plane.js';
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
    ...[s.xStart, s.xEnd, s.yCenter, s.widthStart, s.widthEnd, s.zStart, s.zEnd, s.earHeightM].map(
      two,
    ),
  ]);
  return [plainTable(columns, rows)];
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
