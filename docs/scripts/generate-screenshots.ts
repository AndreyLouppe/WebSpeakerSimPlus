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

import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser } from '@playwright/test';
import {
  createSceneCapturer,
  parseAllMarkdownScreenshotSpecs,
  startVitePreviewServer,
  syncPwaManifestScreenshots,
  validateRegisteredScenes,
  type ManifestScreenshotGroup,
} from 'stagebus/doc-tools';
import { TUTORIAL_SCENE_IDS, captureTutorialScenes } from './tutorial-scenes.ts';
import { WSS_GUIDE_SCENE_IDS, captureWssGuideScenes } from './wss-guide-scenes.ts';

export const ALL_REGISTERED_SCENE_IDS: ReadonlySet<string> = new Set([
  ...WSS_GUIDE_SCENE_IDS,
  ...TUTORIAL_SCENE_IDS,
]);

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
/** Preinstalled Chromium, as for the browser tests. */
const chromiumPath = process.env.WSS_E2E_CHROMIUM_PATH;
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
  validateRegisteredScenes(specs, ALL_REGISTERED_SCENE_IDS);
  console.log(
    `Parsed and verified ${specs.length} WebSpeakerSim Markdown <!-- screenshot --> specs (${allSpecs.length - specs.length} external-app specs skipped).`,
  );
  const capturer = createSceneCapturer(specs);

  cleanGeneratedPngs(specs);
  console.log('Starting Vite preview server for WebSpeakerSim...');
  const wssServer = await startVitePreviewServer({
    cwd: REPO_ROOT,
    port: WSS_PORT,
    label: 'WebSpeakerSim',
  });

  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({
      ...{ headless: true },
      ...(chromiumPath ? { executablePath: chromiumPath } : {}),
    });

    await captureWssGuideScenes({
      browser,
      wssUrl: wssServer.url,
      capturer,
    });

    await captureTutorialScenes({
      browser,
      wssUrl: wssServer.url,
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
    wssServer.stop();
  }
}

if (import.meta.main) {
  runScreenshotGeneration().catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}
