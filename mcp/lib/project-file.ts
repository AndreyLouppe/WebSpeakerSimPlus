// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Reads and writes `.wss-project.json` files without losing what this version does not know. */

import { randomUUID } from 'node:crypto';
import { validateWssProjectV1 } from 'stagebus/contracts';
import { getBuiltinSpeakerMap } from '../../src/library/builtin-speakers.js';
import { serializeSpeakerToJson } from '../../src/library/importers/frd-importer.js';
import type { SpeakerDefinition } from '../../src/library/speaker-schema.js';
import { isBroadbandNoteDue, markBroadband } from '../../src/model/broadband-note.js';
import type { ColormapConfig } from '../../src/model/colormap-config.js';
import { readLineArrays, withLineArrays } from '../../src/model/line-arrays.js';
import { repairGlobalFilter } from '../../src/model/filter-chain.js';
import { repairObjectSets } from '../../src/model/object-sets.js';
import type { ProjectScene } from '../../src/model/project-types.js';
import { deserializeProjectBundle } from '../../src/model/session-storage.js';
import { ToolError } from './errors.js';
import { readFile, writeFileAtomically } from './files.js';
import { cleanName, isPlain } from './format.js';
import { OBJECT_RULES } from './objects.js';

/** Content of a project file, with the loudspeakers it can use. */
export interface Project {
  readonly path: string;
  /** The file as parsed, with the fields this version does not know. */
  readonly raw: Readonly<Record<string, unknown>>;
  readonly scene: ProjectScene;
  readonly colormap: ColormapConfig;
  /** Built-in loudspeakers and those stored in the file, by ID. */
  readonly speakers: ReadonlyMap<string, SpeakerDefinition>;
  /** IDs of the loudspeakers stored in the file. */
  readonly storedSpeakerIds: ReadonlySet<string>;
}

/** What an edit changes in a project. */
export interface ProjectChange {
  readonly scene?: ProjectScene;
  readonly colormap?: ColormapConfig;
  readonly addedSpeakers?: readonly SpeakerDefinition[];
  readonly removedSpeakerIds?: readonly string[];
  /** The precision of broadband maps was chosen, so the note of an old project has done its work. */
  readonly isPrecisionChosen?: boolean;
}

/** Opens a project file. */
export function readProject(absolutePath: string): Project {
  const text = readFile(absolutePath)
    .toString('utf8')
    .replace(/^\uFEFF/, '');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    // The parser quotes the file in its message, which must not reach the caller.
    throw new ToolError(`${absolutePath} is not valid JSON.`);
  }
  if (!isRecord(raw) || raw.format !== 'wss-project-v1') {
    throw new ToolError(`${absolutePath} is not a WebSpeakerSim project.`);
  }
  try {
    const { scene: stored, colormap, customSpeakers } = deserializeProjectBundle(text);
    const scene = withLineArrays(
      repairGlobalFilter(repairObjectSets(stored)),
      readLineArrays(stored),
    );
    assertUsable(
      scene,
      customSpeakers.map(({ id }) => id),
    );
    return createProject(absolutePath, raw, scene, colormap, customSpeakers);
  } catch (error) {
    throw new ToolError(`${absolutePath} cannot be opened: ${cleanName(messageOf(error), 300)}`);
  }
}

/** Fails on what the app never writes: the solver could not compute it, or the answers not show it. */
function assertUsable(scene: ProjectScene, speakerIds: readonly string[]): void {
  const unknown = scene.dspGroups
    .flatMap((group) => OBJECT_RULES.dspGroups.safeParse(group).error?.issues ?? [])
    .find(({ code }) => code === 'invalid_value');
  if (unknown) throw new ToolError(`${unknown.path.join('.')}: ${unknown.message}`);

  const visit = (value: unknown, path: readonly string[]): void => {
    if (typeof value === 'object' && value !== null) {
      for (const [key, inner] of Object.entries(value)) visit(inner, [...path, key]);
    } else if (typeof value === 'string' && path.at(-1) !== 'name' && !isPlain(value)) {
      throw new ToolError(`${path.join('.')} has a line break or an invisible character.`);
    }
  };
  visit(scene, ['scene']);
  visit(speakerIds, ['customSpeakers']);
}

/** Builds a project in memory. */
export function createProject(
  absolutePath: string,
  raw: Readonly<Record<string, unknown>>,
  scene: ProjectScene,
  colormap: ColormapConfig,
  storedSpeakers: readonly SpeakerDefinition[],
): Project {
  return {
    path: absolutePath,
    raw,
    scene,
    colormap,
    speakers: new Map([
      ...getBuiltinSpeakerMap(),
      ...storedSpeakers.map((s) => [s.id, s] as const),
    ]),
    storedSpeakerIds: new Set(storedSpeakers.map((s) => s.id)),
  };
}

/** The project after a change, not written yet. */
export function changeProject(project: Project, change: ProjectChange): Project {
  const added = change.addedSpeakers ?? [];
  const dropped = new Set([...(change.removedSpeakerIds ?? []), ...added.map((s) => s.id)]);
  const stored = Array.isArray(project.raw.customSpeakers) ? project.raw.customSpeakers : [];
  const kept = [...project.storedSpeakerIds].filter((id) => !dropped.has(id));
  const scene = change.scene ?? project.scene;
  const colormap = change.colormap ?? project.colormap;

  return createProject(
    project.path,
    {
      ...project.raw,
      format: 'wss-project-v1',
      ...(change.isPrecisionChosen && markBroadband(false)),
      scene,
      colormap,
      customSpeakers: [
        ...stored.filter((entry) => !dropped.has(String((entry as { id?: unknown }).id))),
        ...added.map((s) => JSON.parse(serializeSpeakerToJson(s)) as unknown),
      ],
    },
    scene,
    colormap,
    [...kept.flatMap((id) => project.speakers.get(id) ?? []), ...added],
  );
}

/**
 * The project under another path. It gets an ID of its own: the library of the app keeps one project
 * per ID, so two files with the same one would replace each other there.
 */
export function copyProject(project: Project, absolutePath: string, name?: string): Project {
  const { scene } = project;
  const id = `proj-${randomUUID().slice(0, 13)}`;
  const copy = changeProject(project, { scene: { ...scene, id, name: name ?? scene.name } });
  return { ...copy, path: absolutePath };
}

/** True for a project of an older version, whose broadband levels were others. */
export function hasOlderLevels({ raw, scene }: Project): boolean {
  return isBroadbandNoteDue(raw, scene);
}

/** Checks a project against the file format of the app, then writes it. */
export function writeProject(project: Project): void {
  const bundle = { ...project.raw, exportedAtIso: new Date().toISOString() };
  const { valid, issues } = validateWssProjectV1(bundle);
  if (!valid) {
    const list = issues.slice(0, 5).map((issue) => `${issue.path}: ${issue.message}`);
    throw new ToolError(`Nothing written, the project would not open: ${list.join(' ')}`);
  }
  writeFileAtomically(project.path, JSON.stringify(bundle, null, 2));
}

/** True for a plain JSON object. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Text of any thrown value. */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
