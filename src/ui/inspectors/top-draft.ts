// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** What stands in the form for a top with several ways, as typed, and the way between it and a recipe. */

import { reduceCurve } from '../../library/recipe/top-curve.js';
import {
  MAX_WAYS,
  isWallHeard,
  type RecipeFilter,
  type RecipeWay,
  type TopRecipe,
} from '../../library/recipe/top-recipe.js';
import { RECIPE_FORMAT, RECIPE_LIMITS } from '../../library/recipe/recipe-reader.js';
import type { CurveText } from '../../library/importers/curve-text.js';
import {
  EMPTY_PLAN,
  FormReader,
  readBoxFields,
  readDriverFields,
  readSizeAndRange,
  show,
  startPlanDraft,
  type PlanDraft,
  type PlanError,
} from './plan-draft.js';
import { readOptional } from './speaker-facts.js';

/** Where the sound of a way comes from: one line of a data sheet, a file, or its driver and box. */
export type WaySource = 'level' | 'curve' | 'box';

/** One way, as typed. */
export interface WayDraft {
  readonly name: string;
  readonly model: string;
  readonly source: WaySource;
  readonly db: string;
  readonly fromHz: string;
  readonly toHz: string;
  readonly curve: RecipeWay['curve'] | null;
  /** Name of the file, or why it could not be read. */
  readonly curveName: string;
  readonly curveError: string | null;
  /** Driver and box of a way that is calculated. */
  readonly plan: PlanDraft;
  readonly powerW: string;
  readonly ohm: string;
  readonly measuredIn: 'unknown' | 'wall' | 'free';
  readonly across: string;
  readonly upDown: string;
  readonly opening: string;
  readonly height: string;
  readonly left: string;
  readonly depth: string;
  readonly gain: string;
  readonly delay: string;
  readonly polarity: 'unknown' | 'normal' | 'inverted';
  /** Has no field, and stays as it came. */
  readonly kept: Pick<RecipeWay, 'link' | 'anglesByHz' | 'eq'>;
}

/** Crossover between two neighbours. */
export interface CrossoverDraft {
  readonly hz: string;
  readonly type: RecipeFilter['type'];
  /** Set when a recipe lets the upper way start elsewhere than the lower one ends. */
  readonly upper: { readonly hz: string; readonly type: RecipeFilter['type'] } | null;
}

/** The form. */
export interface TopDraft {
  readonly kind: 'top';
  readonly name: string;
  readonly maker: string;
  readonly widthCm: string;
  readonly heightCm: string;
  readonly depthCm: string;
  readonly lowHz: string;
  readonly highHz: string;
  /** Lowest first. */
  readonly ways: readonly WayDraft[];
  /** One less than the ways. */
  readonly crossovers: readonly CrossoverDraft[];
  readonly lowCutHz: string;
  readonly lowCutType: RecipeFilter['type'];
  readonly anglesOf: 'ways' | 'box';
  readonly across: string;
  readonly upDown: string;
  readonly settings: 'unknown' | 'known';
  readonly highCutHz: string;
  readonly highCutType: RecipeFilter['type'];
  /** Kept as they came. */
  readonly links?: readonly string[];
  readonly assumed?: readonly string[];
  /** Out of an answer that the app could not calculate: the next answer takes its place. */
  readonly isRefused?: boolean;
  readonly replacesId: string | null;
}

const NEW_WAY: WayDraft = {
  name: '',
  model: '',
  source: 'level',
  db: '',
  fromHz: '',
  toHz: '',
  curve: null,
  curveName: '',
  curveError: null,
  plan: EMPTY_PLAN,
  powerW: '',
  ohm: '',
  measuredIn: 'unknown',
  across: '',
  upDown: '',
  opening: '',
  height: '',
  left: '',
  depth: '',
  gain: '',
  delay: '',
  polarity: 'unknown',
  kept: {},
};
const NEW_CROSSOVER: CrossoverDraft = { hz: '', type: 'linkwitz-riley-24', upper: null };

/** An empty form. */
export const EMPTY_TOP: TopDraft = {
  kind: 'top',
  name: '',
  maker: '',
  widthCm: '',
  heightCm: '',
  depthCm: '',
  lowHz: '',
  highHz: '',
  ways: [NEW_WAY, NEW_WAY],
  crossovers: [NEW_CROSSOVER],
  lowCutHz: '',
  lowCutType: 'butterworth-24',
  highCutHz: '',
  highCutType: 'butterworth-24',
  anglesOf: 'ways',
  across: '',
  upDown: '',
  settings: 'unknown',
  replacesId: null,
};

const WAY_NAMES: Readonly<Record<number, readonly string[]>> = {
  2: ['Low', 'High'],
  3: ['Low', 'Mid', 'High'],
  4: ['Low', 'Low mid', 'High mid', 'High'],
};

/** Name of a way: the one typed, or the usual one of its place. */
export const nameWay = ({ ways }: TopDraft, i: number): string =>
  ways[i].name.trim() || (WAY_NAMES[ways.length]?.[i] ?? `Way ${i + 1}`);

/** Size of an opening: `30 x 20`, or `ø30` for a round one. Null for anything else. */
export function readOpening(typed: string): readonly [number, number] | null {
  const round = /^(?:ø|⌀|d)\s*([\d.,]+)$/i.exec(typed.trim());
  const sides = round ? [round[1], round[1]] : typed.trim().split(/\s*[x×*]\s*/i);
  const [width, height] = sides.map((side) => readOptional(side) ?? NaN);
  return sides.length === 2 && width > 0 && height > 0 ? [width, height] : null;
}

/** Whether to ask where a way was measured: when it changes something, or when it is known. */
export function isWallAsked({ ways, crossovers, lowCutHz }: TopDraft, i: number): boolean {
  if (ways[i].source === 'box') return false;
  if (ways[i].measuredIn !== 'unknown') return true;
  if (i === 0) return isWallHeard(readOptional(lowCutHz));
  const { hz, upper } = crossovers[i - 1];
  const fromHz = readOptional(upper?.hz ?? hz);
  return fromHz !== undefined && isWallHeard(fromHz);
}

/** Driver of a way; without power of its own it takes that of the way, which the form asks for only once. */
function settleWayDriver({ driver, powerW, ohm }: RecipeWay): RecipeWay['driver'] {
  if (!driver || (driver.powerW && driver.ohm) || !powerW || !ohm) return driver;
  const { count = 1, wiring } = driver;
  return {
    ...driver,
    powerW: powerW / count,
    ohm: wiring === 'series' ? ohm / count : ohm * count,
  };
}

function startWay(way: RecipeWay): WayDraft {
  const { level, curve, box, powerW, ohm, mouthCm, link, anglesByHz, eq } = way;
  const driver = settleWayDriver(way);
  return {
    ...NEW_WAY,
    name: way.name,
    model: way.model ?? '',
    source: level ? 'level' : curve ? 'curve' : 'box',
    db: show(level?.db),
    fromHz: show(level?.fromHz),
    toHz: show(level?.toHz),
    curve: curve ?? null,
    curveName: curve ? 'From the recipe' : '',
    plan:
      driver && box ? startPlanDraft({ format: RECIPE_FORMAT, name: '', driver, box }) : EMPTY_PLAN,
    powerW: show(powerW),
    ohm: show(ohm),
    measuredIn: way.measuredIn ?? 'unknown',
    across: show(way.anglesDeg?.[0]),
    upDown: show(way.anglesDeg?.[1]),
    opening: mouthCm ? `${show(mouthCm[0])} x ${show(mouthCm[1])}` : '',
    height: show(way.heightCm),
    left: show(way.leftCm),
    depth: show(way.depthCm),
    gain: show(way.gainDb),
    delay: show(way.delayMs),
    polarity: way.isInverted === undefined ? 'unknown' : way.isInverted ? 'inverted' : 'normal',
    kept: { ...(link && { link }), ...(anglesByHz && { anglesByHz }), ...(eq && { eq }) },
  };
}

/** The form filled in from a recipe. */
export function startTopDraft(recipe: TopRecipe, replacesId: string | null = null): TopDraft {
  const { ways, sizeCm, bandHz, anglesDeg } = recipe;
  const isKnown = ways.some(
    ({ delayMs, isInverted, gainDb }) => (delayMs ?? isInverted ?? gainDb) !== undefined,
  );
  const lowCut = ways[0].highpass;
  const highCut = ways[ways.length - 1].lowpass;
  return {
    ...EMPTY_TOP,
    name: recipe.name,
    maker: recipe.maker ?? '',
    widthCm: show(sizeCm.width),
    heightCm: show(sizeCm.height),
    depthCm: show(sizeCm.depth),
    lowHz: show(bandHz?.[0]),
    highHz: show(bandHz?.[1]),
    ways: ways.map(startWay),
    crossovers: ways.slice(1).map(({ highpass }, i) => {
      const { lowpass } = ways[i];
      const lower = lowpass ?? highpass;
      if (!lower) return NEW_CROSSOVER;
      const isSame = highpass?.hz === lower.hz && highpass.type === lower.type;
      return {
        hz: show(lower.hz),
        type: lower.type,
        upper: isSame || !highpass ? null : { hz: show(highpass.hz), type: highpass.type },
      };
    }),
    lowCutHz: show(lowCut?.hz),
    ...(lowCut && { lowCutType: lowCut.type }),
    anglesOf: anglesDeg ? 'box' : 'ways',
    across: show(anglesDeg?.[0]),
    upDown: show(anglesDeg?.[1]),
    settings: isKnown ? 'known' : 'unknown',
    highCutHz: show(highCut?.hz),
    ...(highCut && { highCutType: highCut.type }),
    links: recipe.links,
    assumed: recipe.assumed,
    replacesId,
  };
}

/** One more way under the highest one. */
export const addWay = (draft: TopDraft): TopDraft =>
  draft.ways.length >= MAX_WAYS
    ? draft
    : {
        ...draft,
        ways: [...draft.ways.slice(0, -1), NEW_WAY, draft.ways[draft.ways.length - 1]],
        crossovers: [...draft.crossovers, NEW_CROSSOVER],
      };

/** One way less, with the crossover above it; the highest one takes the crossover below it along. */
export const removeWay = (draft: TopDraft, index: number): TopDraft =>
  draft.ways.length <= 2
    ? draft
    : {
        ...draft,
        ways: draft.ways.filter((_, i) => i !== index),
        crossovers: draft.crossovers.filter(
          (_, i) => i !== Math.min(index, draft.crossovers.length - 1),
        ),
      };

/** A way with the curve of a file, or with why it has none. */
export function withCurve(way: WayDraft, fileName: string, read: CurveText | string): WayDraft {
  if (typeof read === 'string') return { ...way, curve: null, curveName: '', curveError: read };
  const curve = reduceCurve(read.curve);
  return 'error' in curve
    ? { ...way, curve: null, curveName: '', curveError: curve.error }
    : { ...way, curve: curve.points, curveName: fileName, curveError: null };
}

/** Both angles, none when both are empty. */
function readAngles(
  form: FormReader,
  { across, upDown }: Pick<WayDraft, 'across' | 'upDown'>,
): { readonly anglesDeg?: readonly [number, number] } {
  const isStarted = across.trim() + upDown.trim() !== '';
  const read = [
    form.read(across, 'ways', 'across', 'Angle across', 'angleDeg', isStarted),
    form.read(upDown, 'ways', 'up-down', 'Angle up and down', 'angleDeg', isStarted),
  ] as const;
  return read[0] === undefined || read[1] === undefined ? {} : { anglesDeg: [read[0], read[1]] };
}

/** Angles of a horn while those of the whole box count: they wait in the recipe, when they can be used. */
function keepAngles(way: WayDraft): Pick<RecipeWay, 'anglesDeg'> {
  const form = new FormReader();
  const read = readAngles(form, way);
  return form.errors.length === 0 ? read : {};
}

function readSource(form: FormReader, way: WayDraft): Partial<RecipeWay> {
  if (way.source === 'box') {
    const driver = readDriverFields(form, way.plan);
    const box = readBoxFields(form, way.plan);
    return driver && box ? { driver, box } : {};
  }
  const rated = {
    powerW: form.read(way.powerW, 'ways', 'powerW', 'Power', 'powerW', false),
    ohm: form.read(way.ohm, 'ways', 'ohm', 'Impedance', 'ohm', false),
  };
  if ((rated.powerW === undefined) !== (rated.ohm === undefined)) {
    const isTyped = way.powerW.trim() !== '' && way.ohm.trim() !== '';
    if (!isTyped) form.refuse('ways', ['powerW', 'ohm'], 'power and impedance, or none of them');
  }
  const power = {
    ...(rated.powerW !== undefined && { powerW: rated.powerW }),
    ...(rated.ohm !== undefined && { ohm: rated.ohm }),
  };
  if (way.source === 'curve') {
    if (way.curveError !== null) form.refuse('ways', ['curve'], way.curveError);
    else if (!way.curve) form.need('the file with its curve');
    return { ...power, ...(way.curve && { curve: way.curve }) };
  }
  const db = form.read(way.db, 'ways', 'db', 'Level', 'levelDb', true);
  const fromHz = form.read(way.fromHz, 'ways', 'from', 'Plays from', 'hz', true);
  const toHz = form.read(way.toHz, 'ways', 'to', 'Plays to', 'hz', true);
  if (db === undefined || fromHz === undefined || toHz === undefined) return power;
  if (fromHz >= toHz) {
    form.refuse('ways', ['from', 'to'], 'the second frequency has to be above the first');
  }
  return { ...power, level: { db, fromHz, toHz } };
}

function readWay(draft: TopDraft, i: number, form: FormReader): RecipeWay {
  const way = draft.ways[i];
  const model = way.model.trim();
  const isKnown = draft.settings === 'known';
  const read = (
    key: 'height' | 'left' | 'depth' | 'gain' | 'delay',
    label: string,
    limit: 'placeCm' | 'gainDb' | 'delayMs',
  ): number | undefined => form.read(way[key], 'ways', key, label, limit, false);
  const source = readSource(form, way);
  const mouthCm = readOpening(way.opening);
  const [least, most] = RECIPE_LIMITS.mouthCm;
  if (way.opening.trim() !== '' && !mouthCm?.every((side) => side >= least && side <= most)) {
    form.refuse(
      'ways',
      ['opening'],
      `Opening: type its sizes in cm, such as 30 x 20 or ø30, from ${least} to ${most}`,
    );
  }
  const heightCm = read('height', 'Height of its middle', 'placeCm');
  const leftCm = read('left', 'To the left', 'placeCm');
  const depthCm = read('depth', 'Driver behind the front', 'placeCm');
  const gainDb = isKnown ? read('gain', 'Level setting', 'gainDb') : undefined;
  const delayMs = isKnown ? read('delay', 'Delay', 'delayMs') : undefined;
  return {
    name: nameWay(draft, i),
    ...(model && { model }),
    ...way.kept,
    ...source,
    ...(way.measuredIn !== 'unknown' && isWallAsked(draft, i) && { measuredIn: way.measuredIn }),
    ...(draft.anglesOf === 'ways' ? readAngles(form, way) : keepAngles(way)),
    ...(mouthCm && { mouthCm }),
    ...(heightCm !== undefined && { heightCm }),
    ...(leftCm !== undefined && { leftCm }),
    ...(depthCm !== undefined && { depthCm }),
    ...(gainDb !== undefined && { gainDb }),
    ...(delayMs !== undefined && { delayMs }),
    ...(isKnown && way.polarity !== 'unknown' && { isInverted: way.polarity === 'inverted' }),
  };
}

/** What the form gives so far. */
export interface TopReading {
  /** Null while something is missing or wrong. */
  readonly recipe: TopRecipe | null;
  readonly errors: readonly PlanError[];
  /** Names of the fields that are still needed. */
  readonly missing: readonly string[];
}

/** Reads the form: a recipe when it is complete, and otherwise what is missing or wrong. */
export function readTopDraft(draft: TopDraft): TopReading {
  const form = new FormReader();
  const forms = draft.ways.map(
    (_, i) => new FormReader(`way${i}`, `way${i}`, `${nameWay(draft, i)}: `),
  );
  const bare = draft.ways.map((_, i) => readWay(draft, i, forms[i]));

  const cuts = draft.crossovers.map(({ hz, type, upper }, i) => {
    const names = `Crossover ${nameWay(draft, i)} / ${nameWay(draft, i + 1)}`;
    const lowerHz = form.read(hz, 'crossovers', `crossover-${i}`, names, 'hz', true);
    const upperHz =
      upper && form.read(upper.hz, 'crossovers', `upper-${i}`, `${names}, upper way`, 'hz', true);
    if (lowerHz === undefined || upperHz === undefined) return null;
    if (upperHz !== null && Math.abs(Math.log2(upperHz / lowerHz)) > 1.5) {
      form.refuse('crossovers', [`upper-${i}`], `${names}: the two frequencies are too far apart`);
    }
    return {
      lowpass: { hz: lowerHz, type },
      highpass:
        upper && upperHz !== null ? { hz: upperHz, type: upper.type } : { hz: lowerHz, type },
    };
  });
  const lowCutHz = form.read(draft.lowCutHz, 'crossovers', 'low-cut', 'Low cut', 'hz', false);
  const lowCut = lowCutHz === undefined ? undefined : { hz: lowCutHz, type: draft.lowCutType };
  const highCutHz = form.read(draft.highCutHz, 'crossovers', 'high-cut', 'High cut', 'hz', false);
  const highCut = highCutHz === undefined ? undefined : { hz: highCutHz, type: draft.highCutType };
  const ways = bare.map((way, i): RecipeWay => {
    const highpass = i === 0 ? lowCut : cuts[i - 1]?.highpass;
    const lowpass = i === cuts.length ? highCut : cuts[i]?.lowpass;
    return { ...way, ...(highpass && { highpass }), ...(lowpass && { lowpass }) };
  });
  ways.forEach(({ highpass, lowpass }, i) => {
    if (highpass && lowpass && highpass.hz >= lowpass.hz) {
      const [field, text] =
        i === 0
          ? ['low-cut', 'The low cut has to be below the first crossover']
          : i === cuts.length
            ? ['high-cut', 'The high cut has to be above the last crossover']
            : [`crossover-${i - 1}`, 'The crossovers have to rise from way to way'];
      form.refuse('crossovers', [field], text);
    }
  });

  const boxAngles = draft.anglesOf === 'box' ? readAngles(form, draft) : {};
  if (draft.anglesOf === 'box' && draft.across.trim() + draft.upDown.trim() === '') {
    form.need('the angles of the box');
  }
  const { sizeCm, ...range } = readSizeAndRange(form, draft, true);
  const errors = [...forms.flatMap((one) => one.errors), ...form.errors];
  const missing = [...forms.flatMap((one) => one.missing), ...form.missing];
  if (errors.length > 0 || missing.length > 0 || !sizeCm) return { recipe: null, errors, missing };
  const maker = draft.maker.trim();
  const { links, assumed } = draft;
  return {
    recipe: {
      format: RECIPE_FORMAT,
      name: draft.name.trim() || 'My top',
      ...(maker && { maker }),
      ...(links && { links }),
      sizeCm,
      ...range,
      ...boxAngles,
      ways,
      ...(assumed && { assumed }),
    },
    errors,
    missing,
  };
}
