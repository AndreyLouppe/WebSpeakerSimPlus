// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Token use of a Claude Code session and of its sub-agents, read from the transcripts on this
 * machine. Prints figures only, never the content of a conversation.
 *
 *   npm run agents:usage                         the newest session
 *   npm run agents:usage -- --since=2026-12-25T12:40Z
 *   npm run agents:usage -- <transcript.jsonl>
 *   npm run agents:usage -- --price=<part of a model name>:0.5
 *
 * One unit is the price of a million input tokens. The weights are those of the public price list:
 * reading the cache costs 0.05, writing it 1.25 (5 minutes) or 2 (1 hour), an output token 5. Agents
 * on a model with another price need `--price`, their price relative to the main model.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PROJECTS_DIR = path.join(os.homedir(), '.claude/projects');

function findNewestTranscript() {
  const files = fs
    .globSync('*/*.jsonl', { cwd: PROJECTS_DIR })
    .map((file) => path.join(PROJECTS_DIR, file));
  return files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
}

/** The transcript of the main conversation, then those of its sub-agents, by name. */
function listTranscripts(mainFile) {
  const dir = path.join(mainFile.replace(/\.jsonl$/, ''), 'subagents');
  const agents = fs.existsSync(dir) ? fs.globSync('agent-*.jsonl', { cwd: dir }) : [];
  return [
    { name: 'main conversation', file: mainFile },
    ...agents.map((file) => {
      const metaFile = path.join(dir, file.replace(/\.jsonl$/, '.meta.json'));
      const meta = fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, 'utf8')) : {};
      return { name: meta.description ?? file, file: path.join(dir, file) };
    }),
  ];
}

/** Token counts of each request. A request spans several lines; the last one has the final counts. */
function readRequests(file, since, prices) {
  const requests = new Map();
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.includes('"usage"')) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue; // The last line can be half written.
    }
    const { type, timestamp, message } = entry;
    if (type !== 'assistant' || !message?.usage || message.model === '<synthetic>') continue;
    if (Date.parse(timestamp) < since) continue;
    const price = prices.find(({ name }) => message.model.includes(name))?.factor ?? 1;
    requests.set(message.id, { usage: message.usage, price });
  }
  return [...requests.values()].map(({ usage, price }) => {
    const written = usage.cache_creation_input_tokens ?? 0;
    const shortWritten = usage.cache_creation?.ephemeral_5m_input_tokens ?? 0;
    const read = usage.cache_read_input_tokens ?? 0;
    const fresh = usage.input_tokens ?? 0;
    const output = usage.output_tokens ?? 0;
    return {
      context: fresh + written + read,
      output,
      units:
        (price *
          (fresh + shortWritten * 1.25 + (written - shortWritten) * 2 + read * 0.05 + output * 5)) /
        1e6,
    };
  });
}

const args = process.argv.slice(2);
const sinceText = args.find((arg) => arg.startsWith('--since='))?.slice('--since='.length);
const since = sinceText ? Date.parse(sinceText) : 0;
const prices = args
  .filter((arg) => arg.startsWith('--price='))
  .map((arg) => arg.slice('--price='.length).split(':'))
  .map(([name, factor]) => ({ name, factor: Number(factor) }));
const mainFile = args.find((arg) => !arg.startsWith('--')) ?? findNewestTranscript();
if (!mainFile || Number.isNaN(since)) {
  console.error('Usage: npm run agents:usage -- [transcript.jsonl] [--since=<date>]');
  process.exit(1);
}

const sum = (values) => values.reduce((total, value) => total + value, 0);
const thousands = (tokens) => `${Math.round(tokens / 1000)}k`;
const rows = listTranscripts(mainFile)
  .map(({ name, file }) => ({ name, requests: readRequests(file, since, prices) }))
  .filter(({ requests }) => requests.length > 0)
  .map(({ name, requests }) => ({
    name,
    requests: requests.length,
    mean: sum(requests.map(({ context }) => context)) / requests.length,
    peak: Math.max(...requests.map(({ context }) => context)),
    output: sum(requests.map(({ output }) => output)),
    units: sum(requests.map(({ units }) => units)),
  }))
  .sort((a, b) => b.units - a.units);
const total = sum(rows.map(({ units }) => units));

console.log('units  share  requests  mean context    peak  output  who');
for (const row of rows) {
  console.log(
    [
      row.units.toFixed(1).padStart(5),
      `${Math.round((row.units / total) * 100)} %`.padStart(5),
      String(row.requests).padStart(8),
      thousands(row.mean).padStart(12),
      thousands(row.peak).padStart(6),
      thousands(row.output).padStart(6),
      row.name,
    ].join('  '),
  );
}
console.log(`${total.toFixed(1).padStart(5)}  in total`);
