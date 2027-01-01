// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const run = promisify(execFile);
const BUILD_SCRIPT = path.resolve(import.meta.dirname, '../scripts/build-mcp.mjs');

/** The single file of `npm run build:mcp`, alone in a folder without packages. */
describe('single file', { timeout: 30_000 }, () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wss-mcp-'));
  const file = path.join(folder, 'wss-mcp.mjs');
  const call = async (...args: string[]): Promise<string> => {
    const env = { PATH: process.env.PATH, WSS_MCP_ROOT: folder };
    return (await run(process.execPath, [file, ...args], { cwd: folder, env })).stdout;
  };

  beforeAll(() => run(process.execPath, [BUILD_SCRIPT, file]));
  afterAll(() => {
    fs.rmSync(folder, { recursive: true, force: true });
  });

  it('creates a project and draws it, with its own fonts and SVG renderer', async () => {
    await call('call', 'create_project', '{"project": "club", "from": "club-cardioid-pa"}');
    await call('call', 'render_view', '{"project": "club", "saveAs": "club.png"}');
    expect(fs.statSync(path.join(folder, 'club.png')).size).toBeGreaterThan(50_000);
  });

  it('holds the instructions for writing a recipe', async () => {
    expect(await call('call', 'build_speaker', '{}')).toContain('# Write a loudspeaker recipe');
  });

  it('carries the licenses of the packages it contains', () => {
    const text = fs.readFileSync(file, 'utf8');
    for (const name of ['stagebus', 'zod', '@resvg/resvg-wasm', '@expo-google-fonts/inter']) {
      expect(text).toMatch(new RegExp(`^${name} \\d+\\.\\d+`, 'm'));
    }
    expect(text).toContain('Permission is hereby granted');
  });

  it('keeps the scratch arrays of the solver constant, without which it is a third slower', () => {
    const text = fs.readFileSync(file, 'utf8');
    expect(text).toMatch(/\bconst ([\w$]+=new Float64Array\([\w$]+\)[,;]){4}/);
    expect(text).not.toMatch(/\bvar ([\w$]+=[^=;]+,)*[\w$]+=new Float64Array\(/);
  });

  it('fails with a message and an exit code, without a stack trace', async () => {
    const failure = await call('call', 'describe_project', '{"project": "nothing"}').catch(
      (error: unknown) => error as { code: number; stderr: string },
    );
    expect(failure).toMatchObject({ code: 1, stderr: expect.stringMatching(/^No file at .+\n$/) });
  });
});
