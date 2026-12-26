// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { formatFixed, formatShort } from './format-number.js';

describe('numbers as texts', () => {
  it('never reads -0', () => {
    expect([formatFixed(-0.04, 1), formatFixed(-0, 2), formatShort(-0.001)]).toEqual([
      '0.0',
      '0.00',
      '0',
    ]);
  });

  it('has up to two decimals, without useless zeros', () => {
    expect([3.5, 3, 3.25, -7.251, 100, 10.5].map((value) => formatShort(value))).toEqual([
      '3.5',
      '3',
      '3.25',
      '-7.25',
      '100',
      '10.5',
    ]);
    expect([3, 3.25, 0].map((value) => formatShort(value, 1))).toEqual(['3.0', '3.25', '0.0']);
  });
});
