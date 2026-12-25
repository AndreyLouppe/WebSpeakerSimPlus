// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Reads the EASE Focus 3 parity matrix, the feature specs and the learnings, reports the state of
 * the pipeline (`npm run parity:status`), and lists inconsistencies between them. The same check
 * runs in `tests/parity/pipeline.test.ts`.
 */

import fs from 'node:fs';
import path from 'node:path';

export interface MatrixRow {
  readonly id: string;
  readonly title: string;
  readonly status: string;
}

export interface FeatureSpec {
  readonly file: string;
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly criteriaDone: number;
  readonly criteriaTotal: number;
  readonly retrospective: string;
}

export interface Learning {
  readonly id: string;
  readonly text: string;
}

export interface ParityState {
  readonly rows: readonly MatrixRow[];
  readonly specs: readonly FeatureSpec[];
  readonly learnings: readonly Learning[];
  /** Features under "Open" in `STATUS.md`. */
  readonly openFeatures: readonly string[];
}

const MATRIX_STATUSES = new Set(['planned', 'in progress', 'done']);
const SPEC_STATUSES = new Set(['specified', 'building', 'review', 'done']);
const MAX_LEARNINGS = 40;
const MAX_OPEN_FEATURES = 2;

/** Reads the parity documents under `<rootDir>/docs/parity`. */
export function readParityState(rootDir: string): ParityState {
  const dir = path.join(rootDir, 'docs/parity');

  const rows = fs
    .readFileSync(path.join(dir, 'matrix.md'), 'utf8')
    .split('\n')
    .map((line) => line.split('|').map((cell) => cell.trim()))
    .filter((cells) => /^F\d\d$/.test(cells[1] ?? ''))
    .map((cells) => ({ id: cells[1], title: cells[2], status: cells[cells.length - 2] }));

  const featuresDir = path.join(dir, 'features');
  const specs = fs
    .readdirSync(featuresDir)
    .filter((file) => file.endsWith('.md') && !file.startsWith('_'))
    .sort()
    .map((file) => {
      const text = fs.readFileSync(path.join(featuresDir, file), 'utf8');
      const field = (name: string): string =>
        new RegExp(`^${name}:\\s*(.+)$`, 'm').exec(text.split('\n---')[0])?.[1].trim() ?? '';
      const criteria = section(text, 'Acceptance criteria').match(/^- \[[ x]\]/gm) ?? [];
      return {
        file,
        id: field('id'),
        title: field('title'),
        status: field('status'),
        criteriaDone: criteria.filter((c) => c.includes('x')).length,
        criteriaTotal: criteria.length,
        retrospective: section(text, 'Retrospective').trim(),
      };
    });

  const learnings = fs
    .readFileSync(path.join(dir, 'learnings.md'), 'utf8')
    .split(/^(?=- \*\*L\d\d\.)/m)
    .slice(1)
    .map((text) => ({
      id: /^- \*\*(L\d\d)\./.exec(text)?.[1] ?? '',
      text: text.replace(/\s+/g, ' '),
    }));

  const status = fs.readFileSync(path.join(dir, 'STATUS.md'), 'utf8');
  const openFeatures = [...section(status, 'Open').matchAll(/^### (F\d\d) /gm)].map((m) => m[1]);

  return { rows, specs, learnings, openFeatures };
}

function section(text: string, title: string): string {
  const start = text.indexOf(`\n## ${title}\n`);
  if (start < 0) return '';
  const body = text.slice(start + title.length + 5);
  const end = body.search(/\n## /);
  return end < 0 ? body : body.slice(0, end);
}

/** Lists every contradiction between the matrix, the specs and the learnings. */
export function findParityProblems(state: ParityState): string[] {
  const problems: string[] = [];
  const specById = new Map(state.specs.map((s) => [s.id, s]));

  for (const id of duplicates(state.rows.map((r) => r.id))) problems.push(`${id}: twice in matrix`);
  for (const id of duplicates(state.specs.map((s) => s.id))) problems.push(`${id}: two specs`);
  for (const id of duplicates(state.learnings.map((l) => l.id))) problems.push(`${id}: used twice`);

  for (const row of state.rows) {
    if (!MATRIX_STATUSES.has(row.status)) {
      problems.push(`${row.id}: unknown matrix status "${row.status}"`);
    }
    const spec = specById.get(row.id);
    if (row.status === 'done' && spec?.status !== 'done') {
      problems.push(`${row.id}: done in the matrix but not in its spec`);
    }
    if (spec?.status === 'done' && row.status !== 'done') {
      problems.push(`${row.id}: done in its spec but not in the matrix`);
    }
  }

  const inProgress = state.rows.filter((r) => r.status === 'in progress').map((r) => r.id);
  if (inProgress.length > MAX_OPEN_FEATURES) {
    problems.push(`${inProgress.length} open features: finish one before starting another`);
  }
  for (const id of inProgress) {
    if (!state.openFeatures.includes(id)) problems.push(`${id}: in progress, not in STATUS.md`);
  }
  for (const id of state.openFeatures) {
    if (!inProgress.includes(id)) problems.push(`${id}: open in STATUS.md, not in progress`);
  }

  for (const spec of state.specs) {
    if (!spec.file.startsWith(`${spec.id}-`)) problems.push(`${spec.file}: id is "${spec.id}"`);
    if (!state.rows.some((r) => r.id === spec.id)) problems.push(`${spec.id}: not in the matrix`);
    if (!SPEC_STATUSES.has(spec.status)) {
      problems.push(`${spec.id}: unknown spec status "${spec.status}"`);
    }
    if (spec.criteriaTotal === 0) problems.push(`${spec.id}: no acceptance criterion`);
    if (spec.status === 'done') {
      if (spec.criteriaDone < spec.criteriaTotal) {
        problems.push(
          `${spec.id}: done with ${spec.criteriaTotal - spec.criteriaDone} open criteria`,
        );
      }
      if (spec.retrospective.length < 40) problems.push(`${spec.id}: done without a retrospective`);
    }
  }

  for (const learning of state.learnings) {
    for (const part of ['**Why:**', '**Enforced by:**']) {
      if (!learning.text.includes(part)) problems.push(`${learning.id}: missing ${part}`);
    }
  }
  if (state.learnings.length > MAX_LEARNINGS) {
    problems.push(`${state.learnings.length} learnings: merge or delete down to ${MAX_LEARNINGS}`);
  }
  return problems;
}

function duplicates(ids: readonly string[]): string[] {
  return ids.filter((id, i) => ids.indexOf(id) !== i);
}

function printStatus(rootDir: string): number {
  const state = readParityState(rootDir);
  const specById = new Map(state.specs.map((s) => [s.id, s]));
  for (const row of state.rows) {
    const spec = specById.get(row.id);
    const criteria = spec ? `${spec.criteriaDone}/${spec.criteriaTotal} criteria` : '';
    const title = row.title.length > 72 ? `${row.title.slice(0, 71)}…` : row.title;
    console.log(`${row.id}  ${row.status.padEnd(11)}  ${title.padEnd(72)}  ${criteria}`);
  }
  const done = state.rows.filter((r) => r.status === 'done').length;
  console.log(`\n${done} of ${state.rows.length} done, ${state.learnings.length} learnings`);
  const problems = findParityProblems(state);
  for (const p of problems) console.log(`PROBLEM  ${p}`);
  return problems.length > 0 ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  process.exitCode = printStatus(path.resolve(import.meta.dirname, '..'));
}
