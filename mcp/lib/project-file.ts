// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Reads and writes `.wss-project.json` files without losing what this version does not know. */

import { randomUUID } from 'node:crypto';
import { validateWssProjectV1 } from 'stagebus/contracts';
import { getBuiltinSpeakerMap } from '../../src/library/builtin-speakers.js';
import { serializeSpeakerToJson } from '../../src/library/importers/frd-importer.js';
import type { SpeakerDefinition } from '../../src/library/speaker-schema.js';
import type { ColormapConfig } from '../../src/model/colormap-config.js';
import type { ProjectScene } from '../../src/model/project-types.js';
import { deserializeProjectBundle } from '../../src/model/session-storage.js';
import { ToolError } from './errors.js';
import { readFile, writeFileAtomically } from './files.js';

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
}

/** Opens a project file. */
export function readProject(absolutePath: string): Project {
  const text = readFile(absolutePath).toString('utf8');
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
    const { scene, colormap, customSpeakers } = deserializeProjectBundle(text);
    return createProject(absolutePath, raw, scene, colormap, customSpeakers);
  } catch (error) {
    throw new ToolError(`${absolutePath} cannot be opened: ${messageOf(error)}`);
  }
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
