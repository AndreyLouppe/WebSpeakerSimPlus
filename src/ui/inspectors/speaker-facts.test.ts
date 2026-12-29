// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** What the forms for loudspeakers take as a number. */

import { describe, expect, it } from 'vitest';
import { checkNumber, checkRange } from './speaker-facts.js';

describe('numbers in the forms for loudspeakers', () => {
  it('asks when a large number has a separator, instead of reading 1,000 as 1', () => {
    for (const typed of ['1,000', '1.000', '12,000']) {
      const plain = typed.replace(/[.,]/, '');
      expect(checkNumber(typed, 1, 20000, 'W')).toBe(
        `Is this ${plain}? Type it without a point or comma`,
      );
    }
    expect(checkRange('60', '18.000')).toContain('18000');
  });

  it('takes a decimal comma, and three digits where no value is large', () => {
    expect(checkNumber('94,5', 80, 160, 'dB')).toBeNull();
    expect(checkNumber('62.125', 5, 300, 'cm')).toBeNull();
    expect(checkNumber('', 5, 300, 'cm')).toBeNull();
    expect(checkNumber('4', 5, 300, 'cm')).toBe('A number from 5 to 300 cm');
  });
});
