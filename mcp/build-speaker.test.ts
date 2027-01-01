// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** F36: an assistant builds a loudspeaker from a recipe, and checks the recipe that it wrote. */

import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AI_INSTRUCTIONS } from '../src/library/recipe/ai-instructions.js';
import { describeRecipe } from '../src/library/recipe/describe-recipe.js';
import { findRecipes } from '../src/library/recipe/recipe-text.js';
import { deserializeSpeakerFromJson } from '../src/library/importers/index.js';
import { Workbench, demoProject } from '../tests/parity/F26-mcp-workbench.js';

const bench = new Workbench();
const [reflex, tapped, top] = findRecipes(AI_INSTRUCTIONS).recipes;
const list = (): string[] => fs.readdirSync(bench.root).sort();

beforeAll(() => {
  bench.write('club.wss-project.json', demoProject('club-cardioid-pa'));
  fs.writeFileSync(
    bench.path('answer.txt'),
    `Here is the recipe:\n\`\`\`json\n${JSON.stringify(reflex)}\n\`\`\`\nPaste it into the app.`,
  );
  fs.writeFileSync(bench.path('two.json'), JSON.stringify([reflex, top]));
});
afterAll(() => bench.dispose());

describe('build_speaker (AC5)', () => {
  it('answers with the instructions when nothing is given', async () => {
    expect((await bench.call('build_speaker', {})).text).toBe(AI_INSTRUCTIONS);
  });

  it('gives the figures of the form, and writes nothing unasked', async () => {
    const before = list();
    for (const recipe of [reflex, tapped, top]) {
      const expected = describeRecipe(recipe);
      if ('error' in expected) throw new Error(expected.error);
      const { text, data } = await bench.call('build_speaker', { recipe });
      expect(text).toContain(expected.headline);
      for (const line of [...expected.notes, ...(recipe.assumed ?? [])]) {
        expect(text).toContain(`- ${line}`);
      }
      expect(data).toMatchObject({
        written: null,
        speaker: { maxContinuousSpl1mDb: expected.speaker.maxContinuousSpl1mDb },
      });
      expect(text.includes('On axis, dB: 25 Hz')).toBe(recipe !== top);
    }
    expect(list()).toEqual(before);
  });

  it('says what the calculation took by itself for a bass box', async () => {
    if (!('driver' in reflex)) throw new Error('no bass box');
    const { qms: _qms, rmsKgPerS: _rms, leMh: _le, powerW: _power, ...driver } = reflex.driver;
    const { bandHz: _band, ...rest } = reflex;
    const { text, data } = await bench.call('build_speaker', { recipe: { ...rest, driver } });
    const notes = text.slice(text.indexOf('Taken by the calculation'));
    for (const word of ['Qms', 'Le ', 'Range not given', 'Power or impedance']) {
      expect(notes).toContain(word);
    }
    expect(text).toMatch(/Set a high-pass near \d+ Hz/);
    expect((data as { advice: string }).advice).toContain('high-pass');
  });

  it('takes the last version of a recipe, and never an old one without a word', async () => {
    const old = JSON.stringify({ ...reflex, assumed: ['Old.'] });
    const both = `${old}\nCorrected:\n${JSON.stringify(reflex)}`;
    const { text } = await bench.call('build_speaker', { recipe: both });
    expect(text).toContain('older versions of this recipe');
    expect(text).not.toContain('Old.');
    const cut = `${old}\nCorrected:\n${JSON.stringify(reflex).slice(0, -30)}`;
    expect(await bench.failure('build_speaker', { recipe: cut })).toContain('cut off');
  });

  it('names a wrong field, a warning, and a text without a recipe', async () => {
    const wrong = { ...reflex, driver: { sdCm2: 1200, re: 5 } };
    expect(await bench.failure('build_speaker', { recipe: wrong })).toContain('no field “re”');
    const bare = { ...reflex, driver: { sdCm2: 1200, reOhm: 5 } };
    expect(await bench.failure('build_speaker', { recipe: bare })).toContain('needs Fs');
    const light = { ...reflex, driver: { ...('driver' in reflex && reflex.driver), qes: 0.9 } };
    const { text } = await bench.call('build_speaker', { recipe: light });
    expect(text).toMatch(/Check, something does not fit:\n- Qes is 0.9 on the sheet/);
    expect(await bench.failure('build_speaker', { recipe: 'nothing' })).toContain('no recipe');
    expect(await bench.failure('build_speaker', { file: 'two.json' })).toContain('2 recipes');
    expect(await bench.failure('build_speaker', { recipe: reflex, file: 'two.json' })).toContain(
      'either',
    );
    expect(await bench.failure('build_speaker', { saveAs: 'x' })).toContain('is missing');
    expect(await bench.failure('build_speaker', { recipe: reflex, id: 'x' })).toContain('project');
  });

  it('reads the answer of an AI from a file, and saves the loudspeaker with its recipe', async () => {
    const args = { file: 'answer.txt', saveAs: 'box' };
    await bench.call('build_speaker', args);
    const saved = fs.readFileSync(bench.path('box.wss-speaker.json'), 'utf8');
    expect(deserializeSpeakerFromJson(saved).recipe).toEqual(reflex);
    expect(await bench.failure('build_speaker', args)).toContain('already exists');
    await bench.call('build_speaker', { ...args, overwrite: true });
    expect(await bench.failure('build_speaker', { ...args, saveAs: 'box.json' })).toContain(
      '.wss-speaker.json',
    );
  });

  it('stores the loudspeaker in a project, and replaces it', async () => {
    const args = { recipe: top, project: 'club', id: 'own-top' };
    expect((await bench.call('build_speaker', args)).text).toContain('Stored in');
    expect((await bench.call('build_speaker', args)).text).toContain('Replaced in');
    const { text } = await bench.call('list_speakers', { project: 'club', id: 'own-top' });
    expect(text).toContain('Example top');
    const { data } = await bench.call('build_speaker', args);
    expect(data).toMatchObject({ written: null, storedIn: bench.path('club.wss-project.json') });
    // Nothing is half done: a project that cannot be written to
    bench.write('locked.wss-project.json', demoProject('club-cardioid-pa'));
    fs.chmodSync(bench.path('locked.wss-project.json'), 0o444);
    const before = list();
    const locked = { recipe: reflex, project: 'locked', saveAs: 'not-written' };
    const refusal = await bench.failure('build_speaker', locked);
    expect(refusal).toContain('read-only. Nothing was written.');
    expect(refusal).not.toContain('saveAs');
    expect(list()).toEqual(before);
    // The same for a file whose folder does not exist
    const lost = { recipe: reflex, project: 'club', id: 'lost', saveAs: 'nowhere/box' };
    expect(await bench.failure('build_speaker', lost)).toContain('does not exist');
    expect(await bench.failure('list_speakers', { project: 'club', id: 'lost' })).toContain(
      'No loudspeaker',
    );
  });
});
