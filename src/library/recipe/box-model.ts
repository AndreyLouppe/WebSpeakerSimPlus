// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Box model: turns a speaker recipe (driver, chambers, ducts, mouths) into the sound it makes, as a
 * network of points in the air that are joined by ducts and driven by the cone.
 *
 * One solver covers closed boxes, bass-reflex boxes, front-loaded horns and tapped horns: they only
 * differ in which points the parts are joined to. Sound travels as a plane wave through ducts cut
 * into short straight sections, and leaves from each mouth like a flat piston in a large wall.
 */

/** Speed of sound used by the model, in m/s (the value that Hornresp uses). */
export const RECIPE_SOUND_SPEED = 344;
/** Air density used by the model, in kg/m³ (the value that Hornresp uses). */
export const RECIPE_AIR_DENSITY = 1.205;

/** Complex number as a pair of real and imaginary part. */
export type Complex = readonly [number, number];

const add = (a: Complex, b: Complex): Complex => [a[0] + b[0], a[1] + b[1]];
const sub = (a: Complex, b: Complex): Complex => [a[0] - b[0], a[1] - b[1]];
const mul = (a: Complex, b: Complex): Complex => [
  a[0] * b[0] - a[1] * b[1],
  a[0] * b[1] + a[1] * b[0],
];
const div = (a: Complex, b: Complex): Complex => {
  const d = b[0] * b[0] + b[1] * b[1];
  return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d];
};
const scale = (a: Complex, k: number): Complex => [a[0] * k, a[1] * k];
const abs2 = (a: Complex): number => a[0] * a[0] + a[1] * a[1];

/** Moving parts and motor of a loudspeaker driver, in SI units. */
export interface DriverModel {
  /** Cone area, m². */
  readonly sd: number;
  /** Motor strength, T·m. */
  readonly bl: number;
  /** Suspension compliance, m/N. */
  readonly cms: number;
  /** Moving mass without the air that moves with it, kg. */
  readonly mmd: number;
  /** Mechanical losses, N·s/m. */
  readonly rms: number;
  /** Voice coil resistance, Ω. */
  readonly re: number;
  /** Voice coil inductance, H. */
  readonly le: number;
}

/** How a duct widens: the area evenly along its length, the width evenly, or by the same factor per length. */
export type DuctShape = 'parabolic' | 'conical' | 'exponential';

/** Area of a duct at a part of its length from 0 to 1, m². */
function areaAt({ areaFrom, areaTo, shape }: DuctPart, t: number): number {
  if (shape === 'exponential') return areaFrom * (areaTo / areaFrom) ** t;
  if (shape === 'parabolic') return areaFrom + (areaTo - areaFrom) * t;
  return (Math.sqrt(areaFrom) + (Math.sqrt(areaTo) - Math.sqrt(areaFrom)) * t) ** 2;
}

/** Duct between two points whose area goes from one value to the other along its length. */
export interface DuctPart {
  readonly from: string;
  readonly to: string;
  /** Areas at both ends, m². */
  readonly areaFrom: number;
  readonly areaTo: number;
  /** Length, m. */
  readonly length: number;
  readonly shape: DuctShape;
}

/** Everything the solver needs: parts, and the names of the points they are joined to. */
export interface BoxNetwork {
  readonly driver: DriverModel;
  /** Points that the two sides of the cone push on. */
  readonly coneFront: string;
  readonly coneRear: string;
  readonly ducts: readonly DuctPart[];
  /** Closed volumes of air, m³. */
  readonly volumes: readonly { readonly at: string; readonly volume: number }[];
  /** Openings to the outside, by area in m². */
  readonly mouths: readonly { readonly at: string; readonly area: number }[];
}

/** What the box does at one frequency for a given voltage. */
export interface BoxResult {
  readonly frequencyHz: number;
  /** Level at 1 m from the power that all openings give off together, over half a sphere, dB SPL. */
  readonly powerDb: number;
  /** Level on the axis at 1 m, in dB SPL. */
  readonly pressureDb: number;
  /** Phase of the pressure, without the travel time over that metre, in radians. */
  readonly phaseRad: number;
  /** Peak cone travel to one side, in m. */
  readonly excursionPeakM: number;
  /** Electrical impedance, Ω. */
  readonly impedanceOhm: number;
  /** Air flow out of each mouth, m³/s. */
  readonly mouthFlows: readonly Complex[];
}

/** Bessel functions J0 and J1 by their integral, precise far beyond what a mouth needs. */
function besselJ(order: 0 | 1, x: number): number {
  const steps = 64 + Math.ceil(Math.abs(x) * 2);
  let sum = 0;
  for (let i = 0; i < steps; i++) {
    const t = (Math.PI * (i + 0.5)) / steps;
    sum += Math.cos(order * t - x * Math.sin(t));
  }
  return sum / steps;
}

/** Struve function H1 by its integral. */
function struveH1(x: number): number {
  const steps = 64 + Math.ceil(Math.abs(x) * 2);
  let sum = 0;
  // Midpoints over the quarter turn of (2x/π)·∫ sin(x·cos t)·sin²t dt
  for (let i = 0; i < steps; i++) {
    const t = ((Math.PI / 2) * (i + 0.5)) / steps;
    sum += Math.sin(x * Math.cos(t)) * Math.sin(t) ** 2;
  }
  return ((2 * x) / Math.PI) * ((sum * Math.PI) / 2 / steps);
}

/** Acoustic impedance that a flat round piston in a large wall works against. */
export function mouthImpedance(area: number, frequencyHz: number): Complex {
  const a = Math.sqrt(area / Math.PI);
  const x = (2 * 2 * Math.PI * frequencyHz * a) / RECIPE_SOUND_SPEED;
  const z0 = (RECIPE_AIR_DENSITY * RECIPE_SOUND_SPEED) / area;
  return [z0 * (1 - (2 * besselJ(1, x)) / x), (z0 * 2 * struveH1(x)) / x];
}

type Chain = readonly [Complex, Complex, Complex, Complex];

/** Chain matrix (pressure and flow at the start from those at the end) of a duct. */
function ductChain(duct: DuctPart, frequencyHz: number): Chain {
  const k = (2 * Math.PI * frequencyHz) / RECIPE_SOUND_SPEED;
  const steps = Math.max(8, Math.ceil(duct.length / 0.01));
  const d = duct.length / steps;
  const cos = Math.cos(k * d);
  const sin = Math.sin(k * d);
  let m: Chain = [
    [1, 0],
    [0, 0],
    [0, 0],
    [1, 0],
  ];
  for (let i = 0; i < steps; i++) {
    const area = areaAt(duct, (i + 0.5) / steps);
    const z = (RECIPE_AIR_DENSITY * RECIPE_SOUND_SPEED) / area;
    const b: Complex = [0, z * sin];
    const c: Complex = [0, sin / z];
    m = [
      add(scale(m[0], cos), mul(m[1], c)),
      add(mul(m[0], b), scale(m[1], cos)),
      add(scale(m[2], cos), mul(m[3], c)),
      add(mul(m[2], b), scale(m[3], cos)),
    ];
  }
  return m;
}

/** Solves a small set of complex linear equations, with row swaps for safety. */
function solve(matrix: Complex[][], right: Complex[]): Complex[] {
  const n = right.length;
  const a = matrix.map((row, i) => [...row, right[i]]);
  for (let c = 0; c < n; c++) {
    let best = c;
    for (let r = c + 1; r < n; r++) if (abs2(a[r][c]) > abs2(a[best][c])) best = r;
    [a[c], a[best]] = [a[best], a[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = div(a[r][c], a[c][c]);
      for (let j = c; j <= n; j++) a[r][j] = sub(a[r][j], mul(f, a[c][j]));
    }
  }
  return a.map((row, i) => div(row[n], row[i]));
}

/** Calculates the box at one frequency for a voltage at its terminals (effective value). */
export function solveBox(network: BoxNetwork, frequencyHz: number, volts: number): BoxResult {
  const { driver } = network;
  const w = 2 * Math.PI * frequencyHz;
  const names = [
    ...new Set([
      network.coneFront,
      network.coneRear,
      ...network.ducts.flatMap((d) => [d.from, d.to]),
      ...network.volumes.map((v) => v.at),
      ...network.mouths.map((m) => m.at),
    ]),
  ];
  const at = new Map(names.map((name, i) => [name, i]));
  const index = (name: string): number => at.get(name) ?? 0;
  const y: Complex[][] = names.map(() => names.map((): Complex => [0, 0]));
  const stamp = (r: number, c: number, v: Complex): void => {
    y[r][c] = add(y[r][c], v);
  };

  for (const duct of network.ducts) {
    const [a, b, , d] = ductChain(duct, frequencyHz);
    const from = index(duct.from);
    const to = index(duct.to);
    const cross = div([-1, 0], b);
    stamp(from, from, div(d, b));
    stamp(to, to, div(a, b));
    stamp(from, to, cross);
    stamp(to, from, cross);
  }
  for (const v of network.volumes) {
    const compliance = v.volume / (RECIPE_AIR_DENSITY * RECIPE_SOUND_SPEED ** 2);
    stamp(index(v.at), index(v.at), [0, w * compliance]);
  }
  const radiation = network.mouths.map((m) => mouthImpedance(m.area, frequencyHz));
  network.mouths.forEach((m, i) => stamp(index(m.at), index(m.at), div([1, 0], radiation[i])));

  // Cone speed = (motor push − air pressure across the cone) / (mechanics + electrical braking)
  const ze: Complex = [driver.re, w * driver.le];
  const zm: Complex = [driver.rms, w * driver.mmd - 1 / (w * driver.cms)];
  const brake = add(zm, div([driver.bl ** 2, 0], ze));
  const push = div(div([driver.bl * volts, 0], ze), brake);
  const give = div([driver.sd ** 2, 0], brake);
  const front = index(network.coneFront);
  const rear = index(network.coneRear);
  stamp(front, front, give);
  stamp(rear, rear, give);
  stamp(front, rear, scale(give, -1));
  stamp(rear, front, scale(give, -1));
  const flow: Complex[] = names.map((): Complex => [0, 0]);
  flow[front] = add(flow[front], scale(push, driver.sd));
  flow[rear] = add(flow[rear], scale(push, -driver.sd));

  const pressure = solve(y, flow);
  const across = sub(pressure[front], pressure[rear]);
  const speed = sub(push, div(scale(across, driver.sd), brake));
  const current = div(sub([volts, 0], scale(speed, driver.bl)), ze);

  let out: Complex = [0, 0];
  let felt: Complex = [0, 0];
  const mouthFlows = network.mouths.map((m, i) => div(pressure[index(m.at)], radiation[i]));
  mouthFlows.forEach((u, i) => {
    out = add(out, u);
    // Openings side by side help or cancel each other: below its tuning, a vent undoes the horn
    felt = add(felt, scale(u, Math.sqrt(radiation[i][0])));
  });
  const reference = 2e-5;
  const z0 = RECIPE_AIR_DENSITY * RECIPE_SOUND_SPEED;
  const axial = mul([0, (w * RECIPE_AIR_DENSITY) / (2 * Math.PI)], out);
  return {
    frequencyHz,
    powerDb: 10 * Math.log10((abs2(felt) * z0) / (2 * Math.PI) / reference ** 2),
    pressureDb: 10 * Math.log10(abs2(axial) / reference ** 2),
    phaseRad: Math.atan2(axial[1], axial[0]),
    excursionPeakM: (Math.sqrt(abs2(speed)) * Math.SQRT2) / w,
    impedanceOhm: volts / Math.sqrt(abs2(current)),
    mouthFlows,
  };
}
