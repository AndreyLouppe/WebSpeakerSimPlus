// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Loudspeaker file import dispatcher (`src/library/importers/index.ts`).
 */

import { isUsableBalloon } from '../../physics/directivity-balloon.js';
import { isHornrespDesign, readHornrespDesign } from '../recipe/hornresp-design.js';
import { calculateRecipe } from '../recipe/recipe-speaker.js';
import { calculateTop } from '../recipe/top-speaker.js';
import { findRecipes, type FoundRecipes } from '../recipe/recipe-text.js';
import { isTopRecipe } from '../recipe/recipe.js';
import type { SpeakerDefinition } from '../speaker-schema.js';
import { parseClfText } from './clf-importer.js';
import {
  buildSpeakerFromCurve,
  buildSpeakerFromFrdText,
  guessPlace,
  inspectCurve,
  type CurveFacts,
  type CurveOrigin,
  type FrdImportOptions,
} from './curve-speaker.js';
import { CurveFileError, readCurveText, type CurveText } from './curve-text.js';
import { deserializeSpeakerFromJson, serializeSpeakerToJson } from './frd-importer.js';
import { GLL_MAGIC, inflateZlibBlock, parseGllBuffer } from './gll-importer.js';

export {
  GLL_MAGIC,
  inflateZlibBlock,
  parseGllBuffer,
  parseClfText,
  CurveFileError,
  readCurveText,
  inspectCurve,
  guessPlace,
  buildSpeakerFromCurve,
  buildSpeakerFromFrdText,
  serializeSpeakerToJson,
  deserializeSpeakerFromJson,
  type CurveFacts,
  type CurveOrigin,
  type CurveText,
  type FrdImportOptions,
};

/** Shown for a loudspeaker file that cannot be read. */
export const SPEAKER_FILE_DAMAGED = 'This file is damaged, or not a loudspeaker file.';

/** Refuses a foreign file with a `name` and a `balloon` that gives no level. */
function assertUsable(speaker: SpeakerDefinition): SpeakerDefinition {
  if (!isUsableBalloon(speaker.balloon)) {
    throw new Error('Invalid .json speaker definition: its balloon is incomplete.');
  }
  return speaker;
}

/** Whether the bytes start as every GLL file does, whatever the file is called. */
const isGllBytes = (bytes: Uint8Array): boolean =>
  bytes.byteLength >= 4 &&
  bytes[0] === 0x45 && // 'E'
  bytes[1] === 0x47 && // 'G'
  bytes[2] === 0x4c && // 'L'
  bytes[3] === 0x4c; // 'L'

const isClf = (lowerName: string, text: string): boolean =>
  lowerName.endsWith('.clf') ||
  lowerName.endsWith('.tab') ||
  /<(FREQ|HORIZONTAL|CABINET)>/i.test(text);

const decode = (bytes: Uint8Array): string =>
  new TextDecoder('utf-8', { fatal: false }).decode(bytes);

/** No plan is longer than this many characters. */
const MAX_PLAN_LENGTH = 200_000;

const NO_PLANS: FoundRecipes = { recipes: [], renewed: [] };

/**
 * The plans in a text: a design of Hornresp, or the recipes in it, also between the sentences of an AI, without
 * those that `isKnown` tells. Empty for a text that holds none, and for a loudspeaker file, which keeps its own recipe.
 */
export function readPlans(
  text: string,
  { name, isKnown }: { readonly name?: string; readonly isKnown?: (raw: unknown) => boolean } = {},
): FoundRecipes {
  if (text.length > MAX_PLAN_LENGTH) return NO_PLANS;
  if (isHornrespDesign(text)) return { ...NO_PLANS, recipes: [readHornrespDesign(text, name)] };
  return text.includes('"balloon"') ? NO_PLANS : findRecipes(text, isKnown);
}

/** The plans of a file that holds some, empty for any other file. */
export function readPlanFile(fileName: string, buffer: ArrayBuffer): FoundRecipes {
  const bytes = new Uint8Array(buffer);
  // A loudspeaker file of some megabytes is not read twice
  if (isGllBytes(bytes) || bytes.byteLength > MAX_PLAN_LENGTH) return NO_PLANS;
  return readPlans(decode(bytes), { name: nameAfterFile(fileName) });
}

/**
 * The curve of a file that holds one and says nothing about its box, null for a loudspeaker file, which
 * `importSpeakerArrayBuffer` reads by itself. Throws `CurveFileError` for a text that is neither.
 */
export function readCurveFile(fileName: string, buffer: ArrayBuffer): CurveText | null {
  const lower = fileName.toLowerCase();
  const bytes = new Uint8Array(buffer);
  if (isGllBytes(bytes) || lower.endsWith('.gll') || lower.endsWith('.json')) return null;
  const text = decode(bytes);
  return isClf(lower, text) ? null : readCurveText(text);
}

/** Name of a loudspeaker after its file, `Own loudspeaker` for a file without one. */
export const nameAfterFile = (fileName: string): string =>
  fileName.replace(/\.(frd|csv|txt)$/i, '').trim() || 'Own loudspeaker';

/**
 * Dispatches a loudspeaker file (`ArrayBuffer`) by extension or header magic into
 * one or more `SpeakerDefinition` models.
 */
export async function importSpeakerArrayBuffer(
  fileName: string,
  buffer: ArrayBuffer,
  frdOptions?: Partial<FrdImportOptions>,
): Promise<SpeakerDefinition[]> {
  const lower = fileName.toLowerCase();
  const bytes = new Uint8Array(buffer);
  if (isGllBytes(bytes) || lower.endsWith('.gll')) return parseGllBuffer(buffer, fileName);

  const { recipes: plans } = readPlanFile(fileName, buffer);
  if (plans.length > 0) {
    return plans.map(
      (plan) => (isTopRecipe(plan) ? calculateTop(plan) : calculateRecipe(plan)).speaker,
    );
  }

  const text = decode(bytes);
  if (lower.endsWith('.json')) return [assertUsable(deserializeSpeakerFromJson(text, false))];
  if (isClf(lower, text)) return [parseClfText(text, fileName)];
  return [
    buildSpeakerFromFrdText(text, {
      ...frdOptions,
      name: frdOptions?.name ?? nameAfterFile(fileName),
    }),
  ];
}
