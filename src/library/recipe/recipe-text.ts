// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Finds recipes in a text as an AI answers it: with sentences around them, in a block of code, several in one
 * answer, with the quotes of a word processor, with remarks between the fields or a comma too many.
 */

import { RECIPE_FORMAT, RecipeError } from './recipe-reader.js';
import { readRecipe, type SpeakerRecipe } from './recipe.js';

/** A brace that opens nothing costs a walk through the text: after that many it is no answer of an AI. */
const MAX_MISSES = 50;
/** Most recipes of one answer. */
const MAX_RECIPES = 20;

const OPENING_QUOTES = '"“”„‟«»';
const CLOSING_QUOTES = '"“”‟«»';

/** One `{ … }` of a text, as JSON that is as clean as it gets, and where it ends. */
interface Cut {
  readonly json: string;
  readonly end: number;
}

/** What stands behind the last quote of a text in JSON. Behind an inch sign stands something else. */
const TEXT_END = /\s*(?:[,:}\]/]|$)/y;

const QUOTE_GAPS = /^[ \u00A0\u202F]+|[ \u00A0\u202F]+$/g;

/** Takes the text from a quote to its partner; a typographic quote ends with any quote, a straight one with its like. */
function cutText(text: string, start: number): Cut | null {
  const ends = text[start] === '"' ? '"' : CLOSING_QUOTES;
  let json = '"';
  for (let i = start + 1; i < text.length; i++) {
    const letter = text[i];
    if (letter === '\\') json += letter + (text[++i] ?? '');
    else if (ends.includes(letter)) {
      TEXT_END.lastIndex = i + 1;
      if (TEXT_END.test(text)) {
        // French quotes stand off from their word
        const inner = '«»'.includes(text[start]) ? json.slice(1).replace(QUOTE_GAPS, '') : null;
        return { json: inner === null ? `${json}"` : `"${inner}"`, end: i + 1 };
      }
      json += letter === '"' ? '\\"' : letter;
    }
    // A line that was broken on its way through a narrow window
    else json += letter < ' ' ? ' ' : letter;
  }
  return null;
}

/** End of a remark of JavaScript at `start`, or `start` when there is none. */
function skipRemark(text: string, start: number): number {
  if (text[start] !== '/') return start;
  const [mark, lead] =
    text[start + 1] === '/' ? ['\n', 0] : text[start + 1] === '*' ? ['*/', 2] : ['', 0];
  if (mark === '') return start;
  const end = text.indexOf(mark, start + 2);
  return end < 0 ? text.length : end + lead;
}

/** Takes one whole `{ … }` out of a text, null when its end is missing. */
function cutObject(text: string, start: number): Cut | null {
  let json = '';
  /** A comma and the spaces behind it, until it is known whether something follows. */
  let comma = '';
  let depth = 0;
  for (let i = start; i < text.length;) {
    const letter = text[i];
    const after = skipRemark(text, i);
    if (after > i) {
      i = after;
      continue;
    }
    if (/[\s\u200B]/.test(letter)) {
      // Spaces of a web page are none for JSON
      const space = letter === '\n' ? letter : ' ';
      if (comma === '') json += space;
      else comma += space;
      i++;
      continue;
    }
    const isEnd = letter === '}' || letter === ']';
    json += isEnd ? comma.slice(1) : comma;
    comma = '';
    if (OPENING_QUOTES.includes(letter)) {
      const part = cutText(text, i);
      if (!part) return null;
      json += part.json;
      i = part.end;
      continue;
    }
    i++;
    if (letter === ',') {
      comma = letter;
      continue;
    }
    json += letter;
    if (letter === '{' || letter === '[') depth++;
    else if (isEnd && --depth === 0) return { json, end: i };
  }
  return null;
}

/** Line in which a browser stopped reading, as far as it says so. */
function findLine(error: unknown, json: string): number | null {
  const message = error instanceof Error ? error.message : '';
  const line = /\bline (\d+)/.exec(message);
  if (line) return Number(line[1]);
  const position = /\bposition (\d+)/.exec(message);
  return position ? json.slice(0, Number(position[1])).split('\n').length : null;
}

/** Recipes in what was read, also one or two levels down: some answers put them under a name or in a list. */
function collect(raw: unknown, depth = 0): unknown[] {
  if (typeof raw !== 'object' || raw === null) return [];
  if ((raw as { format?: unknown }).format === RECIPE_FORMAT) return [raw];
  if (depth === 2) return [];
  return Object.values(raw).flatMap((part) => collect(part, depth + 1));
}

/** The field that every recipe has, also with a quote, a colon or the brace before it missing or there twice. */
const FORMAT_FIELD = new RegExp(
  `format(?=[\\s:]{0,9}["“”„‟«»'])[\\s:"“”„‟«»']{1,40}${RECIPE_FORMAT}`,
  'g',
);
/** A field with content: without any, the text only mentions how a recipe starts. */
const CONTENT_FIELD = /\b(?:driver|ways|box|sizeCm|bandHz|links|assumed)\b/;
/** A field of the recipe behind its end: a brace too many closed it. */
const LATE_FIELD =
  /^\s{0,99},\s{0,99}["“”„‟«»']\s?(name|maker|links|sizeCm|bandHz|assumed|driver|box|ways|anglesDeg)\s?["“”‟«»']\s{0,9}:/;
const NAME_FIELD =
  /\bname\s?["“”‟«»']?\s{0,9}:\s{0,9}["“”„‟«»'](.{0,400}?)["“”‟«»']\s{0,9}(?:[,}\n]|$)/;
/** What is left of a name when quotes, spaces and case do not count. */
const plainName = (name: unknown): string =>
  typeof name === 'string' ? name.replace(/[\s"“”„‟«»'\\]/g, '').toLowerCase() : '';
/** Three dots outside of texts: somebody left something out. */
const isShortened = (json: string): boolean =>
  /\.\.\.|…/.test(json.replace(/"(?:[^"\\]|\\[^])*"/g, '""'));

/** A recipe in a text: what was read, or why it cannot be read. */
interface Piece {
  readonly start: number;
  /** Where its list starts: recipes of one list are no versions of each other. */
  readonly list: number;
  readonly name: string;
  readonly raw?: unknown;
  readonly problem?: string;
  /** Written with “...” in place of some fields: the whole one behind it counts. */
  readonly isShort?: boolean;
  /** Names the format and no more, as a sentence about recipes does. */
  readonly isMention?: boolean;
}

/** From where to where something stands in the text. */
interface Span {
  readonly start: number;
  readonly end: number;
}

/** A `{ … }` that names the format but is not JSON. */
interface Damage extends Span {
  readonly json: string;
  readonly line: number | null;
}

/** Recipes that start in the text and did not come out of it whole. */
function findBroken(text: string, whole: readonly Span[], damages: readonly Damage[]): Piece[] {
  const places = [...text.matchAll(FORMAT_FIELD)].map(({ index }) => index);
  const reported = new Set<Damage>();
  return places.flatMap((at, i): Piece[] => {
    const holds = ({ start, end }: Span): boolean => start <= at && at < end;
    if (whole.some(holds)) return [];
    const damage = damages.filter(holds).at(-1);
    if (damage) {
      if (reported.has(damage)) return [];
      reported.add(damage);
    }
    const json = damage?.json ?? text.slice(at, places[i + 1]);
    const isShort = damage !== undefined && isShortened(json);
    const inLine =
      damage && damage.line !== null ? `: look at its line ${damage.line} and the one before` : '';
    return [
      {
        start: at,
        list: at,
        name: plainName(NAME_FIELD.exec(json)?.[1]),
        isShort,
        isMention: damage !== undefined && !CONTENT_FIELD.test(json),
        problem: isShort
          ? 'This recipe is shortened with “...”. It has to be there as a whole.'
          : damage
            ? `This recipe is not valid JSON${inLine}. Often a comma is missing between two fields, or a quote is there twice.`
            : 'This recipe is cut off: its end is missing. Copy all of it, from the first “{” to the last “}”.',
      },
    ];
  });
}

/**
 * The recipes that count, in the order in which each came up first, and the names of which an older version is left
 * out. Of two that stand apart under one name, the later one is the correction.
 */
function keepLatest(pieces: readonly Piece[]): {
  readonly latest: readonly Piece[];
  readonly renewed: readonly string[];
} {
  // An answer often gives the same recipe twice, as a draft and as the result
  const copies = new Map<unknown, { readonly place: number; piece: Piece }>();
  for (const piece of pieces) {
    if (piece.isMention) continue;
    const key = piece.raw === undefined ? piece : JSON.stringify(piece.raw);
    const copy = copies.get(key);
    if (copy) copy.piece = piece;
    else copies.set(key, { place: piece.start, piece });
  }
  const last = new Map<string, Piece>();
  let lastOfAll: Piece | undefined;
  for (const { piece } of copies.values()) {
    if (piece.raw === undefined) continue;
    if (piece.start >= (last.get(piece.name)?.start ?? 0)) last.set(piece.name, piece);
    if (piece.start >= (lastOfAll?.start ?? 0)) lastOfAll = piece;
  }
  const renewed = new Set<string>();
  const latest = [...copies.values()]
    .sort((a, b) => a.place - b.place)
    .filter(({ piece }) => {
      const newer = piece.isShort
        ? lastOfAll
        : piece.name === ''
          ? undefined
          : last.get(piece.name);
      if (!newer || newer.start <= piece.start || newer.list === piece.list) return true;
      if (!piece.isShort) renewed.add((newer.raw as { name: string }).name);
      return false;
    })
    .map(({ piece }) => piece);
  return { latest, renewed: [...renewed] };
}

/** What stands in a text. */
export interface FoundRecipes {
  readonly recipes: readonly SpeakerRecipe[];
  /** Names of recipes of which an older version stands in the text as well: it is left out. */
  readonly renewed: readonly string[];
}

/**
 * All recipes in a text, in their order; none when it does not even name the format, or only holds those that
 * `isKnown` tells. Of several versions under one name, the last one counts. Throws a `RecipeError` fit to be shown,
 * and to be given back to the AI, when one is damaged, cut off or has a wrong field: none is left out without a word.
 */
export function findRecipes(
  text: string,
  isKnown: (raw: unknown) => boolean = () => false,
): FoundRecipes {
  if (!text.includes(RECIPE_FORMAT)) return { recipes: [], renewed: [] };
  const whole: { start: number; end: number; list: number }[] = [];
  const damages: Damage[] = [];
  const pieces: Piece[] = [];
  let hasKnown = false;
  let misses = 0;
  for (let at = text.indexOf('{'); at >= 0 && misses < MAX_MISSES;) {
    const cut = cutObject(text, at);
    let next = cut?.end ?? at + 1;
    if (cut?.json.includes(RECIPE_FORMAT)) {
      let found: unknown[] = [];
      let line: number | null = null;
      try {
        found = collect(JSON.parse(cut.json));
      } catch (error) {
        line = findLine(error, cut.json);
      }
      if (found.length > 0) {
        const last = whole.at(-1);
        const isNext = last !== undefined && /^\s*,\s*$/.test(text.slice(last.end, at));
        const list = isNext ? last.list : at;
        const late = LATE_FIELD.exec(text.slice(cut.end, cut.end + 250))?.[1];
        for (const raw of found) {
          const name = plainName((raw as { name?: unknown }).name);
          const isMention = Object.keys(raw as object).length === 1;
          if (isKnown(raw)) hasKnown = true;
          else if (late === undefined) pieces.push({ start: at, list, name, raw, isMention });
          else {
            const problem = `This recipe ends before “${late}”: one “}” too many stands there.`;
            pieces.push({ start: at, list, name, problem });
          }
        }
        whole.push({ start: at, end: cut.end, list });
      } else {
        // The braces around a recipe can be none of JSON, and a quote too many makes another name of “format”
        damages.push({ start: at, end: cut.end, json: cut.json, line });
        next = at + 1;
      }
    }
    if (next === at + 1) misses++;
    at = text.indexOf('{', next);
  }
  pieces.push(...findBroken(text, whole, damages));
  const { latest, renewed } = keepLatest(pieces);
  if (latest.length === 0 && !hasKnown) {
    throw new RecipeError(
      `This text names ${RECIPE_FORMAT}, but there is no recipe in it. It starts with “{” and ends with “}”.`,
    );
  }
  if (latest.length > MAX_RECIPES) {
    throw new RecipeError(`More than ${MAX_RECIPES} recipes at once: take fewer.`);
  }
  const recipes = latest.map(({ raw, problem }, i) => {
    try {
      if (problem !== undefined) throw new RecipeError(problem);
      return readRecipe(raw);
    } catch (error) {
      if (!(error instanceof RecipeError) || latest.length === 1) throw error;
      throw new RecipeError(`Recipe ${i + 1} of ${latest.length}: ${error.message}`);
    }
  });
  return { recipes, renewed };
}
