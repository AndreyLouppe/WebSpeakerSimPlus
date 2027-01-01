// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** F36: what the form says about a pasted text, and to whom. */

import { describe, expect, it } from 'vitest';
import { AI_INSTRUCTIONS } from '../../library/recipe/ai-instructions.js';
import { findRecipes } from '../../library/recipe/recipe-text.js';
import { readPaste } from './recipe-paste.js';

const own = { ...findRecipes(AI_INSTRUCTIONS).recipes[0], name: 'Own box' };
const json = JSON.stringify(own, null, 2);

describe('readPaste', () => {
  it('takes the answer out of a whole chat, without the examples', () => {
    expect(readPaste(`${AI_INSTRUCTIONS}\n\n${json}`)).toEqual({
      recipes: [own],
      error: null,
      isForAi: true,
      note: null,
    });
  });

  it('tells the instructions from a whole chat whose answer is damaged', () => {
    expect(readPaste(AI_INSTRUCTIONS)).toMatchObject({
      recipes: [],
      error: expect.stringContaining('the instructions themselves') as string,
      isForAi: false,
    });
    const cut = readPaste(`${AI_INSTRUCTIONS}\n\n${json.slice(0, -40)}`);
    expect(cut).toMatchObject({ recipes: [], isForAi: true });
    expect(cut.error).toMatch(/^This recipe is cut off/);
    const wrong = readPaste(`${AI_INSTRUCTIONS}\n\n${json.replace('"reOhm"', '"re"')}`);
    expect(wrong.error).toMatch(/^“driver” has no field “re”/);
    expect(wrong.isForAi).toBe(true);
  });

  it('says that an older version was left out', () => {
    const old = json.replace('"name"', '"maker": "Old", "name"');
    expect(readPaste(`${old}\nCorrected:\n${json}`)).toEqual({
      recipes: [own],
      error: null,
      isForAi: true,
      note: 'The text has more than one version of “Own box”: the last one is taken.',
    });
  });

  it('says that a text is none of both', () => {
    expect(readPaste('hello').error).toContain('neither a recipe');
  });
});
