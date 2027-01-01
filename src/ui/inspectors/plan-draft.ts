// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** What stands in the form for a plan, as typed, and the way between it and a recipe. */

import type { DuctShape } from '../../library/recipe/box-model.js';
import {
  MASS_TOO_SMALL,
  MISSING_DRIVER_FIGURES,
  isMassTooSmall,
  settleDriver,
  type RecipeDriver,
} from '../../library/recipe/driver.js';
import {
  MAX_SECTIONS,
  RECIPE_FORMAT,
  RECIPE_LIMITS,
  type RecipeBox,
  type RecipeSection,
  type BoxRecipe,
} from '../../library/recipe/recipe.js';
import { askWithoutSeparator, checkRange, hasThousands, readOptional } from './speaker-facts.js';

/** Figures of the driver, by the name in the recipe: how the form calls them. */
export const DRIVER_LABELS = {
  fsHz: 'Fs (Hz)',
  reOhm: 'Re (ohm)',
  sdCm2: 'Sd (cm²)',
  blTm: 'Bl (T·m)',
  mmsG: 'Mms (g)',
  qes: 'Qes',
  vasL: 'Vas (litres)',
  qms: 'Qms',
  leMh: 'Le (mH)',
  powerW: 'Power (W)',
  ohm: 'Impedance (ohm)',
  xmaxMm: 'Xmax (mm)',
  count: 'Drivers in the box',
  mmdG: 'Mmd (g)',
  cmsMmPerN: 'Cms (mm/N)',
  rmsKgPerS: 'Rms (kg/s)',
  qts: 'Qts',
} as const;

/** Number of the driver. */
export type DriverField = keyof typeof DRIVER_LABELS;

/** Shown only when a recipe brings them: sheets that have them have the usual ones too. */
export const RARE_FIGURES = ['mmdG', 'cmsMmPerN', 'rmsKgPerS', 'qts'] as const;

/** Number of the box: how the form calls it. */
export const BOX_LABELS = {
  volume: 'Volume (litres)',
  portArea: 'Area of all ports (cm²)',
  portLength: 'Length of a port (cm)',
  rearVolume: 'Chamber behind the cone (litres)',
  rearPortArea: 'Port of that chamber (cm²)',
  rearPortLength: 'Length of that port (cm)',
  frontVolume: 'Chamber in front of the cone (litres)',
  frontArea: 'Opening of that chamber (cm²)',
} as const;

/** Field of the box. */
export type BoxField = keyof typeof BOX_LABELS;

/** Piece of the horn, as typed. */
export interface SectionDraft {
  readonly from: string;
  readonly to: string;
  readonly length: string;
  readonly shape: DuctShape;
}

/** The form. */
export interface PlanDraft {
  readonly kind: 'box';
  readonly name: string;
  readonly maker: string;
  readonly model: string;
  readonly wiring: 'parallel' | 'series';
  readonly driver: Readonly<Record<DriverField, string>>;
  readonly type: RecipeBox['type'];
  readonly box: Readonly<Record<BoxField, string>>;
  readonly sections: readonly SectionDraft[];
  /** Joints at which the cone plays into the horn; the second one for a tapped horn. */
  readonly coneAt: number;
  readonly coneRearAt: number;
  readonly widthCm: string;
  readonly heightCm: string;
  readonly depthCm: string;
  readonly lowHz: string;
  readonly highHz: string;
  /** Kept as they came. */
  readonly links?: readonly string[];
  readonly link?: string;
  readonly assumed?: readonly string[];
  /** Out of an answer that the app could not calculate: the next answer takes its place. */
  readonly isRefused?: boolean;
  /** Loudspeaker that is being changed, null for a new one. */
  readonly replacesId: string | null;
}

/** Part of the form that an error belongs to. */
export type PlanQuestion =
  'driver' | 'box' | 'size' | 'range' | 'ways' | 'crossovers' | `way${number}`;

/** An answer that cannot be used. */
export interface PlanError {
  readonly question: PlanQuestion;
  /** Fields to mark, by the id of the form. */
  readonly fields: readonly string[];
  readonly text: string;
}

const NEW_SECTION: SectionDraft = { from: '', to: '', length: '', shape: 'parabolic' };

const emptyFields = <K extends string>(labels: Readonly<Record<K, string>>): Record<K, string> =>
  Object.fromEntries(Object.keys(labels).map((key) => [key, ''])) as Record<K, string>;

/** An empty form. */
export const EMPTY_PLAN: PlanDraft = {
  kind: 'box',
  name: '',
  maker: '',
  model: '',
  wiring: 'parallel',
  driver: { ...emptyFields(DRIVER_LABELS), count: '1' },
  type: 'reflex',
  box: emptyFields(BOX_LABELS),
  sections: [NEW_SECTION],
  coneAt: 0,
  coneRearAt: 1,
  widthCm: '',
  heightCm: '',
  depthCm: '',
  lowHz: '',
  highHz: '',
  replacesId: null,
};

/** Name of a pair of limits. */
export type Limit = keyof typeof RECIPE_LIMITS;

/** More ports than that are typed as one area. */
const MOST_PORTS = 6;
/** Values that can be above 1000: in the others, three digits after the point are just that. */
const LARGE: ReadonlySet<Limit> = new Set(['areaCm2', 'sdCm2', 'powerW', 'volumeL', 'vasL', 'hz']);

/** At most four digits after the point: a design record is not more precise. */
export const show = (value: number | undefined): string => {
  const text = value === undefined ? '' : String(Number(value.toFixed(4)));
  // `460.125` would be taken for a number with a separator
  return hasThousands(text) ? `${text}0` : text;
};

/** The form filled in from a recipe. */
export function startPlanDraft(recipe: BoxRecipe, replacesId: string | null = null): PlanDraft {
  const { driver, box, sizeCm, bandHz } = recipe;
  const horn = 'horn' in box ? box.horn : [];
  const port = 'port' in box ? box.port : undefined;
  const rearPort = 'rearPort' in box ? box.rearPort : undefined;
  const front = 'frontChamber' in box ? box.frontChamber : undefined;
  const joints = box.type === 'tapped-horn' ? box.coneAt : [('coneAt' in box && box.coneAt) || 0];
  const figures = Object.keys(DRIVER_LABELS) as DriverField[];
  return {
    ...EMPTY_PLAN,
    name: recipe.name,
    maker: recipe.maker ?? '',
    model: driver.model ?? '',
    wiring: driver.wiring ?? 'parallel',
    driver: {
      ...(Object.fromEntries(figures.map((key) => [key, show(driver[key])])) as Record<
        DriverField,
        string
      >),
      count: String(driver.count ?? 1),
    },
    type: box.type,
    box: {
      volume: show('volumeL' in box ? box.volumeL : undefined),
      portArea: show(port?.areaCm2),
      portLength: show(port?.lengthCm),
      rearVolume: show('rearVolumeL' in box ? box.rearVolumeL : undefined),
      rearPortArea: show(rearPort?.areaCm2),
      rearPortLength: show(rearPort?.lengthCm),
      frontVolume: show(front?.volumeL),
      frontArea: show(front?.areaCm2),
    },
    sections:
      horn.length === 0
        ? [NEW_SECTION]
        : horn.map(({ fromCm2, toCm2, lengthCm, shape = 'parabolic' }) => ({
            from: show(fromCm2),
            to: show(toCm2),
            length: show(lengthCm),
            shape,
          })),
    coneAt: joints[0],
    coneRearAt: joints[1] ?? Math.max(1, horn.length - 1),
    widthCm: show(sizeCm?.width),
    heightCm: show(sizeCm?.height),
    depthCm: show(sizeCm?.depth),
    lowHz: show(bandHz?.[0]),
    highHz: show(bandHz?.[1]),
    links: recipe.links,
    link: driver.link,
    assumed: recipe.assumed,
    replacesId,
  };
}

/** Whether nobody has typed anything yet. */
export const isPlanEmpty = (draft: PlanDraft): boolean =>
  JSON.stringify(draft) === JSON.stringify(EMPTY_PLAN);

/**
 * An area as people have it at hand: `600`, `15 x 40` for a slot, `2 x 15 x 40` for two of them, `ø10` for a
 * round one, `2 x ø10`. NaN for anything else, also for width x height x length.
 */
export function readArea(typed: string): number {
  const factors = typed
    .trim()
    .split(/\s*[x×*]\s*/i)
    .map((factor) => {
      const round = /^(?:ø|⌀|d)\s*([\d.,]+)$/i.exec(factor);
      const value = readOptional(round ? round[1] : factor) ?? NaN;
      return round ? (Math.PI / 4) * value * value : hasThousands(factor) ? NaN : value;
    });
  const isCounted = Number.isInteger(factors[0]) && factors[0] <= MOST_PORTS;
  if (factors.length > (isCounted ? 3 : 2)) return NaN;
  const area = factors.reduce((product, factor) => product * factor, 1);
  return Math.round(area * 100) / 100;
}

/** Collects values and what is wrong with them. */
export class FormReader {
  constructor(
    /** Start of the ids of the fields. */
    readonly prefix: string = 'plan',
    /** Part of the form that everything belongs to, when it is one way of a top. */
    private readonly part: PlanQuestion | null = null,
    /** Set in front of every sentence, with which way it is about. */
    private readonly intro = '',
  ) {}

  readonly errors: PlanError[] = [];
  readonly missing: string[] = [];

  /** Notes something that is still needed. */
  need(name: string): void {
    this.missing.push(this.intro + name);
  }

  /** Notes something that cannot be used; `fields` without the start of their ids. */
  refuse(question: PlanQuestion, fields: readonly string[], text: string): void {
    this.errors.push({
      question: this.part ?? question,
      fields: fields.map((field) => `${this.prefix}-${field}`),
      text: this.intro + text,
    });
  }

  /** A value within its limits; undefined for an empty field, which is noted when it is needed. */
  read(
    typed: string,
    question: PlanQuestion,
    field: string,
    label: string,
    limit: Limit,
    isNeeded: boolean,
  ): number | undefined {
    const name = label.replace(/ \(.*\)$/, '');
    if (typed.trim() === '') {
      if (isNeeded) this.need(name);
      return undefined;
    }
    if (LARGE.has(limit) && hasThousands(typed)) {
      const text = `${name}: ${askWithoutSeparator(typed)}`;
      this.refuse(question, [field], text);
      return undefined;
    }
    const [low, high] = RECIPE_LIMITS[limit];
    const value = limit === 'areaCm2' ? readArea(typed) : (readOptional(typed) ?? NaN);
    if (value >= low && value <= high) return value;
    this.refuse(
      question,
      [field],
      limit === 'areaCm2' && !Number.isFinite(value)
        ? `${name}: type cm², or sizes such as 15 x 40 or 2 x ø10`
        : `${name}: a number from ${low} to ${high}`,
    );
    return undefined;
  }
}

/** What the form gives so far. */
export interface PlanReading {
  /** Null while something is missing or wrong. */
  readonly recipe: BoxRecipe | null;
  readonly errors: readonly PlanError[];
  /** Names of the fields that are still needed. */
  readonly missing: readonly string[];
}

/** Driver of the form, null while something is missing or wrong. */
export function readDriverFields(
  form: FormReader,
  { driver, model, wiring, link }: PlanDraft,
): RecipeDriver | null {
  const values: Partial<Record<DriverField, number>> = {};
  const has = (...keys: readonly DriverField[]): boolean =>
    keys.some((key) => driver[key].trim() !== '');
  if (!has('fsHz', 'cmsMmPerN')) form.need('Fs');
  for (const key of Object.keys(DRIVER_LABELS) as DriverField[]) {
    const isNeeded = key === 'sdCm2' || key === 'reOhm';
    const id = `${key}`;
    const value = form.read(driver[key], 'driver', id, DRIVER_LABELS[key], key, isNeeded);
    if (value !== undefined) values[key] = value;
  }
  if (values.count !== undefined && !Number.isInteger(values.count)) {
    form.refuse('driver', ['count'], 'Drivers in the box: a whole number');
  }
  const isComplete = has('blTm', 'qes', 'qts') && has('mmsG', 'mmdG', 'vasL', 'cmsMmPerN');
  if (!isComplete) form.need('either Bl with Mms, or Qes with Vas');
  const { sdCm2, reOhm, count, ...rest } = values;
  if (sdCm2 === undefined || reOhm === undefined) return null;
  const read = { ...rest, ...(count !== 1 && { count }), sdCm2, reOhm };
  if (isMassTooSmall(read)) {
    form.refuse('driver', ['mmsG'], MASS_TOO_SMALL);
  }
  if (form.errors.length > 0 || form.missing.length > 0) return null;
  if (!settleDriver(read)) {
    form.need(MISSING_DRIVER_FIGURES);
    return null;
  }
  return {
    ...(model.trim() && { model: model.trim() }),
    ...(link && { link }),
    ...(wiring === 'series' && read.count && { wiring }),
    ...read,
  };
}

function readHornFields(form: FormReader, draft: PlanDraft): RecipeSection[] | null {
  const sections = draft.sections.map(({ from, to, length, shape }, i) => {
    const at = (name: string): string => `Piece ${i + 1} of the horn, ${name}`;
    const fromCm2 = form.read(from, 'box', `from-${i}`, at('start'), 'areaCm2', i === 0);
    const toCm2 = form.read(to, 'box', `to-${i}`, at('end'), 'areaCm2', true);
    const lengthCm = form.read(length, 'box', `length-${i}`, at('length'), 'lengthCm', true);
    if (toCm2 === undefined || lengthCm === undefined) return null;
    return {
      ...(fromCm2 !== undefined && { fromCm2 }),
      toCm2,
      lengthCm,
      ...(shape !== 'parabolic' && { shape }),
    };
  });
  return sections.every((section) => section !== null) ? sections : null;
}

/** Box of the form, null while something is missing or wrong. */
export function readBoxFields(form: FormReader, draft: PlanDraft): RecipeBox | null {
  const { type } = draft;
  const read = (key: BoxField, limit: Limit, isNeeded: boolean): number | undefined =>
    form.read(draft.box[key], 'box', `${key}`, BOX_LABELS[key], limit, isNeeded);
  const readPort = (area: BoxField, length: BoxField, isNeeded: boolean) => {
    const isStarted = isNeeded || draft.box[area].trim() + draft.box[length].trim() !== '';
    const areaCm2 = read(area, 'areaCm2', isStarted);
    const lengthCm = read(length, 'lengthCm', isStarted);
    return areaCm2 !== undefined && lengthCm !== undefined ? { areaCm2, lengthCm } : undefined;
  };
  if (type === 'closed' || type === 'reflex') {
    const volumeL = read('volume', 'volumeL', true);
    if (type === 'closed') return volumeL === undefined ? null : { type, volumeL };
    const port = readPort('portArea', 'portLength', true);
    return volumeL === undefined || !port ? null : { type, volumeL, port };
  }
  const horn = readHornFields(form, draft);
  const last = draft.sections.length;
  const readFront = () => {
    // Only a tapped horn uses the opening: elsewhere it is kept as it came
    const areaCm2 = read('frontArea', 'areaCm2', false);
    const isStarted = type === 'tapped-horn' && areaCm2 !== undefined;
    const volumeL = read('frontVolume', 'volumeL', isStarted);
    return volumeL === undefined
      ? {}
      : { frontChamber: { volumeL, ...(areaCm2 !== undefined && { areaCm2 }) } };
  };
  if (type === 'tapped-horn') {
    const { coneAt, coneRearAt } = draft;
    if (coneAt >= coneRearAt) {
      form.refuse(
        'box',
        ['cone-at', 'cone-rear-at'],
        'The second side of the cone has to open nearer to the mouth than the first',
      );
    }
    const front = readFront();
    return horn && { type, horn, coneAt: [coneAt, Math.min(last, coneRearAt)], ...front };
  }
  const joint = draft.coneAt > 0 && { coneAt: Math.min(draft.coneAt, last - 1) };
  if (type === 'back-horn') {
    const rearVolumeL = read('rearVolume', 'volumeL', false);
    return horn && { type, horn, ...(rearVolumeL !== undefined && { rearVolumeL }), ...joint };
  }
  const rearVolumeL = read('rearVolume', 'volumeL', true);
  const rearPort = readPort('rearPortArea', 'rearPortLength', false);
  const front = readFront();
  if (!horn || rearVolumeL === undefined) return null;
  return { type, horn, rearVolumeL, ...(rearPort && { rearPort }), ...front, ...joint };
}

/** Outer size and range of use, as both kinds of recipe have them. */
export function readSizeAndRange(
  form: FormReader,
  draft: Pick<PlanDraft, 'widthCm' | 'heightCm' | 'depthCm' | 'lowHz' | 'highHz'>,
  isSizeNeeded: boolean,
): Pick<BoxRecipe, 'sizeCm' | 'bandHz'> {
  const sides = [draft.widthCm, draft.heightCm, draft.depthCm];
  const names = ['width', 'height', 'depth'] as const;
  const [width, height, depth] = sides.map((side, i) =>
    form.read(side, 'size', `${names[i]}`, `The ${names[i]}`, 'sideCm', isSizeNeeded),
  );
  const filled = sides.filter((side) => side.trim() !== '').length;
  if (!isSizeNeeded && filled > 0 && filled < 3) {
    const fields = names.filter((_, i) => sides[i].trim() === '').map((name) => `${name}`);
    form.refuse('size', fields, 'All three sizes, or none');
  }
  const rangeError = checkRange(draft.lowHz, draft.highHz);
  const [low, high] = [readOptional(draft.lowHz), readOptional(draft.highHz)];
  if (rangeError !== null || (low === undefined) !== (high === undefined)) {
    form.refuse('range', ['low-hz', 'high-hz'], rangeError ?? 'Both frequencies, or none');
  }
  return {
    ...(width !== undefined &&
      height !== undefined &&
      depth !== undefined && { sizeCm: { width, height, depth } }),
    ...(low !== undefined && high !== undefined && { bandHz: [low, high] as const }),
  };
}

/** Reads the form: a recipe when it is complete, and otherwise what is missing or wrong. */
export function readPlanDraft(draft: PlanDraft): PlanReading {
  const form = new FormReader();
  const driver = readDriverFields(form, draft);
  const box = readBoxFields(form, draft);
  const outside = readSizeAndRange(form, draft, false);
  const { errors, missing } = form;
  if (errors.length > 0 || missing.length > 0 || !driver || !box) {
    return { recipe: null, errors, missing };
  }
  const maker = draft.maker.trim();
  const { links, assumed } = draft;
  return {
    recipe: {
      format: RECIPE_FORMAT,
      name: draft.name.trim() || 'My box',
      ...(maker && { maker }),
      ...(links && { links }),
      ...outside,
      driver,
      box,
      ...(assumed && { assumed }),
    },
    errors,
    missing,
  };
}

/** One more piece at the mouth. */
export const addSection = (draft: PlanDraft): PlanDraft =>
  draft.sections.length >= MAX_SECTIONS
    ? draft
    : {
        ...draft,
        sections: [
          ...draft.sections,
          { ...NEW_SECTION, shape: draft.sections[draft.sections.length - 1].shape },
        ],
      };

/** One piece less; the cone stays at a joint that is still there. */
export function removeSection(draft: PlanDraft, index: number): PlanDraft {
  const sections = draft.sections.filter((_, i) => i !== index);
  if (sections.length === 0) return draft;
  // The next piece went on from the one that goes
  const next = sections[index];
  if (next && next.from === '') {
    sections[index] = { ...next, from: index === 0 ? '' : sections[index - 1].to };
  }
  // Joints behind the piece move up with the pieces that they stand between
  const move = (joint: number): number => (joint > index ? joint - 1 : joint);
  return {
    ...draft,
    sections,
    coneAt: Math.min(move(draft.coneAt), sections.length - 1),
    coneRearAt: Math.max(1, Math.min(move(draft.coneRearAt), sections.length)),
  };
}
