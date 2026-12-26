// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * What the printable report says, as sections of tables of texts. No DOM.
 */

import type { SpeakerDefinition } from '../library/speaker-schema.js';
import { listActiveTexts } from '../model/object-sets.js';
import { readLineArrays } from '../model/line-arrays.js';
import type { ProjectScene } from '../model/project-types.js';
import type { SimulationSnapshot } from '../physics/sim-controller.js';
import {
  buildDspGroupTables,
  buildPointSourceTables,
  buildLineArrayTables,
  buildSubArrayTables,
} from './report-loudspeakers.js';
import { formatReportDate } from './report-format.js';
import {
  buildConditionTables,
  buildCoverageTables,
  buildMicrophoneTables,
  buildProjectTables,
  buildZoneTables,
} from './report-venue.js';

export { computeBoxHeightRangeM } from './report-loudspeakers.js';

/** Names one of the sections. */
export type ReportSectionId =
  | 'project'
  | 'conditions'
  | 'pictures'
  | 'coverage'
  | 'zones'
  | 'sources'
  | 'sub-arrays'
  | 'line-arrays'
  | 'dsp-groups'
  | 'microphones';

/** One table of texts. */
export interface ReportTable {
  readonly title: string | null;
  readonly note: string | null;
  readonly columns: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

/** One headed part of the report. */
export interface ReportSection {
  readonly id: ReportSectionId;
  readonly title: string;
  readonly tables: readonly ReportTable[];
}

/** The whole report as texts. */
export interface ReportModel {
  /** `<project name> - report 2026-12-24` */
  readonly title: string;
  /** Which sources and which areas were on, whatever sections are ticked. Empty when all were. */
  readonly activeTexts: readonly string[];
  /** How to read places and angles. Empty when no ticked section has any. */
  readonly legend: readonly string[];
  readonly sections: readonly ReportSection[];
}

/** The conventions of `transform3d.ts`, for somebody who has never seen the application. */
const LEGEND: readonly string[] = [
  'X: from the zero line of the plan toward the audience. Y: from the centre line, positive toward stage left, which is on the left of someone who faces the audience. Z: height above the floor.',
  'Azimuth 0° faces the audience, positive turns toward stage left. Tilt: negative is down. Roll: positive turns clockwise, seen from behind the box.',
];
const PLACED: readonly ReportSectionId[] = [
  'zones',
  'sources',
  'sub-arrays',
  'line-arrays',
  'microphones',
];

/** What the report is made from. */
export interface ReportSource {
  readonly scene: ProjectScene;
  readonly speakerMap: ReadonlyMap<string, SpeakerDefinition>;
  readonly snapshot: SimulationSnapshot;
  readonly now: Date;
}

type TableBuilder = (source: ReportSource) => ReportTable[];

const SECTIONS: readonly {
  readonly id: ReportSectionId;
  readonly title: string;
  readonly build: TableBuilder;
}[] = [
  { id: 'project', title: 'Project', build: buildProjectTables },
  { id: 'conditions', title: 'Conditions', build: buildConditionTables },
  { id: 'pictures', title: 'Views', build: () => [] },
  { id: 'coverage', title: 'Coverage', build: buildCoverageTables },
  { id: 'zones', title: 'Audience and stage zones', build: buildZoneTables },
  { id: 'sources', title: 'Point sources', build: buildPointSourceTables },
  { id: 'sub-arrays', title: 'Subwoofer arrays', build: buildSubArrayTables },
  { id: 'line-arrays', title: 'Line arrays', build: buildLineArrayTables },
  { id: 'dsp-groups', title: 'DSP groups', build: buildDspGroupTables },
  { id: 'microphones', title: 'Microphones', build: buildMicrophoneTables },
];

/** All sections in their order, with the titles used by the check boxes and the headings. */
export const REPORT_SECTIONS: readonly { readonly id: ReportSectionId; readonly title: string }[] =
  SECTIONS.map(({ id, title }) => ({ id, title }));

/** The sections that a report of `scene` can have: without line arrays, none about them. */
export function listReportSections(
  scene: ProjectScene,
): readonly { readonly id: ReportSectionId; readonly title: string }[] {
  const hasLineArrays = readLineArrays(scene).length > 0;
  return REPORT_SECTIONS.filter(({ id }) => id !== 'line-arrays' || hasLineArrays);
}

/** Builds the ticked sections, in the order of the report. */
export function buildReportModel(
  source: ReportSource,
  include: ReadonlySet<ReportSectionId>,
): ReportModel {
  const possible = new Set(listReportSections(source.scene).map(({ id }) => id));
  const chosen = SECTIONS.filter(({ id }) => include.has(id) && possible.has(id));
  return {
    title: `${source.scene.name} - report ${formatReportDate(source.now)}`,
    activeTexts: listActiveTexts(source.scene),
    legend: chosen.some(({ id }) => PLACED.includes(id)) ? LEGEND : [],
    sections: chosen.map(({ id, title, build }) => ({
      id,
      title,
      tables: build(source),
    })),
  };
}
