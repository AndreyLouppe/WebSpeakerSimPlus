// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** The tool with which an assistant builds a loudspeaker from a recipe, and checks the recipe that it wrote. */

import path from 'node:path';
import * as z from 'zod/v4';
import { readPlanFile, serializeSpeakerToJson } from '../../src/library/importers/index.js';
import { AI_INSTRUCTIONS } from '../../src/library/recipe/ai-instructions.js';
import { describeRecipe, type Calculated } from '../../src/library/recipe/describe-recipe.js';
import { findRecipes, type FoundRecipes } from '../../src/library/recipe/recipe-text.js';
import {
  RECIPE_FORMAT,
  RecipeError,
  isTopRecipe,
  readRecipe,
  type SpeakerRecipe,
} from '../../src/library/recipe/recipe.js';
import { sampleDirectivityBalloon } from '../../src/physics/directivity-balloon.js';
import { editProject } from '../lib/edit.js';
import { ToolError } from '../lib/errors.js';
import {
  SPEAKER_EXTENSION,
  assertCanCreate,
  assertCanWrite,
  readFile,
  resolvePath,
  resolveProjectPath,
  writeFileAtomically,
} from '../lib/files.js';
import { cleanName, signed } from '../lib/format.js';
import { readProject, writeProject } from '../lib/project-file.js';
import { checkNewSpeakers, describeSpeaker } from '../lib/speakers.js';
import { defineTool, type ToolDefinition } from '../lib/tool.js';
import { projectPath } from './arguments.js';
import { describeSpeakerInDetail } from './projects.js';

/** Where the curve of a bass box is decided: below what the table of a loudspeaker shows. */
const BASS_HZ = [25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200];

/** Reads the one recipe that the caller gives; its errors say what to correct. */
function readGiven(
  root: string,
  recipe: string | Record<string, unknown> | undefined,
  file: string | undefined,
): { readonly recipe: SpeakerRecipe; readonly isRenewed: boolean } {
  let found: FoundRecipes;
  try {
    if (file !== undefined) {
      const absolutePath = resolvePath(root, file);
      const bytes = new Uint8Array(readFile(absolutePath));
      found = readPlanFile(path.basename(absolutePath), bytes.buffer);
    } else {
      found =
        typeof recipe === 'string'
          ? findRecipes(recipe)
          : { recipes: [readRecipe(recipe)], renewed: [] };
    }
  } catch (error) {
    if (error instanceof RecipeError) throw new ToolError(error.message);
    throw error;
  }
  const { recipes, renewed } = found;
  if (recipes.length === 1) return { recipe: recipes[0], isRenewed: renewed.length > 0 };
  throw new ToolError(
    recipes.length === 0
      ? `There is no recipe (${RECIPE_FORMAT}) and no design record of Hornresp in it.`
      : `It holds ${recipes.length} recipes: pass one at a time as "recipe".`,
  );
}

const listed = (title: string, lines: readonly string[]): string[] =>
  lines.length === 0 ? [] : [[title, ...lines.map((line) => `- ${line}`)].join('\n')];

function describeBass({ speaker }: Calculated): string {
  const levels = BASS_HZ.map((hz) => {
    const { magnitudeDb } = sampleDirectivityBalloon(speaker.balloon, 0, 0, hz);
    return `${hz} Hz ${signed(magnitudeDb)}`;
  });
  return `On axis, dB: ${levels.join(', ')}`;
}

/** Path of a new loudspeaker file; the extension may be left out. */
function resolveSpeakerPath(root: string, input: string): string {
  const absolute = resolvePath(root, input);
  if (absolute.toLowerCase().endsWith(SPEAKER_EXTENSION)) return absolute;
  if (path.extname(absolute) === '') return absolute + SPEAKER_EXTENSION;
  throw new ToolError(`saveAs: the name of a loudspeaker file ends in ${SPEAKER_EXTENSION}.`);
}

/** Tools about recipes. Relative paths start from `root`. */
export function createRecipeTools(root: string): ToolDefinition[] {
  return [
    defineTool({
      name: 'build_speaker',
      title: 'Build a loudspeaker from a recipe',
      description:
        'Calculates a loudspeaker from a recipe: a short JSON text with the figures of a plan and of the data sheets ' +
        'of its drivers (subwoofer, bass bin, horn, or a top with several ways). Says how loud it gets and what sets ' +
        'that limit, its range, its coverage, what was assumed, what does not fit, or which field is wrong. ' +
        'Call it without "recipe" and "file" first: the answer is the instructions for writing a recipe, with all ' +
        'fields and examples. Nothing is written without "saveAs" or "project".',
      inputSchema: z.strictObject({
        recipe: z
          .union([z.record(z.string(), z.unknown()), z.string()])
          .optional()
          .describe(`The recipe (${RECIPE_FORMAT}), as an object or as text`),
        file: z
          .string()
          .optional()
          .describe('In place of "recipe": a file with one, or a design record of Hornresp (.txt)'),
        saveAs: z
          .string()
          .optional()
          .describe(`Loudspeaker file to write, ${SPEAKER_EXTENSION}: the app imports it`),
        overwrite: z.boolean().optional().describe('Allows saveAs to replace a file'),
        project: projectPath.optional().describe('Project file in which to store the loudspeaker'),
        id: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe('ID for the project; a stored loudspeaker with this ID is replaced'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true },
      handler({ recipe: given, file, saveAs, overwrite = false, project, id }) {
        if (given !== undefined && file !== undefined) {
          throw new ToolError('Pass either "recipe" or "file".');
        }
        if (given === undefined && file === undefined) {
          if (saveAs !== undefined || project !== undefined) {
            throw new ToolError('"recipe" or "file" is missing.');
          }
          return { text: AI_INSTRUCTIONS, data: { instructions: AI_INSTRUCTIONS } };
        }
        if (id !== undefined && project === undefined) {
          throw new ToolError('"id" is the name in a project: pass "project" as well.');
        }
        const { recipe, isRenewed } = readGiven(root, given, file);
        const result = describeRecipe(recipe);
        if ('error' in result) throw new ToolError(result.error);
        const speaker = { ...result.speaker, ...(id !== undefined && { id }) };
        const assumed = (recipe.assumed ?? []).map((line) => cleanName(line, 400));
        const warnings = result.warnings.map((line) => cleanName(line, 400));
        const notes = result.notes.map((line) => cleanName(line, 400));

        // What can be refused comes before the first file is written
        const target = saveAs === undefined ? null : resolveSpeakerPath(root, saveAs);
        if (target !== null) assertCanCreate(target, overwrite);
        const source =
          project === undefined ? null : readProject(resolveProjectPath(root, project));
        if (source) {
          checkNewSpeakers([speaker]);
          assertCanWrite(source.path, 'Nothing was written.');
        }
        const edited = source && editProject(source, { add: {}, speakers: [speaker] }).project;

        const done: string[] = [];
        if (target !== null) {
          writeFileAtomically(target, serializeSpeakerToJson(speaker));
          done.push(`Written: ${target}`);
        }
        if (source && edited) {
          try {
            writeProject(edited);
          } catch (error) {
            // The file stands already: whoever tries again has to know
            if (!(error instanceof ToolError) || done.length === 0) throw error;
            throw new ToolError(`${error.message} ${done.join(' ')}`);
          }
          const verb = source.storedSpeakerIds.has(speaker.id) ? 'Replaced' : 'Stored';
          done.push(`${verb} in ${source.path} as "${speaker.id}". Place it with edit_project.`);
        }

        // The lists of this answer hold its notes already
        const info = describeSpeaker({ ...speaker, importNotes: [] }, project !== undefined, true);
        const text = [
          [
            result.headline,
            ...(result.advice === null ? [] : [result.advice]),
            ...(isRenewed
              ? ['The text has older versions of this recipe: the last one is taken.']
              : []),
          ].join(' '),
          ...listed('Check, something does not fit:', warnings),
          ...listed('Assumed by the recipe:', assumed),
          ...listed('Taken by the calculation, because the recipe does not say it:', notes),
          ...(isTopRecipe(recipe) ? [] : [describeBass(result)]),
          describeSpeakerInDetail(info),
          ...(done.length > 0 ? [done.join('\n')] : []),
        ].join('\n\n');
        return {
          text,
          data: {
            speaker: info,
            headline: result.headline,
            warnings,
            assumed,
            notes,
            advice: result.advice,
            written: target,
            storedIn: source?.path ?? null,
          },
        };
      },
    }),
  ];
}
