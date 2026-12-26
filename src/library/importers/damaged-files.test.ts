// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** F30, AC5: loudspeaker files that are cut, foreign or empty are refused, never read as a loudspeaker. */

import { describe, expect, it } from 'vitest';
import { getBuiltinSpeakerMap } from '../builtin-speakers.js';
import { importSpeakerArrayBuffer, serializeSpeakerToJson } from './index.js';

const read = (fileName: string, text: string) =>
  importSpeakerArrayBuffer(fileName, new TextEncoder().encode(text).buffer);

const speaker = getBuiltinSpeakerMap().get('builtin-top-12-90x60')!;
const whole = serializeSpeakerToJson(speaker);
const change = (balloon: object): string => {
  const raw = JSON.parse(whole) as { balloon: object };
  return JSON.stringify({ ...raw, balloon: { ...raw.balloon, ...balloon } });
};

describe('damaged loudspeaker files', () => {
  it('reads the whole file', async () => {
    const [found] = await read('top.json', whole);
    expect(serializeSpeakerToJson({ ...found, origin: speaker.origin })).toBe(whole);
  });

  it.each([
    ['cut in the middle', 'top.json', whole.slice(0, whole.length / 2)],
    ['empty', 'top.json', ''],
    ['a project', 'top.json', '{"format":"wss-project-v1","name":"Club","scene":{}}'],
    ['a foreign file with the same names', 'top.json', '{"name":"a","balloon":{}}'],
    ['without a frequency', 'top.json', change({ frequenciesHz: {} })],
    ['with a word among the levels', 'top.json', change({ onAxisMagDb: ['loud'] })],
    ['with half of the levels', 'top.json', change({ attenuationDb: [0, 0, 0] })],
    ['a PDF', 'top.frd', '%PDF-1.4 1 0 obj'],
    ['a text', 'top.txt', 'Hello'],
    ['too short', 'top.gll', 'EGLL'],
    ['not what it says', 'top.gll', '<html><body>Not found</body></html>'],
    ['without curves', 'top.clf', '<CABINET> x\n<FREQ> 100 200\n<END>'],
  ])('refuses one that is %s', async (_name, fileName, text) => {
    await expect(read(fileName, text)).rejects.toThrow();
  });
});
