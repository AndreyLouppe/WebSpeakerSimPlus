// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Files that come with packages and that the drawings need. `scripts/build-mcp.mjs` replaces this
 * module by one that holds the same files, so that the server fits in a single file.
 */

import fs from 'node:fs';
import { createRequire } from 'node:module';

/** Package paths of the files, by the name the code uses. */
export const RESOURCE_PATHS = {
  svgRenderer: '@resvg/resvg-wasm/index_bg.wasm',
  sansRegular: '@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf',
  sansBold: '@expo-google-fonts/inter/700Bold/Inter_700Bold.ttf',
  monoRegular: '@expo-google-fonts/jetbrains-mono/400Regular/JetBrainsMono_400Regular.ttf',
  monoBold: '@expo-google-fonts/jetbrains-mono/700Bold/JetBrainsMono_700Bold.ttf',
} as const;

/** Content of one of the files. */
export function loadResource(name: keyof typeof RESOURCE_PATHS): Uint8Array<ArrayBuffer> {
  const path = createRequire(import.meta.url).resolve(RESOURCE_PATHS[name]);
  return new Uint8Array(fs.readFileSync(path));
}
