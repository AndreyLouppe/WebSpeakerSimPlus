// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Tools that list loudspeakers and create, describe and change projects. */

import { DEFAULT_ATMOSPHERE, computeSpeedOfSoundMpS } from 'stagebus/acoustics';
import type { ParametricEqBand } from 'stagebus/dsp';
import * as z from 'zod/v4';
import { getBuiltinSpeakerMap } from '../../src/library/builtin-speakers.js';
import { DEMO_VENUE_PRESETS } from '../../src/library/demo-presets.js';
import { markBroadband } from '../../src/model/broadband-note.js';
import {
  DEFAULT_COLORMAP_CONFIG,
  resolveRelativeToleranceDb,
} from '../../src/model/colormap-config.js';
import {
  findCurrentSet,
  listMemberIds,
  readObjectSets,
  type SetKind,
} from '../../src/model/object-sets.js';
import { prepareAimEnd, type AimEnd } from '../../src/model/aim-distance.js';
import { readGlobalFilter } from '../../src/model/filter-chain.js';
import { readSolo } from '../../src/model/group-solo.js';
import { USUAL_MAX_SPLAY_DEG, readLineArrays } from '../../src/model/line-arrays.js';
import type { ProjectScene } from '../../src/model/project-types.js';
import { placeLineArrayBoxes } from '../../src/physics/line-array.js';
import { NO_RIGGING_PLAN, computeLineArrayFigures } from '../../src/physics/line-array-figures.js';
import { listLineArrayTwins } from '../../src/physics/radiator-expander.js';
import { isArcZone, resolveZoneShape } from '../../src/model/zone-geometry.js';
import { describeOutline, describeSpecialShape, describeZone } from '../../src/model/zone-text.js';
import {
  expandSubwooferArray,
  resolveSubArrayLayout,
  type GeneratedSubCabinet,
} from '../../src/physics/sub-array-designer.js';
import { DEFAULT_GROUND_REFLECTOR } from '../../src/physics/transform3d.js';
import { describePrecision } from '../../src/ui/topbar/precision-options.js';
import { describeSelection, formatHertz, parseBand } from '../lib/bands.js';
import { editProject, tryChanges } from '../lib/edit.js';
import { ToolError } from '../lib/errors.js';
import {
  PROJECT_EXTENSION,
  assertCanCreate,
  pathExists,
  resolveProjectPath,
} from '../lib/files.js';
import { cleanName, position, short, signed, table } from '../lib/format.js';
import { PRECISION_FIELD } from '../lib/naming.js';
import { additionsSchema, completeGroup } from '../lib/objects.js';
import {
  copyProject,
  createProject,
  hasOlderLevels,
  readProject,
  writeProject,
  type Project,
} from '../lib/project-file.js';
import { describeSection } from '../lib/section.js';
import { describeSpeaker, loadSpeakers, type SpeakerInfo } from '../lib/speakers.js';
import { describeSummation } from '../lib/summation.js';
import { defineTool, type ToolDefinition } from '../lib/tool.js';
import { findWarnings } from '../lib/warnings.js';
import { projectPath, trialSet } from './arguments.js';

/** What the axis of a box does that does not meet the ears of an audience. */
const AIM_TEXTS = {
  over: 'over the audience',
  below: 'below the ears, in front of the audience',
  beside: 'beside the audience',
} as const;

const EMPTY = 'empty';

/** Tools about project files. Relative paths start from `root`. */
export function createProjectTools(root: string): ToolDefinition[] {
  return [
    defineTool({
      name: 'list_speakers',
      title: 'List loudspeakers',
      description:
        'Loudspeakers that a project can use: those built into WebSpeakerSim and, with "project", those ' +
        'stored in that file. With "id": size, beam width and response of one of them. To add a ' +
        'loudspeaker from a file or a data sheet, use edit_project.',
      inputSchema: z.strictObject({
        project: projectPath.optional(),
        search: z.string().optional().describe('Words of the name, maker, category or ID'),
        id: z.string().optional().describe('One loudspeaker, in detail'),
      }),
      annotations: { readOnlyHint: true },
      handler({ project, search, id }) {
        const opened = project ? readProject(resolveProjectPath(root, project)) : null;
        const speakers = [...(opened?.speakers ?? getBuiltinSpeakerMap()).values()];
        const isStored = (speakerId: string): boolean =>
          opened?.storedSpeakerIds.has(speakerId) ?? false;

        if (id !== undefined) {
          const speaker = speakers.find((s) => s.id === id);
          if (!speaker) {
            const ids = speakers.map((s) => s.id).join(', ');
            throw new ToolError(`No loudspeaker "${id}". Known: ${ids}.`);
          }
          const info = describeSpeaker(speaker, isStored(id), true);
          return { text: describeSpeakerInDetail(info), data: { speakers: [info] } };
        }

        const words = (search ?? '').toLowerCase().split(/\s+/).filter(Boolean);
        const found = speakers
          .map((speaker) => describeSpeaker(speaker, isStored(speaker.id)))
          .filter((info) => {
            const haystack = [
              info.id,
              info.name,
              info.manufacturer,
              info.category,
              info.isLineArrayBox ? 'line array' : '',
            ]
              .join(' ')
              .toLowerCase();
            return words.every((word) => haystack.includes(word));
          });
        const text =
          found.length > 0
            ? table(
                [
                  'id',
                  'name',
                  'category',
                  'H x V deg',
                  'from Hz',
                  'to Hz',
                  'max dB at 1 m',
                  'where',
                ],
                found.map((s) => [
                  s.id,
                  s.name,
                  s.category +
                    (s.isLineArrayBox ? ', line array' : '') +
                    (s.note === undefined ? '' : `. ${s.note}`),
                  `${short(s.horizontalDeg, 0)} x ${short(s.verticalDeg, 0)}`,
                  short(s.low3dBHz, 0),
                  short(s.high3dBHz, 0),
                  short(s.maxContinuousSpl1mDb, 1),
                  s.stored ? 'project' : 'built in',
                ]),
              )
            : `No loudspeaker matches "${search}".`;
        return { text, data: { speakers: found } };
      },
    }),

    defineTool({
      name: 'create_project',
      title: 'Create a project',
      description:
        'Writes a new .wss-project.json file, that the WebSpeakerSim app can open: empty, from a demo ' +
        `venue (${DEMO_VENUE_PRESETS.map((preset) => preset.id).join(', ')}), or as a copy of another ` +
        'project. An empty project has one group, "main", and no loudspeaker, zone or microphone: ' +
        'add them with edit_project.',
      inputSchema: z.strictObject({
        project: projectPath,
        name: z.string().min(1).max(200).optional().describe('Title shown in the app'),
        from: z
          .string()
          .optional()
          .describe('"empty" (when absent), a demo venue, or a project file'),
        overwrite: z.boolean().optional().describe('Replace the file if it exists'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true },
      handler({ project, name, from = EMPTY, overwrite = false }) {
        const target = resolveProjectPath(root, project);
        assertCanCreate(target, overwrite);
        const source = openTemplate(root, from);
        const title = name ?? (from === EMPTY ? titleFromPath(target) : source.scene.name);
        const created = copyProject(source, target, title);
        writeProject(created);
        return { text: `Written: ${target}\n\n${describeProject(created)}`, data: infoOf(created) };
      },
    }),

    defineTool({
      name: 'describe_project',
      title: 'Describe a project',
      description:
        'Everything a project holds: groups with their filters, loudspeakers, sub arrays with the ' +
        'place, delay, gain and polarity of each box, line arrays with the tilt and the aim of each box, ' +
        'zones and microphones, with the IDs and fields ' +
        'that the other tools take, and a list of likely mistakes (silent loudspeakers, zones cut by ' +
        'the venue, missing filters).',
      inputSchema: z.strictObject({ project: projectPath, set: trialSet }),
      annotations: { readOnlyHint: true },
      handler({ project, set }) {
        const opened = tryChanges(readProject(resolveProjectPath(root, project)), set);
        return { text: describeProject(opened), data: infoOf(opened) };
      },
    }),

    defineTool({
      name: 'edit_project',
      title: 'Change a project',
      description:
        'Changes a project file: first "remove" (IDs), then "add" (new objects), then "set" (values), ' +
        'then "activate" (what is on). ' +
        'If one part is wrong, nothing is written and the message says what is possible.\n' +
        '"set" names a value by ID and field, as in the file: {"tops.position.z": 3.5, ' +
        '"tops.orientation.tiltDeg": -8, "subs.dsp.delayMs": 4.2, "subs.dsp.lowPass": {"topology": ' +
        '"linkwitz-riley-24", "frequencyHz": 90}, "venue.xMax": 40, "scene.driveOffsetDb": -3, ' +
        '"scene.bandSelection": "A", "scene.summation.mode": "hybrid", ' +
        '"ground-plane.enabled": false, "colormap.isolineStepDb": 3}. ' +
        'Names in the middle may be left out when the end is unique: "tops.tiltDeg", ' +
        '"subs.lowPass.frequencyHz". An object is merged, a list (dsp.eqBands) is replaced.\n' +
        '"scene.summation.mode": separate sources add with their phase ("coherent", default), as ' +
        '"power", or "hybrid": with phase up to "scene.summation.transitionHz" (250), as power above.\n' +
        '"scene.broadbandPrecision": tones per 1/3 octave of broadband levels: 4 (draft), 8 (default), 16, ' +
        '32 (four times slower), or 1 for the figures from before December 2026.\n' +
        '"scene.globalFilter" acts on every loudspeaker, on top of its group: "scene.globalFilter.gainDb", ' +
        '".highPass", ".lowPass", ".eqBands" (8 at most), ".bypassed" (all of it off). "subs.bypassed": true turns ' +
        'the high pass, low pass and EQ of a group off, not its gain and delay. "scene.solo": ["subs"] mutes the ' +
        'other groups, [] gives them their switches back.\n' +
        '"activate" switches on what a set holds and the rest of its kind off, to judge a part alone: ' +
        'the ID of a set of sources or areas, "all-sources" or "all-areas". It also unmutes the ' +
        'groups of the sources of the set. Afterwards the figures are those of that part only.\n' +
        '"colormap.relativeToleranceDb" (2, 3, 4 or 6; null: off) colours the map by the distance ' +
        'from the average of the audience: louder orange, quieter blue.\n' +
        'The vertical section lies at "scene.sectionBounds.sliceYM" (y), "scene.sectionBounds.throughXM" (x) and ' +
        '"scene.sectionBounds.angleDeg" (from above, as an azimuth), or follows the object whose ID is in ' +
        '"scene.sectionBounds.attachedTo" ("": none).\n' +
        'A zone turns with "orientationDeg" around the middle of its front (xStart, yCenter), becomes ' +
        'another "shape" (trapezoid, right-trapezoid, sector, ring), and follows a floor with "breaks": ' +
        '[{"d": 6, "z": 0}] between zStart and zEnd, d from the front. Its depth is xEnd - xStart: to move ' +
        'it, set both.\n' +
        'Of a line array, "main.boxes.2.splayDeg" is the angle between its second and third box, from the ' +
        'top; "main.boxes" replaces the whole list.\n' +
        '"saveAs" writes a variant to another file and leaves the first one as it is.',
      inputSchema: z.strictObject({
        project: projectPath,
        name: z.string().min(1).max(200).optional().describe('New title shown in the app'),
        remove: z.array(z.string()).optional().describe('IDs of objects or stored loudspeakers'),
        add: additionsSchema.optional(),
        set: z.record(z.string(), z.unknown()).optional().describe('Name of a value -> new value'),
        activate: z
          .union([z.string(), z.array(z.string())])
          .optional()
          .describe('ID of a set, "all-sources" or "all-areas"; one for each kind at most'),
        saveAs: z.string().optional().describe('Path of the file to write instead'),
        overwrite: z.boolean().optional().describe('Allows saveAs to replace a file'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true },
      async handler({
        project,
        name,
        remove,
        add = {},
        set,
        activate = [],
        saveAs,
        overwrite = false,
      }) {
        const { speakers: speakerRequests = [], ...objects } = add;
        const speakers = await loadSpeakers(root, speakerRequests);
        // No "await" from here to the write: of two edits sent together, one would be lost.
        const source = readProject(resolveProjectPath(root, project));
        const target = saveAs === undefined ? source.path : resolveProjectPath(root, saveAs);
        if (target !== source.path) assertCanCreate(target, overwrite);
        const { changes, added, removed, notes, ...outcome } = editProject(source, {
          remove,
          add: objects,
          speakers,
          set: { ...set, ...(name !== undefined && { 'scene.name': name }) },
          activate: [activate].flat(),
        });
        const edited =
          target === source.path ? outcome.project : copyProject(outcome.project, target);
        writeProject(edited);

        const lines = [
          `Written: ${target}`,
          ...(removed.length ? [`Removed: ${removed.join(', ')}`] : []),
          ...(added.length ? [`Added: ${added.join(', ')}`] : []),
          ...changes.map(
            ({ name: field, before, after }) => `${field}: ${brief(before)} -> ${brief(after)}`,
          ),
          ...notes,
          '',
          describeWarnings(edited),
        ];
        return { text: lines.join('\n'), data: { ...infoOf(edited), changes, added, removed } };
      },
    }),
  ];
}

/** One line for each zone that is turned, curved or has breaks: what the table cannot say. */
function describeZoneShapes(scene: ProjectScene): string {
  const lines = scene.surfaces.flatMap((zone) => {
    const text = describeZone(zone);
    return text === null ? [] : [`${zone.id}: ${text}; ${describeOutline(zone)}`];
  });
  return lines.length > 0 ? ['Shapes of zones, from the front', ...lines].join('\n') : '';
}

/** Said until the user has read it in the app, or a precision is chosen. */
const OLDER_LEVELS =
  'Saved before December 2026: broadband levels of that time differ by up to 4 dB at single places, and are ' +
  `about the same on average. "${PRECISION_FIELD}": 1 gives them again.`;

/** Everything in a project, as text. */
export function describeProject(project: Project): string {
  const { scene, colormap, speakers, storedSpeakerIds } = project;
  const { planBounds: plan, sectionBounds, atmosphere } = scene;
  const ground = scene.reflectors.find((r) => r.id === DEFAULT_GROUND_REFLECTOR.id);
  const summation = describeSummation(scene);
  const toleranceDb = resolveRelativeToleranceDb(colormap);
  const highlight =
    toleranceDb === null ? '' : `, highlighted outside ±${toleranceDb} dB of the average`;
  const boxes = listBoxes(project);
  const blocks = [
    [
      `${cleanName(scene.name)} (${project.path})`,
      `Venue: x ${short(plan.xMin)} to ${short(plan.xMax)}, y ${short(plan.yMin)} to ${short(plan.yMax)}, z up to ${short(sectionBounds.zMax)} m; section ${describeSection(scene)}`,
      `Drive ${short(scene.driveOffsetDb)} dB, ${short(atmosphere.temperatureCelsius)} °C, ${short(atmosphere.relativeHumidityPercent)} % humidity, ground reflection ${ground?.enabled ? short(ground.reflectionFactor) : 'off'}, ear height ${short(scene.defaultListenerHeightM)} m`,
      `Shown in the app: ${describeSelection(scene.bandSelection)}, colours ${colormap.rangeMode}, isolines ${colormap.isolineStepDb || 'off'}${highlight}${summation ? `, ${summation}` : ''}`,
      `Broadband levels: ${describePrecision(scene)} (${PRECISION_FIELD}).`,
      ...(hasOlderLevels(project) ? [OLDER_LEVELS] : []),
    ].join('\n'),
    titled(
      'Groups',
      ['id', 'name', 'gain dB', 'delay ms', 'polarity', 'high pass', 'low pass', 'EQ'],
      scene.dspGroups.map(({ id, name, dsp, bypassed }) => [
        id,
        cleanName(name, 40),
        short(dsp.gainDb) + (dsp.muted ? ' muted' : '') + (bypassed === true ? ' bypassed' : ''),
        short(dsp.delayMs),
        dsp.invertPolarity ? 'inverted' : 'normal',
        describeFilter(dsp.highPass),
        describeFilter(dsp.lowPass),
        describeEqBands(dsp.eqBands),
      ]),
    ),
    describeGlobalFilter(scene),
    titled(
      'Loudspeakers',
      [
        ...['id', 'name', 'speakerId', 'group', 'x, y, z', 'azimuth', 'tilt', 'roll'],
        ...['twin at -y', 'trim'],
      ],
      scene.pointSources.map((s) => [
        s.id,
        cleanName(s.name, 40),
        s.speakerId,
        s.dspGroupId,
        position(s.position),
        short(s.orientation.azimuthDeg),
        short(s.orientation.tiltDeg),
        short(s.orientation.rollDeg),
        s.mirrorLeftRight && Math.abs(s.position.y) > 1e-3 ? 'yes' : 'no',
        describeTrim(s),
      ]),
    ),
    titled(
      'Sub arrays',
      [
        ...['id', 'name', 'speakerId', 'group', 'mode', 'boxes', 'x, y, z', 'azimuth'],
        ...['spacing', 'other'],
      ],
      scene.subArrays.map((s) => {
        const layout = resolveSubArrayLayout(s);
        return [
          s.id,
          cleanName(s.name, 40),
          s.speakerId,
          s.dspGroupId,
          s.mode,
          (s.boxesPerColumn ?? 1) > 1 ? `${s.boxCount} × ${s.boxesPerColumn}` : String(s.boxCount),
          position(s.origin),
          short(s.azimuthDeg),
          short(layout.spacingM),
          [
            layout.widthIsSet ? `width ${short(layout.widthM)} m` : '',
            layout.rowPlacement === 'centered' ? '' : `to the ${layout.rowPlacement}`,
            s.mode === 'cardioid-csa' ? `depth ${short(s.cardioidDepthOffsetM)} m` : '',
            s.mode === 'delay-arc' ? `arc ${short(s.arcAngleDeg)}°` : '',
            s.muted ? 'muted' : '',
          ]
            .filter(Boolean)
            .join(', ') || '–',
        ];
      }),
    ),
    boxes.length > 0
      ? titled(
          'Boxes of the sub arrays, with what each needs on top of its group',
          ['box', 'x, y, z', 'azimuth', 'gain dB', 'delay ms', 'polarity'],
          boxes.map((box) => [
            box.id,
            position(box.position),
            short(box.orientation.azimuthDeg),
            short(box.trimGainDb),
            short(box.trimDelayMs),
            box.invertPolarity ? 'inverted' : 'normal',
          ]),
        )
      : '',
    ...describeLineArrays(project),
    titled(
      'Zones',
      ['id', 'name', 'role', 'x', 'width', 'y centre', 'floor z', 'ear height'],
      scene.surfaces.map((s) => [
        s.id,
        cleanName(s.name, 40),
        s.enabled ? s.role : `${s.role}, disabled`,
        describeSpecialShape(s) === null ? `${short(s.xStart)} to ${short(s.xEnd)}` : 'see below',
        isArcZone(resolveZoneShape(s))
          ? '–'
          : s.widthStart === s.widthEnd
            ? short(s.widthStart)
            : `${short(s.widthStart)} to ${short(s.widthEnd)}`,
        short(s.yCenter),
        s.zStart === s.zEnd ? short(s.zStart) : `${short(s.zStart)} to ${short(s.zEnd)}`,
        short(s.earHeightM),
      ]),
    ),
    describeZoneShapes(scene),
    titled(
      'Microphones',
      ['id', 'name', 'x, y, z'],
      scene.virtualMics.map((m) => [
        m.id,
        cleanName(m.name, 40) + (m.enabled ? '' : ' (off)'),
        position(m.position),
      ]),
    ),
    describeSets(scene, 'source'),
    describeSets(scene, 'area'),
    storedSpeakerIds.size > 0
      ? `Loudspeakers stored in the file\n${[...storedSpeakerIds]
          .map((id) => `${id}: ${cleanName(speakers.get(id)?.name ?? '')}`)
          .join('\n')}`
      : '',
  ];
  return [...blocks, describeWarnings(project)].filter(Boolean).join('\n\n');
}

function describeWarnings(project: Project): string {
  const warnings = findWarnings(project);
  if (warnings.length === 0) return 'To check: nothing found.';
  return ['To check:', ...warnings.map((warning) => `- ${warning}`)].join('\n');
}

/** Every box of the sub arrays, as the app places and drives it. */
function listBoxes({ scene, speakers }: Project): GeneratedSubCabinet[] {
  const speedMpS = computeSpeedOfSoundMpS(scene.atmosphere);
  return scene.subArrays.flatMap((subArray) =>
    expandSubwooferArray(subArray, speedMpS, speakers.get(subArray.speakerId)?.dimensionsMeters),
  );
}

/** Every line array as the app places it: tilt, front and aim of each box, from top to bottom. */
function listLineArrays({ scene, speakers }: Project) {
  const aimEnd = prepareAimEnd(scene);
  return readLineArrays(scene).map((array) => {
    const { warnings: _said, ...figures } = computeLineArrayFigures(array, speakers, scene);
    const boxes = placeLineArrayBoxes(array, speakers).map((box, i) => {
      const { speakerId, splayDeg, gainDb = 0 } = array.boxes[i];
      const { position: front, azimuthDeg, tiltDeg } = box;
      const aim = aimEnd(front, azimuthDeg, tiltDeg);
      return { speakerId, splayDeg, gainDb, tiltDeg, position: front, aim };
    });
    return { id: array.id, ...figures, boxes };
  });
}

/** The line arrays and their boxes; nothing in a project without any. */
function describeLineArrays(project: Project): string[] {
  const arrays = readLineArrays(project.scene);
  if (arrays.length === 0) return [];
  const placed = listLineArrays(project);
  return [
    titled(
      'Line arrays',
      [
        ...['id', 'name', 'group', 'setup', 'boxes', 'x, y, z', 'azimuth', 'tilt'],
        ...['twin at -y', 'trim'],
      ],
      arrays.map((s) => [
        s.id,
        cleanName(s.name, 40),
        s.dspGroupId,
        s.setup,
        String(s.boxes.length),
        position(s.position),
        short(s.azimuthDeg),
        short(s.tiltDeg),
        listLineArrayTwins(s).length > 1 ? 'yes' : 'no',
        describeTrim(s),
      ]),
    ),
    titled(
      'Boxes of the line arrays, from top to bottom: middle of the front, and where its axis meets the ears',
      ['box', 'speakerId', 'splayDeg', 'tilt', 'x, y, z', 'gainDb', 'aim'],
      placed.flatMap(({ id, boxes }) =>
        boxes.map((box, i) => [
          `${id}.boxes.${i}`,
          box.speakerId,
          i === 0 ? '–' : short(box.splayDeg),
          short(box.tiltDeg),
          position(box.position),
          short(box.gainDb),
          describeAim(box.aim),
        ]),
      ),
    ),
    [
      ...placed.map(
        ({ id, clearanceM, heightM, totalDeg }) =>
          `${id}: lowest edge ${short(clearanceM)} m above the floor, ${short(heightM)} m high, ${short(totalDeg)}° from the first box to the last.`,
      ),
      NO_RIGGING_PLAN,
    ].join('\n'),
  ];
}

function describeAim(aim: AimEnd): string {
  if (aim.kind !== 'hit') return AIM_TEXTS[aim.kind];
  return `${short(aim.distanceM)} m, ${cleanName(aim.zoneName, 40)} at x ${short(aim.point.x)}`;
}

/** A titled table, or a word when it is empty. */
function titled(title: string, header: readonly string[], rows: readonly string[][]): string {
  return rows.length > 0 ? `${title}\n${table(header, rows)}` : `${title}: none`;
}

/** The sets of one kind, with their members; empty when there is none. */
function describeSets(scene: ProjectScene, kind: SetKind): string {
  const sets = readObjectSets(scene, kind);
  if (sets.length === 0) return '';
  const known = new Set(listMemberIds(scene, kind));
  const current = findCurrentSet(scene, kind);
  return titled(
    kind === 'source' ? 'Sets of sources' : 'Sets of areas',
    ['id', 'name', 'members'],
    sets.map(({ id, name, memberIds }) => [
      id,
      cleanName(name, 60) + (id === current?.id ? ' (on now)' : ''),
      memberIds.map((member) => member + (known.has(member) ? '' : ' (gone)')).join(', ') || '–',
    ]),
  );
}

function describeEqBands(eqBands: readonly ParametricEqBand[]): string {
  return (
    eqBands
      .map(
        (eq) =>
          `${eq.type} ${formatHertz(eq.frequencyHz)} ${short(eq.gainDb)} dB Q ${short(eq.q)}${eq.enabled ? '' : ' (off)'}`,
      )
      .join('; ') || '–'
  );
}

/** The filter on top of all groups, and the groups in solo; empty without either. */
function describeGlobalFilter(scene: ProjectScene): string {
  const { gainDb, highPass, lowPass, eqBands, bypassed } = readGlobalFilter(scene);
  const solo = readSolo(scene)?.groupIds ?? [];
  return [
    ...(scene.globalFilter === undefined
      ? []
      : [
          `Global filter, on top of every group (scene.globalFilter)${bypassed ? ', bypassed' : ''}: gain ${short(gainDb)} dB, high pass ${describeFilter(highPass)}, low pass ${describeFilter(lowPass)}, EQ ${describeEqBands(eqBands)}`,
        ]),
    ...(solo.length === 0 ? [] : [`In solo (scene.solo): ${solo.join(', ')}`]),
  ].join('\n');
}

function describeFilter(filter: {
  readonly topology: string;
  readonly frequencyHz: number;
}): string {
  return filter.topology === 'off' ? '–' : `${filter.topology} ${formatHertz(filter.frequencyHz)}`;
}

function describeTrim(
  source: Pick<
    ProjectScene['pointSources'][0],
    'trimGainDb' | 'trimDelayMs' | 'invertPolarity' | 'muted'
  >,
): string {
  const parts = [
    source.trimGainDb !== 0 ? `${short(source.trimGainDb)} dB` : '',
    source.trimDelayMs !== 0 ? `${short(source.trimDelayMs)} ms` : '',
    source.invertPolarity ? 'inverted' : '',
    source.muted ? 'muted' : '',
  ];
  return parts.filter(Boolean).join(', ') || '–';
}

function describeLineArrayBox({ waveguideHeightM, maxSplayDeg }: SpeakerInfo): string {
  const splay = `up to ${short(maxSplayDeg ?? USUAL_MAX_SPLAY_DEG)}° between two boxes`;
  return waveguideHeightM === undefined
    ? `Box of a line array, ${splay}.`
    : `Box of a line array: waveguide height ${short(waveguideHeightM)} m, ${splay}. The vertical degrees below leave the waveguide out.`;
}

/** A loudspeaker with its beam width and its response. */
export function describeSpeakerInDetail(info: SpeakerInfo): string {
  const { width, height, depth } = info.dimensionsMeters;
  return [
    `${info.name} (${info.id}), ${info.manufacturer}, ${info.category}`,
    ...(info.note === undefined ? [] : [`${info.note}.`]),
    `${short(info.low3dBHz, 0)} Hz to ${short(info.high3dBHz, 0)} Hz at -3 dB, ${short(info.maxContinuousSpl1mDb, 1)} dB continuous at 1 m, ${short(info.sensitivity1W1mDbSpl, 1)} dB for 1 W at 1 m`,
    `Nominal ${short(info.horizontalDeg, 0)} x ${short(info.verticalDeg, 0)} degrees; ${short(width)} x ${short(height)} x ${short(depth)} m (width, height, depth)`,
    ...(info.isLineArrayBox ? [describeLineArrayBox(info)] : []),
    '',
    table(
      ['Hz', 'horizontal deg', 'vertical deg', 'on axis dB'],
      (info.beamwidth ?? []).map((entry, i) => [
        String(entry.frequencyHz),
        short(entry.horizontalDeg, 0),
        short(entry.verticalDeg, 0),
        signed(info.response?.[i]?.levelDb),
      ]),
    ),
    'Degrees: total angle within 6 dB of the axis.',
  ].join('\n');
}

function infoOf(project: Project): Record<string, unknown> {
  return {
    project: project.path,
    scene: project.scene,
    colormap: project.colormap,
    boxes: listBoxes(project),
    lineArrays: listLineArrays(project),
    storedSpeakers: [...project.storedSpeakerIds],
    warnings: findWarnings(project),
  };
}

/** Fields of a new file beside its scene. */
const NEW_FILE = { ...markBroadband(false) };

function openTemplate(root: string, from: string): Project {
  if (from === EMPTY) return createProject('', NEW_FILE, emptyScene(), DEFAULT_COLORMAP_CONFIG, []);
  const preset = DEMO_VENUE_PRESETS.find(({ id }) => id === from);
  if (preset) return createProject('', NEW_FILE, preset.createScene(), DEFAULT_COLORMAP_CONFIG, []);
  const file = resolveProjectPath(root, from);
  if (!/[./\\~]/.test(from) && !pathExists(file)) {
    const ids = [EMPTY, ...DEMO_VENUE_PRESETS.map(({ id }) => id)].join(', ');
    throw new ToolError(`from: "${from}" is unknown. Use ${ids}, or the path of a project.`);
  }
  return readProject(file);
}

function emptyScene(): ProjectScene {
  return {
    id: EMPTY,
    name: EMPTY,
    driveOffsetDb: 0,
    atmosphere: { ...DEFAULT_ATMOSPHERE },
    reflectors: [{ ...DEFAULT_GROUND_REFLECTOR }],
    bandSelection: parseBand('A', 'third').selection,
    planBounds: { xMin: -5, xMax: 20, yMin: -8, yMax: 8 },
    sectionBounds: { xMin: -5, xMax: 20, zMin: 0, zMax: 6, sliceYM: 0 },
    defaultListenerHeightM: 1.65,
    surfaces: [],
    dspGroups: [completeGroup({ id: 'main', name: 'Main' }, 0)],
    pointSources: [],
    subArrays: [],
    virtualMics: [],
  };
}

function titleFromPath(absolutePath: string): string {
  const file = absolutePath.split(/[\\/]/).at(-1) ?? 'Project';
  return file.slice(0, -PROJECT_EXTENSION.length) || 'Project';
}

function brief(value: unknown): string {
  if (typeof value === 'number') return short(value, 3);
  return cleanName(JSON.stringify(value) ?? 'nothing', 160);
}
