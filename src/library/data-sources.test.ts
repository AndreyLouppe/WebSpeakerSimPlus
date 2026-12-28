// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** F34: labels of loudspeakers, also of those stored before there were any. */

import { describe, expect, it } from 'vitest';
import { getBuiltinSpeakerMap } from './builtin-speakers.js';
import {
  NOTE_NO_MAX_LEVEL,
  NOTE_NO_PATTERN,
  describeEstimates,
  isLevelEstimated,
  listDataSources,
} from './data-sources.js';
import {
  buildSpeakerFromFrdText,
  deserializeSpeakerFromJson,
  importSpeakerArrayBuffer,
  serializeSpeakerToJson,
} from './importers/index.js';
import { toWssSpeakerJson } from './importers/frd-importer.js';
import { settleMaxLevel } from './max-level.js';
import { buildSpeakerFromSpec } from './spec-builder.js';
import type { SpeakerDefinition } from './speaker-schema.js';

const spec = (dataSources?: SpeakerDefinition['dataSources']): SpeakerDefinition =>
  buildSpeakerFromSpec({
    name: 'Top',
    category: 'point-source',
    low3dBHz: 60,
    high3dBHz: 18000,
    maxContinuousSpl1mDb: 128,
    dataSources,
  });
const labels = (speaker: SpeakerDefinition): string[] =>
  listDataSources(speaker).map(({ source }) => source);

describe('where the figures of a loudspeaker come from', () => {
  it('is worked out for loudspeakers stored without labels (AC5)', () => {
    const old = spec();
    expect(old.dataSources).toBeUndefined();
    expect(labels(old)).toEqual(['Estimated', 'Data sheet', 'Data sheet']);
    expect(labels({ ...old, origin: 'gll' })).toEqual(Array(3).fill('Maker’s file'));
    const gaps = [NOTE_NO_PATTERN, NOTE_NO_MAX_LEVEL];
    expect(labels({ ...old, origin: 'gll', importNotes: gaps })).toEqual([
      'Maker’s file',
      'Estimated',
      'Estimated',
    ]);
    expect(labels({ ...old, origin: 'frd' })).toEqual(['Not said', 'Estimated', 'Estimated']);
    expect(labels({ ...old, origin: 'json' })).toEqual(['Not said', 'Not said', 'Not said']);
  });

  it('leaves every figure of a loudspeaker without labels as it is (AC5)', () => {
    const old = spec();
    const text = JSON.stringify({
      ...JSON.parse(serializeSpeakerToJson(old)),
      dataSources: undefined,
    });
    const found = deserializeSpeakerFromJson(text, true);
    expect(JSON.stringify(toWssSpeakerJson(found))).toBe(JSON.stringify(toWssSpeakerJson(old)));
    expect('dataSources' in found).toBe(false);
  });

  it('travels with the file, and nothing but labels gets in', () => {
    const read = (dataSources: unknown): SpeakerDefinition =>
      deserializeSpeakerFromJson(
        JSON.stringify({ ...JSON.parse(serializeSpeakerToJson(spec())), dataSources }),
      );
    expect(labels(deserializeSpeakerFromJson(serializeSpeakerToJson(spec())))).toEqual(
      labels(spec()),
    );
    expect(labels(read({ response: 'official', maxLevel: 7, other: 'measured' }))).toEqual([
      'Not said',
      'Not said',
      'Not said',
    ]);
    expect(read({ response: 'measured', other: 'measured' }).dataSources).toEqual({
      response: 'measured',
    });
    for (const none of [null, 'measured', undefined]) expect(() => read(none)).not.toThrow();
  });

  it('names what is a guess beside the loudspeaker, with what not to do with it', () => {
    const guess = spec({ response: 'simulated', coverage: 'estimated', maxLevel: 'estimated' });
    expect(describeEstimates(guess)).toBe('Estimated: coverage, loudest level');
    expect(isLevelEstimated(guess)).toBe(true);
    expect(listDataSources(guess).map(({ advice }) => Boolean(advice))).toEqual([
      false,
      true,
      true,
    ]);
    // Nobody has to be warned of the pattern of a subwoofer
    expect(describeEstimates({ ...guess, category: 'subwoofer' })).toBe('Estimated: loudest level');
    expect(describeEstimates(spec({ response: 'measured' }))).toBeNull();
    for (const builtIn of getBuiltinSpeakerMap().values()) {
      expect(describeEstimates(builtIn)).toBeNull();
      expect(isLevelEstimated(builtIn)).toBe(false);
    }
  });

  it('says when a CLF file holds no maximum level', async () => {
    const text = (level: string): ArrayBuffer =>
      new TextEncoder().encode(
        `<CABINET> A\n${level}<FREQ> 500 2000\n<HORIZONTAL>\n0 0 0\n90 -9 -12\n<VERTICAL>\n0 0 0\n90 -9 -12\n<END>`,
      ).buffer as ArrayBuffer;
    const [without] = await importSpeakerArrayBuffer('a.clf', text(''));
    const [with_] = await importSpeakerArrayBuffer('a.clf', text('<MAXSPL> 127\n'));
    expect(labels(without)[2]).toBe('Estimated');
    expect(without.maxContinuousSpl1mDb).toBe(130);
    expect([labels(with_)[2], with_.maxContinuousSpl1mDb]).toEqual(['Maker’s file', 127]);
  });
});

describe('the loudest level', () => {
  it('comes from the voltage that the power means', () => {
    const { db, source } = settleMaxLevel(
      { from: 'power', watts: 1000, ohms: 4 },
      'subwoofer',
      'floor',
      90,
    );
    // sqrt(4000) V against 2.83 V
    expect(db).toBeCloseTo(90 + 26.98, 1);
    expect(source).toBe('simulated');
  });

  it('is a cautious guess when nothing is known', () => {
    expect(settleMaxLevel(undefined, 'subwoofer', 'floor', null)).toMatchObject({
      db: 126,
      source: 'estimated',
    });
    expect(settleMaxLevel(undefined, 'subwoofer', 'floor', 88).db).toBe(114);
  });
});

it('keeps the sound of a curve through its file', () => {
  const made = buildSpeakerFromFrdText('50\t90\t30\n500\t92\t-20\n5000\t91\t-60\n15000\t88\t10', {
    name: 'Box',
    origin: 'measured',
  });
  const found = deserializeSpeakerFromJson(serializeSpeakerToJson(made));
  expect(found.origin).toBe('json');
  expect(JSON.parse(serializeSpeakerToJson({ ...found, origin: 'frd' }))).toEqual(
    JSON.parse(serializeSpeakerToJson(made)),
  );
});
