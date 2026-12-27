// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** What is on, for answers that would otherwise pass for the whole system or the whole audience. */

import { readFilterState } from '../../src/model/group-solo.js';
import { describeActive } from '../../src/model/object-sets.js';
import type { ProjectScene } from '../../src/model/project-types.js';
import { cleanName } from './format.js';

/** `Subs only (2 of 5)` for each kind of which not all is on; empty when everything is. */
export interface WhatIsOn {
  readonly sourcesOn?: string;
  readonly areasOn?: string;
  /** Names of the groups heard alone. */
  readonly solo?: string;
  /** Names of the groups without their filters, and `Global Filter`. */
  readonly bypassed?: string;
}

/** For the structured data of an answer. */
export function readWhatIsOn(scene: ProjectScene): WhatIsOn {
  const sourcesOn = describeActive(scene, 'source');
  const areasOn = describeActive(scene, 'area');
  const { solo, bypassed } = readFilterState(scene);
  const join = (names: readonly string[]): string =>
    names.map((name) => cleanName(name, 40)).join(', ');
  return {
    ...(solo.length > 0 && { solo: join(solo) }),
    ...(bypassed.length > 0 && { bypassed: join(bypassed) }),
    ...(sourcesOn !== null && { sourcesOn }),
    ...(areasOn !== null && { areasOn }),
  };
}

/** `Solo: Subs / Sources on: Subs only (2 of 5) / Areas on: 1 of 2`, null when everything is on. */
export function describeWhatIsOn({ sourcesOn, areasOn, solo, bypassed }: WhatIsOn): string | null {
  const texts = [
    ...(solo === undefined ? [] : [`Solo: ${solo}`]),
    ...(bypassed === undefined ? [] : [`Bypassed: ${bypassed}`]),
    ...(sourcesOn === undefined ? [] : [`Sources on: ${sourcesOn}`]),
    ...(areasOn === undefined ? [] : [`Areas on: ${areasOn}`]),
  ];
  return texts.length > 0 ? texts.join(' / ') : null;
}
