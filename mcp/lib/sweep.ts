// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Tries combinations of values and ranks them: a quick pass on a part of the points for all of them,
 * then the exact figures for the best ones.
 */

import type { ProjectScene } from '../../src/model/project-types.js';
import { alignGroups, type Alignment, type AlignmentMethod } from './alignment.js';
import type { Band } from './bands.js';
import {
  assertHavePoints,
  evaluateCells,
  evaluateCoverage,
  listZoneCells,
  resolveZones,
  thinOut,
  type CoverageRow,
  type ZoneCells,
} from './coverage.js';
import { editProject } from './edit.js';
import { ToolError, listForMessage } from './errors.js';
import { createDraft, readValue } from './naming.js';
import { evaluatePoints, type PlacedPoint } from './points.js';
import type { Project } from './project-file.js';
import type { ToolContext } from './tool.js';

/** Figure used to rank the combinations. */
export type SweepRanking = 'within3' | 'within6' | 'evenness' | 'level' | 'stage' | 'quiet';

/** A value to give to a field. */
export type SweepValue = number | string | boolean;

/** What to try, and how to judge it. */
export interface SweepRequest {
  /** Values already changed in the project given to `runSweep`: they come back with each result. */
  readonly trial: Readonly<Record<string, unknown>>;
  readonly vary: Readonly<
    Record<
      string,
      readonly SweepValue[] | { readonly from: number; readonly to: number; readonly step: number }
    >
  >;
  readonly follow: Readonly<
    Record<string, { readonly of: string; readonly times: number; readonly plus: number }>
  >;
  readonly align?: {
    readonly at: PlacedPoint;
    readonly groupIds?: readonly string[] | undefined;
    readonly method?: AlignmentMethod | undefined;
    readonly crossoverHz?: number | undefined;
  };
  readonly bands: readonly Band[];
  readonly zoneIds?: readonly string[] | undefined;
  readonly quietAt: readonly PlacedPoint[];
  readonly rankBy: SweepRanking;
  readonly top: number;
  readonly timeLimitMs: number;
}

/** One combination with its figures. */
export interface SweepEntry {
  /** Everything to change in the file to obtain it. */
  readonly set: Readonly<Record<string, unknown>>;
  /** Average over the bands of the figure used to rank; `null` when nothing is heard. */
  readonly score: number | null;
  readonly rows: readonly CoverageRow[];
  readonly quietDb?: Readonly<Record<string, number | null>>;
}

/** Result of a sweep. */
export interface SweepResult {
  readonly combinations: number;
  readonly evaluated: number;
  readonly complete: boolean;
  /** The project before the sweep, for comparison. */
  readonly current: SweepEntry;
  readonly best: readonly SweepEntry[];
}

/** One field that varies, with the fields that follow it. */
interface Axis {
  readonly settings: readonly Readonly<Record<string, SweepValue>>[];
}

interface Variant {
  readonly set: Readonly<Record<string, unknown>>;
  readonly project: Project;
}

interface Candidate {
  readonly variant: Variant;
  /** The higher, the better, whatever the ranking. */
  readonly merit: number;
}

type Figures = Pick<SweepEntry, 'rows' | 'quietDb'> & {
  readonly stageMeans: readonly (number | null)[];
};

const MAX_COMBINATIONS = 100_000;
/** The quick pass can swap close neighbours: at least this many of the best are computed again. */
const MIN_CHECKED = 20;
/** Most candidates computed again. */
const MAX_CHECKED = 200;
/** Share of the time limit after which no new combination is tried. */
const FIRST_PASS_SHARE = 0.8;
const PROGRESS_INTERVAL_MS = 500;

/** Tries every combination of `request.vary` on `project`, within the time limit. */
export async function runSweep(
  project: Project,
  request: SweepRequest,
  context: ToolContext,
): Promise<SweepResult> {
  const { rankBy, timeLimitMs, top, trial } = request;
  const startedAt = performance.now();
  const elapsedMs = (): number => performance.now() - startedAt;
  assertCanRank(project.scene, request);
  const axes = buildAxes(project, request);
  const combinations = axes.reduce((product, axis) => product * axis.settings.length, 1);
  if (combinations > MAX_COMBINATIONS) throw tooMany(combinations);

  const shortlist: Candidate[] = [];
  const cellsOf = createCellCache(request);
  const pause = createPause(context, combinations + Math.min(combinations, MIN_CHECKED));
  let evaluated = 0;
  for (const index of spreadOut(combinations)) {
    if (evaluated > 0 && elapsedMs() > timeLimitMs * FIRST_PASS_SHARE) break;
    const variant = buildVariant(project, pickSettings(axes, index), request);
    const figures = estimate(variant.project, request, cellsOf(variant.project));
    const candidate = { variant, merit: meritOf(scoreOf(figures, request), figures.rows, rankBy) };
    insertByMerit(shortlist, candidate, ({ merit }) => merit);
    if (shortlist.length > MAX_CHECKED) shortlist.pop();
    evaluated++;
    await pause(evaluated, `${evaluated} of ${combinations} tried`);
  }

  const best: SweepEntry[] = [];
  const meritOfEntry = ({ score, rows }: SweepEntry): number => meritOf(score, rows, rankBy);
  let worstError = 0;
  for (const { variant, merit } of shortlist) {
    if (best.length >= top && elapsedMs() > timeLimitMs) break;
    // The next ones cannot enter the results, unless the quick pass was more wrong than seen so far.
    const isBeaten = best.length >= top && merit + worstError < meritOfEntry(best[top - 1]);
    if (best.length >= MIN_CHECKED && isBeaten) break;
    const entry = measure(variant, request);
    worstError = Math.max(worstError, meritOfEntry(entry) - merit || 0);
    insertByMerit(best, entry, meritOfEntry);
    await pause(combinations + Math.min(best.length, MIN_CHECKED), 'Checking the best ones');
  }
  return {
    combinations,
    evaluated,
    complete: evaluated === combinations,
    current: measure({ set: trial, project }, request),
    best: best.slice(0, top),
  };
}

/** Lets the server receive a cancellation, and reports the progress now and then. */
function createPause(
  context: ToolContext,
  total: number,
): (done: number, message: string) => Promise<void> {
  let lastReportAt = performance.now();
  return async (done, message) => {
    await new Promise((resolve) => setImmediate(resolve));
    if (context.signal?.aborted) throw new ToolError('Cancelled.');
    if (performance.now() - lastReportAt < PROGRESS_INTERVAL_MS) return;
    lastReportAt = performance.now();
    context.onProgress?.(done, total, message);
  };
}

/** The settings of an alignment, as names and values for `editProject`. */
export function alignmentChanges(project: Project, alignment: Alignment): Record<string, unknown> {
  const draft = createDraft(project);
  return Object.fromEntries(
    alignment.groups.flatMap(({ id, delayMs, invertPolarity }) => [
      [readValue(draft, `dspGroups:${id}.dsp.delayMs`).name, delayMs],
      [readValue(draft, `dspGroups:${id}.dsp.invertPolarity`).name, invertPolarity],
    ]),
  );
}

/** Reads the values to try, and checks them before anything is computed. */
function buildAxes(project: Project, request: SweepRequest): Axis[] {
  const draft = createDraft(project);
  const followers = Object.entries(request.follow).map(([name, rule]) => ({
    name: readValue(draft, name).name,
    of: readValue(draft, rule.of).name,
    rule,
  }));
  const names = Object.keys(request.vary).map((name) => readValue(draft, name).name);
  if (names.length === 0)
    throw new ToolError('"vary" is empty: name at least one value to change.');
  const all = [...names, ...followers.map(({ name }) => name)];
  const repeated = all.find((name, i) => all.indexOf(name) !== i);
  if (repeated) throw new ToolError(`${repeated} is given twice.`);
  const orphan = followers.find(({ of }) => !names.includes(of));
  if (orphan) {
    throw new ToolError(`${orphan.name} follows ${orphan.of}, which does not vary.`);
  }

  return Object.values(request.vary).map((values, i) => {
    const isRange = 'from' in values;
    const list = isRange ? listRange(names[i], values) : values;
    if (list.length === 0) throw new ToolError(`${names[i]}: no value to try.`);
    const settings = [...new Set(list)].map((value) => {
      const setting: Record<string, SweepValue> = { [names[i]]: value };
      for (const { name, of, rule } of followers) {
        if (of !== names[i]) continue;
        if (typeof value !== 'number') throw new ToolError(`${name} can only follow a number.`);
        setting[name] = tidy(value * rule.times + rule.plus);
      }
      return setting;
    });
    // Both ends of a range tell whether it fits the limits of the field.
    const checked = isRange ? [settings[0], settings[settings.length - 1]] : settings;
    for (const setting of checked) editProject(project, { set: setting });
    return { settings };
  });
}

function listRange(
  name: string,
  range: { readonly from: number; readonly to: number; readonly step: number },
): number[] {
  const { from, to, step } = range;
  if (step === 0) throw new ToolError(`${name}: the step cannot be 0.`);
  const signedStep = to >= from ? Math.abs(step) : -Math.abs(step);
  const count = Math.floor((to - from) / signedStep + 1e-9) + 1;
  if (count > MAX_COMBINATIONS) throw tooMany(count);
  return Array.from({ length: count }, (_, i) => tidy(from + signedStep * i));
}

function tooMany(combinations: number): ToolError {
  return new ToolError(
    `${combinations} combinations, more than ${MAX_COMBINATIONS}: use fewer values, or larger steps.`,
  );
}

/** Settings of combination number `index`: the last field varies fastest. */
function pickSettings(axes: readonly Axis[], index: number): Record<string, SweepValue> {
  let rest = index;
  const picked = axes.map(({ settings }) => settings[0]);
  for (let i = axes.length - 1; i >= 0; i--) {
    const { settings } = axes[i];
    picked[i] = settings[rest % settings.length];
    rest = Math.floor(rest / settings.length);
  }
  return Object.assign({}, ...picked) as Record<string, SweepValue>;
}

function buildVariant(
  project: Project,
  settings: Readonly<Record<string, SweepValue>>,
  { align, trial }: SweepRequest,
): Variant {
  const changed = editProject(project, { set: settings }).project;
  if (!align) return { set: { ...trial, ...settings }, project: changed };
  const alignment = alignmentChanges(changed, alignGroups(changed, align.at, align));
  return {
    set: { ...trial, ...settings, ...alignment },
    project: editProject(changed, { set: alignment }).project,
  };
}

/** Quick figures on a part of the points. */
function estimate(project: Project, request: SweepRequest, cells: ZoneCells): Figures {
  const { bands, zoneIds } = request;
  const results = bands.map((band) => evaluateCells(project, band, cells));
  return {
    rows: zoneIds ? results.flatMap(({ zones }) => zones) : results.map(({ all }) => all),
    stageMeans: results.map(({ all }) => all.stageMeanDb),
    ...measureQuiet(project, request),
  };
}

/** Exact figures, the same as those of `evaluate_coverage`. */
function measure(variant: Variant, request: SweepRequest): SweepEntry {
  const { project, set } = variant;
  const { bands, zoneIds } = request;
  const all = evaluateCoverage(project, bands).filter(({ zone }) => zone === null);
  const rows = zoneIds ? evaluateCoverage(project, bands, zoneIds) : all;
  const quiet = measureQuiet(project, request);
  const stageMeans = all.map(({ stageMeanDb }) => stageMeanDb);
  return { set, score: scoreOf({ rows, stageMeans, ...quiet }, request), rows, ...quiet };
}

/** Average level at the quiet points, in dB, for each band. */
function measureQuiet(project: Project, request: SweepRequest): Pick<SweepEntry, 'quietDb'> {
  const { quietAt, bands } = request;
  if (quietAt.length === 0) return {};
  const points = evaluatePoints(project, quietAt, bands);
  return {
    quietDb: Object.fromEntries(
      bands.map(({ label }) => {
        const levels = points.flatMap((point) => point.levels[label] ?? []);
        return [label, levels.length > 0 ? average(levels) : null];
      }),
    ),
  };
}

/** The figure of `rankBy`, averaged over the rows; `null` when one of them has no level. */
function scoreOf(figures: Figures, { bands, rankBy }: SweepRequest): number | null {
  const { rows, stageMeans, quietDb } = figures;
  let sum = 0;
  for (const row of rows) {
    const band = bands.findIndex(({ label }) => label === row.band);
    const value = {
      within3: row.within3DbPercent,
      within6: row.within6DbPercent,
      evenness: row.stdDevDb,
      level: row.meanDb,
      stage: subtract(row.meanDb, stageMeans[band]),
      quiet: subtract(row.meanDb, quietDb?.[row.band]),
    }[rankBy];
    if (value === null) return null;
    sum += value;
  }
  return rows.length > 0 ? sum / rows.length : null;
}

/** The higher, the better. Of two equal scores, often 100 %, the more even coverage wins. */
function meritOf(score: number | null, rows: readonly CoverageRow[], rankBy: SweepRanking): number {
  if (score === null) return Number.NEGATIVE_INFINITY;
  const unevenness = average(rows.map(({ stdDevDb }) => stdDevDb ?? 0));
  return (rankBy === 'evenness' ? -score : score) - unevenness * 1e-6;
}

function assertCanRank(scene: ProjectScene, request: SweepRequest): void {
  resolveZones(scene, request.zoneIds);
  const has = (role: string): boolean =>
    scene.surfaces.some((zone) => zone.enabled && zone.role === role);
  if (!request.zoneIds && !has('audience')) {
    throw new ToolError(
      'No audience zone to judge the combinations on: add one with edit_project.',
    );
  }
  if (request.rankBy === 'stage' && !has('stage')) {
    throw new ToolError('rankBy "stage" needs a zone with the role "stage".');
  }
  if (request.rankBy === 'quiet' && request.quietAt.length === 0) {
    const mics = scene.virtualMics.map(({ id }) => id);
    throw new ToolError(
      `rankBy "quiet" needs "quietAt": points, or microphones among ${listForMessage(mics)}.`,
    );
  }
}

/** Keeps the points of the last venue seen: most sweeps do not touch the zones. */
function createCellCache({ zoneIds, rankBy }: SweepRequest): (project: Project) => ZoneCells {
  let key = '';
  let cells: ZoneCells | null = null;
  return ({ scene }) => {
    const next = JSON.stringify([scene.surfaces, scene.planBounds, scene.defaultListenerHeightM]);
    if (!cells || next !== key) {
      const all = listZoneCells(scene, zoneIds ?? []);
      if (zoneIds) assertHavePoints(scene, all);
      key = next;
      cells = thinOut(all, rankBy === 'stage');
    }
    return cells;
  };
}

/**
 * All the numbers below `count`, in an order that covers the whole range evenly at any moment, so that
 * a sweep stopped by its time limit has not looked at one corner only.
 */
function* spreadOut(count: number): Generator<number> {
  let stride = Math.max(1, Math.round(count * 0.618034));
  while (greatestCommonDivisor(stride, count) !== 1) stride++;
  for (let i = 0; i < count; i++) yield (i * stride) % count;
}

function greatestCommonDivisor(a: number, b: number): number {
  return b === 0 ? a : greatestCommonDivisor(b, a % b);
}

/** Inserts `item` in `list`, best first; equal ones stay in the order they came. */
function insertByMerit<T>(list: T[], item: T, meritOf: (item: T) => number): void {
  const merit = meritOf(item);
  const position = list.findIndex((other) => meritOf(other) < merit);
  list.splice(position < 0 ? list.length : position, 0, item);
}

function subtract(a: number | null, b: number | null | undefined): number | null {
  return a === null || b === null || b === undefined ? null : a - b;
}

function average(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** Drops the rounding noise of repeated additions: 0.30000000000000004 becomes 0.3. */
function tidy(value: number): number {
  return Number(value.toPrecision(12));
}

/** The values of `set` under their full names, as they stand once applied. */
export function listTrialValues(
  project: Project,
  set: Readonly<Record<string, unknown>> | undefined,
): Record<string, unknown> {
  const { changes } = editProject(project, { set });
  return Object.fromEntries(changes.map(({ name, after }) => [name, after]));
}
