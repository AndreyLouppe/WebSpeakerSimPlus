// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Regenerates all Retina (2x DPR) documentation and tutorial screenshots directly from
 * `<!-- screenshot ... -->` YAML metadata blocks embedded in Markdown files across
 * `docs/user-guide.md` and `docs/tutorials/*.md`, then downscales clean PWA manifest carousels.
 *
 * Executed directly via Node 26 native TypeScript:
 *   npm run docs:screenshots
 */

import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser } from '@playwright/test';
import {
  createSceneCapturer,
  parseAllMarkdownScreenshotSpecs,
  syncPwaManifestScreenshots,
  type ManifestScreenshotGroup,
} from 'stagebus/doc-tools';
import { TUTORIAL_SCENE_IDS, captureTutorialScenes } from './tutorial-scenes.ts';
import { WSS_GUIDE_SCENE_IDS, captureWssGuideScenes } from './wss-guide-scenes.ts';

export const ALL_REGISTERED_SCENE_IDS: ReadonlySet<string> = new Set([
  ...WSS_GUIDE_SCENE_IDS,
  ...TUTORIAL_SCENE_IDS,
]);

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const WSS_PORT = Number(process.env.WSS_SCREENSHOT_PORT || 5374);

const WSS_MANIFEST_GROUPS: readonly ManifestScreenshotGroup[] = [
  {
    outRelDir: 'public/screenshots',
    entries: [
      {
        sourceRelPath: 'docs/images/01-workspace-overview.png',
        destFileName: '01-plan-and-section-spl-prediction.png',
      },
      {
        sourceRelPath: 'docs/images/05-subs-cardioid-63hz.png',
        destFileName: '02-cardioid-subwoofer-array-63hz.png',
      },
      {
        sourceRelPath: 'docs/images/06-virtual-mic-time-alignment.png',
        destFileName: '03-virtual-mic-alignment-and-library.png',
      },
    ],
  },
];

function startPreviewServer(port: number): Promise<ChildProcess> {
  const viteBin = path.join(REPO_ROOT, 'node_modules/.bin/vite');
  const proc = spawn(
    process.execPath,
    [viteBin, 'preview', '--port', String(port), '--strictPort'],
    {
      cwd: REPO_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );

  return new Promise((resolve, reject) => {
    let stderrBuf = '';
    const timer = setTimeout(() => {
      proc.kill('SIGTERM');
      reject(new Error(`Timed out starting WebSpeakerSim preview on port ${port}: ${stderrBuf}`));
    }, 15000);

    proc.stdout?.on('data', (chunk: Buffer) => {
      if (chunk.toString().includes(String(port))) {
        clearTimeout(timer);
        resolve(proc);
      }
    });
    proc.stderr?.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString();
    });
    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on('exit', (code) => {
      if (code !== null && code !== 0) {
        clearTimeout(timer);
        reject(new Error(`WebSpeakerSim preview exited early (${code}): ${stderrBuf}`));
      }
    });
  });
}

function cleanGeneratedPngs(specs: readonly { readonly outputAbsPath: string }[]): void {
  for (const spec of specs) {
    if (fs.existsSync(spec.outputAbsPath)) {
      fs.unlinkSync(spec.outputAbsPath);
    }
  }
}

export async function runScreenshotGeneration(): Promise<void> {
  const allSpecs = parseAllMarkdownScreenshotSpecs(REPO_ROOT, { includeDirs: ['docs'] });
  const specs = allSpecs.filter((s) => !s.app || s.app === 'wss');
  const specScenes = new Set(specs.map((s) => s.scene).filter((s): s is string => Boolean(s)));
  for (const s of specScenes) {
    if (!ALL_REGISTERED_SCENE_IDS.has(s)) {
      throw new Error(`Unknown scene "${s}" in Markdown <!-- screenshot --> spec`);
    }
  }
  for (const reg of ALL_REGISTERED_SCENE_IDS) {
    if (!specScenes.has(reg)) {
      throw new Error(`Registered scene "${reg}" has no Markdown <!-- screenshot --> spec`);
    }
  }
  console.log(
    `Parsed and verified ${specs.length} WebSpeakerSim Markdown <!-- screenshot --> specs (${allSpecs.length - specs.length} external-app specs skipped).`,
  );
  const capturer = createSceneCapturer(specs);

  cleanGeneratedPngs(specs);
  console.log('Starting Vite preview server for WebSpeakerSim...');
  const wssServer = await startPreviewServer(WSS_PORT);
  const wssUrl = `http://localhost:${WSS_PORT}`;

  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({ headless: true });

    await captureWssGuideScenes({
      browser,
      wssUrl,
      capturer,
    });

    await captureTutorialScenes({
      browser,
      wssUrl,
      capturer,
    });

    capturer.assertAllCaptured();
    await syncPwaManifestScreenshots(browser, REPO_ROOT, WSS_MANIFEST_GROUPS);

    console.log(
      `Successfully generated all ${specs.length} Retina documentation & tutorial screenshots.`,
    );
  } finally {
    if (browser) {
      await browser.close();
    }
    wssServer.kill('SIGTERM');
  }
}

if (import.meta.main) {
  runScreenshotGeneration().catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}
