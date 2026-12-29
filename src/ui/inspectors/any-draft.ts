// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** The two kinds of plan behind one form: a bass box, and a top with several ways. */

import { isLevelEstimated } from '../../library/data-sources.js';
import { calculateRecipe, type RecipeResult } from '../../library/recipe/recipe-speaker.js';
import { RecipeError, isTopRecipe, type SpeakerRecipe } from '../../library/recipe/recipe.js';
import { calculateTop, type TopResult } from '../../library/recipe/top-speaker.js';
import type { SpeakerDefinition } from '../../library/speaker-schema.js';
import {
  EMPTY_PLAN,
  isPlanEmpty,
  readPlanDraft,
  startPlanDraft,
  type PlanDraft,
  type PlanError,
} from './plan-draft.js';
import { EMPTY_TOP, readTopDraft, startTopDraft, type TopDraft } from './top-draft.js';

/** A plan of either kind, as typed. */
export type AnyDraft = PlanDraft | TopDraft;

/** An empty form of a kind. */
export const emptyDraft = (kind: AnyDraft['kind']): AnyDraft =>
  kind === 'top' ? EMPTY_TOP : EMPTY_PLAN;

/** The form filled in from a recipe. */
export const startDraft = (recipe: SpeakerRecipe, replacesId: string | null = null): AnyDraft =>
  isTopRecipe(recipe) ? startTopDraft(recipe, replacesId) : startPlanDraft(recipe, replacesId);

/** Whether nobody has typed anything yet. */
export const isDraftEmpty = (draft: AnyDraft): boolean =>
  draft.kind === 'top' ? JSON.stringify(draft) === JSON.stringify(EMPTY_TOP) : isPlanEmpty(draft);

/** What a form gives: a recipe when it is complete, and otherwise what is missing or wrong. */
export interface DraftReading {
  readonly recipe: SpeakerRecipe | null;
  readonly errors: readonly PlanError[];
  readonly missing: readonly string[];
}

/** Reads a form of either kind. */
export const readDraft = (draft: AnyDraft): DraftReading =>
  draft.kind === 'top' ? readTopDraft(draft) : readPlanDraft(draft);

/** The result of a complete plan, in the words of the form. */
export interface Calculated {
  readonly speaker: SpeakerDefinition;
  readonly headline: string;
  /** What the app took because the plan does not say it. */
  readonly notes: readonly string[];
  readonly warnings: readonly string[];
}

const describeLevel = (speaker: SpeakerDefinition): string => {
  const { low3dB, high3dB } = speaker.passbandHz;
  const about = isLevelEstimated(speaker) ? 'about ' : '';
  return `Up to ${about}${speaker.maxContinuousSpl1mDb} dB at 1 m in free air, from ${low3dB} to ${high3dB} Hz.`;
};

/** `Up to 121 dB at 1 m in free air, from 38 to 110 Hz.` and what sets that level. */
function describeBox({ speaker, limitedBy, travelPowerW }: RecipeResult): string {
  const level = describeLevel(speaker);
  if (limitedBy === null) {
    return `${level} That is a cautious guess: with the power and the impedance of the driver the app works it out.`;
  }
  if (limitedBy === 'travel') {
    return `${level} The cone sets the limit: with continuous music it reaches its Xmax at about ${travelPowerW} W.`;
  }
  return `${level} The power of the driver sets the limit.${travelPowerW === null ? ' With Xmax the app also checks how far the cone moves.' : ''}`;
}

function describeTop({ speaker, limitedBy }: TopResult): string {
  const level = describeLevel(speaker);
  if (limitedBy === null) {
    return `${level} That is a cautious guess: with the power and the impedance of each way the app works it out.`;
  }
  return `${level} “${limitedBy.way}” sets the limit: with continuous music it is the first to reach its ${limitedBy.by === 'travel' ? 'Xmax' : 'power'}.`;
}

/** The last result: the form is drawn again for much that changes no figure. */
let last: { readonly key: string; readonly calculated: Calculated } | null = null;

/** The result of a complete plan, or why there is none. */
export function calculateDraft(recipe: SpeakerRecipe): Calculated | { readonly error: string } {
  const key = JSON.stringify(recipe);
  if (last?.key === key) return last.calculated;
  try {
    let calculated: Calculated;
    if (isTopRecipe(recipe)) {
      const result = calculateTop(recipe);
      const { speaker, notes, warnings } = result;
      calculated = { speaker, headline: describeTop(result), notes, warnings };
    } else {
      const result = calculateRecipe(recipe);
      const { speaker, warnings } = result;
      calculated = { speaker, headline: describeBox(result), notes: [], warnings };
    }
    last = { key, calculated };
    return calculated;
  } catch (error) {
    if (error instanceof RecipeError) return { error: error.message };
    throw error;
  }
}
