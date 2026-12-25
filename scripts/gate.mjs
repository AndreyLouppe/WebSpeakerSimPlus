// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Single quality gate for people and agents: runs every check, prints one line per check, and
 * records the result against the exact content of the working tree.
 *
 *   npm run gate              all checks
 *   npm run gate -- --fast    typecheck, lint, unit tests, format (no build, no browser)
 *   npm run gate -- --only=lint,test
 *   npm run gate -- --verify  runs nothing: succeeds only if a full gate passed on this exact tree
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT_DIR = path.join(ROOT, '.gate');
const RECORD_PATH = path.join(OUT_DIR, 'last.json');
const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium';
const TAIL_LINES = 60;
/** The browser tests take three minutes, two at a time: an older lock was left behind by a crash or a restart. */
const MAX_LOCK_AGE_MS = 10 * 60_000;

/** Checks of one stage run side by side; the browser tests, two at a time, run after them because they are timed. */
const CHECKS = [
  { id: 'typecheck', stage: 1, args: ['run', 'typecheck'], fast: true },
  { id: 'lint', stage: 1, args: ['run', 'lint'], fast: true },
  { id: 'test', stage: 1, args: ['test'], fast: true },
  { id: 'format', stage: 1, args: ['run', 'format:check'], fast: true },
  { id: 'build', stage: 1, args: ['run', 'build'], fast: false },
  { id: 'e2e', stage: 2, args: ['run', 'test:e2e', '--', '--trace', 'off'], fast: false },
];

/** Hashes tracked and untracked (non-ignored) files without touching the real index. */
function hashWorkingTree() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wss-gate-'));
  const env = { ...process.env, GIT_INDEX_FILE: path.join(tmpDir, 'index') };
  try {
    for (const args of [
      ['read-tree', 'HEAD'],
      ['add', '-A'],
    ]) {
      const res = spawnSync('git', args, { cwd: ROOT, env, encoding: 'utf8' });
      if (res.status !== 0) throw new Error(`git ${args[0]} failed: ${res.stderr}`);
    }
    const tree = spawnSync('git', ['write-tree'], { cwd: ROOT, env, encoding: 'utf8' });
    if (tree.status !== 0) throw new Error(`git write-tree failed: ${tree.stderr}`);
    return tree.stdout.trim();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Runs `task` while no other worktree on this machine runs its browser tests. */
async function withBrowserLock(task) {
  const lockPath = path.join(os.tmpdir(), 'wss-gate-browser.lock');
  let isAnnounced = false;
  for (;;) {
    try {
      fs.writeFileSync(lockPath, String(process.pid), { flag: 'wx' });
      break;
    } catch {
      let owner = Number.NaN;
      let ageMs = 0;
      try {
        owner = Number(fs.readFileSync(lockPath, 'utf8'));
        ageMs = Date.now() - fs.statSync(lockPath).mtimeMs;
      } catch {
        continue;
      }
      if ((owner > 0 && !isProcessAlive(owner)) || ageMs > MAX_LOCK_AGE_MS) {
        fs.rmSync(lockPath, { force: true });
        continue;
      }
      if (!isAnnounced) console.log(`WAIT  browser tests of another worktree (process ${owner})`);
      isAnnounced = true;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  try {
    return await task();
  } finally {
    fs.rmSync(lockPath, { force: true });
  }
}

function readRecord() {
  try {
    return JSON.parse(fs.readFileSync(RECORD_PATH, 'utf8'));
  } catch {
    return null;
  }
}

function verify() {
  const record = readRecord();
  const tree = hashWorkingTree();
  if (record?.passed && record.full && record.tree === tree) {
    console.log(`GATE VERIFIED for tree ${tree.slice(0, 10)}`);
    return 0;
  }
  const why = !record
    ? 'no gate has run'
    : !record.full
      ? 'the last gate was partial'
      : !record.passed
        ? 'the last gate failed'
        : 'files changed since the last gate';
  console.log(`GATE NOT VERIFIED: ${why}. Run: npm run gate`);
  return 1;
}

/** Runs one check, saves its full output, and prints its verdict (with the tail of a failure). */
function runCheck(check, env) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const child = spawn('npm', check.args, { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    child.on('error', (err) => (output += String(err)));
    child.on('close', (code) => {
      const seconds = Number(((performance.now() - t0) / 1000).toFixed(1));
      const logPath = path.join(OUT_DIR, `${check.id}.log`);
      fs.writeFileSync(logPath, output);
      const ok = code === 0;
      console.log(`${ok ? 'PASS' : 'FAIL'}  ${check.id.padEnd(10)} ${seconds.toFixed(1)} s`);
      if (!ok) {
        console.log(output.trimEnd().split('\n').slice(-TAIL_LINES).join('\n'));
        console.log(`Full log: ${path.relative(ROOT, logPath)}`);
      }
      resolve({ id: check.id, ok, seconds });
    });
  });
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--verify')) return verify();

  const only = argv
    .find((a) => a.startsWith('--only='))
    ?.slice('--only='.length)
    .split(',');
  const unknown = only?.filter((id) => !CHECKS.some((c) => c.id === id)) ?? [];
  if (unknown.length > 0) {
    console.log(
      `Unknown check: ${unknown.join(', ')}. Known: ${CHECKS.map((c) => c.id).join(', ')}`,
    );
    return 2;
  }
  const fast = argv.includes('--fast');
  const selected = CHECKS.filter((c) => (only ? only.includes(c.id) : !fast || c.fast));

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const env = { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' };
  if (!env.WSS_E2E_CHROMIUM_PATH && fs.existsSync(PREINSTALLED_CHROMIUM)) {
    env.WSS_E2E_CHROMIUM_PATH = PREINSTALLED_CHROMIUM;
  }

  const treeBefore = hashWorkingTree();
  const results = [];
  const runStage = (stage) =>
    Promise.all(selected.filter((c) => c.stage === stage).map((check) => runCheck(check, env)));
  results.push(...(await runStage(1)));
  if (selected.some((c) => c.stage === 2)) {
    results.push(...(await withBrowserLock(() => runStage(2))));
  }

  const treeAfter = hashWorkingTree();
  const stable = treeBefore === treeAfter;
  const passed = stable && results.every((r) => r.ok);
  const full = selected.length === CHECKS.length;
  if (!stable) console.log('FAIL  files changed while the gate was running');
  fs.writeFileSync(
    RECORD_PATH,
    `${JSON.stringify({ tree: treeAfter, full, passed, results }, null, 2)}\n`,
  );
  console.log(`GATE ${passed ? 'PASSED' : 'FAILED'}${full ? '' : ' (partial)'}`);
  return passed ? 0 : 1;
}

process.exitCode = await main();
