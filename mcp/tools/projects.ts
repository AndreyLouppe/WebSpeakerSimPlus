// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Tools that list loudspeakers and create, describe and change projects. */

import { DEFAULT_ATMOSPHERE } from 'stagebus/acoustics';
import * as z from 'zod/v4';
import { getBuiltinSpeakerMap } from '../../src/library/builtin-speakers.js';
import { DEMO_VENUE_PRESETS } from '../../src/library/demo-presets.js';
import { DEFAULT_COLORMAP_CONFIG } from '../../src/model/colormap-config.js';
import type { ProjectScene } from '../../src/model/project-types.js';
import { DEFAULT_GROUND_REFLECTOR } from '../../src/physics/transform3d.js';
import { describeSelection, formatHertz, parseBand } from '../lib/bands.js';
import { editProject, tryChanges } from '../lib/edit.js';
import { ToolError } from '../lib/errors.js';
import { assertCanCreate, resolveProjectPath, PROJECT_EXTENSION } from '../lib/files.js';
import { cleanName, level, position, short, table } from '../lib/format.js';
import { additionsSchema } from '../lib/objects.js';
import { createProject, readProject, writeProject, type Project } from '../lib/project-file.js';
import { describeSpeaker, loadSpeakers, type SpeakerInfo } from '../lib/speakers.js';
import { defineTool, type ToolDefinition } from '../lib/tool.js';
import { findWarnings } from '../lib/warnings.js';
import { projectPath, trialSet } from './arguments.js';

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
            const haystack = [info.id, info.name, info.manufacturer, info.category]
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
                  s.category,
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
        const created = createProject(
          target,
          { ...source.raw, scene: { ...source.scene, name: title } },
          { ...source.scene, name: title },
          source.colormap,
          [...source.storedSpeakerIds].flatMap((id) => source.speakers.get(id) ?? []),
        );
        writeProject(created, target);
        return { text: `Written: ${target}\n\n${describeProject(created)}`, data: infoOf(created) };
      },
    }),

    defineTool({
      name: 'describe_project',
      title: 'Describe a project',
      description:
        'Everything a project holds: groups with their filters, loudspeakers, sub arrays, zones and ' +
        'microphones, with the IDs and fields that the other tools take, and a list of likely mistakes ' +
        '(silent loudspeakers, zones cut by the venue, missing filters).',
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
        'Changes a project file: first "remove" (IDs), then "add" (new objects), then "set" (values). ' +
        'If one part is wrong, nothing is written and the message says what is possible.\n' +
        '"set" names a value by ID and field, as in the file: {"tops.position.z": 3.5, ' +
        '"tops.orientation.tiltDeg": -8, "subs.dsp.delayMs": 4.2, "subs.dsp.lowPass": {"topology": ' +
        '"linkwitz-riley-24", "frequencyHz": 90}, "venue.xMax": 40, "scene.driveOffsetDb": -3, ' +
        '"scene.bandSelection": "A", "ground-plane.enabled": false, "colormap.isolineStepDb": 3}. ' +
        'Names in the middle may be left out when the end is unique: "tops.tiltDeg", ' +
        '"subs.lowPass.frequencyHz". An object is merged, a list (dsp.eqBands) is replaced.\n' +
        '"saveAs" writes a variant to another file and leaves the first one as it is.',
      inputSchema: z.strictObject({
        project: projectPath,
        remove: z.array(z.string()).optional().describe('IDs of objects or stored loudspeakers'),
        add: additionsSchema.optional(),
        set: z.record(z.string(), z.unknown()).optional().describe('Name of a value -> new value'),
        saveAs: z.string().optional().describe('Path of the file to write instead'),
        overwrite: z.boolean().optional().describe('Allows saveAs to replace a file'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true },
      async handler({ project, remove, add = {}, set, saveAs, overwrite = false }) {
        const source = readProject(resolveProjectPath(root, project));
        const target = saveAs === undefined ? source.path : resolveProjectPath(root, saveAs);
        if (target !== source.path) assertCanCreate(target, overwrite);
        const { speakers: speakerRequests = [], ...objects } = add;
        const speakers = await loadSpeakers(root, speakerRequests);
        const { changes, added, removed, notes, ...outcome } = editProject(source, {
          remove,
          add: objects,
          speakers,
          set,
        });
        const edited = { ...outcome.project, path: target };
        writeProject(edited, target);

        const warnings = findWarnings(edited);
        const lines = [
          `Written: ${target}`,
          ...(removed.length ? [`Removed: ${removed.join(', ')}`] : []),
          ...(added.length ? [`Added: ${added.join(', ')}`] : []),
          ...changes.map(
            ({ name, before, after }) => `${name}: ${brief(before)} -> ${brief(after)}`,
          ),
          ...notes,
          ...(warnings.length ? ['', 'To check:', ...warnings.map((w) => `- ${w}`)] : []),
        ];
        return { text: lines.join('\n'), data: { ...infoOf(edited), changes, added, removed } };
      },
    }),
  ];
}

/** Everything in a project, as text. */
export function describeProject(project: Project): string {
  const { scene, colormap, speakers, storedSpeakerIds } = project;
  const { planBounds: plan, sectionBounds: section, atmosphere } = scene;
  const ground = scene.reflectors.find((r) => r.id === DEFAULT_GROUND_REFLECTOR.id);
  const blocks = [
    [
      `${cleanName(scene.name)} (${project.path})`,
      `Venue: x ${short(plan.xMin)} to ${short(plan.xMax)}, y ${short(plan.yMin)} to ${short(plan.yMax)}, z up to ${short(section.zMax)} m; section at y ${short(section.sliceYM)}`,
      `Drive ${short(scene.driveOffsetDb)} dB, ${short(atmosphere.temperatureCelsius)} °C, ${short(atmosphere.relativeHumidityPercent)} % humidity, ground reflection ${ground?.enabled ? short(ground.reflectionFactor) : 'off'}, ear height ${short(scene.defaultListenerHeightM)} m`,
      `Shown in the app: ${describeSelection(scene.bandSelection)}, colours ${colormap.rangeMode}, isolines ${colormap.isolineStepDb || 'off'}`,
    ].join('\n'),
    section_(
      'Groups',
      table(
        ['id', 'name', 'gain dB', 'delay ms', 'polarity', 'high pass', 'low pass', 'EQ'],
        scene.dspGroups.map(({ id, name, dsp }) => [
          id,
          cleanName(name, 40),
          short(dsp.gainDb) + (dsp.muted ? ' muted' : ''),
          short(dsp.delayMs),
          dsp.invertPolarity ? 'inverted' : 'normal',
          describeFilter(dsp.highPass),
          describeFilter(dsp.lowPass),
          dsp.eqBands
            .map(
              (eq) =>
                `${eq.type} ${formatHertz(eq.frequencyHz)} ${short(eq.gainDb)} dB Q ${short(eq.q)}${eq.enabled ? '' : ' (off)'}`,
            )
            .join('; ') || '–',
        ]),
      ),
      scene.dspGroups.length,
    ),
    section_(
      'Loudspeakers',
      table(
        ['id', 'speakerId', 'group', 'x, y, z', 'azimuth', 'tilt', 'roll', 'twin at -y', 'trim'],
        scene.pointSources.map((s) => [
          s.id,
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
      scene.pointSources.length,
    ),
    section_(
      'Sub arrays',
      table(
        ['id', 'speakerId', 'group', 'mode', 'boxes', 'x, y, z', 'azimuth', 'spacing', 'other'],
        scene.subArrays.map((s) => [
          s.id,
          s.speakerId,
          s.dspGroupId,
          s.mode,
          String(s.boxCount),
          position(s.origin),
          short(s.azimuthDeg),
          short(s.spacingM),
          [
            s.mode === 'cardioid-csa' ? `depth ${short(s.cardioidDepthOffsetM)} m` : '',
            s.mode === 'delay-arc' ? `arc ${short(s.arcAngleDeg)}°` : '',
            s.muted ? 'muted' : '',
          ]
            .filter(Boolean)
            .join(', ') || '–',
        ]),
      ),
      scene.subArrays.length,
    ),
    section_(
      'Zones',
      table(
        ['id', 'role', 'x', 'width', 'y centre', 'floor z', 'ear height'],
        scene.surfaces.map((s) => [
          s.id,
          s.enabled ? s.role : `${s.role}, disabled`,
          `${short(s.xStart)} to ${short(s.xEnd)}`,
          s.widthStart === s.widthEnd
            ? short(s.widthStart)
            : `${short(s.widthStart)} to ${short(s.widthEnd)}`,
          short(s.yCenter),
          s.zStart === s.zEnd ? short(s.zStart) : `${short(s.zStart)} to ${short(s.zEnd)}`,
          short(s.earHeightM),
        ]),
      ),
      scene.surfaces.length,
    ),
    section_(
      'Microphones',
      table(
        ['id', 'name', 'x, y, z'],
        scene.virtualMics.map((m) => [
          m.id,
          cleanName(m.name, 40) + (m.enabled ? '' : ' (off)'),
          position(m.position),
        ]),
      ),
      scene.virtualMics.length,
    ),
    storedSpeakerIds.size > 0
      ? `Loudspeakers stored in the file\n${[...storedSpeakerIds]
          .map((id) => `${id}: ${cleanName(speakers.get(id)?.name ?? '')}`)
          .join('\n')}`
      : '',
  ];
  const warnings = findWarnings(project);
  if (warnings.length > 0) blocks.push(`To check\n${warnings.map((w) => `- ${w}`).join('\n')}`);
  return blocks.filter(Boolean).join('\n\n');
}

function section_(title: string, content: string, count: number): string {
  return count > 0 ? `${title}\n${content}` : `${title}: none`;
}

function describeFilter(filter: {
  readonly topology: string;
  readonly frequencyHz: number;
}): string {
  return filter.topology === 'off' ? '–' : `${filter.topology} ${formatHertz(filter.frequencyHz)}`;
}

function describeTrim(source: ProjectScene['pointSources'][0]): string {
  const parts = [
    source.trimGainDb !== 0 ? `${short(source.trimGainDb)} dB` : '',
    source.trimDelayMs !== 0 ? `${short(source.trimDelayMs)} ms` : '',
    source.invertPolarity ? 'inverted' : '',
    source.muted ? 'muted' : '',
  ];
  return parts.filter(Boolean).join(', ') || '–';
}

function describeSpeakerInDetail(info: SpeakerInfo): string {
  const { width, height, depth } = info.dimensionsMeters;
  return [
    `${info.name} (${info.id}), ${info.manufacturer}, ${info.category}`,
    `${short(info.low3dBHz, 0)} Hz to ${short(info.high3dBHz, 0)} Hz at -3 dB, ${short(info.maxContinuousSpl1mDb, 1)} dB continuous at 1 m, ${short(info.sensitivity1W1mDbSpl, 1)} dB for 1 W at 1 m`,
    `Nominal ${short(info.horizontalDeg, 0)} x ${short(info.verticalDeg, 0)} degrees; ${short(width)} x ${short(height)} x ${short(depth)} m (width, height, depth)`,
    '',
    table(
      ['Hz', 'horizontal deg', 'vertical deg', 'on axis dB'],
      (info.beamwidth ?? []).map((entry, i) => [
        String(entry.frequencyHz),
        short(entry.horizontalDeg, 0),
        short(entry.verticalDeg, 0),
        level(info.response?.[i]?.levelDb),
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
    storedSpeakers: [...project.storedSpeakerIds],
    warnings: findWarnings(project),
  };
}

function openTemplate(root: string, from: string): Project {
  if (from === EMPTY) return createProject('', {}, emptyScene(), DEFAULT_COLORMAP_CONFIG, []);
  const preset = DEMO_VENUE_PRESETS.find(({ id }) => id === from);
  if (preset) return createProject('', {}, preset.createScene(), DEFAULT_COLORMAP_CONFIG, []);
  if (!/[./\\~]/.test(from)) {
    const ids = [EMPTY, ...DEMO_VENUE_PRESETS.map(({ id }) => id)].join(', ');
    throw new ToolError(`from: "${from}" is unknown. Use ${ids}, or the path of a project.`);
  }
  return readProject(resolveProjectPath(root, from));
}

function emptyScene(): ProjectScene {
  const base: Project = createProject(
    '',
    {},
    {
      id: `proj-${Date.now().toString(36)}`,
      name: 'Project',
      driveOffsetDb: 0,
      atmosphere: { ...DEFAULT_ATMOSPHERE },
      reflectors: [{ ...DEFAULT_GROUND_REFLECTOR }],
      bandSelection: parseBand('A', 'third').selection,
      planBounds: { xMin: -5, xMax: 20, yMin: -8, yMax: 8 },
      sectionBounds: { xMin: -5, xMax: 20, zMin: 0, zMax: 6, sliceYM: 0 },
      defaultListenerHeightM: 1.65,
      surfaces: [],
      dspGroups: [],
      pointSources: [],
      subArrays: [],
      virtualMics: [],
    },
    DEFAULT_COLORMAP_CONFIG,
    [],
  );
  return editProject(base, { add: { groups: [{ id: 'main', name: 'Main' }] } }).project.scene;
}

function titleFromPath(absolutePath: string): string {
  const file = absolutePath.split(/[\\/]/).at(-1) ?? 'Project';
  return file.slice(0, -PROJECT_EXTENSION.length) || 'Project';
}

function brief(value: unknown): string {
  if (typeof value === 'number') return short(value, 3);
  const text = JSON.stringify(value) ?? 'nothing';
  return text.length > 160 ? `${text.slice(0, 159)}…` : text;
}
