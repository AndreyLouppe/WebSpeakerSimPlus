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

/** Called after each step of a long calculation; fails when the caller has given up. */
export type Pause = (message?: string) => Promise<void>;

const PROGRESS_INTERVAL_MS = 500;

/** Lets the server receive a cancellation and answer other calls; reports the progress now and then. */
export function createPause({ signal, onProgress }: ToolContext, total: number): Pause {
  let done = 0;
  let lastReportAt = performance.now();
  return async (message = '') => {
    await new Promise((resolve) => setImmediate(resolve));
    if (signal?.aborted) throw new ToolError('Cancelled.');
    done++;
    if (done > total || performance.now() - lastReportAt < PROGRESS_INTERVAL_MS) return;
    lastReportAt = performance.now();
    onProgress?.(done, total, message);
  };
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
export function describeIssues(issues: readonly z.core.$ZodIssue[]): string {
  return listIssues(issues)
    .slice(0, 8)
    .map(({ path, message }) => (path.length ? `${path.join('.')}: ${message}` : message))
    .join('\n');
}

/** The problems, with those of the closest form where a value can have several. */
export function listIssues(issues: readonly z.core.$ZodIssue[]): z.core.$ZodIssue[] {
  const depthOf = (list: readonly z.core.$ZodIssue[]): number =>
    Math.max(...list.map(({ path }) => path.length));
  return issues.flatMap((issue) => {
    if (issue.code !== 'invalid_union' || issue.errors.length === 0) return issue;
    const [closest] = [...issue.errors].sort(
      (a, b) => depthOf(b) - depthOf(a) || a.length - b.length,
    );
    return listIssues(closest).map((inner) => ({
      ...inner,
      path: [...issue.path, ...inner.path],
    }));
  });
}
