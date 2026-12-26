// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Vitest configuration for WebSpeakerSim unit and integration tests. The speed tests compare times, so they run
 * one by one after all others: next to them they would measure how crowded the machine is.
 */

import { defineConfig } from 'vitest/config';

const SPEED_TESTS = '{src,mcp,tests}/**/*-speed.test.ts';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'web-speaker-sim',
          include: [
            'src/**/*.test.ts',
            'mcp/**/*.test.ts',
            'tests/*.test.ts',
            'tests/integration/**/*.test.ts',
            'tests/parity/**/*.test.ts',
          ],
          exclude: ['**/node_modules/**', SPEED_TESTS],
          environment: 'node',
          sequence: { groupOrder: 0 },
        },
      },
      {
        test: {
          name: 'speed',
          include: [SPEED_TESTS],
          environment: 'node',
          fileParallelism: false,
          maxWorkers: 1,
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
});
