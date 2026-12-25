// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import js from '@eslint/js';
import prettierConfig from 'eslint-config-prettier';
import globals from 'globals';
import { createSbusEslintConfig } from 'stagebus/eslint';
import tseslint from 'typescript-eslint';

export default createSbusEslintConfig({
  js,
  tseslint,
  globals,
  prettierConfig,
  spdxFiles: [
    'main.ts',
    'src/**/*.{ts,js,mjs}',
    'mcp/**/*.{ts,js,mjs}',
    'tests/**/*.{ts,js,mjs}',
    'docs/scripts/**/*.{ts,js,mjs}',
    'scripts/**/*.{ts,js,mjs}',
    '*.config.{ts,js}',
  ],
  docCommentFiles: ['main.ts', 'src/**/*.ts', 'mcp/**/*.ts'],
  extraIgnores: ['dist-mcp/**'],
  extraConfigs: [
    // Architectural DAG: Zero-DOM physics & worker layers must never import lit or UI
    {
      files: ['src/physics/**/*.ts'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              { group: ['lit', 'lit/*'], message: 'Physics worker code must not import lit.' },
              {
                group: ['stagebus/ui', 'stagebus/audio-ui', 'stagebus/charts', 'stagebus/canvas'],
                message: 'Physics worker code must not import UI, chart, or canvas subpaths.',
              },
            ],
          },
        ],
      },
    },
  ],
});
