// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Tools that compute levels, compare variants and align groups. None of them writes a file. */

import * as z from 'zod/v4';
import { alignGroups } from '../lib/alignment.js';
import { describeBandwidth, parseBands, type Bandwidth } from '../lib/bands.js';
import { evaluateCoverage, type CoverageRow } from '../lib/coverage.js';
import { tryChanges } from '../lib/edit.js';
import { ToolError } from '../lib/errors.js';
import { resolveProjectPath } from '../lib/files.js';
import { cleanName, level, position, short, table } from '../lib/format.js';
import { createDraft, readValue } from '../lib/naming.js';
import {
  evaluatePoints,
  resolveLine,
  resolvePlace,
  type PlacedPoint,
  type PointResult,
} from '../lib/points.js';
import { readProject, type Project } from '../lib/project-file.js';
import {
  alignmentChanges,
  listTrialValues,
  runSweep,
  type SweepEntry,
  type SweepRanking,
  type SweepResult,
} from '../lib/sweep.js';
import { defineTool, type ToolDefinition } from '../lib/tool.js';
import {
  DEFAULT_BANDS,
  alignmentMethod,
  bandList,
  bandwidth,
  place,
  point,
  projectPath,
  trialSet,
  zoneList,
} from './arguments.js';

const DEFAULT_LINE_COUNT = 11;
const MAX_ARRIVALS_SHOWN = 12;
const sweepValue = z.union([z.number(), z.string(), z.boolean()]);

/** What each ranking looks for, with the unit of its score. */
const RANKINGS: Readonly<Record<SweepRanking, string>> = {
  within3: '% within ±3 dB',
  within6: '% within ±6 dB',
  evenness: 'dB standard deviation',
  level: 'dB mean level',
  stage: 'dB audience minus stage',
  quiet: 'dB audience minus quiet points',
};

/** Tools that calculate. Relative paths start from `root`. */
export function createCalculationTools(root: string): ToolDefinition[] {
  const open = (path: string, set: Readonly<Record<string, unknown>> | undefined): Project =>
    tryChanges(readProject(resolveProjectPath(root, path)), set);

  return [
    defineTool({
      name: 'align_groups',
      title: 'Align groups in time',
      description:
        'Computes the delays and polarities that bring groups in phase at one place, around the ' +
        'crossover between each group and the next one in frequency. The crossover comes from their ' +
        'filters. The group whose sound arrives last keeps its delay. Nothing is written: the answer ' +
        'has a "set" to pass to edit_project. Groups that play the same band (front fill, delay line) ' +
        'have no crossover: leave them out, and align their first arrivals with evaluate_points.',
      inputSchema: z.strictObject({
        project: projectPath,
        at: place.describe('ID of a microphone, or {"x": 12, "y": 0}'),
        groups: z
          .array(z.string())
          .min(2)
          .optional()
          .describe('Groups to align; when absent, all those with a loudspeaker'),
        method: alignmentMethod,
        crossoverHz: z
          .number()
          .min(20)
          .max(20000)
          .optional()
          .describe('For two groups whose filters do not tell'),
        set: trialSet,
      }),
      annotations: { readOnlyHint: true },
      handler({ project, at, groups, method, crossoverHz, set }) {
        const opened = open(project, set);
        const target = resolvePlace(opened.scene, at);
        const result = alignGroups(opened, target, { groupIds: groups, method, crossoverHz });
        const changes = alignmentChanges(opened, result);
        const text = [
          `At ${target.name} (${position(target)}):`,
          table(
            ['group', 'delay ms', 'polarity', 'before'],
            result.groups.map((g) => [
              g.id,
              short(g.delayMs),
              g.invertPolarity ? 'inverted' : 'normal',
              `${short(g.previousDelayMs)} ms, ${g.previousInvertPolarity ? 'inverted' : 'normal'}`,
            ]),
          ),
          '',
          table(
            ['crossover', 'Hz', 'loss before dB', 'loss after dB'],
            result.pairs.map((pair) => [
              `${pair.low} / ${pair.high}`,
              short(pair.crossoverHz, 0),
              short(-pair.lossBeforeDb, 1),
              short(-pair.lossAfterDb, 1),
            ]),
          ),
          'Loss: how far the sum is below a sum in perfect phase, over one octave.',
          '',
          `Not written. To keep it, edit_project with "set": ${JSON.stringify(changes)}`,
        ].join('\n');
        return { text, data: { set: changes, pairs: result.pairs } };
      },
    }),

    defineTool({
      name: 'evaluate_coverage',
      title: 'Compute the coverage',
      description:
        'Mean level and evenness on the zones, for each band: the statistics that the app shows. Takes ' +
        'one project or several to compare, and "set" to try values without writing them.',
      inputSchema: z.strictObject({
        project: z.union([projectPath, z.array(projectPath).min(1).max(20)]),
        bands: bandList,
        bandwidth,
        zones: zoneList,
        set: trialSet,
      }),
      annotations: { readOnlyHint: true },
      handler({ project, bands, bandwidth: width, zones, set }) {
        const list = parseBands(bands ?? DEFAULT_BANDS, width);
        const results = [project].flat().map((path) => {
          const opened = open(path, set);
          return {
            project: opened.path,
            name: cleanName(opened.scene.name),
            rows: evaluateCoverage(opened, list, zones),
          };
        });
        const isComparison = results.length > 1;
        const letter = (i: number): string => String.fromCharCode(65 + i);
        const rows = results
          .flatMap(({ rows: own }, i) => own.map((row, at) => ({ row, at, who: letter(i) })))
          .sort((a, b) => a.at - b.at);
        const hasStage = rows.some(({ row }) => row.stageMeanDb !== null);
        const text = [
          ...results.map(
            (result, i) =>
              (isComparison ? `${letter(i)}: ` : '') + `${result.name} (${result.project})`,
          ),
          '',
          table(
            [
              ...['band', 'zone'],
              ...(isComparison ? ['project'] : []),
              ...['mean dB', 'min', 'max', 'std dev', '±3 dB %', '±6 dB %'],
              ...(hasStage ? ['stage dB', 'audience - stage'] : []),
            ],
            rows.map(({ row, who }) => [
              ...[row.band, row.zone ?? 'audience'],
              ...(isComparison ? [who] : []),
              ...describeRow(row),
              ...(hasStage ? [level(row.stageMeanDb), level(row.audienceMinusStageDb)] : []),
            ]),
          ),
          '±3 dB %: share of the surface within 3 dB of the mean.',
          describeBands(width),
        ].join('\n');
        return { text, data: { results } };
      },
    }),

    defineTool({
      name: 'evaluate_points',
      title: 'Compute levels at points',
      description:
        'Levels at microphones, at any point, or along a line: a neighbour, the front row, the level ' +
        'against the distance. "perGroup" gives each group alone, to see which one dominates; ' +
        '"arrivals" the time and the level of each sound, ground reflections included. When no point ' +
        'is given: all the enabled microphones.',
      inputSchema: z.strictObject({
        project: projectPath,
        mics: z.array(z.string()).min(1).optional().describe('IDs of microphones'),
        points: z.array(point).min(1).max(500).optional(),
        line: z
          .strictObject({
            from: point,
            to: point,
            count: z.number().int().min(2).max(500).default(DEFAULT_LINE_COUNT),
          })
          .optional()
          .describe('Points spread evenly between two places'),
        bands: bandList,
        bandwidth,
        perGroup: z.boolean().optional(),
        arrivals: z.boolean().optional(),
        set: trialSet,
      }),
      annotations: { readOnlyHint: true },
      handler({ project, mics, points, line, bands, bandwidth: width, set, ...options }) {
        const opened = open(project, set);
        const { scene } = opened;
        const isDefault = !mics && !points && !line;
        const places: PlacedPoint[] = [
          ...(mics ?? points ?? []).map((entry) => resolvePlace(scene, entry)),
          ...(mics && points ? points.map((entry) => resolvePlace(scene, entry)) : []),
          ...(line ? resolveLine(scene, line) : []),
          ...(isDefault
            ? scene.virtualMics.filter((m) => m.enabled).map((m) => resolvePlace(scene, m.id))
            : []),
        ];
        if (places.length === 0) {
          throw new ToolError('No enabled microphone in the project: give "points" or a "line".');
        }
        const list = parseBands(bands ?? DEFAULT_BANDS, width);
        const labels = list.map(({ label }) => label);
        const results = evaluatePoints(opened, places, list, options);
        const text = [
          table(
            ['point', 'x, y, z', ...labels],
            results.flatMap((result) => describeLevels(result, labels)),
          ),
          describeBands(width),
          ...results.flatMap(describeArrivals),
        ].join('\n');
        return { text, data: { points: results } };
      },
    }),

    defineTool({
      name: 'sweep',
      title: 'Try many settings',
      description:
        'Tries every combination of the values in "vary", ranks them, and compares the best ones with ' +
        'the project as it is. Nothing is written: each result has a "set" to pass to edit_project.\n' +
        'Example: {"vary": {"tops.position.z": {"from": 2.5, "to": 4, "step": 0.5}, ' +
        '"tops.orientation.tiltDeg": [0, -5, -10]}, "bands": ["A", 2000, 8000]}.\n' +
        '"follow" ties a value to one that varies, for a symmetric layout: {"right.position.y": ' +
        '{"of": "left.position.y", "times": -1}}. "align" runs align_groups again for each ' +
        'combination: use it when loudspeakers move or when crossovers change. "rankBy": within3 or ' +
        'within6 (share of the surface close to the mean level), evenness (standard deviation), level, ' +
        'stage (audience minus stage), quiet (audience minus the level at "quietAt").',
      inputSchema: z.strictObject({
        project: projectPath,
        vary: z
          .record(
            z.string(),
            z.union([
              z.array(sweepValue).min(1),
              z.strictObject({ from: z.number(), to: z.number(), step: z.number() }),
            ]),
          )
          .describe('Name of a value -> list, or {"from", "to", "step"}'),
        follow: z
          .record(
            z.string(),
            z.strictObject({
              of: z.string(),
              times: z.number().default(1),
              plus: z.number().default(0),
            }),
          )
          .optional()
          .describe('Name of a value -> times x the value of "of" + plus'),
        align: z
          .strictObject({
            at: place,
            groups: z.array(z.string()).min(2).optional(),
            method: alignmentMethod,
            crossoverHz: z.number().min(20).max(20000).optional(),
          })
          .optional(),
        bands: z
          .array(z.union([z.string(), z.number()]))
          .min(1)
          .max(20)
          .default(['A'])
          .describe('The score is the average over these bands'),
        bandwidth,
        zones: zoneList,
        quietAt: z.array(place).min(1).max(50).optional().describe('Places to keep quiet'),
        rankBy: z.enum(Object.keys(RANKINGS) as [SweepRanking]).default('within3'),
        top: z.number().int().min(1).max(50).default(5).describe('How many results'),
        timeLimitS: z.number().min(1).max(600).default(30),
        set: trialSet,
      }),
      annotations: { readOnlyHint: true },
      async handler(args, context) {
        const file = readProject(resolveProjectPath(root, args.project));
        const opened = tryChanges(file, args.set);
        const { scene } = opened;
        const result = await runSweep(
          opened,
          {
            trial: listTrialValues(file, args.set),
            vary: args.vary,
            follow: args.follow ?? {},
            ...(args.align && {
              align: {
                at: resolvePlace(scene, args.align.at),
                groupIds: args.align.groups,
                method: args.align.method,
                crossoverHz: args.align.crossoverHz,
              },
            }),
            bands: parseBands(args.bands, args.bandwidth),
            zoneIds: args.zones,
            quietAt: (args.quietAt ?? []).map((entry) => resolvePlace(scene, entry)),
            rankBy: args.rankBy,
            top: args.top,
            timeLimitMs: args.timeLimitS * 1000,
          },
          context,
        );
        return { text: describeSweep(opened, result, args.rankBy), data: result };
      },
    }),
  ];
}

/** How to read the levels: the app gives each band all the power, so bands do not add up. */
function describeBands(width: Bandwidth): string {
  return (
    `Bands around one frequency are ${describeBandwidth(width)} wide, each computed as if it received ` +
    'all the power: compare a band with itself elsewhere, not with dBA or with another band.'
  );
}

function describeRow(row: CoverageRow): string[] {
  return [
    level(row.meanDb),
    level(row.minDb),
    level(row.maxDb),
    level(row.stdDevDb),
    percent(row.within3DbPercent),
    percent(row.within6DbPercent),
  ];
}

function describeLevels(result: PointResult, labels: readonly string[]): string[][] {
  const row = (levels: PointResult['levels']): string[] =>
    labels.map((label) => (levels[label] === null ? 'silent' : level(levels[label])));
  return [
    [cleanName(result.name, 40), position(result), ...row(result.levels)],
    ...Object.entries(result.groups ?? {}).map(([id, levels]) => [
      `  ${id} alone`,
      '',
      ...row(levels),
    ]),
  ];
}

function describeArrivals({ name, arrivals }: PointResult): string[] {
  if (!arrivals) return [];
  const first = arrivals[0]?.timeMs ?? 0;
  const hidden = arrivals.length - MAX_ARRIVALS_SHOWN;
  return [
    '',
    `Arrivals at ${cleanName(name, 40)}`,
    table(
      ['source', 'group', 'path', 'ms', 'after first', 'dB', 'm'],
      arrivals
        .slice(0, MAX_ARRIVALS_SHOWN)
        .map((a) => [
          a.source,
          a.group,
          a.reflected ? 'ground' : 'direct',
          a.timeMs.toFixed(2),
          (a.timeMs - first).toFixed(2),
          level(a.levelDb),
          short(a.distanceM),
        ]),
    ),
    ...(hidden > 0 ? [`and ${hidden} more`] : []),
  ];
}

function describeSweep(project: Project, result: SweepResult, rankBy: SweepRanking): string {
  const { combinations, evaluated, complete, current, best } = result;
  const names = Object.keys(best[0].set);
  // A value that is the same everywhere would only widen the table.
  const isFixed = (name: string): boolean =>
    new Set(best.map(({ set }) => JSON.stringify(set[name]))).size === 1;
  const shown = names.filter((name) => !isFixed(name));
  const fixed = names.filter(isFixed);
  const draft = createDraft(project);
  const describeEntry = (rank: string, entry: SweepEntry): string[] => [
    rank,
    ...shown.map((name) => describeValue(entry.set[name] ?? readValue(draft, name).value)),
    entry.score === null ? '–' : short(entry.score, 1),
    ...entry.rows.map((row) => `${level(row.meanDb)} / ${percent(row.within3DbPercent)}`),
    ...Object.values(entry.quietDb ?? {}).map(level),
  ];
  return [
    complete
      ? `${combinations} combinations tried.`
      : `Time limit reached: ${evaluated} of ${combinations} combinations tried, spread over the whole range. Raise timeLimitS, or use fewer values.`,
    `Score: ${RANKINGS[rankBy]}, averaged over the bands. Then, for each band: mean dB / % within ±3 dB. "now": the project as it is.`,
    '',
    table(
      [
        ...['rank', ...shown, 'score'],
        ...current.rows.map(({ band, zone }) => (zone ? `${band} ${zone}` : band)),
        ...Object.keys(current.quietDb ?? {}).map((band) => `${band} at quiet points`),
      ],
      [
        ...best.map((entry, i) => describeEntry(String(i + 1), entry)),
        describeEntry('now', current),
      ],
    ),
    ...(fixed.length > 0
      ? [
          `Same in all results: ${fixed.map((n) => `${n} ${describeValue(best[0].set[n])}`).join(', ')}`,
        ]
      : []),
    '',
    `Not written. To keep the first one, edit_project with "set": ${JSON.stringify(best[0].set)}`,
  ].join('\n');
}

function percent(share: number | null): string {
  return share === null ? '–' : short(share, 0);
}

function describeValue(value: unknown): string {
  return typeof value === 'number' ? short(value, 3) : JSON.stringify(value).replace(/^"|"$/g, '');
}
