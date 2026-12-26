// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Words for the precision of broadband levels, said with every broadband figure. */

import type { ProjectScene } from '../../src/model/project-types.js';
import { describeMicrophoneGap, describePrecision } from '../../src/ui/topbar/precision-options.js';
import type { Band } from './bands.js';
import { PRECISION_FIELD } from './naming.js';
import { isReadAsMicrophone } from './points.js';

/** A band of several 1/3 octaves, whose level depends on the precision. */
export function isBroadband({ selection }: Band): boolean {
  return selection.kind !== 'single';
}

/** `Precision of dBA: Standard, 8 tones …`, with the one of `before` when a trial changes it. */
export function describeBroadband(
  bands: readonly Band[],
  scene: ProjectScene,
  before?: ProjectScene | null,
): string[] {
  // The error depends on the band: bands with the same words share one line
  const lines = new Map<string, string[]>();
  for (const { label, selection } of bands.filter(isBroadband)) {
    const [now, then] = [scene, before ?? scene].map((one) =>
      describePrecision({ ...one, bandSelection: selection }),
    );
    const words = `${now}.${now === then ? '' : ` Before the change: ${then}.`}`;
    lines.set(words, [...(lines.get(words) ?? []), label]);
  }
  return [...lines].map(([words, names]) => `Precision of ${names.join(', ')}: ${words}`);
}

/** The same at points, where dBA and dBC are those of a microphone. */
export function describeBroadbandAtPoints(
  bands: readonly Band[],
  scene: ProjectScene,
  before?: ProjectScene | null,
): string[] {
  const read = bands.filter(isReadAsMicrophone).map(({ label }) => label);
  return [
    ...(read.length > 0
      ? [
          `Precision of ${read.join(', ')} at points: as at the microphones of the app, from 241 frequencies. ` +
            `${describeMicrophoneGap(scene)} ${PRECISION_FIELD} changes the maps only.`,
        ]
      : []),
    ...describeBroadband(
      bands.filter((band) => !isReadAsMicrophone(band)),
      scene,
      before,
    ),
  ];
}
