// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** F34: curves of own boxes, read against real exports of Hornresp and closed formulas. */

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { sampleDirectivityBalloon } from '../../physics/directivity-balloon.js';
import { listDataSources } from '../data-sources.js';
import type { SpeakerDefinition } from '../speaker-schema.js';
import {
  CurveFileError,
  buildSpeakerFromFrdText,
  importSpeakerArrayBuffer,
  inspectCurve,
  readCurveFile,
  readCurveText,
  type FrdImportOptions,
} from './index.js';

const FIXTURES = path.resolve(import.meta.dirname, '../../../tests/fixtures/hornresp');
const readFixture = (name: string): string => fs.readFileSync(path.join(FIXTURES, name), 'latin1');
const FLOOR = readFixture('sealed-floor-all.txt');
const FREE = readFixture('sealed-free-all.txt');
const BANDPASS = readFixture('bandpass-spl-phase.txt');

/** Rows of a table with tabs, read without the importer. */
const rowsOf = (text: string): number[][] =>
  text
    .split('\r\n')
    .filter((line) => /^\s*\d/.test(line))
    .map((line) => line.split('\t').map(Number));

/** What a microphone on the axis gets at 1 m in free air at the loudest level. */
const levelAt = (speaker: SpeakerDefinition, hz: number): number =>
  speaker.maxContinuousSpl1mDb + sampleDirectivityBalloon(speaker.balloon, 0, 0, hz).magnitudeDb;

/** A flat curve in rows of 24 per octave. */
const flat = (db: number, fromHz: number, toHz: number, phase = 0): string =>
  Array.from({ length: Math.round(24 * Math.log2(toHz / fromHz)) + 1 }, (_, i) =>
    [fromHz * 2 ** (i / 24), db, phase].join('\t'),
  ).join('\n');

const build = (text: string, options: Partial<FrdImportOptions> = {}): SpeakerDefinition =>
  buildSpeakerFromFrdText(text, { name: 'Box', ...options });

describe('curve files', () => {
  it('reads level and phase of both exports of Hornresp by the names of their columns (AC1)', () => {
    for (const [text, level, phase] of [
      [FLOOR, 4, 7],
      [BANDPASS, 1, 2],
    ] as const) {
      const { curve, hasPhase, isHornresp } = readCurveText(text);
      const rows = rowsOf(text);
      expect(rows.length).toBeGreaterThan(40);
      expect(curve.frequenciesHz).toHaveLength(rows.length);
      expect([hasPhase, isHornresp]).toEqual([true, true]);
      rows.forEach((row, i) => {
        expect(curve.frequenciesHz[i]).toBeCloseTo(row[0], 1);
        expect(curve.magnitudeDb[i]).toBeCloseTo(row[level], 3);
        expect((curve.phaseRad[i] * 180) / Math.PI).toBeCloseTo(row[phase], 3);
      });
    }
  });

  it('reads the same curve from every common way to write it (AC3)', () => {
    const rows = [
      ['20.5', '71.25', '-120.5'],
      ['200', '88.5', '10'],
      ['2000.5', '90', '-35.25'],
    ];
    const comma = (value: string): string => value.replace('.', ',');
    const ways = [
      rows.map((row) => row.join('\t')).join('\r\n'),
      rows.map((row) => row.join(' ')).join('\n'),
      rows.map((row) => `  ${row.join('   ')}`).join('\n'),
      rows.map((row) => row.join(',')).join('\n'),
      rows.map((row) => row.join(', ')).join('\n'),
      rows.map((row) => row.join(';')).join('\n'),
      rows.map((row) => row.map(comma).join(';')).join('\n'),
      rows.map((row) => row.map(comma).join('\t')).join('\n'),
      rows.map((row) => row.map(comma).join(' ')).join('\n'),
      `\uFEFF* Measured with REW\n* Freq(Hz), SPL(dB), Phase(degrees)\n${rows.map((r) => r.join(', ')).join('\n')}`,
      `* Freq(Hz) SPL(dB) Phase(degrees)\n${rows.map((r) => r.join(' ')).join('\n')}`,
      `Phase (deg);Freq (Hz)\n${rows.map((r) => r.join(' ')).join('\n')}`,
      `Freq;Coherence;Magnitude;Phase\n${rows.map(([f, db, deg]) => [f, '0.9', db, deg].join(';')).join('\n')}`,
      `${rows
        .map((r) => r.join(' '))
        .reverse()
        .join('\n')}`,
    ];
    for (const text of ways) {
      const { curve } = readCurveText(text);
      expect(Array.from(curve.frequenciesHz), text).toEqual([20.5, 200, 2000.5]);
      expect(Array.from(curve.magnitudeDb), text).toEqual([71.25, 88.5, 90]);
      expect(curve.phaseRad[0], text).toBeCloseTo((-120.5 * Math.PI) / 180, 5);
    }
  });

  it('says what a file is when it holds no curve, and what to do in Hornresp', () => {
    const design =
      'ID = 55.30\r\n\r\nAng = 2.0 x Pi\r\nEg = 2.83\r\n\r\nVc1 = 80.00\r\nS1 = 500,00\r\n';
    expect(() => readCurveText(design)).toThrow(/design of Hornresp.*SPL \+ Phase/);
    expect(() => readCurveText(readFixture('bandpass-impedance.txt'))).toThrow(
      /holds no level.*SPL \+ Phase/,
    );
    for (const text of ['', 'hello', '<html></html>', '100 90', '100 90\n101 91', '1\n2\n3']) {
      expect(() => readCurveText(text), text).toThrow(CurveFileError);
    }
  });

  it('tells curves from loudspeaker files', async () => {
    const bytes = (text: string): ArrayBuffer =>
      new TextEncoder().encode(text).buffer as ArrayBuffer;
    expect(readCurveFile('a.TXT', bytes(BANDPASS))?.isHornresp).toBe(true);
    expect(readCurveFile('a.txt', bytes('<CABINET> A\n<FREQ> 500 1000'))).toBeNull();
    expect(readCurveFile('a.txt', bytes('EGLL...'))).toBeNull();
    expect(readCurveFile('a.json', bytes('{}'))).toBeNull();
    expect((await importSpeakerArrayBuffer('My kick.frd', bytes(BANDPASS)))[0].name).toBe(
      'My kick',
    );
  });
});

describe('a loudspeaker from a curve', () => {
  it('is the same from an export on the floor and one in free air, each said to be so (AC2)', () => {
    const maxLevel = { from: 'power', watts: 500, ohms: 8 } as const;
    const [onFloor, inAir] = [
      build(FLOOR, { category: 'subwoofer', place: 'floor', maxLevel }),
      build(FREE, { category: 'subwoofer', place: 'free', maxLevel }),
    ];
    for (const hz of [25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200]) {
      expect(Math.abs(levelAt(onFloor, hz) - levelAt(inAir, hz)), `${hz} Hz`).toBeLessThan(0.2);
    }
    // Wrongly declared, the floor counts twice: this is what the question is for
    const wrong = build(FLOOR, { category: 'subwoofer', place: 'free', maxLevel });
    expect(levelAt(wrong, 50) - levelAt(inAir, 50)).toBeCloseTo(6.03, 1);
  });

  it('plays the level of Hornresp in free air, raised by the power (AC2)', () => {
    // 2.83 V to 63.2 V (500 W at 8 ohm) are 26.99 dB
    const raisedDb = 20 * Math.log10(Math.sqrt(500 * 8) / 2.83);
    const speaker = build(FREE, {
      category: 'subwoofer',
      place: 'free',
      maxLevel: { from: 'power', watts: 500, ohms: 8 },
    });
    for (const [hz, , , , db] of rowsOf(FREE)) {
      if (hz < 25 || hz > 300) continue;
      expect(Math.abs(levelAt(speaker, hz) - db - raisedDb), `${hz} Hz`).toBeLessThan(0.35);
    }
  });

  it('counts the loudest level as pink noise in the range that is used', () => {
    const speaker = build(BANDPASS, { maxLevel: { from: 'datasheet', db: 130 }, place: 'free' });
    const { low3dB, high3dB } = speaker.passbandHz;
    const steps = 200;
    const powers = Array.from({ length: steps }, (_, i) => {
      const hz = low3dB * (high3dB / low3dB) ** ((i + 0.5) / steps);
      return 10 ** (levelAt(speaker, hz) / 10);
    });
    const meanDb = 10 * Math.log10(powers.reduce((a, b) => a + b, 0) / steps);
    expect(Math.abs(meanDb - 130)).toBeLessThan(0.4);
  });

  it('takes the floor off the figure of a subwoofer, and 6 dB off a peak', () => {
    const level = (options: Partial<FrdImportOptions>): number =>
      build(BANDPASS, options).maxContinuousSpl1mDb;
    const maxLevel = { from: 'datasheet', db: 134 } as const;
    expect(level({ category: 'subwoofer', place: 'free', maxLevel })).toBe(134);
    expect(level({ category: 'subwoofer', place: 'floor', maxLevel })).toBe(128);
    expect(level({ category: 'point-source', place: 'floor', maxLevel })).toBe(134);
    expect(
      level({ category: 'subwoofer', place: 'free', maxLevel: { ...maxLevel, isPeak: true } }),
    ).toBe(128);
  });

  it('takes a wall off a simulated top only low down, and the ground off a measured one everywhere', () => {
    const curve = flat(100, 40, 20000);
    const size = { width: 0.4, height: 0.6, depth: 0.4 };
    const at = (origin: 'simulated' | 'measured', hz: number): number => {
      const common = { category: 'point-source', origin, dimensionsMeters: size } as const;
      const maxLevel = { from: 'power', watts: 100, ohms: 8 } as const;
      const [floor, free] = (['floor', 'free'] as const).map((place) =>
        build(curve, { ...common, place, maxLevel }),
      );
      return levelAt(floor, hz) - levelAt(free, hz);
    };
    // The middle of the step of a front 0.4 m wide lies at 115 / 0.4 = 288 Hz; levels are rounded to 0.1 dB
    const isNear = (db: number, expectedDb: number): boolean => Math.abs(db - expectedDb) < 0.15;
    expect(isNear(at('simulated', 40), -5.88)).toBe(true);
    expect(isNear(at('simulated', 288), -3.01)).toBe(true);
    expect(isNear(at('simulated', 8000), 0)).toBe(true);
    for (const hz of [40, 288, 8000]) expect(isNear(at('measured', hz), -6.02)).toBe(true);
  });

  it('falls beside a curve that ends (AC6)', () => {
    const speaker = build(flat(95, 40, 160), { category: 'subwoofer' });
    const inBand = levelAt(speaker, 80);
    expect(levelAt(speaker, 320)).toBeLessThan(inBand - 20);
    expect(levelAt(speaker, 1000)).toBeLessThan(inBand - 55);
    expect(levelAt(speaker, 20)).toBeLessThan(inBand - 20);
  });

  it('finds the kind of box and its range', () => {
    expect(inspectCurve(readCurveText(FLOOR))).toMatchObject({
      category: 'subwoofer',
      origin: 'simulated',
    });
    const top = inspectCurve(readCurveText(flat(97, 60, 18000)));
    expect(top.category).toBe('point-source');
    expect(top.origin).toBeUndefined();
    expect(top.lowHz).toBeGreaterThan(40);
    expect(top.lowHz).toBeLessThan(65);
    expect(top.highHz).toBeGreaterThan(16000);
    const { lowHz, highHz } = inspectCurve(readCurveText(BANDPASS));
    const rows = rowsOf(BANDPASS);
    const loudest = Math.max(...rows.map(([, db]) => db));
    const loud = rows.filter(([, db]) => db > loudest - 9).map(([hz]) => hz);
    expect(lowHz).toBeGreaterThan(loud[0] / 1.15);
    expect(highHz).toBeLessThanOrEqual(200);
  });

  it('labels what nobody told, and nothing that was (AC4)', () => {
    const labels = (speaker: SpeakerDefinition): string[] =>
      listDataSources(speaker).map(({ source }) => source);
    const bare = build(flat(97, 60, 18000));
    expect(labels(bare)).toEqual(['Not said', 'Estimated', 'Estimated']);
    expect(bare.importNotes?.join(' ')).toMatch(/Size not given.*No phase/);
    // The level of a measured curve is that of its microphone: no figure is made from it
    expect(bare.maxContinuousSpl1mDb).toBe(120);

    const full = build(flat(97, 60, 18000, 20), {
      origin: 'measured',
      place: 'free',
      dimensionsMeters: { width: 0.4, height: 0.7, depth: 0.4 },
      horizontalDispersionDeg: 80,
      verticalDispersionDeg: 50,
      maxLevel: { from: 'datasheet', db: 127 },
    });
    expect(labels(full)).toEqual(['Measured', 'Data sheet', 'Data sheet']);
    expect(full.importNotes).toBeUndefined();
    expect(full.maxContinuousSpl1mDb).toBe(127);

    // Half an answer is no answer
    expect(labels(build(flat(97, 60, 18000), { horizontalDispersionDeg: 80 }))[1]).toBe(
      'Estimated',
    );
    // From the power without a level to start from
    const power = { from: 'power', watts: 400, ohms: 8 } as const;
    expect(labels(build(flat(0, 60, 18000), { maxLevel: power }))[2]).toBe('Estimated');
    expect(labels(build(FLOOR, { maxLevel: power }))).toEqual([
      'Simulated',
      'Estimated',
      'Simulated',
    ]);
  });

  it('finds a range around a single sharp peak, wherever it stands', () => {
    // This once ran in a circle for ever
    for (const peakHz of [20, 45, 90, 700, 15000]) {
      const rows = Array.from({ length: 120 }, (_, i) => 16 * 2 ** (i / 12)).map(
        (hz) => `${hz.toFixed(2)} ${Math.abs(Math.log2(hz / peakHz)) < 0.05 ? 120 : 60} 0`,
      );
      const { lowHz, highHz } = inspectCurve(readCurveText(rows.join('\n')));
      expect(lowHz).toBeLessThanOrEqual(peakHz * 1.15);
      expect(highHz).toBeGreaterThanOrEqual(Math.min(200, peakHz) * 0.85);
    }
  });
});
