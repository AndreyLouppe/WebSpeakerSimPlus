// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Speaker recipe (`wss-recipe-v1`): a short, readable description of a loudspeaker as its plan and the data sheets
 * of its parts give it: a box with its driver, or a top with several ways.
 */

import { readBox, readDriver, type BoxRecipe } from './box-recipe.js';
import { RECIPE_FORMAT, RecipeError, RecipeReader } from './recipe-reader.js';
import { readWays, type TopRecipe } from './top-recipe.js';

export * from './box-recipe.js';
export { RECIPE_FORMAT, RECIPE_LIMITS, RecipeError } from './recipe-reader.js';
export type { TopRecipe } from './top-recipe.js';

/** A whole recipe, of either kind. */
export type SpeakerRecipe = BoxRecipe | TopRecipe;

/** Whether a recipe is that of a top with several ways. */
export const isTopRecipe = (recipe: SpeakerRecipe): recipe is TopRecipe => 'ways' in recipe;

const NO_SIZE = { width: 5, height: 5, depth: 5 };

/** Reads a recipe out of JSON that anybody may have written, or says what is wrong with it. */
export function readRecipe(raw: unknown): SpeakerRecipe {
  const r = new RecipeReader();
  if ((raw as { format?: unknown } | null)?.format !== RECIPE_FORMAT) {
    throw new RecipeError(`This is no loudspeaker recipe: “format” has to be “${RECIPE_FORMAT}”.`);
  }
  const isTop = (raw as { ways?: unknown }).ways !== undefined;
  const from = r.record(raw, 'recipe', [
    'format',
    'name',
    'maker',
    'links',
    'sizeCm',
    'bandHz',
    ...(isTop ? (['anglesDeg', 'ways'] as const) : (['driver', 'box'] as const)),
    'assumed',
  ]);
  const { name } = r.text(from, 'name', '');
  if (name === undefined && r.problems.length === 0) r.problems.push('“name” is missing.');
  const size =
    from.sizeCm === undefined
      ? null
      : r.record(from.sizeCm, 'sizeCm', ['width', 'height', 'depth']);
  const band = from.bandHz as unknown[] | undefined;
  if (band !== undefined && (!Array.isArray(band) || band.length !== 2)) {
    r.problems.push('“bandHz” has to be two frequencies, such as [38, 110].');
  }
  const bandHz =
    Array.isArray(band) && band.length === 2
      ? ([r.number(band[0], 'bandHz[0]', 'hz'), r.number(band[1], 'bandHz[1]', 'hz')] as const)
      : undefined;
  if (bandHz && bandHz[0] * 1.25 > bandHz[1]) {
    r.problems.push('The second frequency of “bandHz” has to be well above the first.');
  }
  if (isTop && size === null) r.problems.push('“sizeCm” is missing: a top needs its size.');
  const base = {
    format: RECIPE_FORMAT,
    name: name ?? '',
    ...r.text(from, 'maker', ''),
    ...r.texts(from, 'links'),
    ...(size && {
      sizeCm: {
        width: r.number(size.width, 'sizeCm.width', 'sideCm'),
        height: r.number(size.height, 'sizeCm.height', 'sideCm'),
        depth: r.number(size.depth, 'sizeCm.depth', 'sideCm'),
      },
    }),
    ...(bandHz && { bandHz }),
    ...r.texts(from, 'assumed'),
  } as const;
  const recipe: SpeakerRecipe = isTop
    ? { ...base, sizeCm: base.sizeCm ?? NO_SIZE, ...readWays(r, from) }
    : { ...base, driver: readDriver(r, from.driver), box: readBox(r, from.box) };
  if (r.problems.length > 0) throw new RecipeError(r.problems.slice(0, 5).join(' '));
  return recipe;
}
