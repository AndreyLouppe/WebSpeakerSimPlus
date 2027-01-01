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
import { build, transform } from 'esbuild';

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
    write: false,
    legalComments: 'none',
    logLevel: 'silent',
    metafile: true,
    plugins: isStandalone ? [rawText, embedResources] : [rawText],
    banner: {
      js:
        (isStandalone ? '#!/usr/bin/env node\n' : '') +
        // Some bundled packages are CommonJS and call require() for the modules of Node.js.
        `import { createRequire as __createRequire } from 'node:module';\n` +
        `const require = __createRequire(import.meta.url);`,
    },
  });
  let code = restoreConstArrays(result.outputFiles[0].text);
  if (isStandalone) {
    ({ code } = await transform(code, { minify: true, target: 'node20', legalComments: 'none' }));
    code += `\n/*\n${collectLicenses(Object.keys(result.metafile.inputs))}*/\n`;
  }
  fs.mkdirSync(path.dirname(outfile), { recursive: true });
  fs.writeFileSync(outfile, code);
}

/**
 * A bundle of esbuild turns the `const` of a module into `var`, and no option prevents it. V8 then looks
 * up the scratch arrays of the solver again in its inner loops, and a broadband map takes a third longer.
 * The names of a bundle are unique, and only a declaration of a module starts its line.
 */
function restoreConstArrays(code) {
  return code.replace(/^var (?=\w+ = new Float64Array\()/gm, 'const ');
}

/** `import text from './file.md?raw'`, as Vite does it. */
const rawText = {
  name: 'raw-text',
  setup({ onLoad, onResolve }) {
    onResolve({ filter: /\?raw$/ }, ({ path: target, resolveDir }) => ({
      path: path.resolve(resolveDir, target.replace(/\?raw$/, '')),
      namespace: 'raw',
    }));
    onLoad({ filter: /.*/, namespace: 'raw' }, ({ path: file }) => ({
      contents: fs.readFileSync(file),
      loader: 'text',
    }));
  },
};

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
