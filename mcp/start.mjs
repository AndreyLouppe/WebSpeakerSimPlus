// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Starts the MCP server from the repository. The TypeScript sources are bundled at each start, which
 * takes a fraction of a second, so the server is always that of the current sources.
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const folder = path.join(root, 'node_modules', '.cache', 'wss-mcp');
const bundle = path.join(folder, `server-${process.pid}.mjs`);

let build;
try {
  build = await import('../scripts/build-mcp.mjs');
} catch (error) {
  if (error?.code !== 'ERR_MODULE_NOT_FOUND') throw error;
  console.error(`The packages of WebSpeakerSim are missing. Run "npm install" in ${root}.`);
  process.exit(1);
}

try {
  await build.buildMcpServer({ outfile: bundle, isStandalone: false });
  await import(pathToFileURL(bundle).href);
} finally {
  fs.rmSync(bundle, { force: true });
}
