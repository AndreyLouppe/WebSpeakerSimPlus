// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** The two kinds of plan behind one form: a bass box, and a top with several ways. */

import { isTopRecipe, type SpeakerRecipe } from '../../library/recipe/recipe.js';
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
