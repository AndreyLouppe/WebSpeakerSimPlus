// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** A failure the assistant can act on: the message says what is wrong and what is possible. */
export class ToolError extends Error {
  public override readonly name = 'ToolError';
}

/** Result of `compute`, or `undefined` when it fails with a message for the assistant. */
export async function unlessRefused<T>(compute: () => T | Promise<T>): Promise<T | undefined> {
  try {
    return await compute();
  } catch (error) {
    if (error instanceof ToolError) return undefined;
    throw error;
  }
}

/** Joins a list for a message, cut after `limit` entries. */
export function listForMessage(items: Iterable<string>, limit: number = 40): string {
  const all = [...items];
  if (all.length === 0) return 'none';
  const shown = all.slice(0, limit).join(', ');
  return all.length > limit ? `${shown}, and ${all.length - limit} more` : shown;
}
