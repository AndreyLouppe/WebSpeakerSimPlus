// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Goes through a recipe that anybody may have written, field by field, and says in words what is wrong. */

import { CurveFileError } from '../importers/curve-text.js';

/** Name of the format, in every recipe. */
export const RECIPE_FORMAT = 'wss-recipe-v1';

/** A recipe or design that cannot be used. The message is ours and fit to be shown. */
export class RecipeError extends CurveFileError {}

/** Limits of every number, wide enough for any real box. */
export const RECIPE_LIMITS = {
  count: [1, 16],
  ohm: [0.5, 64],
  powerW: [1, 10000],
  xmaxMm: [0.2, 60],
  sdCm2: [5, 5000],
  reOhm: [0.3, 60],
  leMh: [0, 20],
  fsHz: [5, 1000],
  blTm: [0.5, 100],
  mmsG: [0.2, 3000],
  mmdG: [0.2, 3000],
  cmsMmPerN: [0.001, 10],
  rmsKgPerS: [0.01, 200],
  qes: [0.03, 10],
  qms: [0.3, 60],
  qts: [0.03, 10],
  vasL: [0.05, 5000],
  // Behind the diaphragm of a compression driver stands far less than a glass of air
  volumeL: [0.001, 5000],
  areaCm2: [0.5, 50000],
  lengthCm: [0.01, 1500],
  sideCm: [5, 400],
  hz: [10, 20000],
  levelDb: [40, 140],
  curveDb: [-100, 200],
  gainDb: [-60, 20],
  delayMs: [0, 50],
  eqDb: [-24, 24],
  eqQ: [0.1, 30],
  angleDeg: [5, 360],
  placeCm: [-400, 400],
  mouthCm: [0.5, 400],
} as const satisfies Record<string, readonly [number, number]>;

/** Most letters of a text. */
const MAX_TEXT = 400;

/** Reads the fields of a recipe and remembers what is wrong with them. */
export class RecipeReader {
  /** Sentences for the reader of the app. */
  readonly problems: string[] = [];

  /** A group of fields; one that is not known is a problem. */
  record(raw: unknown, at: string, fields: readonly string[]): Record<string, unknown> {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      this.problems.push(`“${at}” is missing, or not a group of fields.`);
      return {};
    }
    const unknown = Object.keys(raw).find((key) => !fields.includes(key));
    if (unknown !== undefined) {
      // Text of a file is only repeated when it can be nothing but the name of a field
      const name = /^\w{1,30}$/.test(unknown) ? unknown : '…';
      this.problems.push(`“${at}” has no field “${name}”. It takes: ${fields.join(', ')}.`);
    }
    return raw as Record<string, unknown>;
  }

  /** A number within its limits. */
  number(raw: unknown, at: string, limit: keyof typeof RECIPE_LIMITS): number {
    const [low, high] = RECIPE_LIMITS[limit];
    if (typeof raw === 'number' && raw >= low && raw <= high) return raw;
    this.problems.push(`“${at}” has to be a number from ${low} to ${high}.`);
    return low;
  }

  /** Field of a group, only when it is there. */
  optional<K extends string>(
    from: Record<string, unknown>,
    key: K,
    at: string,
    limit: keyof typeof RECIPE_LIMITS,
  ): { readonly [P in K]?: number } {
    if (from[key] === undefined) return {};
    return { [key]: this.number(from[key], `${at}.${key}`, limit) } as { [P in K]: number };
  }

  /** A text, only when it is there. */
  text<K extends string>(
    from: Record<string, unknown>,
    key: K,
    at: string,
  ): { readonly [P in K]?: string } {
    const raw = from[key];
    if (raw === undefined) return {};
    if (typeof raw !== 'string' || raw.length > MAX_TEXT) {
      this.problems.push(`“${at}${key}” has to be a text of up to ${MAX_TEXT} letters.`);
      return {};
    }
    return raw.trim() === '' ? {} : ({ [key]: raw.trim() } as { [P in K]: string });
  }

  /** A list of short texts, only when it is there. */
  texts<K extends string>(
    from: Record<string, unknown>,
    key: K,
  ): { readonly [P in K]?: readonly string[] } {
    const raw = from[key];
    if (raw === undefined) return {};
    if (
      !Array.isArray(raw) ||
      raw.length > 30 ||
      !raw.every((line) => typeof line === 'string' && line.length <= MAX_TEXT)
    ) {
      this.problems.push(`“${key}” has to be a list of up to 30 short texts.`);
      return {};
    }
    return raw.length === 0 ? {} : ({ [key]: raw } as { [P in K]: string[] });
  }

  /** One of a few words. */
  choice<T extends string>(raw: unknown, at: string, choices: readonly T[]): T {
    if (choices.includes(raw as T)) return raw as T;
    this.problems.push(`“${at}” has to be one of: ${choices.join(', ')}.`);
    return choices[0];
  }

  /** Number of a joint of a horn. */
  joint(raw: unknown, at: string, sections: number): number {
    if (Number.isInteger(raw) && (raw as number) >= 0 && (raw as number) < sections) {
      return raw as number;
    }
    this.problems.push(`“${at}” has to be the number of a joint, from 0 to ${sections - 1}.`);
    return 0;
  }
}
