// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** What a tool is, for the protocol server and for the command line alike. */

import type * as z from 'zod/v4';
import { ToolError } from './errors.js';

/** Answer of a tool: text for the assistant, data for scripts and tests, sometimes a picture. */
export interface ToolResult {
  readonly text: string;
  readonly data: unknown;
  readonly image?: { readonly mimeType: string; readonly bytes: Uint8Array };
}

/** Means given to a tool while it runs. */
export interface ToolContext {
  readonly signal?: AbortSignal;
  readonly onProgress?: (done: number, total: number, message: string) => void;
}

/** One tool, with its documentation and its checked arguments. */
export interface ToolDefinition {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: z.ZodObject;
  readonly annotations: { readonly readOnlyHint: boolean; readonly destructiveHint?: boolean };
  run(args: unknown, context?: ToolContext): Promise<ToolResult>;
}

/** Builds a tool whose handler receives arguments already checked against `inputSchema`. */
export function defineTool<S extends z.ZodObject>(
  definition: Omit<ToolDefinition, 'run' | 'inputSchema'> & {
    readonly inputSchema: S;
    readonly handler: (args: z.output<S>, context: ToolContext) => ToolResult | Promise<ToolResult>;
  },
): ToolDefinition {
  const { handler, ...rest } = definition;
  return {
    ...rest,
    async run(args, context = {}) {
      const parsed = rest.inputSchema.safeParse(args ?? {});
      if (!parsed.success) throw new ToolError(describeIssues(parsed.error.issues));
      return handler(parsed.data as z.output<S>, context);
    },
  };
}

/** One line per problem: `add.sources.0.position: expected object, received undefined`. */
export function describeIssues(
  issues: readonly { readonly path: readonly PropertyKey[]; readonly message: string }[],
): string {
  return issues
    .slice(0, 8)
    .map(({ path, message }) => (path.length ? `${path.join('.')}: ${message}` : message))
    .join('\n');
}
