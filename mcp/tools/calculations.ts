// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Tools that compute levels, compare variants and align groups. None of them writes a file. */

import * as z from 'zod/v4';
import { formatLevelChange } from '../../src/charts/level-distance-chart.js';
import { resolveSectionPlane } from '../../src/model/section-plane.js';
import type { BandwidthKey } from '../../src/physics/analysis-bands.js';
import { CARDIOID_ADVICE, alignGroups, type Alignment } from '../lib/alignment.js';
import { describeBandwidth, parseBands, type Band } from '../lib/bands.js';
import { evaluateCoverage, type CoverageRow } from '../lib/coverage.js';
import { tryChanges } from '../lib/edit.js';
import { ToolError, unlessRefused } from '../lib/errors.js';
import { resolveProjectPath } from '../lib/files.js';
import type { ProjectScene } from '../../src/model/project-types.js';
import { isGroupBypassed } from '../../src/model/filter-chain.js';
import { cleanName, level, position, short, signed, table } from '../lib/format.js';
import { PRECISION_FIELD, createDraft, readValue } from '../lib/naming.js';
import { meters } from '../lib/objects.js';
import { chooseSection, describeSection, sectionData } from '../lib/section.js';
import {
  evaluatePoints,
  listSectionChanges,
  resolveLine,
  resolvePlace,
  resolveSection,
  subtractLevels,
  type BandLevels,
  type PointResult,
  type SectionChange,
} from '../lib/points.js';
import { readProject, type Project } from '../lib/project-file.js';
import {
  alignmentChanges,
  findDrop,
  listTrialValues,
  runSweep,
  type SweepEntry,
  type SweepRanking,
  type SweepResult,
} from '../lib/sweep.js';
import { describeBroadband, describeBroadbandAtPoints } from '../lib/precision.js';
import { describeSummation } from '../lib/summation.js';
import { describeWhatIsOn, readWhatIsOn, type WhatIsOn } from '../lib/switches.js';
import { createPause, defineTool, type ToolDefinition } from '../lib/tool.js';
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
/** With more sounds than this at a point, the reflections are left out. */
const MAX_ARRIVALS_SHOWN = 40;
const MAX_POINTS_WITH_ARRIVALS = 20;
const MAX_POINTS = 500;
/** With more bands than this, each band gets a line instead of a column. */
const MAX_BAND_COLUMNS = 12;
/** A result of `sweep` that loses more than this gets a remark. */
const NOTABLE_DROP_DB = 1;
/** Name of a line that compares a trial with the file. */
const CHANGE = 'change';
const sweepValue = z.union([z.number(), z.string(), z.boolean()]);

/** Statistics of one project. */
interface CoverageResult extends WhatIsOn {
  readonly project: string;
  readonly name: string;
  /** How separate sources add up, when it is not with their phase. */
  readonly summation?: string;
  readonly rows: readonly CoverageRow[];
  /** The file as it is, when the call tries other values on one project. */
  readonly savedRows?: readonly CoverageRow[];
}

/** What each ranking looks for, with the unit of its score. */
const RANKINGS: Readonly<Record<SweepRanking, string>> = {
  within3: '% within ±3 dB',
  within6: '% within ±6 dB',
  evenness: 'dB standard deviation',
  level: 'dB mean level',
  stage: 'dB audience minus stage',
  quiet: 'dB audience minus quiet points',
};

/** Without its filters, a group has another phase: the setting is not that of the system with them. */
function warnOfBypass(scene: ProjectScene, groups: readonly { readonly id: string }[]): string[] {
  const ids = scene.dspGroups
    .filter((group) => isGroupBypassed(group) && groups.some(({ id }) => id === group.id))
    .map(({ id }) => id);
  return ids.length === 0
    ? []
    : [
        `Calculated without the filters of ${ids.join(', ')}, which are bypassed: do not keep these delays. End the bypass, then align.`,
      ];
}

/** Tools that calculate. Relative paths start from `root`. */
export function createCalculationTools(root: string): ToolDefinition[] {
  /** The project with `set`, and the file as it is when `set` changes something. */
  const open = (
    path: string,
    set: Readonly<Record<string, unknown>> | undefined,
  ): { readonly project: Project; readonly saved: Project | null } => {
    const file = readProject(resolveProjectPath(root, path));
    const project = tryChanges(file, set);
    return { project, saved: project === file ? null : file };
  };

  return [
    defineTool({
      name: 'align_groups',
      title: 'Align groups in time',
      description:
        'Computes the delays and polarities that bring groups in phase at one place, around the ' +
        'crossover between each group and the next one in frequency. The crossover comes from their ' +
        'filters. The group whose sound arrives last keeps its delay, unless another one would need ' +
        'a negative delay: then all of them wait. Nothing is written: the answer has a "set" to pass ' +
        'to edit_project. Of two groups that play the same band (front fill, delay line, subwoofers ' +
        'turned backwards), the quieter one is not aligned: it moves with the other one. To align a ' +
        'front fill or a delay line, choose a place where both are heard, and pass both "groups" ' +
        'with "method": "arrival".',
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
        const { project: opened } = open(project, set);
        const target = resolvePlace(opened.scene, at);
        const result = alignGroups(opened, target, { groupIds: groups, method, crossoverHz });
        const changes = alignmentChanges(opened, result);
        const whatIsOn = readWhatIsOn(opened.scene);
        const text = [
          ...listTexts(describeWhatIsOn(whatIsOn)),
          ...warnOfBypass(opened.scene, result.groups),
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
          ...(result.pairs.length > 0
            ? [
                '',
                table(
                  ['crossover', 'Hz', 'low - high dB', 'loss before dB', 'loss after dB'],
                  result.pairs.map((pair) => [
                    `${pair.low} / ${pair.high}`,
                    short(pair.crossoverHz, 0),
                    signed(pair.levelGapDb),
                    short(-pair.lossBeforeDb, 1),
                    short(-pair.lossAfterDb, 1),
                  ]),
                ),
                'Over the octave around the crossover. Low - high: level of the first group minus that ' +
                  'of the second, each alone. Loss: how far the sum is below a sum in perfect phase.',
              ]
            : []),
          ...describeSameBand(result),
          ...result.disturbed.map(
            (pair) =>
              `${pair.id} (muted) will no longer be in phase with ${pair.from}: loss around ${short(pair.aroundHz, 0)} Hz ${short(-pair.lossBeforeDb, 1)} -> ${short(-pair.lossAfterDb, 1)} dB. Switch it on and align again.`,
          ),
          '',
          `Not written. To keep it, edit_project with "set": ${JSON.stringify(changes)}`,
        ].join('\n');
        const { pairs, leftOut, facingAway, disturbed } = result;
        const muted = disturbed.length > 0 ? { disturbed } : {};
        return {
          text,
          data: { ...whatIsOn, set: changes, pairs, leftOut, facingAway, ...muted },
        };
      },
    }),

    defineTool({
      name: 'evaluate_coverage',
      title: 'Compute the coverage',
      description:
        'Mean level and evenness on the zones, for each band: the statistics that the app shows for ' +
        'the whole audience, then each zone apart. A place in two zones counts in the row of both, ' +
        'and once in the whole. Takes one project, or several to compare. With "set", which tries ' +
        'values without writing them, the answer also shows the change from the file.',
      inputSchema: z.strictObject({
        project: z.union([projectPath, z.array(projectPath).min(1).max(20)]),
        bands: bandList,
        bandwidth,
        zones: zoneList,
        toleranceDb: z
          .literal([2, 3, 4, 6])
          .optional()
          .describe(
            'Also the shares within this many dB of the mean of all audience zones, louder and quieter',
          ),
        set: trialSet,
      }),
      annotations: { readOnlyHint: true },
      async handler({ project, bands, bandwidth: width, zones, toleranceDb, set }, context) {
        const list = parseBands(bands ?? DEFAULT_BANDS, width);
        const opened = [project].flat().map((path) => open(path, set));
        const isComparison = opened.length > 1;
        const pause = createPause(context, (opened.length + 1) * list.length);
        const results: CoverageResult[] = [];
        for (const { project: tried, saved } of opened) {
          const rows = await evaluateCoverage(tried, list, zones, pause, toleranceDb);
          const savedRows =
            saved && !isComparison
              ? await unlessRefused(() => evaluateCoverage(saved, list, zones, pause, toleranceDb))
              : undefined;
          const name = cleanName(tried.scene.name);
          const summation = describeSummation(tried.scene);
          results.push({
            project: tried.path,
            name,
            ...readWhatIsOn(tried.scene),
            ...(summation && { summation }),
            rows,
            ...(savedRows && { savedRows }),
          });
        }
        const letter = (i: number): string => String.fromCharCode(65 + i);
        const rows = results
          .flatMap(({ rows: own }, i) => own.map((row, at) => ({ row, at, who: letter(i) })))
          .sort((a, b) => a.at - b.at);
        const hasStage = rows.some(({ row }) => row.stageMeanDb !== null);
        const savedRowOf = ({ band, zone }: CoverageRow): CoverageRow | undefined =>
          results[0].savedRows?.find((row) => row.band === band && row.zone === zone);
        const text = [
          ...results.map(
            (result, i) =>
              (isComparison ? `${letter(i)}: ` : '') +
              listTexts(describeWhatIsOn(result))
                .map((on) => `${on}; `)
                .join('') +
              `${result.name} (${result.project})` +
              (result.summation ? `, ${result.summation}` : ''),
          ),
          '',
          table(
            [
              ...['band', 'zone'],
              ...(isComparison ? ['project'] : []),
              ...['mean dB', 'min', 'max', 'std dev', '±3 dB %', '±6 dB %'],
              ...(hasStage ? ['stage dB', 'audience - stage'] : []),
              ...(toleranceDb ? ['within %', 'louder %', 'quieter %'] : []),
            ],
            rows.flatMap(({ row, who }) => {
              const before = savedRowOf(row);
              return [
                [
                  ...[row.band, row.zone ?? 'audience'],
                  ...(isComparison ? [who] : []),
                  ...describeRow(row),
                  ...(hasStage ? [level(row.stageMeanDb), signed(row.audienceMinusStageDb)] : []),
                  ...(toleranceDb ? describeShares(row) : []),
                ],
                ...(before
                  ? [
                      [
                        '',
                        CHANGE,
                        ...describeChange(before, row, hasStage, toleranceDb !== undefined),
                      ],
                    ]
                  : []),
              ];
            }),
          ),
          '±3 dB %: share of the surface within 3 dB of the mean.',
          ...(toleranceDb ? [describeAverages(results, toleranceDb)] : []),
          ...describeBands(list, width),
          ...describePrecisions(opened, list),
        ].join('\n');
        return { text, data: { results } };
      },
    }),

    defineTool({
      name: 'evaluate_points',
      title: 'Compute levels at points',
      description:
        'Levels at microphones, at any point, or along a line: a neighbour, the front row, the level ' +
        'against the distance. "section" follows the audience from its front edge to its rear edge, as ' +
        'the Level / Distance tab of the app, along x, an angle or the azimuth of an object, and ' +
        'gives the change between the two. "perGroup" gives each group alone, and the level they would reach if ' +
        'they all arrived in phase: it shows which one dominates and where they cancel. "arrivals" ' +
        'gives the time and the level of each sound, ground reflections included. With "set", the ' +
        'answer also shows the change from the file. When no point is given: all the enabled ' +
        'microphones.',
      inputSchema: z.strictObject({
        project: projectPath,
        mics: z.array(z.string()).min(1).optional().describe('IDs of microphones'),
        points: z.array(point).min(1).max(MAX_POINTS).optional(),
        line: z
          .strictObject({
            from: point,
            to: point,
            count: z.number().int().min(2).max(MAX_POINTS).default(DEFAULT_LINE_COUNT),
          })
          .optional()
          .describe('Points spread evenly between two places'),
        section: z
          .strictObject({
            y: meters
              .optional()
              .describe(
                'y of the plane, alone along x; when nothing is given, the section of the project',
              ),
            x: meters.optional().describe('x of a point that the plane goes through'),
            angleDeg: z
              .number()
              .min(-360)
              .max(360)
              .optional()
              .describe('Direction of the plane from above, as an azimuth'),
            through: z
              .string()
              .optional()
              .describe('ID of an object that the plane goes through, along its azimuth'),
            zones: zoneList,
            count: z
              .number()
              .int()
              .min(2)
              .max(200)
              .default(DEFAULT_LINE_COUNT)
              .describe('Per zone'),
          })
          .optional()
          .describe('Points at ear height on each audience zone that the plane cuts'),
        bands: bandList,
        bandwidth,
        perGroup: z.boolean().optional(),
        arrivals: z.boolean().optional(),
        set: trialSet,
      }),
      annotations: { readOnlyHint: true },
      handler({ project, mics, points, line, section, bands, bandwidth: width, set, ...options }) {
        const { project: opened, saved } = open(project, set);
        const { scene } = opened;
        const enabledMics = scene.virtualMics.filter((mic) => mic.enabled).map((mic) => mic.id);
        const named = mics ?? (points || line || section ? [] : enabledMics);
        const inPlane = section ? chooseSection(scene, section) : scene;
        const areas = section ? resolveSection(inPlane, section) : [];
        const isAngled = resolveSectionPlane(inPlane).angleDeg !== 0;
        const others = [
          ...[...named, ...(points ?? [])].map((entry) => resolvePlace(scene, entry)),
          ...(line ? resolveLine(scene, line) : []),
        ];
        const places = [...others, ...areas.flatMap((area) => area.points)];
        if (places.length === 0) {
          throw new ToolError(
            'No enabled microphone in the project: give "points", a "line" or a "section".',
          );
        }
        if (section && places.length > MAX_POINTS) {
          throw new ToolError(
            `${places.length} points, ${MAX_POINTS} at most in all: lower "count" or name the "zones".`,
          );
        }
        if (options.arrivals && places.length > MAX_POINTS_WITH_ARRIVALS) {
          throw new ToolError(`arrivals: for ${MAX_POINTS_WITH_ARRIVALS} points at most.`);
        }
        const list = parseBands(bands ?? DEFAULT_BANDS, width);
        const labels = list.map(({ label }) => label);
        const before = saved && evaluatePoints(saved, places, list);
        const results = evaluatePoints(opened, places, list, options).map((result, i) => ({
          ...result,
          ...(before && { savedLevels: before[i].levels }),
        }));
        const changes = section && listSectionChanges(areas, results.slice(others.length), list);
        const cells = [
          ['point', 'x, y, z', ...labels],
          ...results.flatMap((result) => describeLevels(result, labels)),
        ];
        const isWide = labels.length > MAX_BAND_COLUMNS && labels.length > cells.length;
        const [header, ...rows] = isWide ? transpose(cells) : cells;
        const summation = describeSummation(scene);
        const whatIsOn = readWhatIsOn(scene);
        const text = [
          ...listTexts(describeWhatIsOn(whatIsOn)),
          table(header, rows),
          ...(summation ? [`Levels with ${summation}.`] : []),
          ...describeBands(list, width),
          ...describeBroadbandAtPoints(list, scene, saved?.scene),
          ...results.flatMap(describeArrivals),
          ...(section ? [`Section ${describeSection(inPlane)}.`] : []),
          ...(changes ?? []).map((change) => describeSectionChange(change, isAngled)),
        ].join('\n');
        const data = {
          ...whatIsOn,
          ...(summation && { summation }),
          points: results,
          ...(changes && { changes, section: sectionData(inPlane) }),
        };
        return { text, data };
      },
    }),

    defineTool({
      name: 'sweep',
      title: 'Try many settings',
      description:
        'Tries every combination of the values in "vary", ranks them, and compares the best ones with ' +
        'the project as it is. Nothing is written: each result has a "set" to pass to edit_project.\n' +
        'Example: {"vary": {"tops.position.z": {"from": 2.5, "to": 4, "step": 0.5}, ' +
        '"tops.orientation.tiltDeg": [0, -5, -10]}, "bands": ["2000-8000"], "maxDropDb": 1}.\n' +
        '"follow" ties a value to one that varies, for a symmetric layout: {"right.position.y": ' +
        '{"of": "left.position.y", "times": -1}}. "align" runs align_groups again for each ' +
        'combination: use it when loudspeakers move or when crossovers change. "rankBy": within3 or ' +
        'within6 (share of the surface close to the mean level), evenness (standard deviation), level, ' +
        'stage (audience minus stage), quiet (audience minus the average level at "quietAt"). The most ' +
        'even setting is often one that misses the audience: "maxDropDb" keeps the level.',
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
        maxDropDb: z
          .number()
          .min(0)
          .optional()
          .describe('Leaves out what lowers the mean level of a band by more than this'),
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
            saved: opened === file ? undefined : file,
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
            maxDropDb: args.maxDropDb,
            top: args.top,
            timeLimitMs: args.timeLimitS * 1000,
          },
          context,
        );
        const whatIsOn = readWhatIsOn(scene);
        const isSwitched = Object.keys({ ...args.vary, ...args.follow }).some((name) =>
          /\.(muted|enabled)$/.test(name),
        );
        const text = [
          ...listTexts(describeWhatIsOn(whatIsOn)).map((on) =>
            isSwitched ? `${on}, before the values tried` : on,
          ),
          describeSweep(opened, file, result, args, parseBands(args.bands, args.bandwidth)),
        ].join('\n');
        return { text, data: { ...whatIsOn, ...result } };
      },
    }),
  ];
}

/** The text as a list, for an answer in lines: empty for null. */
function listTexts(text: string | null): string[] {
  return text === null ? [] : [text];
}

/** What became of the groups that play the band of another one. */
function describeSameBand({ leftOut, facingAway }: Alignment): string[] {
  const isTurned = (id: string, from: string): boolean =>
    facingAway.some((pair) => pair.id === id && pair.from === from);
  return [
    ...leftOut.map(({ id, sameBandAs, muted }) =>
      isTurned(id, sameBandAs)
        ? `${id}${muted ? ' (muted)' : ''} is turned away from ${sameBandAs} and plays the same band: it moves with it, so what they do together stays the same.`
        : `${id} plays the same band as ${sameBandAs} and is quieter here: it moves with it. To align it, where both are heard: "groups": ["${sameBandAs}", "${id}"], "method": "arrival".`,
    ),
    ...facingAway
      .filter(({ id }) => !leftOut.some((group) => group.id === id))
      .map(({ id, from }) => `Careful, ${id} is turned away from ${from}: ${CARDIOID_ADVICE}.`),
  ];
}

/** How to read the levels: the app gives each band all the power, so bands do not add up. */
function describeBands(bands: readonly Band[], width: BandwidthKey): string[] {
  if (bands.every(({ selection }) => selection.kind !== 'single')) return [];
  return [
    `Bands around one frequency are ${describeBandwidth(width)} wide, each computed as if it received ` +
      'all the power: together they show the frequency response, but they do not compare with dBA.',
  ];
}

/** One line when all projects have the same precision, otherwise one for each. */
function describePrecisions(
  opened: readonly { readonly project: Project; readonly saved: Project | null }[],
  bands: readonly Band[],
): string[] {
  const isComparison = opened.length > 1;
  const lines = opened.flatMap(({ project, saved }) =>
    describeBroadband(bands, project.scene, isComparison ? null : saved?.scene),
  );
  if (new Set(lines).size <= 1) return lines.slice(0, 1);
  return lines.map((line, i) => `${String.fromCharCode(65 + i)}: ${line}`);
}

function describeRow(row: CoverageRow): string[] {
  return [
    level(row.meanDb),
    level(row.minDb),
    level(row.maxDb),
    row.stdDevDb === null ? '–' : row.stdDevDb.toFixed(1),
    percent(row.within3DbPercent),
    percent(row.within6DbPercent),
  ];
}

/** The shares around the average of the map, for the columns of `toleranceDb`. */
function describeShares({ tolerance }: CoverageRow): string[] {
  if (!tolerance) return ['–', '–', '–'];
  const { withinPercent, louderPercent, quieterPercent } = tolerance;
  return [withinPercent, louderPercent, quieterPercent].map(String);
}

/** What the shares of `toleranceDb` are around, for each project and band. */
function describeAverages(results: readonly CoverageResult[], toleranceDb: number): string {
  const list = (rows: readonly CoverageRow[]): string =>
    [...new Set(rows.map((row) => row.band))]
      .map((band) => {
        const found = rows.find((row) => row.band === band && row.tolerance)?.tolerance;
        return `${band} ${found ? `${level(found.averageDb)} dB` : '–'}`;
      })
      .join(', ');
  const averages = results.map(({ rows, savedRows }, i) => {
    const who = results.length > 1 ? `${String.fromCharCode(65 + i)}: ` : '';
    const saved = savedRows ? `; before the change: ${list(savedRows)}` : '';
    return `${who}${list(rows)}${saved}`;
  });
  return (
    `within, louder, quieter: shares within ±${toleranceDb} dB of, above and below the average of ` +
    `all audience zones. That average: ${averages.join('; ')}.`
  );
}

/** Differences between two rows, in the order of `describeRow`. */
function describeChange(
  before: CoverageRow,
  after: CoverageRow,
  hasStage: boolean,
  hasShares: boolean,
): string[] {
  const keys = [
    ...(['meanDb', 'minDb', 'maxDb', 'stdDevDb'] as const),
    ...(['within3DbPercent', 'within6DbPercent'] as const),
    ...(hasStage ? (['stageMeanDb', 'audienceMinusStageDb'] as const) : []),
  ];
  const shareKeys = ['withinPercent', 'louderPercent', 'quieterPercent'] as const;
  return [
    ...keys.map((key) => signed(subtractLevels(after[key], before[key]))),
    ...(hasShares
      ? shareKeys.map((key) =>
          signed(subtractLevels(after.tolerance?.[key] ?? null, before.tolerance?.[key] ?? null)),
        )
      : []),
  ];
}

function describeLevels(
  result: PointResult & { readonly savedLevels?: BandLevels },
  labels: readonly string[],
): string[][] {
  const { levels, savedLevels, groups = {}, inPhase } = result;
  const row = (values: BandLevels): string[] =>
    labels.map((label) => (values[label] === null ? 'silent' : level(values[label])));
  return [
    [cleanName(result.name, 40), position(result), ...row(levels)],
    ...(savedLevels
      ? [
          [
            `  ${CHANGE}`,
            '',
            ...labels.map((label) => signed(subtractLevels(levels[label], savedLevels[label]))),
          ],
        ]
      : []),
    ...Object.entries(groups).map(([id, own]) => [`  ${id} alone`, '', ...row(own)]),
    ...(inPhase && Object.keys(groups).length > 1 ? [['  all in phase', '', ...row(inPhase)]] : []),
  ];
}

/** `Front to back, floor, 63 Hz: all −9.4 dB, subs −12.1 dB` */
/** At an angle, the section can come in at any side of a zone. */
function describeSectionChange(
  { zone, band, all, groups = {} }: SectionChange,
  isAngled: boolean,
): string {
  const changes = [['all', all] as const, ...Object.entries(groups)].map(([name, changeDb]) =>
    changeDb === null ? `${name} —` : `${name} ${formatLevelChange(changeDb)} dB`,
  );
  return `${isAngled ? 'Start to end' : 'Front to back'}, ${zone}, ${band}: ${changes.join(', ')}`;
}

function transpose(rows: readonly (readonly string[])[]): string[][] {
  return rows[0].map((_, column) => rows.map((row) => row[column]));
}

function describeArrivals({ name, arrivals }: PointResult): string[] {
  if (!arrivals) return [];
  const first = arrivals[0]?.timeMs ?? 0;
  const shown =
    arrivals.length > MAX_ARRIVALS_SHOWN
      ? arrivals.filter(({ reflected }) => !reflected)
      : arrivals;
  const hidden = arrivals.length - shown.length;
  return [
    '',
    `Arrivals at ${cleanName(name, 40)} (levels at 63 Hz for subwoofers, at 1 kHz for the others)`,
    table(
      ['source', 'group', 'path', 'ms', 'after first', 'dB', 'm'],
      shown.map((a) => [
        a.source,
        a.group,
        a.reflected ? 'ground' : 'direct',
        a.timeMs.toFixed(2),
        (a.timeMs - first).toFixed(2),
        level(a.levelDb),
        short(a.distanceM),
      ]),
    ),
    ...(hidden > 0 ? [`and ${hidden} reflections`] : []),
  ];
}

function describeSweep(
  project: Project,
  file: Project,
  result: SweepResult,
  request: {
    readonly vary: Readonly<Record<string, unknown>>;
    readonly follow?: Readonly<Record<string, unknown>> | undefined;
    readonly align?: unknown;
    readonly rankBy: SweepRanking;
  },
  bands: readonly Band[],
): string {
  const { combinations, evaluated, complete, current, saved, best } = result;
  const progress = complete
    ? `${combinations} combinations tried.`
    : `Time limit reached: ${evaluated} of ${combinations} combinations tried, spread over the whole range; exact figures for ${best.length} of them. Raise timeLimitS, or use fewer values.`;
  if (best.length === 0) {
    return `${progress} None of those checked keeps the mean level of every band within maxDropDb.`;
  }
  const varied = Object.keys({ ...request.vary, ...request.follow });
  if (result.withoutEffect.length === varied.length && !request.align) {
    return `${progress} None of them changes these figures: ${result.withoutEffect.join(', ')} has no effect here.`;
  }
  const isAligned = (name: string): boolean =>
    name in best[0].set && best[0].set[name] !== current.set[name];
  const aligned = result.withoutEffect.filter(isAligned);
  const idle = result.withoutEffect.filter((name) => !isAligned(name));
  // A value that is the same everywhere would only widen the table.
  const isFixed = (name: string): boolean =>
    new Set(best.map(({ set }) => JSON.stringify(set[name]))).size === 1;
  const names = Object.keys(best[0].set);
  const shown = names.filter((name) => !isFixed(name));
  const fixed = names.filter(isFixed);
  const describeEntry = (rank: string, entry: SweepEntry, from = project): string[] => [
    rank,
    ...shown.map((name) =>
      describeValue(entry.set[name] ?? readValue(createDraft(from), name).value),
    ),
    entry.score === null ? '–' : short(entry.score, 1),
    ...entry.rows.map((row) => `${level(row.meanDb)} / ${percent(row.within3DbPercent)}`),
    ...Object.values(entry.quietDb ?? {}).map(level),
  ];
  const drop = findDrop(current.rows, best[0].rows);
  const draft = createDraft(project);
  const isSummationVaried = varied.some((name) =>
    readValue(draft, name).name.startsWith('scene.summation'),
  );
  const summation = isSummationVaried ? null : describeSummation(project.scene);
  const isPrecisionVaried = varied.some((name) => readValue(draft, name).name === PRECISION_FIELD);
  const summationNow = describeSummation(file.scene);
  const isTrial = project !== file;
  return [
    progress,
    [
      `Score: ${RANKINGS[request.rankBy]}, averaged over the bands. Then, for each band: mean dB / % within ±3 dB.`,
      ...(isTrial ? ['"set": the project with your "set" alone.'] : []),
      ...(saved || !isTrial ? ['"now": the file as it is.'] : []),
    ].join(' '),
    ...(summation ? [`Levels with ${summation}.`] : []),
    ...(summationNow !== summation && (saved || !isTrial)
      ? [`"now" with ${summationNow ?? 'the phase of all sources'}.`]
      : []),
    ...(isPrecisionVaried ? [] : describeBroadband(bands, project.scene, file.scene)),
    '',
    table(
      [
        ...['rank', ...shown, 'score'],
        ...current.rows.map(({ band, zone }) => (zone ? `${band} ${zone}` : band)),
        ...Object.keys(current.quietDb ?? {}).map((band) => `${band} at quiet points`),
      ],
      [
        ...best.map((entry, i) => describeEntry(String(i + 1), entry)),
        ...(isTrial ? [describeEntry('set', current)] : []),
        ...(saved || !isTrial ? [describeEntry('now', saved ?? current, file)] : []),
      ],
    ),
    ...(fixed.length > 0
      ? [
          `Same in all results: ${fixed.map((n) => `${n} ${describeValue(best[0].set[n])}`).join(', ')}`,
        ]
      : []),
    ...(idle.length > 0 ? [`No effect on these figures, left out: ${idle.join(', ')}`] : []),
    ...(aligned.length > 0
      ? [`Set by the alignment, whatever the values tried: ${aligned.join(', ')}`]
      : []),
    ...(result.atEnd.length > 0
      ? [`Best at the end of the values tried, try further: ${result.atEnd.join(', ')}`]
      : []),
    ...(drop > NOTABLE_DROP_DB
      ? [`Rank 1 loses ${short(drop, 1)} dB of mean level: "maxDropDb" leaves such results out.`]
      : []),
    ...best.flatMap(({ warnings }, i) => warnings.map((text) => `Rank ${i + 1}: ${text}`)),
    '',
    `Not written. To keep the first one, edit_project with "set": ${JSON.stringify(best[0].set)}`,
  ].join('\n');
}

function percent(share: number | null): string {
  return share === null ? '–' : short(share, 0);
}

function describeValue(value: unknown): string {
  if (typeof value === 'number') return short(value, 3);
  return cleanName(JSON.stringify(value).replace(/^"|"$/g, ''));
}
