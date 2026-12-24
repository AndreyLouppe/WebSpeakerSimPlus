// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Vitest configuration for WebSpeakerSim unit and integration tests. */

import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'web-speaker-sim',
    include: [
      'src/**/*.test.ts',
      'mcp/**/*.test.ts',
      'tests/*.test.ts',
      'tests/integration/**/*.test.ts',
      'tests/parity/**/*.test.ts',
    ],
    environment: 'node',
  },
});
