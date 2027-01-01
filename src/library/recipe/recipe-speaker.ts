// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** From a recipe to a loudspeaker that the app can place, with what its reader should know about it. */

import { buildSpeakerFromCurve, inspectCurve } from '../importers/curve-speaker.js';
import type { CurveText } from '../importers/curve-text.js';
import type { SpeakerDefinition } from '../speaker-schema.js';
import { solveBox, type BoxResult } from './box-model.js';
import { MASS_TOO_SMALL, MISSING_DRIVER_FIGURES, isMassTooSmall, settleDriver } from './driver.js';
import {
  BOX_NAMES,
  RecipeError,
  readInnerVolumeL,
  readTapStretch,
  toBoxNetwork,
  type BoxRecipe,
} from './recipe.js';

const TEST_VOLTS = 2.83;
const LOWEST_HZ = 16;
/** Above it a horn is no longer narrow against the wave, and the calculation no longer holds. */
const HIGHEST_HZ = 500;
/** Where a bass box hands over at the latest, unless its owner says otherwise. */
const USUAL_TOP_HZ = 200;
const STEPS_PER_OCTAVE = 24;
/** Up to here folded horns were found to behave as calculated. */
const SURE_HZ = 300;
/** Peaks of the noise that drivers are rated with, against its effective value. */
const CREST = 2;
/** Air faster than that in a port is heard, and the bass gets less than calculated. */
const FAST_AIR = 30;
/** Share of the horn between the two places of the cone: 0.38 to 0.86 in four published tapped horns, 0.14 in a wrong reading. */
const SHORTEST_TAP_STRETCH = 0.3;

/** A calculated box. */
export interface RecipeResult {
  readonly speaker: SpeakerDefinition;
  /** At 2.83 V, with the box on the floor. */
  readonly curve: readonly BoxResult[];
  /** What sets the loudest level; null when power or impedance are not given. */
  readonly limitedBy: 'power' | 'travel' | null;
  /** Power of all drivers together at which the cone reaches its Xmax, null without Xmax. */
  readonly travelPowerW: number | null;
  /** What the calculation took because the recipe does not say it. */
  readonly notes: readonly string[];
  /** What to set in the processor, null when nothing has to be. */
  readonly advice: string | null;
  /** What the reader should check. */
  readonly warnings: readonly string[];
}

const effective = (values: readonly number[]): number =>
  Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / Math.max(1, values.length));

const roundTo = (value: number, digits: number): number => Number(value.toPrecision(digits));

/** Calculates a box. Throws a `RecipeError` fit to be shown when the figures give no result. */
export function calculateRecipe(recipe: BoxRecipe): RecipeResult {
  const { box, sizeCm } = recipe;
  const driver = settleDriver(recipe.driver);
  if (!driver) {
    throw new RecipeError(
      isMassTooSmall(recipe.driver) ? `${MASS_TOO_SMALL}.` : MISSING_DRIVER_FIGURES,
    );
  }
  const network = toBoxNetwork(box, driver.model);
  const count = Math.floor(STEPS_PER_OCTAVE * Math.log2(HIGHEST_HZ / LOWEST_HZ)) + 1;
  const curve = Array.from({ length: count }, (_, i) =>
    solveBox(network, LOWEST_HZ * 2 ** (i / STEPS_PER_OCTAVE), TEST_VOLTS),
  );
  if (!curve.every((r) => Number.isFinite(r.pressureDb) && Number.isFinite(r.excursionPeakM))) {
    throw new RecipeError('These figures give no curve. Check the sizes and the driver.');
  }
  const read: CurveText = {
    curve: {
      frequenciesHz: Float32Array.from(curve, (r) => r.frequencyHz),
      magnitudeDb: Float32Array.from(curve, (r) => r.pressureDb),
      phaseRad: Float32Array.from(curve, (r) => r.phaseRad),
    },
    hasPhase: true,
    isHornresp: false,
  };
  const facts = inspectCurve(read);
  const [lowHz, highHz] = recipe.bandHz ?? [facts.lowHz, Math.min(USUAL_TOP_HZ, facts.highHz)];

  const used = curve.filter((r) => r.frequencyHz >= lowHz * 0.99 && r.frequencyHz <= highHz * 1.01);
  const band = used.length > 0 ? used : curve;
  const { ohm, powerW, xmaxMm, count: drivers = 1 } = recipe.driver;
  // Travel in peaks of a sine at the test voltage, so an effective value √2 lower
  const travelVolts = xmaxMm
    ? (TEST_VOLTS * xmaxMm * 1e-3 * Math.SQRT2) /
      (CREST * effective(band.map((r) => r.excursionPeakM)))
    : null;
  const { powerVolts } = driver;
  const ohms = ohm && (recipe.driver.wiring === 'series' ? ohm * drivers : ohm / drivers);
  const speaker = buildSpeakerFromCurve(read, {
    name: recipe.name,
    manufacturer: recipe.maker ?? 'Own box',
    category: 'subwoofer',
    origin: 'simulated',
    place: 'floor',
    lowHz,
    highHz,
    ...(sizeCm && {
      dimensionsMeters: {
        width: sizeCm.width / 100,
        height: sizeCm.height / 100,
        depth: sizeCm.depth / 100,
      },
    }),
    ...(powerW &&
      ohms && {
        maxLevel: {
          from: 'power',
          watts: powerW * drivers,
          ohms,
          ...(travelVolts !== null && { travelVolts }),
        },
      }),
  });

  const warnings = [...driver.warnings];
  const inner = readInnerVolumeL(box);
  if (sizeCm) {
    const outer = (sizeCm.width * sizeCm.height * sizeCm.depth) / 1000;
    if (outer < inner) {
      warnings.push(
        `The box is ${Math.round(outer)} litres outside, but holds ${Math.round(inner)} litres of air. Check its size, its volume and its areas.`,
      );
    }
  }
  const tap = readTapStretch(box);
  if (tap && tap.betweenCm < SHORTEST_TAP_STRETCH * tap.hornCm) {
    warnings.push(
      `The cone plays into the horn at two places only ${Math.round(tap.betweenCm)} cm apart, and the horn is ${Math.round(tap.hornCm)} cm long. In a tapped horn, most of the horn lies between them. Check where the cone plays: with a wrong place the bass is missing.`,
    );
  }
  const loudVolts = powerVolts === null ? null : Math.min(powerVolts, travelVolts ?? Infinity);
  const port = network.mouths.findIndex(({ at }) => at === 'port');
  if (port >= 0 && loudVolts !== null) {
    const { area } = network.mouths[port];
    const perVolt =
      effective(band.map((r) => Math.hypot(...r.mouthFlows[port]) / area)) / TEST_VOLTS;
    const speed = CREST * perVolt * loudVolts;
    if (speed > FAST_AIR) {
      warnings.push(
        `At full level the air in the port reaches ${Math.round(speed)} m/s. Above about ${FAST_AIR} m/s a port makes noise, and the box plays less bass than calculated.`,
      );
    }
  }
  if (highHz > HIGHEST_HZ) {
    warnings.push(
      `The calculation ends at ${HIGHEST_HZ} Hz. Above that the curve is a guess, and the loudest level counts it. Type the range in which you use the box.`,
    );
  } else if (highHz > SURE_HZ && 'horn' in box) {
    warnings.push(
      `Above ${SURE_HZ} Hz the bends of a folded horn count, and the calculation leaves them out.`,
    );
  }

  const model = recipe.driver.model ?? 'a driver without a name';
  const notes = [
    ...driver.notes,
    ...(speaker.importNotes ?? []),
    ...(recipe.bandHz
      ? []
      : [
          `Range not given: read off the curve, up to ${USUAL_TOP_HZ} Hz at most. Type the one that you use.`,
        ]),
    ...(powerW && ohm ? [] : ['Power or impedance of the driver not given.']),
  ];
  const advice =
    box.type === 'closed'
      ? null
      : `Set a high-pass near ${Math.round(lowHz)} Hz: below its range the cone moves far and is hardly heard.`;
  return {
    speaker: {
      ...speaker,
      id: speaker.id.replace(/^frd-/, 'plan-'),
      origin: 'spec-builder',
      // The calculation is that of the sound at the front, not in the middle of the box
      soundOffsetM: { x: speaker.dimensionsMeters.depth / 2, y: 0, z: 0 },
      description: `Calculated from its plan: ${BOX_NAMES[box.type]} with ${drivers > 1 ? `${drivers} × ` : ''}${model}.`,
      importNotes: [
        ...(recipe.assumed ?? []),
        ...notes,
        ...(advice === null ? [] : [advice]),
        ...warnings,
      ],
      recipe,
    },
    curve,
    limitedBy:
      powerVolts === null
        ? null
        : travelVolts !== null && travelVolts < powerVolts
          ? 'travel'
          : 'power',
    travelPowerW: travelVolts !== null && ohms ? roundTo(travelVolts ** 2 / ohms, 2) : null,
    notes,
    advice,
    warnings,
  };
}
