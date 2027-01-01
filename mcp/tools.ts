// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** All the tools of the server. */

import type { ToolDefinition } from './lib/tool.js';
import { createCalculationTools } from './tools/calculations.js';
import { createLineArrayTools } from './tools/line-arrays.js';
import { createPictureTools } from './tools/pictures.js';
import { createProjectTools } from './tools/projects.js';
import { createRecipeTools } from './tools/recipes.js';

/** Builds the tools; relative paths start from `options.root`. */
export function createTools(options: { readonly root: string }): readonly ToolDefinition[] {
  const { root } = options;
  return [
    ...createProjectTools(root),
    ...createRecipeTools(root),
    ...createCalculationTools(root),
    ...createLineArrayTools(root),
    ...createPictureTools(root),
  ];
}
