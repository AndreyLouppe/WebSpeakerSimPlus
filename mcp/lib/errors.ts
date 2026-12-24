// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** A failure the assistant can act on: the message says what is wrong and what is possible. */
export class ToolError extends Error {
  public override readonly name = 'ToolError';
}

/** Joins a list for a message, cut after `limit` entries. */
export function listForMessage(items: Iterable<string>, limit: number = 40): string {
  const all = [...items];
  if (all.length === 0) return 'none';
  const shown = all.slice(0, limit).join(', ');
  return all.length > limit ? `${shown}, and ${all.length - limit} more` : shown;
}
