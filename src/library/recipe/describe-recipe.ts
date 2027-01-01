// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Calculates a recipe of either kind and says in words what came out, for the form and for the tools of an AI. */

import { isLevelEstimated } from '../data-sources.js';
import type { SpeakerDefinition } from '../speaker-schema.js';
import { calculateRecipe, type RecipeResult } from './recipe-speaker.js';
import { RecipeError, isTopRecipe, type SpeakerRecipe } from './recipe.js';
import { calculateTop, type TopResult } from './top-speaker.js';

/** A calculated recipe, in words that its reader understands. */
export interface Calculated {
  readonly speaker: SpeakerDefinition;
  readonly headline: string;
  /** What the app took because the recipe does not say it. */
  readonly notes: readonly string[];
  /** What to set in the processor, null when nothing has to be. */
  readonly advice: string | null;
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

/** The result of a recipe, or why there is none. */
export function describeRecipe(recipe: SpeakerRecipe): Calculated | { readonly error: string } {
  const key = JSON.stringify(recipe);
  if (last?.key === key) return last.calculated;
  try {
    let calculated: Calculated;
    if (isTopRecipe(recipe)) {
      const result = calculateTop(recipe);
      const { speaker, notes, warnings } = result;
      calculated = { speaker, headline: describeTop(result), notes, advice: null, warnings };
    } else {
      const result = calculateRecipe(recipe);
      const { speaker, notes, advice, warnings } = result;
      calculated = { speaker, headline: describeBox(result), notes, advice, warnings };
    }
    last = { key, calculated };
    return calculated;
  } catch (error) {
    if (error instanceof RecipeError) return { error: error.message };
    throw error;
  }
}
