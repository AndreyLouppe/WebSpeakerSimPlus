// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Levels of one line array alone at places in its own vertical plane, for thousands of settings of its
 * angles. The same formula as the maps, with everything that no angle changes in tables; the tones lie in
 * octaves, so the phasor of each is the square of the one an octave below. No DOM.
 */

import { computeAirAbsorptionTable, computeSpeedOfSoundMpS } from 'stagebus/acoustics';
import { evaluateCompiledDspAtFrequency } from 'stagebus/dsp';
import type { SpeakerDefinition, SpeakerElementPlace } from '../library/speaker-schema.js';
import { compileGroupChain } from '../model/filter-chain.js';
import type { LineArrayInstance, ProjectScene } from '../model/project-types.js';
import { worldToSection } from '../model/section-plane.js';
import { sampleDirectivityBalloon } from './directivity-balloon.js';
import { findSoundFromFront, placeLineArrayBoxes } from './line-array.js';
import { DEG_TO_RAD, MIN_PROPAGATION_DISTANCE_M, RAD_TO_DEG, type Vec3 } from './transform3d.js';
import { resolveWaveguideHeightM } from './waveguide.js';

/** A place of the audience on the axis of an array, at ear height. */
export interface SplayPlace {
  /** Along the axis, from the reference point of the array. */
  readonly distanceM: number;
  readonly point: Vec3;
}

/** Levels of one third octave over all places. */
export interface SplayBand {
  readonly centerHz: number;
  readonly meanDb: number;
  /** Standard deviation over the places. */
  readonly spreadDb: number;
  readonly weakest: { readonly db: number; readonly distanceM: number };
}

/** How even and how loud a setting is; the lower the cost, the better. */
export interface SplayFigures {
  readonly cost: number;
  readonly bands: readonly SplayBand[];
}

const CENTERS_HZ = [1000, 2000, 4000, 8000] as const;
const BANDS = CENTERS_HZ.length;
const TONES_PER_BAND = 5;
const TONES = BANDS * TONES_PER_BAND;
/** Tones of the lowest band: at −2 to +2 fifths of its width. Those of the others are octaves above. */
const LOWEST_TONES_HZ = [-2, -1, 0, 1, 2].map((i) => CENTERS_HZ[0] * 2 ** (i / 15));
/** Every tone, each of the lowest band followed by its octaves. */
const TONES_HZ = LOWEST_TONES_HZ.flatMap((hz) => CENTERS_HZ.map((_, band) => hz * 2 ** band));

/** A hole counts from this depth under the mean of its band. */
export const HOLE_DEPTH_DB = 6;
const HOLE_WEIGHT = 0.25;
const LEVEL_WEIGHT = 0.5;
/** Nothing is heard below this, as in the maps. */
const SILENCE_ENERGY = 1e-12;

/** Phasors of a turn, close enough for the rest to be a series of second order: right to 4e-8. */
const TURN_STEPS = 512;
const TURN_COS = Float64Array.from({ length: TURN_STEPS }, (_, i) =>
  Math.cos((2 * Math.PI * i) / TURN_STEPS),
);
const TURN_SIN = Float64Array.from({ length: TURN_STEPS }, (_, i) =>
  Math.sin((2 * Math.PI * i) / TURN_STEPS),
);
const RAD_PER_STEP = (2 * Math.PI) / TURN_STEPS;

/** The air loss bends so little that a straight line over this distance is right to 1e-4 dB. */
const AIR_STEP_M = 0.5;
const STEPS_PER_DEG = 2;
const POLAR_STEPS = 180 * STEPS_PER_DEG;
/** Smallest argument of sin(u)/u, so that the axis needs no branch. */
const LEAST_REACH_M = 1e-9;
/** A box that moved or turned less than this has stayed: a stack is laid out from its top. */
const SAME_PLACE = 1e-9;

/** Pressure of a loudspeaker at 1 m for each vertical angle: above the axis, then below; then per tone. */
interface DriveTable {
  readonly re: Float64Array;
  readonly im: Float64Array;
  /** Half its waveguide height, times the wavenumber the argument of sin(u)/u. */
  readonly halfHeightM: number;
  /** Its sources, from the middle of the front of the box: one, unless the loudspeaker has `elements`. */
  readonly places: readonly SpeakerElementPlace[];
}

const IN_THE_MIDDLE: readonly SpeakerElementPlace[] = [{ forwardM: 0, upM: 0, tiltDeg: 0 }];

/** A box in the vertical plane of the array. */
interface PlacedFront {
  readonly d: number;
  readonly z: number;
  readonly tiltDeg: number;
}

/**
 * Prepares `array` in `scene` for many settings of its tilt and its splay angles: number, loudspeakers and
 * gains of the boxes stay. Muted or not, without its twin, the ground and the other sources.
 */
export class SplaySolver {
  private readonly tables: readonly (DriveTable | null)[];
  private readonly amplitudes: readonly number[];
  private readonly airGain: Float64Array;
  private readonly turnsPerM: Float64Array;
  private readonly placeD: Float64Array;
  private readonly placeZ: Float64Array;
  /** Boxes in the order in which they are added: from the end that hangs or stands. */
  private readonly order: readonly number[];
  /** Pressure of the first boxes of the setting kept by `keep`: `[boxes · places · tones · 2]`. */
  private readonly sums: Float64Array[];
  private kept: readonly PlacedFront[] = [];
  private readonly scratch: Float64Array;
  /** The levels being measured, band by band. */
  private readonly levels: Float64Array;

  constructor(
    scene: ProjectScene,
    private readonly array: LineArrayInstance,
    private readonly speakers: ReadonlyMap<string, SpeakerDefinition>,
    private readonly places: readonly SplayPlace[],
  ) {
    const speedMps = computeSpeedOfSoundMpS(scene.atmosphere);
    const { boxes } = array;
    const tableOf = new Map(
      [...new Set(boxes.map(({ speakerId }) => speakerId))].map((id) => {
        const speaker = speakers.get(id);
        return [id, speaker ? tabulateDrive(scene, array, speaker) : null];
      }),
    );
    this.tables = boxes.map(({ speakerId }) => tableOf.get(speakerId) ?? null);
    this.amplitudes = boxes.map(({ gainDb }) => 10 ** ((gainDb ?? 0) / 20));
    this.order = boxes.map((_, i) => (array.setup === 'stacked' ? boxes.length - 1 - i : i));
    this.turnsPerM = Float64Array.from(LOWEST_TONES_HZ, (hz) => hz / speedMps);
    const inPlane = places.map(({ point }) => this.toPlane(point));
    this.placeD = Float64Array.from(inPlane, ({ d }) => d);
    this.placeZ = Float64Array.from(inPlane, ({ z }) => z);
    const lengthM = placeLineArrayBoxes(array, speakers).reduce((sum, b) => sum + b.heightM, 0);
    const reference = this.toPlane(array.position);
    const farthestM = Math.max(
      ...inPlane.map(({ d, z }) => Math.hypot(d - reference.d, z - reference.z)),
    );
    this.airGain = tabulateAir(scene, farthestM + lengthM);
    this.sums = Array.from(
      { length: boxes.length },
      () => new Float64Array(places.length * TONES * 2),
    );
    this.scratch = new Float64Array(places.length * TONES * 2);
    this.levels = new Float64Array(places.length * BANDS);
  }

  /** The figures of another setting. Boxes that stand as in the kept one are not computed again. */
  public evaluate(tiltDeg: number, gapsDeg: readonly number[]): SplayFigures {
    const fronts = this.placeFronts(tiltDeg, gapsDeg);
    const same = this.countSame(fronts);
    const sums = this.scratch;
    if (same > 0) sums.set(this.sums[same - 1]);
    else sums.fill(0);
    for (let n = same; n < this.order.length; n++) this.addBox(sums, this.order[n], fronts);
    return this.measure(sums);
  }

  /** Makes a setting the one that the next ones are compared with. */
  public keep(tiltDeg: number, gapsDeg: readonly number[]): void {
    const fronts = this.placeFronts(tiltDeg, gapsDeg);
    for (let n = this.countSame(fronts); n < this.order.length; n++) {
      if (n > 0) this.sums[n].set(this.sums[n - 1]);
      else this.sums[n].fill(0);
      this.addBox(this.sums[n], this.order[n], fronts);
    }
    this.kept = fronts;
  }

  private toPlane(point: Vec3): { readonly d: number; readonly z: number } {
    const { x: xM, y: yM } = this.array.position;
    return worldToSection({ xM, yM, angleDeg: this.array.azimuthDeg }, point);
  }

  private placeFronts(tiltDeg: number, gapsDeg: readonly number[]): PlacedFront[] {
    const setting = withSetting(this.array, tiltDeg, gapsDeg);
    return placeLineArrayBoxes(setting, this.speakers).map((box) => ({
      ...this.toPlane(box.position),
      tiltDeg: box.tiltDeg,
    }));
  }

  /** How many boxes, in their order, stand as in the kept setting. */
  private countSame(fronts: readonly PlacedFront[]): number {
    const { kept } = this;
    if (kept.length === 0) return 0;
    const moved = this.order.findIndex(
      (i) =>
        Math.abs(fronts[i].tiltDeg - kept[i].tiltDeg) > SAME_PLACE ||
        Math.abs(fronts[i].d - kept[i].d) > SAME_PLACE ||
        Math.abs(fronts[i].z - kept[i].z) > SAME_PLACE,
    );
    return moved < 0 ? fronts.length : moved;
  }

  /** Adds the pressure of one box at every place and tone. */
  private addBox(sums: Float64Array, index: number, fronts: readonly PlacedFront[]): void {
    const table = this.tables[index];
    if (!table) return;
    const { d, z, tiltDeg } = fronts[index];
    const cos = Math.cos(tiltDeg * DEG_TO_RAD);
    const sin = Math.sin(tiltDeg * DEG_TO_RAD);
    for (const { forwardM, upM, tiltDeg: ownDeg } of table.places) {
      const place = {
        d: d + forwardM * cos - upM * sin,
        z: z + forwardM * sin + upM * cos,
        tiltDeg: tiltDeg + ownDeg,
      };
      this.addSource(sums, table, this.amplitudes[index], place);
    }
  }

  /** The inner loop of the search. */
  private addSource(
    sums: Float64Array,
    table: DriveTable,
    amplitude: number,
    { d, z, tiltDeg }: PlacedFront,
  ): void {
    const { re: driveRe, im: driveIm, halfHeightM } = table;
    const { airGain, turnsPerM, placeD, placeZ } = this;
    const cos = Math.cos(tiltDeg * DEG_TO_RAD);
    const sin = Math.sin(tiltDeg * DEG_TO_RAD);
    let at = 0;

    for (let p = 0; p < placeD.length; p++) {
      const dd = placeD[p] - d;
      const dz = placeZ[p] - z;
      const trueM = Math.sqrt(dd * dd + dz * dz);
      const distanceM = Math.max(MIN_PROPAGATION_DISTANCE_M, trueM);
      const ahead = dd * cos + dz * sin;
      const above = dz * cos - dd * sin;

      const polar = Math.abs(Math.atan2(above, ahead)) * RAD_TO_DEG * STEPS_PER_DEG;
      const polarStep = Math.min(POLAR_STEPS - 1, Math.floor(polar));
      const polarShare = polar - polarStep;
      let drive = ((above > 0 ? 0 : POLAR_STEPS + 1) + polarStep) * TONES;

      const airAt = distanceM / AIR_STEP_M;
      const airStep = Math.floor(airAt);
      const airShare = airAt - airStep;
      let air = airStep * TONES;

      const scale = amplitude / distanceM;
      const reach = (halfHeightM * above) / Math.max(trueM, LEAST_REACH_M);
      // In the argument of sin(u)/u, `reach` takes the place of the distance
      const reachM = Math.abs(reach) < LEAST_REACH_M ? LEAST_REACH_M : reach;

      for (let i = 0; i < TONES_PER_BAND; i++) {
        const steps = turnsPerM[i] * TURN_STEPS;
        const phase = steps * distanceM;
        const phaseStep = Math.floor(phase + 0.5);
        const a = (phase - phaseStep) * RAD_PER_STEP;
        const c0 = TURN_COS[phaseStep & (TURN_STEPS - 1)];
        const s0 = TURN_SIN[phaseStep & (TURN_STEPS - 1)];
        const bend = 1 - 0.5 * a * a;
        let c = c0 * bend - s0 * a;
        let s = s0 * bend + c0 * a;

        const line = steps * reachM;
        const lineStep = Math.floor(line + 0.5);
        const b = (line - lineStep) * RAD_PER_STEP;
        const lc0 = TURN_COS[lineStep & (TURN_STEPS - 1)];
        const ls0 = TURN_SIN[lineStep & (TURN_STEPS - 1)];
        const lineBend = 1 - 0.5 * b * b;
        let lc = lc0 * lineBend - ls0 * b;
        let ls = ls0 * lineBend + lc0 * b;
        let factorScale = scale / (line * RAD_PER_STEP);

        for (let band = 0; band < BANDS; band++) {
          const gain =
            factorScale * ls * (airGain[air] + airShare * (airGain[air + TONES] - airGain[air]));
          const dRe = driveRe[drive] + polarShare * (driveRe[drive + TONES] - driveRe[drive]);
          const dIm = driveIm[drive] + polarShare * (driveIm[drive + TONES] - driveIm[drive]);
          sums[at] += gain * (dRe * c + dIm * s);
          sums[at + 1] += gain * (dIm * c - dRe * s);
          at += 2;
          air++;
          drive++;
          // An octave up: every phasor squared
          const s2 = 2 * s * c;
          c = 2 * c * c - 1;
          s = s2;
          ls = 2 * ls * lc;
          lc = 2 * lc * lc - 1;
          factorScale *= 0.5;
        }
      }
    }
  }

  private measure(sums: Float64Array): SplayFigures {
    const { places, levels } = this;
    const count = places.length;
    for (let p = 0; p < count; p++) {
      const start = p * TONES * 2;
      for (let band = 0; band < BANDS; band++) {
        let energy = 0;
        for (let i = 0; i < TONES_PER_BAND; i++) {
          const at = start + (i * BANDS + band) * 2;
          energy += sums[at] * sums[at] + sums[at + 1] * sums[at + 1];
        }
        levels[band * count + p] =
          10 * Math.log10(Math.max(SILENCE_ENERGY, energy / TONES_PER_BAND));
      }
    }
    let spread = 0;
    let level = 0;
    let deepest = 0;
    const bands = CENTERS_HZ.map((centerHz, band): SplayBand => {
      const start = band * count;
      let sum = 0;
      let weakest = start;
      for (let at = start; at < start + count; at++) {
        sum += levels[at];
        if (levels[at] < levels[weakest]) weakest = at;
      }
      const meanDb = sum / count;
      let squares = 0;
      for (let at = start; at < start + count; at++) squares += (levels[at] - meanDb) ** 2;
      const spreadDb = Math.sqrt(squares / count);
      spread += spreadDb / BANDS;
      level += meanDb / BANDS;
      deepest = Math.max(deepest, meanDb - levels[weakest]);
      return {
        centerHz,
        meanDb,
        spreadDb,
        weakest: { db: levels[weakest], distanceM: places[weakest - start].distanceM },
      };
    });
    const hole = HOLE_WEIGHT * Math.max(0, deepest - HOLE_DEPTH_DB);
    return { cost: spread + hole - LEVEL_WEIGHT * level, bands };
  }
}

/** The array with another tilt and other angles between its boxes. */
export function withSetting(
  array: LineArrayInstance,
  tiltDeg: number,
  gapsDeg: readonly number[],
): LineArrayInstance {
  return {
    ...array,
    tiltDeg,
    boxes: array.boxes.map((box, i) => (i === 0 ? box : { ...box, splayDeg: gapsDeg[i - 1] })),
  };
}

function tabulateDrive(
  scene: ProjectScene,
  array: LineArrayInstance,
  speaker: SpeakerDefinition,
): DriveTable {
  const { balloon, levelDb, places } = speaker.elements ?? {
    balloon: speaker.balloon,
    levelDb: 0,
    places: IN_THE_MIDDLE,
  };
  const group = scene.dspGroups.find(({ id }) => id === array.dspGroupId);
  const chain = compileGroupChain(scene, group, {
    gainDb: array.trimGainDb + speaker.maxContinuousSpl1mDb + scene.driveOffsetDb + levelDb,
    delayMs: array.trimDelayMs + (speaker.ownDelayMs ?? 0),
    invertPolarity: array.invertPolarity,
  });
  const responses = TONES_HZ.map((hz) =>
    evaluateCompiledDspAtFrequency({ ...chain, muted: false }, hz),
  );
  // The maps go straight from one angle of the balloon to the next, in pressure; with a phase for each
  // direction they do not, and the balloon is asked at every step
  const nodesDeg = balloon.offAxisPhaseRad
    ? Array.from({ length: POLAR_STEPS + 1 }, (_, i) => i / STEPS_PER_DEG)
    : Array.from(balloon.polarAnglesDeg);
  const size = 2 * (POLAR_STEPS + 1) * TONES;
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  [90, 270].forEach((meridianDeg, side) => {
    TONES_HZ.forEach((hz, tone) => {
      const h = responses[tone];
      const samples = nodesDeg.map((polarDeg) => {
        const { linearComplex } = sampleDirectivityBalloon(balloon, polarDeg, meridianDeg, hz);
        return {
          re: h.re * linearComplex.re - h.im * linearComplex.im,
          im: h.re * linearComplex.im + h.im * linearComplex.re,
        };
      });
      let node = 0;
      for (let step = 0; step <= POLAR_STEPS; step++) {
        const polarDeg = step / STEPS_PER_DEG;
        while (node < nodesDeg.length - 1 && nodesDeg[node + 1] <= polarDeg) node++;
        const next = Math.min(nodesDeg.length - 1, node + 1);
        const span = nodesDeg[next] - nodesDeg[node];
        const share = span > 0 ? Math.max(0, (polarDeg - nodesDeg[node]) / span) : 0;
        const at = (side * (POLAR_STEPS + 1) + step) * TONES + tone;
        re[at] = samples[node].re + share * (samples[next].re - samples[node].re);
        im[at] = samples[node].im + share * (samples[next].im - samples[node].im);
      }
    });
  });
  const sound = findSoundFromFront(speaker);
  return {
    re,
    im,
    halfHeightM: resolveWaveguideHeightM(speaker) / 2,
    places: places.map((place) => ({
      ...place,
      forwardM: place.forwardM + sound.x,
      upM: place.upM + sound.z,
    })),
  };
}

/** Loss in air for each step of the distance, then for each tone, as a factor of the pressure. */
function tabulateAir(scene: ProjectScene, farthestM: number): Float64Array {
  const dbPerM = computeAirAbsorptionTable(TONES_HZ, scene.atmosphere);
  // Two more: the end of the last step, and the shortest distance that counts
  const steps = Math.ceil(farthestM / AIR_STEP_M) + 2;
  return Float64Array.from(
    { length: steps * TONES },
    (_, i) => 10 ** ((-dbPerM[i % TONES] * Math.floor(i / TONES) * AIR_STEP_M) / 20),
  );
}
