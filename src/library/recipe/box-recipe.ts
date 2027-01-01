// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Box of a recipe: driver, chambers, ports and horn as a plan and the data sheet of the driver give them, and the
 * network that the calculation takes. Units stand in the names of the fields.
 */

import type { BoxNetwork, DriverModel, DuctPart, DuctShape } from './box-model.js';
import type { RecipeDriver } from './driver.js';
import { type RECIPE_FORMAT, type RecipeReader } from './recipe-reader.js';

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

/** Recipe of a box with one kind of driver. */
export interface BoxRecipe {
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

/** Most pieces of a horn. */
export const MAX_SECTIONS = 12;

/** Words for the reader, by type of box. */
export const BOX_NAMES: Readonly<Record<RecipeBox['type'], string>> = {
  closed: 'closed box',
  reflex: 'bass reflex',
  'front-horn': 'front-loaded horn',
  'tapped-horn': 'tapped horn',
  'back-horn': 'back-loaded horn',
};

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

/** Driver of a box; `at` is the place of its fields in the recipe. */
export function readDriver(r: RecipeReader, raw: unknown, at = 'driver'): RecipeDriver {
  const from = r.record(raw, at, ['model', 'link', 'wiring', 'sdCm2', 'reOhm', ...DRIVER_NUMBERS]);
  const numbers = DRIVER_NUMBERS.map((key) => r.optional(from, key, at, key));
  if (typeof from.count === 'number' && !Number.isInteger(from.count)) {
    r.problems.push(`“${at}.count” has to be a whole number.`);
  }
  return {
    ...r.text(from, 'model', `${at}.`),
    ...r.text(from, 'link', `${at}.`),
    ...(from.wiring !== undefined && {
      wiring: r.choice(from.wiring, `${at}.wiring`, ['parallel', 'series'] as const),
    }),
    sdCm2: r.number(from.sdCm2, `${at}.sdCm2`, 'sdCm2'),
    reOhm: r.number(from.reOhm, `${at}.reOhm`, 'reOhm'),
    ...(Object.assign({}, ...numbers) as object),
  };
}

function readPort(r: RecipeReader, raw: unknown, at: string): RecipePort {
  const from = r.record(raw, at, ['areaCm2', 'lengthCm']);
  return {
    areaCm2: r.number(from.areaCm2, `${at}.areaCm2`, 'areaCm2'),
    lengthCm: r.number(from.lengthCm, `${at}.lengthCm`, 'lengthCm'),
  };
}

function readHorn(r: RecipeReader, raw: unknown, box: string): RecipeSection[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_SECTIONS) {
    r.problems.push(`“${box}.horn” has to be a list of 1 to ${MAX_SECTIONS} pieces.`);
    return [{ fromCm2: 1, toCm2: 1, lengthCm: 1 }];
  }
  return raw.map((piece: unknown, i) => {
    const at = `${box}.horn[${i}]`;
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

function readChamber(
  r: RecipeReader,
  raw: unknown,
  box: string,
): { readonly frontChamber?: RecipeChamber } {
  if (raw === undefined) return {};
  const at = `${box}.frontChamber`;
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

/** Box of a driver; `at` is the place of its fields in the recipe. */
export function readBox(r: RecipeReader, raw: unknown, at = 'box'): RecipeBox {
  const all = [...new Set(Object.values(BOX_FIELDS).flat())];
  const type = r.choice(
    r.record(raw, at, all).type,
    `${at}.type`,
    Object.keys(BOX_FIELDS) as RecipeBox['type'][],
  );
  if (r.problems.length > 0) return { type: 'closed', volumeL: 1 };
  const from = r.record(raw, at, BOX_FIELDS[type]);
  if (type === 'closed') {
    return { type, volumeL: r.number(from.volumeL, `${at}.volumeL`, 'volumeL') };
  }
  if (type === 'reflex') {
    return {
      type,
      volumeL: r.number(from.volumeL, `${at}.volumeL`, 'volumeL'),
      port: readPort(r, from.port, `${at}.port`),
    };
  }
  const horn = readHorn(r, from.horn, at);
  if (type === 'tapped-horn') {
    const pair = Array.isArray(from.coneAt) && from.coneAt.length === 2 ? from.coneAt : [];
    const coneAt = [0, 1].map((i) => r.joint(pair[i], `${at}.coneAt[${i}]`, horn.length + 1));
    if (coneAt[0] >= coneAt[1] && r.problems.length === 0) {
      r.problems.push(`The second joint of “${at}.coneAt” has to be nearer to the mouth.`);
    }
    return { type, horn, coneAt: [coneAt[0], coneAt[1]], ...readChamber(r, from.frontChamber, at) };
  }
  const joint = from.coneAt !== undefined && {
    coneAt: r.joint(from.coneAt, `${at}.coneAt`, horn.length),
  };
  if (type === 'back-horn') {
    return { type, horn, ...r.optional(from, 'rearVolumeL', at, 'volumeL'), ...joint };
  }
  return {
    type,
    horn,
    rearVolumeL: r.number(from.rearVolumeL, `${at}.rearVolumeL`, 'volumeL'),
    ...(from.rearPort !== undefined && { rearPort: readPort(r, from.rearPort, `${at}.rearPort`) }),
    ...readChamber(r, from.frontChamber, at),
    ...joint,
  };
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

/** Length of a tapped horn, and of the part between the two places where its cone plays; null for other boxes. */
export function readTapStretch(
  box: RecipeBox,
): { readonly betweenCm: number; readonly hornCm: number } | null {
  if (box.type !== 'tapped-horn') return null;
  const addUp = (pieces: typeof box.horn): number =>
    pieces.reduce((sum, { lengthCm }) => sum + lengthCm, 0);
  return { betweenCm: addUp(box.horn.slice(...box.coneAt)), hornCm: addUp(box.horn) };
}
