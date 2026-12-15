// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import path from 'node:path';
import { validateDocsIntegrity } from 'stagebus/doc-tools';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

describe('Documentation & PWA manifest integrity', () => {
  it('resolves all Markdown links/images and manifest.webmanifest assets', () => {
    const issues = validateDocsIntegrity({
      rootDir: REPO_ROOT,
      markdownDirs: ['docs'],
      markdownFiles: ['README.md', 'AGENTS.md'],
      manifestPath: 'public/manifest.webmanifest',
    });
    expect(issues).toEqual([]);
  });
});
