// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import js from '@eslint/js';
import prettierConfig from 'eslint-config-prettier';
import globals from 'globals';
import sbusEslintPlugin from 'stagebus/eslint';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      '**/playwright-report/**',
      '**/test-results/**',
    ],
  },

  js.configs.recommended,
  ...tseslint.configs.recommended,

  {
    plugins: {
      sbus: sbusEslintPlugin,
    },
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.browser,
        ...globals.node,
        ...globals.es2022,
      },
    },
    rules: {
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-var': 'error',
      'prefer-const': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-non-null-assertion': 'off',
      'sbus/no-host-context': 'error',
    },
  },

  // SPDX header enforcement on source, test, script, and config files
  {
    files: [
      'main.ts',
      'src/**/*.{ts,js,mjs}',
      'tests/**/*.{ts,js,mjs}',
      'docs/scripts/**/*.{ts,js,mjs}',
      '*.config.{ts,js}',
    ],
    rules: {
      'sbus/spdx-header': 'error',
    },
  },

  // JSDoc enforcement on non-test source files
  {
    files: ['main.ts', 'src/**/*.ts'],
    ignores: ['**/*.test.ts', '**/*.spec.ts', '**/*.d.ts'],
    rules: {
      'sbus/require-doc-comments': 'error',
    },
  },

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

  prettierConfig,
);
