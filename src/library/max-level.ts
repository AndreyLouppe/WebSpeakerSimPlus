// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** The loudest continuous level of a loudspeaker, out of what its owner knows about it. */

import type { SpeakerCategory, SpeakerDataSource } from './speaker-schema.js';

/** Figures of a box on the floor or in a wall are that much above those in free air, low down. */
export const FLOOR_GAIN_DB = 20 * Math.log10(2);

/** The peaks of the noise that drivers are rated with lie twice as high as its mean voltage. */
const PEAK_ABOVE_CONTINUOUS_DB = 20 * Math.log10(2);

/** Voltage at which the makers of drivers, and Hornresp, give their curves. */
const TEST_VOLTS = 2.83;

/**
 * Where a box stood, or what a simulation took for it: on the floor or in a wall, or with air all round.
 * The application adds the floor of the venue by itself.
 */
export type SpeakerPlace = 'floor' | 'free';

/** What the owner knows: a figure of the data sheet, or the power of all drivers together. */
export type MaxLevelFacts =
  | { readonly from: 'datasheet'; readonly db: number; readonly isPeak?: boolean }
  | {
      readonly from: 'power';
      readonly watts: number;
      readonly ohms: number;
      /** Voltage of continuous noise at which the cone reaches its travel, when it was calculated. */
      readonly travelVolts?: number;
    };

/** The loudest level in free air, where it comes from, and what to know about it. */
export interface MaxLevel {
  readonly db: number;
  readonly source: SpeakerDataSource;
  readonly notes: readonly string[];
}

/** Drivers of 400 W at 8 ohm: cautious for what is built today. */
const ESTIMATED_RESERVE_DB = 26;
/**
 * Lower quarter of 40 subwoofers and the middle of 94 tops, both of makers, rounded: a guess that is too
 * low only leaves some reserve.
 */
const ESTIMATED_DB: Readonly<Record<SpeakerCategory, number>> = {
  subwoofer: 126,
  'point-source': 120,
};

const round = (db: number): number => Math.round(db * 10) / 10;

/** Whether the mean level of a curve can be that of a loudspeaker at 2.83 V in 1 m, in decibels of sound. */
export const isSoundLevel = (db: number): boolean => db >= 70 && db <= 118;

/**
 * Loudest continuous level at 1 m in free air. `testLevelDb` is that at 2.83 V, already in free air, null
 * when it is not known.
 */
export function settleMaxLevel(
  facts: MaxLevelFacts | undefined,
  category: SpeakerCategory,
  place: SpeakerPlace,
  testLevelDb: number | null,
): MaxLevel {
  if (facts?.from === 'datasheet') {
    const isOnFloor = category === 'subwoofer' && place === 'floor';
    const db =
      facts.db - (facts.isPeak ? PEAK_ABOVE_CONTINUOUS_DB : 0) - (isOnFloor ? FLOOR_GAIN_DB : 0);
    return {
      db: facts.isPeak ? Math.round(db) : round(db),
      source: facts.isPeak ? 'estimated' : 'datasheet',
      notes: facts.isPeak
        ? [
            'Loudest level: 6 dB under the peak of the data sheet. With its own amplifier, a box can stay lower still.',
          ]
        : [],
    };
  }
  if (facts?.from === 'power' && testLevelDb !== null) {
    const powerVolts = Math.sqrt(facts.watts * facts.ohms);
    const { travelVolts } = facts;
    const volts = Math.min(powerVolts, travelVolts ?? Infinity);
    return {
      db: round(testLevelDb + 20 * Math.log10(volts / TEST_VOLTS)),
      source: 'simulated',
      notes: [
        travelVolts === undefined
          ? 'Loudest level: from the power alone. The travel of the cone can set a lower limit in the bass.'
          : travelVolts < powerVolts
            ? 'Loudest level: set by the travel of the cone, before the driver reaches its power.'
            : 'Loudest level: set by the power of the driver. The cone keeps within its travel.',
      ],
    };
  }
  return {
    // Tenths would claim a precision that no guess has
    db:
      testLevelDb === null
        ? ESTIMATED_DB[category]
        : Math.round(testLevelDb + ESTIMATED_RESERVE_DB),
    source: 'estimated',
    notes:
      facts === undefined
        ? []
        : [
            'Loudest level: the curve does not stand at a level of sound, so the power says nothing.',
          ],
  };
}
