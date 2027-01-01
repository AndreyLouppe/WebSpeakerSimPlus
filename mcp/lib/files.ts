// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** File access of the server: extension checks, size limits, and writes that replace a file at once. */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ToolError } from './errors.js';

/** Extension of the project files. */
export const PROJECT_EXTENSION = '.wss-project.json';
/** Extension of the loudspeaker files, the only other JSON files that the server writes. */
export const SPEAKER_EXTENSION = '.wss-speaker.json';
const MAX_FILE_BYTES = 128 * 1024 * 1024;
let temporaryFileCounter = 0;

/** Folder that relative paths start from. */
export function resolveRootFolder(env: NodeJS.ProcessEnv = process.env): string {
  return path.resolve(env.WSS_MCP_ROOT || env.CLAUDE_PROJECT_DIR || process.cwd());
}

/** Turns a path given by the caller into an absolute one. */
export function resolvePath(root: string, input: string): string {
  if (input.includes('\0') || input.trim() === '') throw new ToolError('The path is empty.');
  if (input === '~' || input.startsWith('~/')) return path.join(os.homedir(), input.slice(1));
  return path.resolve(root, input);
}

/** Absolute path of a project; the extension may be left out. */
export function resolveProjectPath(root: string, input: string): string {
  const absolute = resolvePath(root, input);
  if (/(^|[\\/])\.{0,2}$/.test(input))
    throw new ToolError(`"${input}" is a folder, not a project.`);
  if (absolute.toLowerCase().endsWith(PROJECT_EXTENSION)) return absolute;
  if (path.extname(absolute) === '') return absolute + PROJECT_EXTENSION;
  throw new ToolError(
    `"${path.basename(absolute)}" is not a project file: the name must end in ${PROJECT_EXTENSION}.`,
  );
}

/** Reads a whole file, or explains why it cannot. */
export function readFile(absolutePath: string): Buffer {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(absolutePath);
  } catch {
    throw new ToolError(`No file at ${absolutePath}.`);
  }
  if (!stat.isFile()) throw new ToolError(`${absolutePath} is not a file.`);
  if (stat.size > MAX_FILE_BYTES) {
    throw new ToolError(`${absolutePath} is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB.`);
  }
  try {
    return fs.readFileSync(absolutePath);
  } catch (error) {
    throw new ToolError(`Cannot read ${absolutePath} (${errorCode(error)}).`);
  }
}

/** True when there is a file or a folder at this place. */
export function pathExists(absolutePath: string): boolean {
  return fs.existsSync(absolutePath);
}

/** Fails when `absolutePath` exists and `overwrite` is not set. */
export function assertCanCreate(absolutePath: string, overwrite: boolean): void {
  if (!overwrite && pathExists(absolutePath)) {
    throw new ToolError(
      `${absolutePath} already exists. Choose another name, or pass "overwrite": true to replace it.`,
    );
  }
}

/** Writes next to the target, then replaces it at once, so a reader never sees half a file. */
export function writeFileAtomically(absolutePath: string, content: string | Uint8Array): void {
  if (Buffer.byteLength(content) > MAX_FILE_BYTES) {
    throw new ToolError(
      `Nothing written: the file would be larger than ${MAX_FILE_BYTES / 1024 / 1024} MB.`,
    );
  }
  let target = absolutePath;
  let mode: number | undefined;
  try {
    target = fs.realpathSync(absolutePath);
    mode = fs.statSync(target).mode;
  } catch {
    // New file.
  }
  const folder = path.dirname(target);
  if (!fs.existsSync(folder)) throw new ToolError(`The folder ${folder} does not exist.`);
  if (mode !== undefined) assertCanWrite(target);

  const temporary = path.join(folder, `.wss-mcp-${process.pid}-${++temporaryFileCounter}.tmp`);
  try {
    fs.writeFileSync(temporary, content, { flag: 'wx' });
    if (mode !== undefined) fs.chmodSync(temporary, mode);
    fs.renameSync(temporary, target);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw new ToolError(`Cannot write ${target} (${errorCode(error)}).`);
  }
}

/** A read-only file must stay as it is, although its folder would let another one take its place. */
export function assertCanWrite(
  absolutePath: string,
  advice: string = 'Write a copy with "saveAs".',
): void {
  let isWritable = (fs.statSync(absolutePath).mode & 0o222) !== 0;
  try {
    fs.accessSync(absolutePath, fs.constants.W_OK);
  } catch {
    isWritable = false; // The administrator passes this check on any file, hence the other one.
  }
  if (!isWritable) {
    throw new ToolError(`${absolutePath} is read-only. ${advice}`);
  }
}

function errorCode(error: unknown): string {
  return (error as NodeJS.ErrnoException)?.code ?? 'unknown error';
}
