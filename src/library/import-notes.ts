// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Words of an import: what a loudspeaker file leaves out or needs to be known. */

import type { SpeakerDefinition } from './speaker-schema.js';

/** Names that are listed before `and 5 more`. */
const MAX_NAMES = 4;

/** What an import made up or found worth a word, each once, with the loudspeakers unless it is all of them. */
export function listImportNotes(
  imported: readonly Pick<SpeakerDefinition, 'name' | 'importNotes'>[],
): string[] {
  const names = new Map<string, string[]>();
  for (const { name, importNotes } of imported) {
    for (const note of importNotes ?? []) names.set(note, [...(names.get(note) ?? []), name]);
  }
  return [...names].map(([note, of]) => {
    if (of.length === imported.length) return note;
    const more = of.length > MAX_NAMES ? ` and ${of.length - MAX_NAMES} more` : '';
    return `${of.slice(0, MAX_NAMES).join(', ')}${more}: ${note}`;
  });
}
