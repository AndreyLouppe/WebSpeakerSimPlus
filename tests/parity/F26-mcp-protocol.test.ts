// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * F26 · MCP server (docs/parity/features/F26-mcp-server.md): the protocol and the command line.
 *
 * AC1: the official client lists and calls every tool, mistakes come back as errors it can act on,
 * and standard output carries nothing but the protocol. AC8: speed. AC9: lengths of the texts.
 */

import { spawn, spawnSync, type SpawnSyncReturns } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  Workbench,
  demoProject,
  type Args,
  type CoverageResult,
  type ProjectInfo,
  type ProjectJson,
} from './F26-mcp-workbench.js';

const START = path.resolve(import.meta.dirname, '../../mcp/start.mjs');
const FILE = 'club.wss-project.json';
const LINE_BOX = 'builtin-line-8-100';
const TOOLS = [
  'align_groups',
  'auto_splay',
  'build_speaker',
  'create_project',
  'describe_project',
  'edit_project',
  'evaluate_coverage',
  'evaluate_points',
  'list_speakers',
  'render_view',
  'sweep',
];

vi.setConfig({ testTimeout: 20_000 }); // processes to start, on slow machines too

let bench: Workbench;
let client: Client;
let startMs: number;

beforeAll(async () => {
  bench = new Workbench();
  bench.write(FILE, demoProject('club-cardioid-pa'));
  client = new Client({ name: 'f26-test', version: '1.0.0' });
  const started = performance.now();
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [START],
      env: { WSS_MCP_ROOT: bench.root },
    }),
  );
  startMs = performance.now() - started;
});
afterAll(async () => {
  await client?.close();
  bench?.dispose();
});

interface Answer {
  failed: boolean;
  text: string;
  images: { mimeType: string; data: string }[];
}

async function call(
  name: string,
  args: Args,
  options?: Parameters<Client['callTool']>[1],
): Promise<Answer> {
  const { content, isError } = await client.callTool({ name, arguments: args }, options);
  return {
    failed: isError === true,
    text: content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n'),
    images: content.flatMap((part) => (part.type === 'image' ? [part] : [])),
  };
}

/** A project with so many microphones that its description is far above 40,000 characters. */
function crowded(): ProjectJson {
  const project = demoProject('club-cardioid-pa');
  const [mic] = project.scene.virtualMics;
  project.scene.virtualMics = Array.from({ length: 1500 }, (_, i) => ({ ...mic, id: `seat-${i}` }));
  return project;
}

describe('F26 AC1, AC9: over the protocol', () => {
  it('describes itself and its tools, in texts that are not cut', async () => {
    const instructions = client.getInstructions() ?? '';
    expect(instructions.length).toBeGreaterThan(100);
    expect(instructions.length).toBeLessThan(2048);
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual(TOOLS);
    for (const { description = '', inputSchema } of tools) {
      expect(description.length).toBeGreaterThan(50);
      expect(description.length).toBeLessThan(4096);
      expect(inputSchema.type).toBe('object');
    }
    const editing = tools.find((tool) => tool.name === 'edit_project')?.inputSchema.properties;
    expect(Object.keys(editing ?? {})).toEqual(
      expect.arrayContaining(['project', 'set', 'add', 'remove', 'saveAs', 'overwrite']),
    );
  });

  it('runs every tool', async () => {
    const calls: Record<string, Args> = {
      create_project: { project: 'new.wss-project.json' },
      list_speakers: {},
      describe_project: { project: FILE },
      edit_project: {
        project: FILE,
        set: { 'grp-subs.delayMs': 1 },
        add: {
          lineArrays: [
            {
              id: 'line',
              dspGroupId: 'grp-mains',
              position: { x: 0, y: 0, z: 5 },
              boxes: [0, 2, 4].map((splayDeg) => ({
                speakerId: LINE_BOX,
                splayDeg,
              })),
            },
          ],
        },
      },
      auto_splay: { project: FILE, array: 'line', strategy: 'arcuate' },
      align_groups: { project: FILE, at: 'mic-foh', groups: ['grp-subs', 'grp-mains'] },
      evaluate_coverage: { project: FILE, bands: [63] },
      evaluate_points: { project: FILE, bands: [63] },
      sweep: { project: FILE, vary: { 'grp-subs.delayMs': [0, 1] }, bands: [63] },
      render_view: { project: FILE, width: 400 },
      build_speaker: {
        recipe: fs.readFileSync('skills/speaker-recipe/examples/reflex.json', 'utf8'),
      },
    };
    expect(Object.keys(calls).sort()).toEqual(TOOLS);
    for (const [name, args] of Object.entries(calls)) {
      const { failed, text, images } = await call(name, args);
      expect(failed, `${name}: ${text}`).toBe(false);
      expect(text.length).toBeGreaterThan(20);
      expect(images.map((image) => image.mimeType)).toEqual(
        name === 'render_view' ? ['image/png'] : [],
      );
      // "PNG" after the first byte, in base64.
      if (images[0]) expect(images[0].data).toMatch(/^iVBORw0KGgo/);
    }
    expect(bench.files()).toEqual([FILE, 'new.wss-project.json']);
  });

  it('answers a mistake with an error that says what is possible, and goes on', async () => {
    for (const [name, args, hint] of [
      ['describe_project', { project: 'nope.wss-project.json' }, 'nope.wss-project.json'],
      ['describe_project', { project: FILE, zones: [] }, 'zones'],
      ['evaluate_coverage', { project: FILE, bands: 'A' }, 'bands'],
      ['evaluate_coverage', { bands: ['A'] }, 'project'],
      ['evaluate_points', { project: FILE, mics: ['foh'] }, 'mic-foh'],
      ['edit_project', { project: FILE, set: { 'subs.delayMs': 1 } }, 'grp-subs'],
    ] as const) {
      const { failed, text } = await call(name, args);
      expect([name, failed]).toEqual([name, true]);
      expect(text).toContain(hint);
      expect(text).not.toMatch(/\n\s+at .+:\d+:\d+/); // no list of calls
    }
    expect((await call('describe_project', { project: FILE })).failed).toBe(false);
  });

  it('cuts a text above 40,000 characters at the end of a line, and says so', async () => {
    const file = 'crowd.wss-project.json';
    bench.write(file, crowded());
    const full = (await bench.call('describe_project', { project: file })).text;
    expect(full.length).toBeGreaterThan(60_000);
    const { failed, text } = await call('describe_project', { project: file });
    expect(failed).toBe(false);
    // What is kept, then an empty line and the note.
    const kept = text.slice(0, text.lastIndexOf('\n\n'));
    expect(full.startsWith(`${kept}\n`)).toBe(true);
    expect(kept.length).toBeLessThanOrEqual(40_000);
    expect(kept.length).toBeGreaterThan(39_000);
    expect(text.slice(kept.length)).toMatch(/cut.*ask for fewer/is);
    fs.rmSync(bench.path(file));
  });

  it('keeps every edit of a file when several are sent together', async () => {
    const file = 'shared.wss-project.json';
    bench.write(file, demoProject('club-cardioid-pa'));
    // The first edit takes longer: a loudspeaker file with a compressed part to read.
    const packed = zlib.deflateSync(Buffer.alloc(200_000));
    const size = Buffer.alloc(4);
    size.writeUInt32LE(packed.length);
    const header = Buffer.from('EGLL\x01\0\0\0SUB 18" Subwoofer 136 dB\0Audio\0');
    fs.writeFileSync(bench.path('slow.gll'), Buffer.concat([header, size, packed]));
    const ids = Array.from({ length: 8 }, (_, i) => `seat-${i}`);
    const answers = await Promise.all([
      call('edit_project', {
        project: file,
        add: { speakers: [{ file: 'slow.gll', id: 'slow' }] },
      }),
      ...ids.map((id, i) =>
        call('edit_project', {
          project: i % 2 ? file : bench.path(file), // two ways to name the same file
          add: { mics: [{ id, position: { x: 3 + i, y: 0 } }] },
        }),
      ),
      call('edit_project', { project: file, set: { 'grp-subs.delayMs': 2.5 } }),
      call('edit_project', { project: file, set: { 'nothing.here': 1 } }), // must not harm the others
    ]);
    expect(answers.map(({ failed }) => failed)).toEqual([...Array<boolean>(10).fill(false), true]);
    const { scene, customSpeakers } = bench.json(file);
    expect(customSpeakers.map(({ id }) => id)).toEqual(['slow']);
    expect(scene.virtualMics.map(({ id }) => id)).toEqual(expect.arrayContaining(ids));
    expect(scene.dspGroups.find(({ id }) => id === 'grp-subs')?.dsp.delayMs).toBe(2.5);
    expect(bench.files().filter((name) => name.includes('shared'))).toEqual([file]);
  });

  it('reports the progress of a sweep, and stops when the call is cancelled', async () => {
    const progress: number[] = [];
    const vary = { 'grp-subs.delayMs': { from: 0, to: 20, step: 0.01 } };
    const stop = new AbortController();
    const cancelled = call(
      'sweep',
      { project: FILE, vary },
      {
        signal: stop.signal,
        onprogress: ({ progress: done, total }) => {
          expect(done).toBeLessThanOrEqual(total ?? Infinity);
          progress.push(done);
          stop.abort();
        },
      },
    );
    await expect(cancelled).rejects.toThrow();
    expect(progress.length).toBeGreaterThan(0);
    // Without the cancellation the sweep would keep the server busy for 30 s.
    const started = performance.now();
    await call('list_speakers', {});
    expect(performance.now() - started).toBeLessThan(3000);
  });

  it('writes only JSON-RPC to standard output, and ends when its input closes', async () => {
    const server = spawn(process.execPath, [START], {
      env: { ...process.env, WSS_MCP_ROOT: bench.root },
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    let output = '';
    const answered = new Promise<void>((resolve, reject) => {
      server.on('error', reject);
      server.on('close', () => reject(new Error(`The server ended after: ${output}`)));
      server.stdout.on('data', (chunk: Buffer) => {
        output += chunk.toString();
        // Answers may come in any order.
        if ([1, 2, 3, 4].every((id) => output.includes(`"id":${id}`)) && output.endsWith('\n')) {
          resolve();
        }
      });
    });
    const send = (message: object): void => {
      server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
    };
    const callTool = (id: number, name: string, args: Args): void =>
      send({ id, method: 'tools/call', params: { name, arguments: args } });
    send({
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'raw', version: '1.0.0' },
      },
    });
    send({ method: 'notifications/initialized' });
    callTool(2, 'evaluate_coverage', { project: FILE, bands: [63] });
    callTool(3, 'describe_project', { project: 'nope.wss-project.json' });
    callTool(4, 'render_view', { project: FILE, width: 300 });
    await answered;

    const messages = output
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { jsonrpc: string; id?: number; result?: object });
    expect(messages.every((message) => message.jsonrpc === '2.0')).toBe(true);
    expect(messages.flatMap(({ id }) => id ?? []).sort()).toEqual([1, 2, 3, 4]);
    expect(messages.find(({ id }) => id === 3)?.result).toMatchObject({ isError: true });

    const ended = new Promise<number | null>((resolve) => server.on('exit', resolve));
    const closed = performance.now();
    server.stdin.end();
    expect(await ended).toBe(0);
    expect(performance.now() - closed).toBeLessThan(2 * 2000);
  });
});

describe('F26 AC8: speed', () => {
  // The limits of the spec are for the machine it was written on: twice as long here.
  it('starts, computes six bands and draws a picture in time', async () => {
    const timed = async (name: string, args: Args): Promise<number> => {
      const started = performance.now();
      const { failed } = await call(name, { project: FILE, ...args });
      expect(failed).toBe(false);
      return performance.now() - started;
    };
    const figuresMs = await timed('evaluate_coverage', { bands: ['A', 63, 125, 250, '1k', '4k'] });
    const pictureMs = await timed('render_view', { band: 'A' });
    // Not `console.log`, which some reporters hide when a test passes.
    process.stdout.write(
      `F26 AC8: start ${startMs.toFixed(0)} ms, six bands ${figuresMs.toFixed(0)} ms, ` +
        `picture ${pictureMs.toFixed(0)} ms\n`,
    );
    expect(startMs).toBeLessThan(2 * 1000);
    expect(figuresMs).toBeLessThan(2 * 2000);
    expect(pictureMs).toBeLessThan(2 * 2000);
  });
});

describe('F26: command line', () => {
  /** Runs the command in the temporary folder, without the variables that name another folder. */
  function run(args: string[], options: { env?: object; input?: string } = {}): Result {
    const env: NodeJS.ProcessEnv = { ...process.env };
    delete env.WSS_MCP_ROOT;
    delete env.CLAUDE_PROJECT_DIR;
    return spawnSync(process.execPath, [START, ...args], {
      cwd: bench.root,
      env: { ...env, ...options.env },
      input: options.input ?? '',
      encoding: 'utf8',
    });
  }
  type Result = SpawnSyncReturns<string>;

  it('prints the documentation of the tools', () => {
    const all = run(['tools']);
    expect(all.status).toBe(0);
    for (const name of TOOLS) expect(all.stdout).toContain(name);
    const one = run(['tools', 'align_groups']);
    expect(one.status).toBe(0);
    expect(one.stdout).toContain('crossoverHz');
    expect(one.stdout).not.toContain('timeLimitS'); // an argument of `sweep` alone
  });

  it('runs a tool with its arguments as JSON, from a file or from standard input', () => {
    const args = JSON.stringify({ project: FILE, bands: [63] });
    bench.write('args.json', args);
    const [direct, file, input] = [
      run(['call', 'evaluate_coverage', args, '--json']),
      run(['call', 'evaluate_coverage', '@args.json', '--json']),
      run(['call', 'evaluate_coverage', '-', '--json'], { input: args }),
    ];
    expect([direct.status, file.status, input.status]).toEqual([0, 0, 0]);
    const { results } = JSON.parse(direct.stdout) as CoverageResult;
    expect(results[0].rows[0].band).toBe('63 Hz');
    expect([JSON.parse(file.stdout), JSON.parse(input.stdout)]).toEqual([{ results }, { results }]);

    const text = run(['call', 'evaluate_coverage', args]);
    expect(text.stdout).toContain('63 Hz');
    expect(() => JSON.parse(text.stdout) as unknown).toThrow();
  });

  it('does not cut the data of `call --json`', () => {
    bench.write('crowd.wss-project.json', crowded());
    const args = JSON.stringify({ project: 'crowd.wss-project.json' });
    const { status, stdout } = run(['call', 'describe_project', args, '--json']);
    expect(status).toBe(0);
    expect(stdout.length).toBeGreaterThan(100_000);
    expect((JSON.parse(stdout) as ProjectInfo).scene.virtualMics).toHaveLength(1500);
    fs.rmSync(bench.path('crowd.wss-project.json'));
  });

  it('ends with 1 and a message on standard error when a tool fails', () => {
    bench.write('secret.txt', 'MARKER7f3a is my password');
    for (const args of [
      ['call', 'describe_project', '{"project":"nope.wss-project.json"}', '--json'],
      ['call', 'describe_project', '@secret.txt'],
      ['call', 'no_such_tool', '{}'],
    ]) {
      const { status, stdout, stderr } = run(args);
      expect([status, stdout]).toEqual([1, '']);
      expect(stderr.trim()).not.toBe('');
      expect(stderr).not.toContain('MARKER7f3a');
    }
  });

  it('starts relative paths from WSS_MCP_ROOT, else CLAUDE_PROJECT_DIR, else the current folder', () => {
    const [root, client] = [new Workbench(), new Workbench()];
    try {
      for (const folder of [root, client]) folder.write(FILE, demoProject('club-cardioid-pa'));
      const projectFor = (env: object): string => {
        const { stdout } = run(
          ['call', 'describe_project', JSON.stringify({ project: FILE }), '--json'],
          {
            env,
          },
        );
        return (JSON.parse(stdout) as ProjectInfo).project;
      };
      const both = { WSS_MCP_ROOT: root.root, CLAUDE_PROJECT_DIR: client.root };
      expect(projectFor(both)).toBe(root.path(FILE));
      expect(projectFor({ CLAUDE_PROJECT_DIR: client.root })).toBe(client.path(FILE));
      expect(projectFor({})).toBe(bench.path(FILE));
    } finally {
      root.dispose();
      client.dispose();
    }
  });
});
