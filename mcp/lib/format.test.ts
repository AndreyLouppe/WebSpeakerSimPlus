// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { cleanName, level, position, short, signed, table } from './format.js';

describe('numbers', () => {
  it('rounds without trailing zeros or a negative zero', () => {
    expect([short(3.5), short(3), short(-0.001), short(Number.NaN)]).toEqual([
      '3.5',
      '3',
      '0',
      '–',
    ]);
    expect(position({ x: 0.345, y: -4, z: 1.65 })).toBe('0.345, -4, 1.65');
  });

  it('tells a silent place from a missing level', () => {
    expect([level(97.25), level(-89.7), level(null), level(undefined)]).toEqual([
      '97.3',
      'silent',
      '–',
      '–',
    ]);
  });

  it('gives every difference its sign, except zero', () => {
    expect([signed(3.46), signed(-0.9), signed(-0.04), signed(0), signed(null)]).toEqual([
      '+3.5',
      '-0.9',
      '0.0',
      '0.0',
      '–',
    ]);
  });
});

describe('table', () => {
  it('aligns numbers to the right and text to the left, whatever their signs', () => {
    expect(
      table(
        ['band', 'mean dB', 'where'],
        [
          ['dBA', '104.0', 'floor'],
          ['', '+3.5', 'change'],
          ['63 Hz', '–', 'silent'],
        ],
      ),
    ).toBe(
      [
        'band   mean dB  where',
        'dBA      104.0  floor',
        '          +3.5  change',
        '63 Hz        –  silent',
      ].join('\n'),
    );
  });
});

describe('cleanName', () => {
  it('keeps a name from a file on one line, within a length', () => {
    expect(cleanName('Main\n\u0007 hall\u2028x')).toBe('Main  hall x');
    expect(cleanName('a'.repeat(100), 10)).toBe(`${'a'.repeat(9)}…`);
  });
});
