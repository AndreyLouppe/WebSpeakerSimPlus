// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** One of `count` shares of an evaluation: every `count`th row or point, from `index` on. */
export interface WorkPart {
  readonly index: number;
  readonly count: number;
}

/** Whether row or point `item` belongs to `part`; without one, everything does. */
export function isInPart(item: number, part: WorkPart | undefined): boolean {
  return !part || item % part.count === part.index;
}
