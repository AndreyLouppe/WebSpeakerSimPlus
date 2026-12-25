// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  findParityProblems,
  readParityState,
  type FeatureSpec,
  type ParityState,
} from '../../scripts/parity-status.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

describe('EASE Focus 3 parity pipeline', () => {
  it('keeps the matrix, the specs and the learnings consistent', () => {
    const state = readParityState(REPO_ROOT);
    expect(state.rows.length).toBeGreaterThan(20);
    expect(state.learnings.length).toBeGreaterThan(0);
    expect(findParityProblems(state)).toEqual([]);
  });

  it('has a role file for every step of the cycle', () => {
    for (const role of ['spec', 'oracle', 'builder', 'reviewer', 'retro']) {
      const text = fs.readFileSync(
        path.join(REPO_ROOT, `.claude/agents/parity-${role}.md`),
        'utf8',
      );
      expect(text).toContain(`name: parity-${role}`);
    }
  });

  it('refuses a feature marked done without proof', () => {
    const spec: FeatureSpec = {
      file: 'F01-x.md',
      id: 'F01',
      title: 'x',
      status: 'done',
      criteriaDone: 1,
      criteriaTotal: 2,
      retrospective: '',
    };
    const state: ParityState = {
      rows: [
        { id: 'F01', title: 'x', status: 'done' },
        { id: 'F02', title: 'y', status: 'done' },
      ],
      specs: [spec],
      learnings: [{ id: 'L01', text: '**Why:** x' }],
      openFeatures: [],
    };
    expect(findParityProblems(state)).toEqual([
      'F02: done in the matrix but not in its spec',
      'F01: done with 1 open criteria',
      'F01: done without a retrospective',
      'L01: missing **Enforced by:**',
    ]);
  });

  it('refuses more than two open features, and a status page that disagrees with the matrix', () => {
    const state: ParityState = {
      rows: ['F01', 'F02', 'F03'].map((id) => ({ id, title: 'x', status: 'in progress' })),
      specs: [],
      learnings: [],
      openFeatures: ['F01', 'F02', 'F04'],
    };
    expect(findParityProblems(state)).toEqual([
      '3 open features: finish one before starting another',
      'F03: in progress, not in STATUS.md',
      'F04: open in STATUS.md, not in progress',
    ]);
  });
});
