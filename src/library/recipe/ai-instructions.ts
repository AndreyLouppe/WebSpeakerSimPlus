// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * The instructions with which any AI writes a recipe from a plan: the files of `skills/speaker-recipe/` as one text
 * for a chat. Skill, app and MCP server never differ, because this is their only source.
 */

import format from '../../../skills/speaker-recipe/format.md?raw';
import skill from '../../../skills/speaker-recipe/SKILL.md?raw';
import reflex from '../../../skills/speaker-recipe/examples/reflex.json?raw';
import tappedHorn from '../../../skills/speaker-recipe/examples/tapped-horn.json?raw';
import top from '../../../skills/speaker-recipe/examples/top-three-ways.json?raw';

const EXAMPLES = [
  ['A bass reflex box', reflex],
  ['A tapped horn', tappedHorn],
  ['A top with three ways', top],
] as const;

/** Takes the padding out of tables: it is for people who open the file, and costs room in a chat. */
const tighten = (markdown: string): string =>
  markdown.replace(/ +\|/g, ' |').replace(/\| -+(?= \|)/g, '| ---');

/** Instructions, format and examples, to be pasted into any chat. */
export const AI_INSTRUCTIONS = [
  // The header is for programs that look for skills
  tighten(skill.replace(/^---\n.*?\n---\n/s, '').trim()),
  tighten(format.trim()),
  '# Examples',
  ...EXAMPLES.map(([title, json]) => `## ${title}\n\n\`\`\`json\n${json.trim()}\n\`\`\``),
].join('\n\n');

const exampleKeys = EXAMPLES.map(([, json]) => JSON.stringify(JSON.parse(json)));

/** Whether this is an example of the instructions, which comes along when somebody copies a whole chat. */
export const isExample = (raw: unknown): boolean => exampleKeys.includes(JSON.stringify(raw));

/** What to tell the AI whose recipe was refused. */
export const describeRefusal = (problem: string): string =>
  `WebSpeakerSim refused this recipe: ${problem}\nPlease correct it, and answer with the whole recipe again in one block of code.`;
