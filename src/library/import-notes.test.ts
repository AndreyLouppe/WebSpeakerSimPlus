// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { expect, it } from 'vitest';
import { listImportNotes } from './import-notes.js';

it('says each note once, with its loudspeakers unless it holds for all', () => {
  const both = ['Estimated.'];
  expect(
    listImportNotes([
      { name: 'A', importNotes: both },
      { name: 'B', importNotes: [...both, 'Wide.'] },
    ]),
  ).toEqual(['Estimated.', 'B: Wide.']);
  const six = ['1', '2', '3', '4', '5', '6'].map((name) => ({ name, importNotes: ['Late.'] }));
  expect(listImportNotes([...six, { name: '7' }])).toEqual(['1, 2, 3, 4 and 2 more: Late.']);
  expect(listImportNotes([{ name: '7' }])).toEqual([]);
});
