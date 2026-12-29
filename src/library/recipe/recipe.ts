// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Speaker recipe (`wss-recipe-v1`): a short, readable description of a bass box as its plan and the data
 * sheet of its driver give it. Units stand in the names of the fields.
 */

import { CurveFileError } from '../importers/curve-text.js';
import type { BoxNetwork, DriverModel, DuctPart, DuctShape } from './box-model.js';
import type { RecipeDriver } from './driver.js';

/** Name of the format, in every recipe. */
export const RECIPE_FORMAT = 'wss-recipe-v1';

/** A recipe or design that cannot be used. The message is ours and fit to be shown. */
export class RecipeError extends CurveFileError {}

/** Ports of a chamber, all together. */
export interface RecipePort {
  readonly areaCm2: number;
  readonly lengthCm: number;
}

/** Piece of a horn. Joint 0 is where the first one starts, joint 1 where it ends, and so on. */
export interface RecipeSection {
  /** Absent: goes on as wide as the piece before it ends. */
  readonly fromCm2?: number;
  readonly toCm2: number;
  readonly lengthCm: number;
  /** `parabolic` when absent: between two parallel walls, as in most boxes of plywood. */
  readonly shape?: DuctShape;
}

/** Air between the cone and the horn. */
export interface RecipeChamber {
  readonly volumeL: number;
  /** Opening towards the cone; that of the drivers when absent. */
  readonly areaCm2?: number;
}

/** The box itself, by type. */
export type RecipeBox =
  | { readonly type: 'closed'; readonly volumeL: number }
  | { readonly type: 'reflex'; readonly volumeL: number; readonly port: RecipePort }
  | {
      /** The horn stands in front of the cone, a chamber behind it. */
      readonly type: 'front-horn';
      readonly horn: readonly RecipeSection[];
      readonly rearVolumeL: number;
      readonly rearPort?: RecipePort;
      readonly frontChamber?: RecipeChamber;
      /** Joint at which the cone plays into the horn, 0 when absent. */
      readonly coneAt?: number;
    }
  | {
      /** Both sides of the cone play into one horn. */
      readonly type: 'tapped-horn';
      readonly horn: readonly RecipeSection[];
      readonly frontChamber?: RecipeChamber;
      /** Joints of the two sides: the second is nearer to the mouth. */
      readonly coneAt: readonly [number, number];
    }
  | {
      /** The cone plays into the open, and its back into the horn. */
      readonly type: 'back-horn';
      readonly horn: readonly RecipeSection[];
      readonly rearVolumeL?: number;
      readonly coneAt?: number;
    };

/** A whole recipe. */
export interface SpeakerRecipe {
  readonly format: typeof RECIPE_FORMAT;
  readonly name: string;
  readonly maker?: string;
  /** Pages of the plan and of the data sheet. */
  readonly links?: readonly string[];
  readonly sizeCm?: { readonly width: number; readonly height: number; readonly depth: number };
  /** Range the box is used in. */
  readonly bandHz?: readonly [number, number];
  readonly driver: RecipeDriver;
  readonly box: RecipeBox;
  /** What plan and data sheet did not say, in sentences. */
  readonly assumed?: readonly string[];
}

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
} as const satisfies Record<string, readonly [number, number]>;

/** Most pieces of a horn. */
export const MAX_SECTIONS = 12;
const MAX_TEXT = 400;

/** Words for the reader, by type of box. */
export const BOX_NAMES: Readonly<Record<RecipeBox['type'], string>> = {
  closed: 'closed box',
  reflex: 'bass reflex',
  'front-horn': 'front-loaded horn',
  'tapped-horn': 'tapped horn',
  'back-horn': 'back-loaded horn',
};

/** Goes through a recipe field by field and remembers what is wrong. */
class Reader {
  readonly problems: string[] = [];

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

  choice<T extends string>(raw: unknown, at: string, choices: readonly T[]): T {
    if (choices.includes(raw as T)) return raw as T;
    this.problems.push(`“${at}” has to be one of: ${choices.join(', ')}.`);
    return choices[0];
  }

  joint(raw: unknown, at: string, sections: number): number {
    if (Number.isInteger(raw) && (raw as number) >= 0 && (raw as number) < sections) {
      return raw as number;
    }
    this.problems.push(`“${at}” has to be the number of a joint, from 0 to ${sections - 1}.`);
    return 0;
  }
}

const SHAPES: readonly DuctShape[] = ['parabolic', 'conical', 'exponential'];

const DRIVER_NUMBERS = [
  'count',
  'ohm',
  'powerW',
  'xmaxMm',
  'leMh',
  'fsHz',
  'blTm',
  'mmsG',
  'mmdG',
  'cmsMmPerN',
  'rmsKgPerS',
  'qes',
  'qms',
  'qts',
  'vasL',
] as const;

function readDriver(r: Reader, raw: unknown): RecipeDriver {
  const from = r.record(raw, 'driver', [
    'model',
    'link',
    'wiring',
    'sdCm2',
    'reOhm',
    ...DRIVER_NUMBERS,
  ]);
  const numbers = DRIVER_NUMBERS.map((key) => r.optional(from, key, 'driver', key));
  if (typeof from.count === 'number' && !Number.isInteger(from.count)) {
    r.problems.push('“driver.count” has to be a whole number.');
  }
  return {
    ...r.text(from, 'model', 'driver.'),
    ...r.text(from, 'link', 'driver.'),
    ...(from.wiring !== undefined && {
      wiring: r.choice(from.wiring, 'driver.wiring', ['parallel', 'series'] as const),
    }),
    sdCm2: r.number(from.sdCm2, 'driver.sdCm2', 'sdCm2'),
    reOhm: r.number(from.reOhm, 'driver.reOhm', 'reOhm'),
    ...(Object.assign({}, ...numbers) as object),
  };
}

function readPort(r: Reader, raw: unknown, at: string): RecipePort {
  const from = r.record(raw, at, ['areaCm2', 'lengthCm']);
  return {
    areaCm2: r.number(from.areaCm2, `${at}.areaCm2`, 'areaCm2'),
    lengthCm: r.number(from.lengthCm, `${at}.lengthCm`, 'lengthCm'),
  };
}

function readHorn(r: Reader, raw: unknown): RecipeSection[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_SECTIONS) {
    r.problems.push(`“box.horn” has to be a list of 1 to ${MAX_SECTIONS} pieces.`);
    return [{ fromCm2: 1, toCm2: 1, lengthCm: 1 }];
  }
  return raw.map((piece: unknown, i) => {
    const at = `box.horn[${i}]`;
    const from = r.record(piece, at, ['fromCm2', 'toCm2', 'lengthCm', 'shape']);
    if (i === 0 || from.fromCm2 !== undefined) r.number(from.fromCm2, `${at}.fromCm2`, 'areaCm2');
    return {
      ...(from.fromCm2 !== undefined && { fromCm2: from.fromCm2 as number }),
      toCm2: r.number(from.toCm2, `${at}.toCm2`, 'areaCm2'),
      lengthCm: r.number(from.lengthCm, `${at}.lengthCm`, 'lengthCm'),
      ...(from.shape !== undefined && { shape: r.choice(from.shape, `${at}.shape`, SHAPES) }),
    };
  });
}

function readChamber(r: Reader, raw: unknown): { readonly frontChamber?: RecipeChamber } {
  if (raw === undefined) return {};
  const at = 'box.frontChamber';
  const from = r.record(raw, at, ['volumeL', 'areaCm2']);
  return {
    frontChamber: {
      volumeL: r.number(from.volumeL, `${at}.volumeL`, 'volumeL'),
      ...r.optional(from, 'areaCm2', at, 'areaCm2'),
    },
  };
}

const BOX_FIELDS: Readonly<Record<RecipeBox['type'], readonly string[]>> = {
  closed: ['type', 'volumeL'],
  reflex: ['type', 'volumeL', 'port'],
  'front-horn': ['type', 'horn', 'rearVolumeL', 'rearPort', 'frontChamber', 'coneAt'],
  'tapped-horn': ['type', 'horn', 'frontChamber', 'coneAt'],
  'back-horn': ['type', 'horn', 'rearVolumeL', 'coneAt'],
};

function readBox(r: Reader, raw: unknown): RecipeBox {
  const all = [...new Set(Object.values(BOX_FIELDS).flat())];
  const type = r.choice(
    r.record(raw, 'box', all).type,
    'box.type',
    Object.keys(BOX_FIELDS) as RecipeBox['type'][],
  );
  if (r.problems.length > 0) return { type: 'closed', volumeL: 1 };
  const from = r.record(raw, 'box', BOX_FIELDS[type]);
  if (type === 'closed') {
    return { type, volumeL: r.number(from.volumeL, 'box.volumeL', 'volumeL') };
  }
  if (type === 'reflex') {
    return {
      type,
      volumeL: r.number(from.volumeL, 'box.volumeL', 'volumeL'),
      port: readPort(r, from.port, 'box.port'),
    };
  }
  const horn = readHorn(r, from.horn);
  if (type === 'tapped-horn') {
    const pair = Array.isArray(from.coneAt) && from.coneAt.length === 2 ? from.coneAt : [];
    const coneAt = [0, 1].map((i) => r.joint(pair[i], `box.coneAt[${i}]`, horn.length + 1));
    if (coneAt[0] >= coneAt[1] && r.problems.length === 0) {
      r.problems.push('The second joint of “box.coneAt” has to be nearer to the mouth.');
    }
    return { type, horn, coneAt: [coneAt[0], coneAt[1]], ...readChamber(r, from.frontChamber) };
  }
  const joint = from.coneAt !== undefined && {
    coneAt: r.joint(from.coneAt, 'box.coneAt', horn.length),
  };
  if (type === 'back-horn') {
    return { type, horn, ...r.optional(from, 'rearVolumeL', 'box', 'volumeL'), ...joint };
  }
  return {
    type,
    horn,
    rearVolumeL: r.number(from.rearVolumeL, 'box.rearVolumeL', 'volumeL'),
    ...(from.rearPort !== undefined && { rearPort: readPort(r, from.rearPort, 'box.rearPort') }),
    ...readChamber(r, from.frontChamber),
    ...joint,
  };
}

/** Reads a recipe out of JSON that anybody may have written, or says what is wrong with it. */
export function readRecipe(raw: unknown): SpeakerRecipe {
  const r = new Reader();
  if ((raw as { format?: unknown } | null)?.format !== RECIPE_FORMAT) {
    throw new RecipeError(`This is no loudspeaker recipe: “format” has to be “${RECIPE_FORMAT}”.`);
  }
  const from = r.record(raw, 'recipe', [
    'format',
    'name',
    'maker',
    'links',
    'sizeCm',
    'bandHz',
    'driver',
    'box',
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
  const recipe: SpeakerRecipe = {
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
    driver: readDriver(r, from.driver),
    box: readBox(r, from.box),
    ...r.texts(from, 'assumed'),
  };
  if (r.problems.length > 0) throw new RecipeError(r.problems.slice(0, 5).join(' '));
  return recipe;
}

/** Vent of a chamber: some of the air at its inner end moves along. The mouth adds the outer end. */
const toVent = ({ areaCm2, lengthCm }: RecipePort): DuctPart => ({
  from: 'rear',
  to: 'port',
  areaFrom: areaCm2 * 1e-4,
  areaTo: areaCm2 * 1e-4,
  length: (lengthCm + 0.61 * Math.sqrt(areaCm2 / Math.PI)) * 1e-2,
  shape: 'parabolic',
});

const joint = (i: number): string => `joint${i}`;

const toDucts = (horn: readonly RecipeSection[]): DuctPart[] =>
  horn.map(({ fromCm2, toCm2, lengthCm, shape = 'parabolic' }, i) => ({
    from: joint(i),
    to: joint(i + 1),
    areaFrom: (fromCm2 ?? horn[i - 1]?.toCm2 ?? toCm2) * 1e-4,
    areaTo: toCm2 * 1e-4,
    length: lengthCm * 1e-2,
    shape,
  }));

/** Joins the parts of a box into the network that the solver takes. Mouth of the horn or cone first. */
export function toBoxNetwork(box: RecipeBox, driver: DriverModel): BoxNetwork {
  const cone = { at: 'cone', area: driver.sd };
  const base = { driver, coneFront: 'cone', coneRear: 'rear', volumes: [], ducts: [] };
  if (box.type === 'closed' || box.type === 'reflex') {
    return {
      ...base,
      volumes: [{ at: 'rear', volume: box.volumeL * 1e-3 }],
      ducts: box.type === 'reflex' ? [toVent(box.port)] : [],
      mouths: [
        cone,
        ...(box.type === 'reflex' ? [{ at: 'port', area: box.port.areaCm2 * 1e-4 }] : []),
      ],
    };
  }
  const { horn } = box;
  const ducts = toDucts(horn);
  const mouth = { at: joint(horn.length), area: horn[horn.length - 1].toCm2 * 1e-4 };
  if (box.type === 'back-horn') {
    const coneRear = joint(box.coneAt ?? 0);
    const volume = (box.rearVolumeL ?? 0) * 1e-3;
    return {
      ...base,
      coneRear,
      ducts,
      volumes: volume > 0 ? [{ at: coneRear, volume }] : [],
      mouths: [mouth, cone],
    };
  }
  if (box.type === 'tapped-horn') {
    const [front, rear] = box.coneAt.map(joint);
    const { volumeL, areaCm2 = driver.sd * 1e4 } = box.frontChamber ?? { volumeL: 0 };
    if (volumeL === 0) return { ...base, ducts, coneFront: front, coneRear: rear, mouths: [mouth] };
    const area = areaCm2 * 1e-4;
    const length = (volumeL * 1e-3) / area;
    return {
      ...base,
      ducts: [
        ...ducts,
        { from: 'cone', to: front, areaFrom: area, areaTo: area, length, shape: 'parabolic' },
      ],
      coneRear: rear,
      mouths: [mouth],
    };
  }
  const coneFront = joint(box.coneAt ?? 0);
  const { rearPort, frontChamber } = box;
  return {
    ...base,
    coneFront,
    ducts: rearPort ? [...ducts, toVent(rearPort)] : ducts,
    volumes: [
      { at: 'rear', volume: box.rearVolumeL * 1e-3 },
      ...(frontChamber ? [{ at: coneFront, volume: frontChamber.volumeL * 1e-3 }] : []),
    ],
    mouths: [mouth, ...(rearPort ? [{ at: 'port', area: rearPort.areaCm2 * 1e-4 }] : [])],
  };
}

/** Air inside a box in litres: chambers, ports and horn. The box outside has to be bigger. */
export function readInnerVolumeL(box: RecipeBox): number {
  const port = 'port' in box ? box.port : 'rearPort' in box ? box.rearPort : undefined;
  const ducts = 'horn' in box ? toDucts(box.horn) : [];
  const horn = ducts.reduce((sum, { areaFrom: a, areaTo: b, length, shape }) => {
    const middle = shape === 'conical' ? (a + b + Math.sqrt(a * b)) / 3 : (a + b) / 2;
    return sum + middle * length * 1e3;
  }, 0);
  return (
    horn +
    (port ? (port.areaCm2 * port.lengthCm) / 1000 : 0) +
    ('volumeL' in box ? box.volumeL : 0) +
    ('rearVolumeL' in box ? (box.rearVolumeL ?? 0) : 0) +
    ('frontChamber' in box ? (box.frontChamber?.volumeL ?? 0) : 0)
  );
}
