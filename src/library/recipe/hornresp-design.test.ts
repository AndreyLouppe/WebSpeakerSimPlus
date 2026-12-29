// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Designs of Hornresp against the results that Hornresp itself exported for them. */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { solveBox } from './box-model.js';
import { settleDriver } from './driver.js';
import { readHornrespDesign } from './hornresp-design.js';
import { RecipeError, toBoxNetwork } from './recipe.js';

interface Results {
  readonly boxes: Readonly<Record<string, readonly (readonly [number, number, number, number])[]>>;
}
const { boxes } = JSON.parse(
  readFileSync(
    new URL('../../../tests/fixtures/hornresp/box-results.json', import.meta.url),
    'utf8',
  ),
) as Results;

const SMALL = 'Bl = 10.65|Cms = 5.91E-04|Rms = 4.11|Mmd = 31.43|Le = 1.00|Re = 5.90';
const LARGE =
  'Sd = 1680.00|Bl = 32.50|Cms = 5.38E-05|Rms = 13.21|Mmd = 380.60|Le = 1.50|Re = 3.30|Nd = 1';
const small = (kind = 'Nd = 1'): string => `Sd = 211.20|${SMALL}|${kind}`;

type Section = readonly [from: number, to: number, shape: string, length: number];

/** Text of a design record as Hornresp writes it, with its zeros and repeated names. */
function record(horn: readonly Section[], driver: string, chambers: string): string {
  const pieces = [0, 1, 2, 3].map((i) => {
    const names = [`S${i + 1}`, `S${i + 2}`, `L${i + 1}${i + 2}`, `F${i + 1}${i + 2}`];
    const [from, to, shape, length] = horn[i] ?? [0, 0, names[2], 0];
    return `${names[0]} = ${from.toFixed(2)}\n${names[1]} = ${to.toFixed(2)}\n${shape} = ${length.toFixed(2)}\n${names[3]} = 0.00\n`;
  });
  return `ID = 55.30

Comment = A box

|RADIATION, SOURCE AND MOUTH PARAMETER VALUES:

Ang = 2.0 x Pi
Eg = 2.83
Rg = 0.00
Cir = 0.00

|HORN PARAMETER VALUES:

${pieces.join('')}
|TRADITIONAL DRIVER PARAMETER VALUES:

${driver.replaceAll('|', '\n')}

|ADVANCED DRIVER PARAMETER VALUES FOR SEMI-INDUCTANCE MODEL:

Re' = 0.00
Le = 0.00

|ADVANCED DRIVER PARAMETER VALUES FOR FREQUENCY-DEPENDENT DAMPING MODEL:

Rms = 0.00

|CHAMBER PARAMETER VALUES:

${chambers.replaceAll('|', '\n')}

|MAXIMUM SPL PARAMETER VALUES:

Pmax = 100
Xmax = 5.0
`.replaceAll('\n', '\r\n');
}

const open = (sd: number): Section[] => [[sd, sd, 'Con', 0.01]];
const DESIGNS: Readonly<Record<string, string>> = {
  sealed2pi: record(open(211.2), small(), 'Vrc = 10.40|Lrc = 21.83|Vtc = 0.00|Atc = 0.00'),
  vent2p: record(open(422.4), small('Nd = 2P'), 'Vrc = 30.00|Lrc = 31.07|Ap = 38.48|Lpt = 15.00'),
  vent2s: record(open(422.4), small('Nd = 2S'), 'Vrc = 30.00|Lrc = 31.07|Ap = 38.48|Lpt = 15.00'),
  hornpar: record(
    [[800, 5000, 'Par', 180]],
    LARGE,
    'Vrc = 150.00|Lrc = 40.00|Fr = 0.00|Vtc = 0.00',
  ),
  horncon: record(
    [
      [600, 1500, 'Con', 60],
      [1500, 6000, 'Con', 150],
    ],
    LARGE,
    'Vrc = 150.00|Lrc = 40.00|Fr = 0.00|Vtc = 0.00',
  ),
  hornexp: record(
    [[600, 6000, 'Exp', 200]],
    LARGE,
    'Vrc = 150.00|Lrc = 40.00|Vtc = 3000.00|Atc = 1680.00',
  ),
  tapped: record(
    [
      [200, 259.09, 'Par', 20],
      [259.09, 554.55, 'Par', 100],
      [554.55, 850, 'Par', 100],
    ],
    small('TH = 1'),
    'Vrc = 0.00|Lrc = 0.00|Vtc = 0.00',
  ),
  tloffset: record(
    [
      [200, 200, 'Par', 70],
      [200, 200, 'Par', 140],
    ],
    small('OD = 1'),
    'Vrc = 0.00|Lrc = 0.00|Vtc = 0.00',
  ),
};

describe('designs of Hornresp', () => {
  it.each(Object.keys(DESIGNS))('gives what Hornresp exported: %s', (name) => {
    const recipe = readHornrespDesign(DESIGNS[name]);
    const driver = settleDriver(recipe.driver);
    if (!driver) throw new Error('no driver');
    const network = toBoxNetwork(recipe.box, driver.model);
    const off = boxes[name].flatMap(([hz, splDb, ohm, travelMm]) => {
      const r = solveBox(network, hz, 2.83);
      const travel = r.excursionPeakM * 1000;
      return [
        Math.abs(r.powerDb - splDb) / 0.1,
        Math.abs(r.impedanceOhm / ohm - 1) / 0.01,
        // At the tuning of a port the cone nearly stands still: 0.01 mm there is no error
        Math.min(Math.abs(travel / travelMm - 1) / 0.01, Math.abs(travel - travelMm) / 0.01),
      ];
    });
    expect(boxes[name]).toHaveLength(11);
    expect(Math.max(...off)).toBeLessThan(1);
  });

  it('leaves out power and travel that nobody typed', () => {
    const { driver, assumed } = readHornrespDesign(DESIGNS.sealed2pi);
    expect(driver.powerW).toBeUndefined();
    expect(driver.xmaxMm).toBeUndefined();
    expect(assumed?.join()).toContain('Power and Xmax');
    const typed = readHornrespDesign(DESIGNS.sealed2pi.replace('Xmax = 5.0', 'Xmax = 9.5'));
    expect(typed.driver).toMatchObject({ powerW: 100, xmaxMm: 9.5 });
  });

  it.each([
    ['band-pass', DESIGNS.hornpar.replace('S1 =', 'Vc1 ='), 'band-pass'],
    ['Paraflex', DESIGNS.hornpar.replace('Nd =', 'PH1 ='), 'Paraflex horn'],
    ['hyperbolic horn', DESIGNS.hornexp.replace('Exp =', 'Hyp ='), 'Hyp'],
    ['throat port', DESIGNS.hornpar.replace('Fr = 0.00', 'Ap1 = 90.00'), 'Ap1'],
    ['four drivers', DESIGNS.vent2p.replace('2P', '4SP'), 'series'],
    ['no box', DESIGNS.sealed2pi.replace('Vrc = 10.40', 'Vrc = 0.00'), 'no box'],
    ['no driver', DESIGNS.sealed2pi.replace('Sd = 211.20', 'Sd = 0.00'), 'sdCm2'],
  ])('refuses what it cannot calculate: %s', (_, text, word) => {
    expect(() => readHornrespDesign(text)).toThrow(RecipeError);
    expect(() => readHornrespDesign(text)).toThrow(word);
  });
});
