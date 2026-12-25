// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Program behind `mcp/start.mjs` and `dist-mcp/wss-mcp.mjs`. Without argument, it serves the tools on
 * the standard input and output; with one, it is a command line tool. Nothing else may be written to
 * the standard output of the server.
 */

import fs from 'node:fs';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';
import { version } from '../package.json';
import { ToolError } from './lib/errors.js';
import { resolveRootFolder } from './lib/files.js';
import type { ToolDefinition } from './lib/tool.js';
import { createServer, describeFailure } from './server.js';
import { createTools } from './tools.js';

const USAGE = `WebSpeakerSim ${version}, MCP server and command line tool

  (no argument)                     serve the tools on standard input and output
  tools                             list the tools
  tools <name>                      description and arguments of one tool
  call <name> <arguments> [--json]  run one tool: arguments as JSON, @file, or - for standard input;
                                    --json prints the data instead of the text

Relative paths start from WSS_MCP_ROOT, otherwise CLAUDE_PROJECT_DIR, otherwise the current folder.`;

/** Runs the program with the arguments of the command line. */
export async function main(argv: readonly string[]): Promise<void> {
  const tools = createTools({ root: resolveRootFolder() });
  const [command, ...rest] = argv;
  if (command === undefined) return serve(tools);

  try {
    console.log(await runCommand(tools, command, rest));
  } catch (error) {
    console.error(describeFailure(error));
    process.exitCode = 1;
  }
}

function serve(tools: readonly ToolDefinition[]): void {
  const handle = serveStdio(() => createServer(tools));
  const stop = (): void => {
    void Promise.resolve(handle.close()).finally(() => process.exit(0));
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

async function runCommand(
  tools: readonly ToolDefinition[],
  command: string,
  args: readonly string[],
): Promise<string> {
  switch (command) {
    case 'tools':
      return args.length > 0
        ? describeTool(findTool(tools, args[0]))
        : tools.map(({ name, title }) => `${name.padEnd(20)}${title}`).join('\n');
    case 'call': {
      const wantsJson = args.includes('--json');
      const [name, input = '{}'] = args.filter((arg) => arg !== '--json');
      const result = await findTool(tools, name).run(parseArguments(input));
      return wantsJson ? JSON.stringify(result.data, null, 2) : result.text;
    }
    case '--version':
      return version;
    case 'help':
    case '--help':
      return USAGE;
    default:
      throw new ToolError(`Unknown command "${command}".\n\n${USAGE}`);
  }
}

function findTool(tools: readonly ToolDefinition[], name: string | undefined): ToolDefinition {
  const tool = tools.find((candidate) => candidate.name === name);
  if (tool) return tool;
  const names = tools.map((candidate) => candidate.name).join(', ');
  throw new ToolError(`${name ? `Unknown tool "${name}"` : 'No tool named'}. Tools: ${names}.`);
}

function describeTool({ name, title, description, inputSchema }: ToolDefinition): string {
  const schema = z.toJSONSchema(inputSchema, { io: 'input' });
  return `${name}: ${title}\n\n${description}\n\n${JSON.stringify(schema, null, 2)}`;
}

function parseArguments(input: string): unknown {
  let text = input;
  try {
    if (input === '-') text = fs.readFileSync(0, 'utf8');
    else if (input.startsWith('@')) text = fs.readFileSync(input.slice(1), 'utf8');
  } catch {
    throw new ToolError(`Cannot read the arguments from ${input === '-' ? 'the input' : input}.`);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ToolError(
      'The arguments must be valid JSON, for example {"project": "party"}. In a shell, put them between single quotes, or in a file: @arguments.json',
    );
  }
}
