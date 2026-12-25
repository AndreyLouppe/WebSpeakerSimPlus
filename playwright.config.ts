// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { defineConfig, devices } from '@playwright/test';
import { resolveE2eServer } from 'stagebus/doc-tools';

/**
 * Dev server port. Give every parallel git worktree its own `WSS_E2E_PORT`: an existing server on
 * the default port is reused, so two worktrees sharing it would test each other's code.
 */
const preferredPort = Number(process.env.WSS_E2E_PORT ?? 5174);
const { port, reuseExistingServer } = resolveE2eServer(
  preferredPort,
  preferredPort + 100,
  'web-speaker-sim-app',
);

/** Preinstalled Chromium to launch instead of Playwright's own download (cloud containers). */
const chromiumPath = process.env.WSS_E2E_CHROMIUM_PATH;

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: Number(process.env.WSS_E2E_WORKERS ?? 2),
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${port}`,
    actionTimeout: 6000,
    trace: 'on-first-retry',
    ...(chromiumPath ? { launchOptions: { executablePath: chromiumPath } } : {}),
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: `"${process.execPath}" ./node_modules/.bin/vite --port ${port} --strictPort`,
    url: `http://localhost:${port}`,
    reuseExistingServer,
    timeout: 30000,
  },
});
