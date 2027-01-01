// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** F36: recipes in the answers of an AI, as they come. */

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { readPlans } from '../importers/index.js';
import { RecipeError } from './recipe-reader.js';
import { findRecipes } from './recipe-text.js';
import type { BoxRecipe, SpeakerRecipe } from './recipe.js';

const box: BoxRecipe = {
  format: 'wss-recipe-v1',
  name: 'Reflex {18}',
  links: ['https://example.com/plan?a=1//2'],
  driver: {
    model: '18 inch',
    sdCm2: 1225,
    reOhm: 5,
    fsHz: 35,
    blTm: 25.8,
    mmsG: 210,
    powerW: 1200,
    ohm: 8,
  },
  box: { type: 'reflex', volumeL: 180, port: { areaCm2: 500, lengthCm: 25 } },
  assumed: ['Port length: “about 25 cm” on the drawing.'],
};
const other: BoxRecipe = { ...box, name: 'Closed', box: { type: 'closed', volumeL: 90 } };
const json = JSON.stringify(box, null, 2);
const read = (text: string): readonly SpeakerRecipe[] => findRecipes(text).recipes;

describe('findRecipes', () => {
  it('finds a recipe alone, in a block of code, and between sentences with braces (AC3)', () => {
    expect(read(json)).toEqual([box]);
    expect(read(`\uFEFF${json}`)).toEqual([box]);
    expect(read(`Here it is:\n\n\`\`\`json\n${json}\n\`\`\`\nPaste {all} of it.`)).toEqual([box]);
    expect(read(`In the format wss-recipe-v1, with a stray { here: ${json} and there }.`)).toEqual([
      box,
    ]);
  });

  it('opens several recipes, and the same one only once', () => {
    const answer = `Draft:\n${json}\nSecond box:\n${JSON.stringify(other)}\nFinal:\n${JSON.stringify(box)}`;
    expect(read(answer)).toEqual([box, other]);
    expect(read(JSON.stringify([box, other]))).toEqual([box, other]);
    expect(read(JSON.stringify({ recipe: box }))).toEqual([box]);
  });

  it('puts up with quotes of a word processor, remarks, a last comma and broken lines', () => {
    const plain: BoxRecipe = { ...box, assumed: ['Port length is a guess.'] };
    const text = JSON.stringify(plain, null, 2);
    let isOpen = false;
    const curly = text.replaceAll('"', () => {
      isOpen = !isOpen;
      return isOpen ? '“' : '”';
    });
    expect(read(curly)).toEqual([plain]);
    expect(read(curly.replaceAll('“', '„').replaceAll('”', '“'))).toEqual([plain]);
    expect(read(text.replaceAll(/\n {2}/g, '\n\u00A0\u00A0'))).toEqual([plain]);
    const withRemarks = text
      .replace('"volumeL": 180', '"volumeL": 180 /* net, {not} gross */')
      .replace('"reOhm": 5,', '"reOhm": 5, // at 20 °C, "cold"');
    expect(read(withRemarks)).toEqual([plain]);
    expect(read(text.replace(/\}\s*$/, ', }').replace('"lengthCm": 25', '"lengthCm": 25,'))) //
      .toEqual([plain]);
    expect(read(text.replace('Port length', 'Port\nlength'))).toEqual([plain]);
  });

  it('reads inch signs and quotes inside a text', () => {
    const inch = json.replace('"18 inch"', '"18" driver, 4" coil"');
    expect(read(inch)).toEqual([
      { ...box, driver: { ...box.driver, model: '18" driver, 4" coil' } },
    ]);
  });

  it('says what is wrong in words that help the AI as well', () => {
    expect(() => read(json.replace('"reOhm": 5,', '"reOhm": 5'))).toThrow(
      /not valid JSON: look at its line 11 and the one before\. Often a comma is missing/,
    );
    expect(() => read(json.slice(0, -20))).toThrow('cut off');
    expect(() => read(json.replace(/\},\s+"assumed"/, '}}, "assumed"'))).toThrow(
      'This recipe ends before “assumed”: one “}” too many stands there.',
    );
    expect(() => read('Use the format wss-recipe-v1 for it.')).toThrow('no recipe in it');
    expect(() => read(json.replace('"reOhm": 5', '"re": 5'))).toThrow('no field “re”');
    expect(() => read(json + JSON.stringify({ ...other, name: 5 }))).toThrow(
      'Recipe 2 of 2: “name”',
    );
    expect(read('Any other text { with braces }.')).toEqual([]);
  });

  it('never drops a damaged recipe beside a whole one without a word', () => {
    const second = JSON.stringify(other, null, 2);
    // The correction is cut off, or has lost its last brace: the old version is not what the reader wants
    expect(() => read(`${json}\nCorrected:\n${json.slice(0, -40)}`)).toThrow(
      'Recipe 2 of 2: This recipe is cut off',
    );
    expect(() => read(`${json.replace(/\}\s*$/, '')}\n\n${second}`)).toThrow(
      'Recipe 1 of 2: This recipe is cut off',
    );
    expect(() => read(`${second}\n${json.replace('"reOhm": 5,', '"reOhm": 5')}`)).toThrow(
      /Recipe 2 of 2: This recipe is not valid JSON: look at its line 11/,
    );
    // Also when the line that names the format is the damaged one
    for (const [from, to] of [
      ['"format"', '""format"'],
      ['"format"', 'format"'],
      ['"format":', '"format"'],
      ['"wss-', '""wss-'],
      ['{', ''],
    ]) {
      expect(() => read(`${second}\n${json.replace(from, to)}`), to).toThrow('Recipe 2 of 2');
    }
    expect(() => read(`${second}\n${json.slice(0, 52)}`)).toThrow('Recipe 2 of 2');
    const curly = json.slice(0, -40).replaceAll('"', '”');
    expect(() => read(`${second}\n${curly}`)).toThrow('cut off');
  });

  it('reads, replaces or names every recipe, wherever a letter is lost or doubled', async () => {
    const marks = (text: string): number[] =>
      [...text.matchAll(/["{}[\],:]/g)].map(({ index }) => index);
    const figures = (recipe: unknown): string =>
      (
        JSON.stringify(recipe)
          .replace(/"(?:[^"\\]|\\.)*"/g, '')
          .match(/[\d.]+/g) ?? []
      )
        .sort()
        .join();
    await fc.assert(
      fc.property(
        fc.record({
          isSameName: fc.boolean(),
          isFirst: fc.boolean(),
          indent: fc.constantFrom(0, 2),
          damage: fc.constantFrom('cut', 'lost', 'doubled'),
          where: fc.nat(),
        }),
        ({ isSameName, isFirst, indent, damage, where }) => {
          const wanted = { ...other, name: isSameName ? box.name : 'Closed', maker: 'Wanted' };
          const text = JSON.stringify(wanted, null, indent);
          const at = marks(text)[where % marks(text).length];
          const damaged = {
            cut: text.slice(0, 40 + (where % (text.length - 41))),
            lost: text.slice(0, at) + text.slice(at + 1),
            doubled: text.slice(0, at) + text[at] + text.slice(at),
          }[damage];
          let found;
          try {
            found = findRecipes(isFirst ? `${damaged}\n${json}` : `${json}\n${damaged}`);
          } catch (error) {
            expect(error).toBeInstanceOf(RecipeError);
            return;
          }
          const read = found.recipes.find(({ maker }) => maker?.includes('Wanted'));
          if (read) expect(figures(read)).toBe(figures(wanted));
          else expect(found.renewed).toEqual([box.name]);
        },
      ),
      { numRuns: 500 },
    );
  });

  it('takes the last of several versions under one name, and says so', () => {
    const better = { ...box, box: { type: 'closed', volumeL: 120 } };
    const text = `First:\n${json}\nCorrected:\n${JSON.stringify(better)}`;
    expect(findRecipes(text)).toEqual({ recipes: [better], renewed: ['Reflex {18}'] });
    // A damaged draft does no harm once the whole one follows
    for (const draft of [json.slice(0, -40), json.replace('"reOhm": 5,', '"reOhm": 5')]) {
      expect(findRecipes(`${draft}\nAgain, whole:\n${JSON.stringify(better)}`)).toEqual({
        recipes: [better],
        renewed: ['Reflex {18}'],
      });
    }
    // Two of one list are two loudspeakers
    expect(findRecipes(JSON.stringify([box, better]))).toEqual({
      recipes: [box, better],
      renewed: [],
    });
    expect(findRecipes(`${json}\n${JSON.stringify(other)}`).renewed).toEqual([]);
  });

  it('passes over a shortened example before the whole recipe', () => {
    const short = 'It starts with { "format": "wss-recipe-v1", ... } and goes on.';
    expect(read(`${short}\n${json}`)).toEqual([box]);
    expect(read(`${json}\n${short}`)).toEqual([box]);
    const stub = '{ "format": "wss-recipe-v1", "name": "x", "driver": { ... }, "box": { … } }';
    expect(read(`${stub}\n${json}`)).toEqual([box]);
    // Behind the whole one it may be the correction, in short
    expect(() => read(`${json}\n${stub}`)).toThrow('Recipe 2 of 2: This recipe is shortened');
    expect(() => read(stub)).toThrow('shortened with “...”');
    expect(() => read(short)).toThrow('no recipe in it');
    expect(read(`It starts with { "format": "wss-recipe-v1" }.\n${json}`)).toEqual([box]);
    // Three dots in the sentence behind a cut recipe shorten nothing
    expect(() => read(`${json.slice(0, -40)}\nI go on ...\n${JSON.stringify(other)}`)).toThrow(
      'Recipe 1 of 2: This recipe is cut off',
    );
    const back = `${json}\n${JSON.stringify({ ...box, assumed: [] })}\n${json}`;
    expect(read(back)).toEqual([box]);
  });

  it('reads French quotes with the space that belongs to them', () => {
    const plain: BoxRecipe = { ...box, assumed: ['Port length is a guess.'] };
    let isOpen = false;
    const french = JSON.stringify(plain, null, 2).replaceAll('"', () => {
      isOpen = !isOpen;
      return isOpen ? '«\u00A0' : '\u202F»';
    });
    expect(read(french)).toEqual([plain]);
  });

  it('leaves out what it is told to know, also from the count in an error', () => {
    const isKnown = (raw: unknown): boolean => (raw as BoxRecipe).name === 'Closed';
    const known = JSON.stringify(other);
    expect(findRecipes(`${known}\n${json}`, isKnown).recipes).toEqual([box]);
    expect(findRecipes(known, isKnown).recipes).toEqual([]);
    expect(() => findRecipes(`${known}\n${json.slice(0, -20)}`, isKnown)).toThrow(
      /^This recipe is cut off/,
    );
    expect(() => findRecipes(`${known}\n${json.replace('"reOhm"', '"re"')}`, isKnown)).toThrow(
      /^“driver”/,
    );
  });

  it('leaves the recipe of a loudspeaker file where it is', () => {
    expect(
      readPlans(JSON.stringify({ format: 'wss-speaker-v1', balloon: {}, recipe: box })).recipes,
    ).toEqual([]);
  });

  const stub = '{"format":"wss-recipe-v1"';
  const small = '{"format":"wss-recipe-v1","name":"n","box":1}';
  it.each([
    ...['{', '{"', '[{', '{}', ',', '{"a":1},', '/', '/*', '“'],
    ...[stub, `${stub}}`, `{${small}`, `${stub},"name"${' '.repeat(900)}`, `{${' '.repeat(900)}`],
    ...[small, small.replace('1}', '1,}'), small.replace('}', '')],
  ])('reads any text at once: %s', (odd) => {
    const count = Math.floor(190_000 / (odd.length + 4));
    const all = Array.from({ length: count }, (_, i) => odd.replace('"n"', `"${i}"`)).join('');
    const start = performance.now();
    expect(() => read(`wss-recipe-v1 { ${all}`)).toThrow(RecipeError);
    expect(performance.now() - start).toBeLessThan(3000);
  });
});
