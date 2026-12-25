// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Sections of the report about the loudspeakers and their processing. */

import { computeSpeedOfSoundMpS } from 'stagebus/acoustics';
import { CROSSOVER_TOPOLOGY_OPTIONS, EQ_FILTER_TYPE_OPTIONS } from 'stagebus/audio-ui';
import { DEFAULT_SOURCE_DSP_CONFIG, type CrossoverFilterConfig } from 'stagebus/dsp';
import type { CabinetDimensionsMeters, SpeakerDefinition } from '../library/speaker-schema.js';
import type { DspGroup, ProjectScene, SubArrayInstance } from '../model/project-types.js';
import { formatMirroredSourceLabel } from '../physics/radiator-expander.js';
import { expandSubwooferArray, resolveSubArrayLayout } from '../physics/sub-array-designer.js';
import { DEG_TO_RAD, type EulerOrientationDeg, type Vec3 } from '../physics/transform3d.js';
import { SUB_ARRAY_MODES } from '../ui/inspectors/sub-array-readouts.js';
import { MISSING, asTyped, markOff, one, plainTable, polarity, two } from './report-format.js';
import type { ReportSource, ReportTable } from './report-model.js';

/** A point source this close to the centre line has no mirrored twin, as in the simulation. */
const MIRROR_MIN_Y_M = 1e-3;

const PLACE_COLUMNS = ['X (m)', 'Y (m)', 'Z (m)', 'Azimuth (°)'];
const SETTING_COLUMNS = [
  'Lowest point (m)',
  'Highest point (m)',
  'Gain (dB)',
  'Delay (ms)',
  'Polarity',
  'Total gain (dB)',
  'Total delay (ms)',
  'Total polarity',
];

const PLACE_NOTE = 'X, Y and Z are those of the centre of the box.';
const TOTALS_NOTE =
  'Gain, delay and polarity are those of the box alone. The totals include its DSP group.';
const GROUPS_NOTE =
  'These values are already in the totals of the boxes: set them for the group, or set the totals for each box, never both.';
const UNKNOWN_NOTE =
  'The project does not contain this loudspeaker: it is not in the simulation, and its size is unknown.';
/** The other filters have no gain, even when the project keeps one from before a change of type. */
const TYPES_WITH_GAIN: ReadonlySet<string> = new Set(['peaking', 'lowshelf', 'highshelf']);

/** Heights of the lowest and highest corner of a box centred on `centreZM`. */
export function computeBoxHeightRangeM(
  centreZM: number,
  orientation: EulerOrientationDeg,
  dimensions: CabinetDimensionsMeters,
): { readonly lowestM: number; readonly highestM: number } {
  const tilt = orientation.tiltDeg * DEG_TO_RAD;
  const roll = orientation.rollDeg * DEG_TO_RAD;
  const half =
    0.5 *
    (Math.abs(Math.sin(tilt)) * dimensions.depth +
      Math.abs(Math.cos(tilt) * Math.sin(roll)) * dimensions.width +
      Math.abs(Math.cos(tilt) * Math.cos(roll)) * dimensions.height);
  return { lowestM: centreZM - half, highestM: centreZM + half };
}

interface BoxSettings {
  readonly trimGainDb: number;
  readonly trimDelayMs: number;
  readonly invertPolarity: boolean;
}

/** The columns from the lowest point on: heights, settings of the box, then with its group. */
function settingCells(
  centreZM: number,
  orientation: EulerOrientationDeg,
  speaker: SpeakerDefinition | undefined,
  box: BoxSettings,
  group: DspGroup | undefined,
): string[] {
  const range = speaker
    ? computeBoxHeightRangeM(centreZM, orientation, speaker.dimensionsMeters)
    : null;
  const dsp = group?.dsp ?? DEFAULT_SOURCE_DSP_CONFIG;
  return [
    two(range?.lowestM),
    two(range?.highestM),
    one(box.trimGainDb),
    two(box.trimDelayMs),
    polarity(box.invertPolarity),
    one(box.trimGainDb + dsp.gainDb),
    two(box.trimDelayMs + dsp.delayMs),
    polarity(box.invertPolarity !== dsp.invertPolarity),
  ];
}

function placeCells(position: Vec3, azimuthDeg: number): string[] {
  return [two(position.x), two(position.y), two(position.z), one(azimuthDeg)];
}

function findGroup(scene: ProjectScene, id: string): DspGroup | undefined {
  return scene.dspGroups.find((g) => g.id === id);
}

function speakerName(speaker: SpeakerDefinition | undefined, id: string): string {
  return speaker?.name ?? `Unknown model (${id})`;
}

/** Section `sources`. */
export function buildPointSourceTables({ scene, speakerMap }: ReportSource): ReportTable[] {
  const columns = [
    'Name',
    'Loudspeaker',
    'DSP group',
    ...PLACE_COLUMNS,
    'Tilt (°)',
    'Roll (°)',
    ...SETTING_COLUMNS,
  ];
  const rows = scene.pointSources.flatMap((source) => {
    const speaker = speakerMap.get(source.speakerId);
    const group = findGroup(scene, source.dspGroupId);
    const isOff = source.muted || Boolean(group?.dsp.muted);
    const row = (name: string, position: Vec3, orientation: EulerOrientationDeg): string[] => [
      markOff(name, isOff),
      speakerName(speaker, source.speakerId),
      group?.name ?? MISSING,
      ...placeCells(position, orientation.azimuthDeg),
      one(orientation.tiltDeg),
      one(orientation.rollDeg),
      ...settingCells(position.z, orientation, speaker, source, group),
    ];
    const primary = row(source.name, source.position, source.orientation);
    const { position, orientation } = source;
    if (!source.mirrorLeftRight || Math.abs(position.y) <= MIRROR_MIN_Y_M) return [primary];
    const twin = row(
      formatMirroredSourceLabel(source.name),
      { ...position, y: -position.y },
      { ...orientation, azimuthDeg: -orientation.azimuthDeg, rollDeg: -orientation.rollDeg },
    );
    return [primary, twin];
  });
  const hasUnknown = scene.pointSources.some(({ speakerId }) => !speakerMap.has(speakerId));
  const note = [
    PLACE_NOTE,
    TOTALS_NOTE,
    ...(hasUnknown ? [`Unknown model: ${UNKNOWN_NOTE}`] : []),
  ].join(' ');
  return [plainTable(columns, rows, null, note)];
}

/** Section `sub-arrays`. */
export function buildSubArrayTables(source: ReportSource): ReportTable[] {
  return source.scene.subArrays.map((array) => buildSubArrayTable(source, array));
}

function buildSubArrayTable(
  { scene, speakerMap }: ReportSource,
  array: SubArrayInstance,
): ReportTable {
  const speaker = speakerMap.get(array.speakerId);
  const group = findGroup(scene, array.dspGroupId);
  const isOff = array.muted || Boolean(group?.dsp.muted);
  const boxes = expandSubwooferArray(
    array,
    computeSpeedOfSoundMpS(scene.atmosphere),
    speaker?.dimensionsMeters,
  );
  const { totalBoxes } = resolveSubArrayLayout(array, speaker?.dimensionsMeters);
  const note = [
    speakerName(speaker, array.speakerId),
    SUB_ARRAY_MODES.find((m) => m.value === array.mode)?.label ?? array.mode,
    `${totalBoxes} ${totalBoxes === 1 ? 'box' : 'boxes'}`,
    group?.name ?? MISSING,
  ]
    .join(' · ')
    .concat(`. ${PLACE_NOTE} ${TOTALS_NOTE}`)
    .concat(speaker ? '' : ` ${UNKNOWN_NOTE}`);
  const rows = boxes.map((box) => [
    markOff(box.label, isOff),
    ...placeCells(box.position, box.orientation.azimuthDeg),
    ...settingCells(box.position.z, box.orientation, speaker, box, group),
  ]);
  return plainTable(
    ['Box', ...PLACE_COLUMNS, ...SETTING_COLUMNS],
    rows,
    markOff(array.name, isOff),
    note,
  );
}

function filterText({ topology, frequencyHz }: CrossoverFilterConfig): string {
  if (topology === 'off') return 'Off';
  const label = CROSSOVER_TOPOLOGY_OPTIONS.find((o) => o.value === topology)?.label ?? topology;
  return `${label}, ${asTyped(frequencyHz)} Hz`;
}

/** Section `dsp-groups`. */
export function buildDspGroupTables({ scene }: ReportSource): ReportTable[] {
  const groups = plainTable(
    ['Name', 'Gain (dB)', 'Delay (ms)', 'Polarity', 'High-pass', 'Low-pass'],
    scene.dspGroups.map(({ name, dsp }) => [
      markOff(name, dsp.muted),
      one(dsp.gainDb),
      two(dsp.delayMs),
      polarity(dsp.invertPolarity),
      filterText(dsp.highPass),
      filterText(dsp.lowPass),
    ]),
    null,
    GROUPS_NOTE,
  );
  const bands = scene.dspGroups.flatMap(({ name, dsp }) =>
    dsp.eqBands.map((band, i) => [
      markOff(name, dsp.muted),
      String(i + 1),
      EQ_FILTER_TYPE_OPTIONS.find((o) => o.value === band.type)?.label ?? band.type,
      asTyped(band.frequencyHz),
      TYPES_WITH_GAIN.has(band.type) ? one(band.gainDb) : MISSING,
      asTyped(band.q),
      band.enabled ? 'On' : 'Off',
    ]),
  );
  if (bands.length === 0) return [groups];
  const columns = ['DSP group', 'Band', 'Type', 'Frequency (Hz)', 'Gain (dB)', 'Q', 'State'];
  return [groups, plainTable(columns, bands, 'Equaliser')];
}
