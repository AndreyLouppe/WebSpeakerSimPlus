// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Checks the box model against closed-form textbook responses of closed and bass-reflex boxes. */

import { describe, expect, it } from 'vitest';
import {
  type BoxNetwork,
  type DriverModel,
  RECIPE_AIR_DENSITY as RHO,
  RECIPE_SOUND_SPEED as C,
  solveBox,
} from './box-model.js';

// A plain 12-inch driver without coil inductance, as in the Thiele and Small formulas
const driver: DriverModel = { sd: 0.053, bl: 14, cms: 2.5e-4, mmd: 0.06, rms: 2, re: 5.5, le: 0 };
const coneRadius = Math.sqrt(driver.sd / Math.PI);
const mms = driver.mmd + (8 / 3) * RHO * coneRadius ** 3;
const volts = 2.83;

/** Level at 1 m of a flow source in a large wall. */
const levelDb = (flow: number, f: number): number => 20 * Math.log10((RHO * f * flow) / 2e-5);

describe('box model against textbook formulas', () => {
  it('gives the second-order response of a closed box', () => {
    const volume = 0.05;
    const network: BoxNetwork = {
      driver,
      coneFront: 'out',
      coneRear: 'box',
      ducts: [],
      volumes: [{ at: 'box', volume }],
      mouths: [{ at: 'out', area: driver.sd }],
    };
    const boxStiffness = (RHO * C ** 2 * driver.sd ** 2) / volume;
    const wc = Math.sqrt((1 / driver.cms + boxStiffness) / mms);
    const q = (wc * mms) / (driver.rms + driver.bl ** 2 / driver.re);
    const accel = (driver.bl * volts) / driver.re / mms;
    for (const f of [20, 30, 40, 60, 80, 100, 150]) {
      const s = (2 * Math.PI * f) / wc;
      const shape = s ** 2 / Math.hypot(1 - s ** 2, s / q);
      const flow = (accel * shape * driver.sd) / (2 * Math.PI * f);
      expect(Math.abs(solveBox(network, f, volts).pressureDb - levelDb(flow, f))).toBeLessThan(0.2);
    }
  });

  it('gives the fourth-order response of a bass-reflex box', () => {
    const volume = 0.08;
    const portArea = 0.02;
    const portLength = 0.12;
    const network: BoxNetwork = {
      driver,
      coneFront: 'out',
      coneRear: 'box',
      ducts: [
        {
          from: 'box',
          to: 'port',
          areaFrom: portArea,
          areaTo: portArea,
          length: portLength,
          shape: 'parabolic',
        },
      ],
      volumes: [{ at: 'box', volume }],
      mouths: [
        { at: 'out', area: driver.sd },
        { at: 'port', area: portArea },
      ],
    };
    const portRadius = Math.sqrt(portArea / Math.PI);
    // Two masses, cone and port air, on the spring of the box air. The usual lossless formula leaves
    // out half of the air in the port and the sound given off at both openings: up to 0.5 dB here
    const portMass = (RHO * (portLength + (8 / (3 * Math.PI)) * portRadius)) / portArea;
    const spring = (volume + (portArea * portLength) / 2) / (RHO * C ** 2);
    for (const f of [20, 30, 40, 50, 60, 80, 100]) {
      const w = 2 * Math.PI * f;
      const loss = (RHO * w ** 2) / (2 * Math.PI * C);
      const port2 = loss ** 2 + (w * portMass) ** 2;
      const g = loss / port2;
      const b = w * spring - (w * portMass) / port2;
      const box2 = g ** 2 + b ** 2;
      const real = driver.rms + driver.bl ** 2 / driver.re + driver.sd ** 2 * (loss + g / box2);
      const imag = w * mms - 1 / (w * driver.cms) - (driver.sd ** 2 * b) / box2;
      const cone = (driver.bl * volts) / driver.re / Math.hypot(real, imag);
      const flow = (cone * driver.sd * w * spring) / Math.sqrt(box2);
      expect(Math.abs(solveBox(network, f, volts).pressureDb - levelDb(flow, f))).toBeLessThan(0.2);
    }
  });
});
