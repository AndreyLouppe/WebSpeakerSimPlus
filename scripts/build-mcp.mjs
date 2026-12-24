// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Bundles the MCP server. `npm run build:mcp` writes `dist-mcp/wss-mcp.mjs`, or the file given as an
 * argument: one file that needs only Node.js, with the fonts, the SVG renderer and the licenses of what
 * it contains. `mcp/start.mjs` uses the same bundle, without the embedded files, to run the server from
 * the repository.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const ROOT = path.resolve(import.meta.dirname, '..');

/**
 * Bundles the program, which starts as soon as the file is loaded.
 *
 * @param {{ outfile: string, isStandalone: boolean }} options
 */
export async function buildMcpServer({ outfile, isStandalone }) {
  const result = await build({
    absWorkingDir: ROOT,
    stdin: {
      contents: `import { main } from './mcp/main.ts';\nawait main(process.argv.slice(2));\n`,
      resolveDir: ROOT,
      loader: 'ts',
    },
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    minify: isStandalone,
    legalComments: 'none',
    logLevel: 'silent',
    metafile: true,
    plugins: isStandalone ? [embedResources] : [],
    banner: {
      js:
        (isStandalone ? '#!/usr/bin/env node\n' : '') +
        // Some bundled packages are CommonJS and call require() for the modules of Node.js.
        `import { createRequire as __createRequire } from 'node:module';\n` +
        `const require = __createRequire(import.meta.url);`,
    },
  });
  if (isStandalone) {
    fs.appendFileSync(outfile, `\n/*\n${collectLicenses(Object.keys(result.metafile.inputs))}*/\n`);
  }
}

/** Replaces `mcp/render/resources.ts` by the content of the files it names. */
const embedResources = {
  name: 'embed-resources',
  setup({ onLoad, onResolve }) {
    onLoad({ filter: /[\\/]mcp[\\/]render[\\/]resources\.ts$/ }, ({ path: file }) => {
      const source = fs.readFileSync(file, 'utf8');
      const entries = [...source.matchAll(/^ {2}(\w+): '([^']+)',$/gm)];
      if (entries.length === 0) throw new Error('No resource found in resources.ts.');
      return {
        resolveDir: path.dirname(file),
        contents: [
          ...entries.map(([, name, target]) => `import ${name} from 'embedded:${target}';`),
          `const files = { ${entries.map(([, name]) => name).join(', ')} };`,
          'export const loadResource = (name) => files[name];',
        ].join('\n'),
      };
    });
    onResolve({ filter: /^embedded:/ }, ({ path: target }) => ({
      path: fileURLToPath(import.meta.resolve(target.slice('embedded:'.length))),
      namespace: 'embedded',
    }));
    onLoad({ filter: /.*/, namespace: 'embedded' }, ({ path: file }) => ({
      contents: fs.readFileSync(file),
      loader: 'binary',
    }));
  },
};

/** Text of the licenses of this project and of every package the bundle contains. */
function collectLicenses(inputs) {
  const packages = new Set(
    inputs.flatMap((input) => {
      const match = /^(?:embedded:)?(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(
        input.replaceAll('\\', '/'),
      );
      return match ? [path.resolve(ROOT, match[1])] : [];
    }),
  );
  const sections = [...packages].sort().map((folder) => {
    const { name, version, license, repository } = JSON.parse(
      fs.readFileSync(path.join(folder, 'package.json'), 'utf8'),
    );
    const source = typeof repository === 'string' ? repository : (repository?.url ?? '');
    const texts = fs
      .readdirSync(folder)
      .filter((file) => /^(licen[cs]e|notice|copying|ofl)/i.test(file))
      .map((file) => fs.readFileSync(path.join(folder, file), 'utf8').trim());
    return [`${name} ${version} (${license}) ${source}`, ...texts].join('\n\n');
  });
  const own = fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8').trim();
  return [`WebSpeakerSim\n\n${own}`, ...sections]
    .map((section) => section.replaceAll('*/', '* /'))
    .join(`\n\n${'-'.repeat(80)}\n\n`)
    .concat('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const outfile = path.resolve(process.argv[2] ?? path.join(ROOT, 'dist-mcp', 'wss-mcp.mjs'));
  await buildMcpServer({ outfile, isStandalone: true });
  const megabytes = fs.statSync(outfile).size / 1024 / 1024;
  console.log(`${path.relative(process.cwd(), outfile)}: ${megabytes.toFixed(1)} MB`);
}
