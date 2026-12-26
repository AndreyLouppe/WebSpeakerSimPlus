// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Tools for line arrays: the proposal of their angles, which one argument writes to the file. */

import { isDeepStrictEqual } from 'node:util';
import * as z from 'zod/v4';
import { readLineArrays } from '../../src/model/line-arrays.js';
import type { LineArrayInstance, ProjectScene } from '../../src/model/project-types.js';
import {
  listSplayPlaces,
  searchSplay,
  type SplayFigures,
  type SplayProposal,
} from '../../src/physics/auto-splay.js';
import {
  SPLAY_LOWS,
  SPLAY_STARTING_POINT,
  findSplayObstacle,
  listSplayRemarks,
} from '../../src/physics/splay-texts.js';
import { resolveZones } from '../lib/coverage.js';
import { editProject, tryChanges } from '../lib/edit.js';
import { ToolError, listForMessage } from '../lib/errors.js';
import { resolveProjectPath } from '../lib/files.js';
import { level, short, signed, table } from '../lib/format.js';
import { createDraft, readValue } from '../lib/naming.js';
import { readProject, writeProject, type Project } from '../lib/project-file.js';
import { describeWhatIsOn, readWhatIsOn } from '../lib/switches.js';
import { createPause, defineTool, type ToolDefinition } from '../lib/tool.js';
import { projectPath, trialSet, zoneList } from './arguments.js';

/** Tools that work on one line array. Relative paths start from `root`. */
export function createLineArrayTools(root: string): ToolDefinition[] {
  return [
    defineTool({
      name: 'auto_splay',
      title: 'Propose the angles of a line array',
      description:
        'Proposes the tilt of a line array and the angles between its boxes, for an even level at ear ' +
        'height along its axis, with the figures before and after at 1, 2, 4 and 8 kHz: mean level, ' +
        'spread (standard deviation) and weakest place. It judges this array alone, muted or not, ' +
        'without its mirrored twin: no reflections, no other source. A starting point: compare it ' +
        'with evaluate_coverage afterwards. Nothing is written without "apply": the answer has a ' +
        '"set" to pass to edit_project. Try other heights with "set": the angles cannot make up for ' +
        'an array that hangs too low or has too few boxes. After such a trial, the "set" of the ' +
        'answer holds the tried values and the angles.',
      inputSchema: z.strictObject({
        project: projectPath,
        array: z.string().describe('ID of the line array'),
        zones: zoneList,
        strategy: z
          .enum(['free', 'arcuate', 'spiral'])
          .default('free')
          .describe(
            'free: every angle for itself, none smaller than the one above it unless the box of a mixed ' +
              'array allows no more; arcuate: one angle; ' +
              'spiral: growing evenly',
          ),
        keepTilt: z.boolean().default(false).describe('Leaves tiltDeg as it is'),
        apply: z.boolean().default(false).describe('Writes the proposal to the project file'),
        set: trialSet,
      }),
      annotations: { readOnlyHint: false, destructiveHint: true },
      async handler({ project: file, array: id, zones, strategy, keepTilt, apply, set }, context) {
        if (apply && set) {
          throw new ToolError(
            '"apply" writes the angles only, not the values that are tried: call without "apply", ' +
              'and pass the "set" of the answer to edit_project. It holds both.',
          );
        }
        const path = resolveProjectPath(root, file);
        const project = tryChanges(readProject(path), set);
        const { scene, speakers } = project;
        const array = findLineArray(scene, id);
        const zoneIds = zones ? resolveZones(scene, zones) : scene.surfaces.map((zone) => zone.id);
        const options = { zoneIds, strategy, keepTilt };
        const obstacle = findSplayObstacle(scene, array, speakers, options);
        if (obstacle) {
          throw new ToolError(
            `${id}: ${obstacle}. The axis starts at x = ${short(array.position.x)}, y = ` +
              `${short(array.position.y)} with azimuthDeg ${short(array.azimuthDeg)}.`,
          );
        }

        const search = searchSplay(scene, array, speakers, options);
        let step = search.next();
        const pause = createPause(
          {
            signal: context.signal,
            onProgress(_done, _total, message) {
              if (!step.done) context.onProgress?.(step.value, 1, message);
            },
          },
          Infinity,
        );
        for (; !step.done; step = search.next()) await pause(id);
        const proposal = step.value;
        if (!proposal) throw new ToolError(`${id}: no proposal.`);

        const changes = splayChanges(project, array, proposal.array);
        const hasChanges = Object.keys(changes).length > 0;
        // The tried values too: the figures are those of an array with both. The angles come last
        const answerSet = {
          ...Object.fromEntries(Object.entries(set ?? {}).filter(([name]) => !(name in changes))),
          ...changes,
        };
        if (apply && hasChanges) {
          // The file may have changed while this was calculated. No "await" from here to the write.
          const latest = readProject(path);
          if (!isDeepStrictEqual(findLineArray(latest.scene, id), array)) {
            throw new ToolError(`${id} was changed meanwhile. Nothing is written: call again.`);
          }
          writeProject(editProject(latest, { set: changes }).project);
        }

        const whatIsOn = readWhatIsOn(scene);
        const isOn = describeWhatIsOn(whatIsOn);
        const places = listSplayPlaces(scene, array, zoneIds);
        const remarks = listSplayRemarks(scene, array, speakers, proposal, options);
        const [first, last] = [places[0], places[places.length - 1]];
        const text = [
          ...(isOn === null ? [] : [isOn]),
          `${id} alone, ${places.length} places from ${short(first.distanceM)} to ${short(last.distanceM)} m along its axis:`,
          table(
            ['', 'tilt', 'angles from the top'],
            [
              ['before', ...describeAngles(array)],
              ['after', ...describeAngles(proposal.array)],
            ],
          ),
          '',
          describeFigures(proposal),
          'Mean level in dB SPL; spread: standard deviation over the places; weakest: against the mean.',
          '',
          ...remarks.map((remark) => (remark.endsWith('.') ? remark : `${remark}.`)),
          SPLAY_LOWS,
          `${SPLAY_STARTING_POINT}.`,
          '',
          describeWriting(path, answerSet, apply, set !== undefined),
        ].join('\n');
        const { before, after } = proposal;
        return {
          text,
          data: {
            ...whatIsOn,
            set: answerSet,
            before,
            after,
            remarks,
            isWritten: apply && hasChanges,
          },
        };
      },
    }),
  ];
}

function findLineArray(scene: ProjectScene, id: string): LineArrayInstance {
  const arrays = readLineArrays(scene);
  const array = arrays.find((entry) => entry.id === id);
  if (array) return array;
  throw new ToolError(
    `No line array "${id}". Line arrays: ${listForMessage(arrays.map((entry) => entry.id))}.`,
  );
}

/** What differs from the present array, as names and values for `editProject`. */
function splayChanges(
  project: Project,
  present: LineArrayInstance,
  next: LineArrayInstance,
): Record<string, unknown> {
  const draft = createDraft(project);
  const nameOf = (field: string): string =>
    readValue(draft, `lineArrays:${present.id}.${field}`).name;
  return Object.fromEntries([
    ...(next.tiltDeg === present.tiltDeg ? [] : [[nameOf('tiltDeg'), next.tiltDeg]]),
    ...next.boxes.flatMap(({ splayDeg }, i) =>
      splayDeg === present.boxes[i].splayDeg
        ? []
        : [[nameOf(`boxes.${i}.splayDeg`), splayDeg] as const],
    ),
  ]) as Record<string, unknown>;
}

function describeAngles({ tiltDeg, boxes }: LineArrayInstance): [tilt: string, angles: string] {
  const angles = boxes.slice(1).map(({ splayDeg }) => short(splayDeg));
  return [short(tiltDeg), angles.length > 0 ? angles.join(' / ') : 'one box'];
}

function describeFigures({ before, after }: SplayProposal): string {
  const row = (name: string, { bands }: SplayFigures, i: number): string[] => {
    const { centerHz, meanDb, spreadDb, weakest } = bands[i];
    return [
      `${centerHz / 1000} kHz ${name}`,
      level(meanDb),
      short(spreadDb, 1),
      signed(weakest.db - meanDb),
      short(weakest.distanceM),
    ];
  };
  return table(
    ['band', 'mean', 'spread', 'weakest', 'at m'],
    after.bands.flatMap((_, i) => [row('before', before, i), row('after', after, i)]),
  );
}

function describeWriting(
  path: string,
  set: Readonly<Record<string, unknown>>,
  apply: boolean,
  isTrial: boolean,
): string {
  if (Object.keys(set).length === 0) return 'Nothing to write: the angles stay.';
  if (apply) return `Written: ${path}`;
  // "apply" would leave the tried values out
  const way = isTrial ? '' : 'call again with "apply": true, or ';
  return `Not written. To keep it, ${way}edit_project with "set": ${JSON.stringify(set)}`;
}
