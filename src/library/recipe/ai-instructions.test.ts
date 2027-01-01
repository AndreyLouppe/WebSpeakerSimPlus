// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** F36: the instructions for an AI fit the format that the app reads. */

import { describe, expect, it } from 'vitest';
import format from '../../../skills/speaker-recipe/format.md?raw';
import { AI_INSTRUCTIONS, describeRefusal, isExample } from './ai-instructions.js';
import { describeRecipe } from './describe-recipe.js';
import { RECIPE_LIMITS } from './recipe-reader.js';
import { findRecipes } from './recipe-text.js';
import { BOX_NAMES, readRecipe } from './recipe.js';
import { FILTER_TYPES } from './top-recipe.js';

const examples = findRecipes(AI_INSTRUCTIONS).recipes;

describe('examples of the instructions (AC1)', () => {
  it('are found in the text, and are left out when a whole chat is pasted', () => {
    expect(examples).toHaveLength(3);
    const own = { ...examples[0], name: 'Own box' };
    const chat = `${AI_INSTRUCTIONS}\n\nHere it is:\n${JSON.stringify(own)}`;
    expect(findRecipes(chat, isExample).recipes).toEqual([own]);
    expect(findRecipes(AI_INSTRUCTIONS, isExample).recipes).toEqual([]);
  });

  it('are calculated without a warning', () => {
    for (const recipe of examples) {
      const result = describeRecipe(recipe);
      expect(result).toMatchObject({ warnings: [] });
      expect('headline' in result && result.headline).toMatch(/^Up to 1[12]\d/);
      expect('headline' in result && result.headline).not.toContain('Up to about');
    }
  });
});

/** Row of a field in the tables. */
const findRow = (field: string): string | undefined =>
  format.split('\n').find((line) => line.startsWith(`| \`${field}\``));

/** Fields that the reader takes, in its own words: it lists them when it meets one that it does not know. */
function listFields(raw: object): string[] {
  try {
    readRecipe({ format: 'wss-recipe-v1', name: 'x', ...raw });
  } catch (error) {
    const lists = [
      ...(error as Error).message.matchAll(/has no field “odd”. It takes: ([^.]+)\./g),
    ];
    expect(lists.length).toBeGreaterThan(0);
    return lists.flatMap(([, list]) => list.split(', '));
  }
  throw new Error('The reader took a field that it cannot know.');
}

describe('description of the format (AC2)', () => {
  const driver = { sdCm2: 1200, reOhm: 5 };
  const port = { areaCm2: 500, lengthCm: 25 };
  const piece = { fromCm2: 500, toCm2: 900, lengthCm: 90 };
  const way = { level: { db: 97, fromHz: 70, toHz: 3000 }, lowpass: { hz: 900, type: 'odd' } };
  const top = (first: object): object => ({
    sizeCm: { width: 30, height: 30, depth: 30 },
    ways: [first, way],
  });

  it('names every field that the reader takes', () => {
    const fields = new Set(
      [
        { odd: 1 },
        { ...top(way), odd: 1 },
        { sizeCm: { odd: 1 } },
        { driver: { odd: 1 } },
        ...Object.keys(BOX_NAMES).map((type) => ({ driver, box: { type, odd: 1 } })),
        { driver, box: { type: 'reflex', volumeL: 90, port: { ...port, odd: 1 } } },
        { driver, box: { type: 'back-horn', horn: [{ ...piece, odd: 1 }] } },
        {
          driver,
          box: { type: 'tapped-horn', horn: [piece], frontChamber: { odd: 1 }, coneAt: [0, 1] },
        },
        top({ ...way, odd: 1 }),
        top({ ...way, level: { odd: 1 } }),
        top({ ...way, lowpass: { odd: 1 } }),
        top({ ...way, eq: [{ odd: 1 }] }),
      ].flatMap(listFields),
    );
    expect(fields.size).toBeGreaterThan(50);
    const named = [...format.matchAll(/`(\w+)`|"(\w+)":/g)].map(([, a, b]) => a ?? b);
    expect([...fields].filter((field) => !named.includes(field))).toEqual([]);
  });

  it('gives the limits that the reader has', () => {
    /** Limits whose name is not that of their field. */
    const places = {
      sideCm: ['sizeCm'],
      hz: ['bandHz', 'level', 'highpass', 'lowpass'],
      levelDb: ['level'],
      curveDb: ['curve'],
      eqDb: ['eq'],
      eqQ: ['eq'],
      angleDeg: ['anglesDeg'],
      placeCm: ['heightCm', 'leftCm', 'depthCm'],
      mouthCm: ['mouthCm'],
      volumeL: ['volumeL', 'rearVolumeL'],
      areaCm2: ['areaCm2', 'fromCm2', 'toCm2'],
    } as const;
    for (const [limit, [low, high]] of Object.entries(RECIPE_LIMITS)) {
      for (const field of limit in places ? places[limit as keyof typeof places] : [limit]) {
        expect(findRow(field), field).toContain(`${low} to ${high}`);
      }
    }
    for (const [type] of FILTER_TYPES) expect(findRow('lowpass')).toContain(`\`${type}\``);
    for (const type of Object.keys(BOX_NAMES)) expect(format).toContain(`"type": "${type}"`);
  });
});

describe('text for the chat', () => {
  it('fits into the field of any chat', () => {
    expect(AI_INSTRUCTIONS.length).toBeLessThan(20_000);
    expect(AI_INSTRUCTIONS.startsWith('# Write a loudspeaker recipe')).toBe(true);
    expect(describeRefusal('“name” is missing.')).toContain(
      'refused this recipe: “name” is missing.',
    );
  });
});
