// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Arguments that several tools share. */

import * as z from 'zod/v4';
import { meters } from '../lib/objects.js';

/** Path of a project file. */
export const projectPath = z
  .string()
  .min(1)
  .describe('Path of the .wss-project.json file (the extension may be left out)');

/** Changes tried in a calculation, never written. */
export const trialSet = z
  .record(z.string(), z.unknown())
  .optional()
  .describe(
    'Values to try without writing them: {"tops.position.z": 3.5, "subs.delayMs": 2}. To try an ' +
      'extra object, write a variant with edit_project and "saveAs"',
  );

/** Bands to compute. */
export const bandList = z
  .array(z.union([z.string(), z.number()]))
  .min(1)
  .max(40)
  .optional()
  .describe(
    '63, "1.25k"; a range is one band: "2000-8000"; "octaves" and "thirds" are lists of bands. ' +
      '"A", "C", "Z": pink noise from 31.5 Hz to 16 kHz; "music-A", "music-C": more bass and less ' +
      'treble; "sub": 31.5 to 100 Hz in dBC. When absent: "A" and the octaves from 63 Hz to 8 kHz',
  );

/** Width of the bands around single frequencies. */
export const bandwidth = z
  .enum(['tone', 'third', 'octave', 'three'])
  .default('third')
  .describe('Width around a single frequency; "tone" shows interference nobody hears');

/** Zones to judge. */
export const zoneList = z
  .array(z.string())
  .min(1)
  .optional()
  .describe('IDs of zones; when absent, all audience zones');

/** Coordinates in meters. */
export const point = z.strictObject({
  x: meters,
  y: meters,
  z: meters.optional(),
  name: z.string().max(80).optional(),
});

/** A microphone, or coordinates. */
export const place = z.union([z.string(), point]);

/** Way to align groups. */
export const alignmentMethod = z
  .enum(['phase', 'arrival'])
  .optional()
  .describe(
    'phase (when absent): highest sum around the crossover; arrival: first sounds together',
  );

/** Bands computed when none are named. */
export const DEFAULT_BANDS = ['A', 63, 125, 250, 500, 1000, 2000, 4000, 8000] as const;
