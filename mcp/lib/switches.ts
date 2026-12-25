// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** What is on, for answers that would otherwise pass for the whole system or the whole audience. */

import { describeActive } from '../../src/model/object-sets.js';
import type { ProjectScene } from '../../src/model/project-types.js';

/** `Subs only (2 of 5)` for each kind of which not all is on; empty when everything is. */
export interface WhatIsOn {
  readonly sourcesOn?: string;
  readonly areasOn?: string;
}

/** For the structured data of an answer. */
export function readWhatIsOn(scene: ProjectScene): WhatIsOn {
  const sourcesOn = describeActive(scene, 'source');
  const areasOn = describeActive(scene, 'area');
  return {
    ...(sourcesOn !== null && { sourcesOn }),
    ...(areasOn !== null && { areasOn }),
  };
}

/** `Sources on: Subs only (2 of 5) / Areas on: 1 of 2`, null when everything is on. */
export function describeWhatIsOn({ sourcesOn, areasOn }: WhatIsOn): string | null {
  const texts = [
    ...(sourcesOn === undefined ? [] : [`Sources on: ${sourcesOn}`]),
    ...(areasOn === undefined ? [] : [`Areas on: ${areasOn}`]),
  ];
  return texts.length > 0 ? texts.join(' / ') : null;
}
