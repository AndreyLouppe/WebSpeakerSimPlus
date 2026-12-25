// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Words for the way separate sources add up, said only when it is not the default. */

import type { ProjectScene } from '../../src/model/project-types.js';
import { resolveSummationSettings } from '../../src/physics/summation-mode.js';
import { formatHertz } from './bands.js';

/** `separate sources added as power`, or `null` for the default, with their phase. */
export function describeSummation(scene: ProjectScene): string | null {
  const { mode, transitionHz } = resolveSummationSettings(scene);
  if (mode === 'coherent') return null;
  return mode === 'power'
    ? 'separate sources added as power'
    : `separate sources added with phase up to ${formatHertz(transitionHz)}, as power above (hybrid)`;
}
