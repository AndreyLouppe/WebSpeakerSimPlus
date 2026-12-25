// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Shared by the F26 tests: the tools, called through the contract of
 * docs/parity/features/F26-mcp-server.md in a temporary folder, and projects written by hand.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { WssSpeakerJson } from 'stagebus/contracts';
import { expect } from 'vitest';
import { ToolError } from '../../mcp/lib/errors.js';
import { createTools } from '../../mcp/tools.js';
import { getBuiltinSpeakerMap } from '../../src/library/builtin-speakers.js';
import { getDemoPresetById } from '../../src/library/demo-presets.js';
import type { SpeakerDefinition } from '../../src/library/speaker-schema.js';
import { DEFAULT_COLORMAP_CONFIG, type ColormapConfig } from '../../src/model/colormap-config.js';
import type { ProjectScene } from '../../src/model/project-types.js';
import {
  deserializeProjectBundle,
  serializeProjectBundle,
} from '../../src/model/session-storage.js';
import type { GeneratedSubCabinet } from '../../src/physics/sub-array-designer.js';

export type Mutable<T> = T extends readonly (infer Item)[]
  ? Mutable<Item>[]
  : T extends object
    ? { -readonly [Key in keyof T]: Mutable<T[Key]> }
    : T;

/** Content of a `.wss-project.json` file. */
export interface ProjectJson {
  format: string;
  exportedAtIso: string;
  scene: Mutable<ProjectScene>;
  colormap: Mutable<ColormapConfig>;
  customSpeakers: Mutable<WssSpeakerJson>[];
}

export type Args = Record<string, unknown>;
export type Changes = Record<string, unknown>;
export type Levels = Record<string, number | null>;

export interface ProjectInfo {
  project: string;
  scene: ProjectScene;
  colormap: ColormapConfig;
  storedSpeakers: string[];
  warnings: string[];
  boxes: GeneratedSubCabinet[];
}

export interface EditResult extends ProjectInfo {
  changes: { name: string; before: unknown; after: unknown }[];
  added: string[];
  removed: string[];
}

export interface CoverageRow {
  band: string;
  zone: string | null;
  points: number;
  meanDb: number | null;
  minDb: number | null;
  maxDb: number | null;
  stdDevDb: number | null;
  within3DbPercent: number | null;
  within6DbPercent: number | null;
  stageMeanDb: number | null;
  audienceMinusStageDb: number | null;
}

export interface CoverageResult {
  results: { project: string; name: string; rows: CoverageRow[]; savedRows?: CoverageRow[] }[];
}

export interface PointsResult {
  points: {
    name: string;
    x: number;
    y: number;
    z: number;
    levels: Levels;
    savedLevels?: Levels;
    groups?: Record<string, Levels>;
    inPhase?: Levels;
    arrivals?: {
      source: string;
      group: string;
      reflected: boolean;
      timeMs: number;
      levelDb: number;
      distanceM: number;
    }[];
  }[];
}

export interface AlignResult {
  set: Changes;
  pairs: {
    low: string;
    high: string;
    crossoverHz: number;
    levelGapDb: number;
    lossBeforeDb: number;
    lossAfterDb: number;
  }[];
  leftOut: { id: string; sameBandAs: string }[];
  facingAway: { id: string; from: string }[];
}

export interface SweepEntry {
  set: Changes;
  score: number | null;
  rows: CoverageRow[];
  quietDb?: Levels;
  warnings: string[];
}

export interface SweepResult {
  combinations: number;
  evaluated: number;
  complete: boolean;
  current: SweepEntry;
  saved?: SweepEntry;
  best: SweepEntry[];
  withoutEffect: string[];
  atEnd: string[];
}

export interface ToolOutput {
  text: string;
  data: unknown;
  image?: { mimeType: string; bytes: Uint8Array };
}

/** The tools in an empty temporary folder. */
export class Workbench {
  public readonly root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wss-f26-')));
  private readonly tools = createTools({ root: this.root });

  public async call(name: string, args: Args, context?: object): Promise<ToolOutput> {
    const tool = this.tools.find((candidate: { name: string }) => candidate.name === name);
    if (!tool) throw new Error(`There is no tool ${name}.`);
    return tool.run(args, context);
  }

  /** `data` of a call, as a client receives it: after JSON. */
  public async run<T>(name: string, args: Args, context?: object): Promise<T> {
    const { data } = await this.call(name, args, context);
    return JSON.parse(JSON.stringify(data)) as T;
  }

  /** Message of a call that must fail. */
  public async failure(name: string, args: Args): Promise<string> {
    const error: unknown = await this.call(name, args).then(
      () => null,
      (reason: unknown) => reason,
    );
    expect(error, `${name} must refuse ${JSON.stringify(args)}`).toBeInstanceOf(ToolError);
    return (error as Error).message;
  }

  public path(file: string): string {
    return path.join(this.root, file);
  }

  public write(file: string, content: ProjectJson | string): void {
    const text = typeof content === 'string' ? content : JSON.stringify(content, null, 2);
    fs.writeFileSync(this.path(file), text);
  }

  public text(file: string): string {
    return fs.readFileSync(this.path(file), 'utf8');
  }

  public json(file: string): ProjectJson {
    return JSON.parse(this.text(file)) as ProjectJson;
  }

  public files(): string[] {
    return fs.readdirSync(this.root).sort();
  }

  public dispose(): void {
    fs.rmSync(this.root, { recursive: true, force: true });
  }
}

/** Compares a figure of an answer, which may be rounded to hundredths: the app itself shows tenths. */
export function expectNear(
  actual: number | null | undefined,
  expected: number,
  tolerance = 0.0051,
): void {
  expect(actual, `a number near ${expected}`).toBeTypeOf('number');
  expect(Math.abs((actual as number) - expected), `${actual} is not ${expected}`).toBeLessThan(
    tolerance,
  );
}

/** Scene and loudspeakers of a project file, as the app has them after opening it. */
export function openInApp(text: string): {
  scene: ProjectScene;
  speakers: ReadonlyMap<string, SpeakerDefinition>;
} {
  const { scene, customSpeakers } = deserializeProjectBundle(text);
  const speakers = new Map(getBuiltinSpeakerMap());
  for (const speaker of customSpeakers) speakers.set(speaker.id, speaker);
  return { scene, speakers };
}

/** Project file of a demo venue. */
export function demoProject(id: string): ProjectJson {
  const scene = getDemoPresetById(id).createScene();
  return JSON.parse(serializeProjectBundle(scene, DEFAULT_COLORMAP_CONFIG, [])) as ProjectJson;
}

/** The club demo venue as an old file: its subwoofers are a loudspeaker stored in the file. */
export function legacyProject(): ProjectJson {
  const file = path.join(import.meta.dirname, 'fixtures/legacy.wss-project.json');
  return JSON.parse(fs.readFileSync(file, 'utf8')) as ProjectJson;
}
