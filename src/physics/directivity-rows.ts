// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Balloon tables of the broadband maps: one row per direction with the frequencies side by side, the
 * way the inner loop reads them. A row is computed when a map first needs it, and the tables stay from
 * one map to the next.
 */

import type { DirectivityBalloon } from './directivity-balloon.js';

const LN10_OVER_20 = Math.LN10 / 20;

/** Limit for all tables of a worker together. Above it, rows in use replace older ones. */
export const MAX_DIRECTIVITY_ROWS_BYTES = 32 * 1024 * 1024;

/** A direction lies between 4 rows; twice that keeps the rows of a point and its floor reflection. */
const MIN_ROWS = 8;

/** Computes the row of direction `node`, `[meridian * polars + polar]`, into `rows` from `start` on. */
type FillRow = (rows: Float32Array, start: number, node: number) => void;

/** Rows of one balloon, and those around the direction asked last. */
export class DirectivityRows {
  readonly values: Float32Array;
  readonly rowLength: number;
  /** Where the 4 rows around the direction start in `values`. */
  readonly starts = new Int32Array(4);
  /** Shares of these rows, 1 in total; the last two are 0 on a meridian. */
  readonly shares = new Float64Array(4);

  private readonly balloon: DirectivityBalloon;
  private readonly fillRow: FillRow;
  private readonly rowCount: number;
  /** Row of each direction, or -1; and the direction in each row. */
  private readonly rowOfNode: Int32Array;
  private readonly nodeOfRow: Int32Array;
  private nextRow = 0;

  constructor(balloon: DirectivityBalloon, rowLength: number, maxBytes: number, fillRow: FillRow) {
    const nodeCount = balloon.meridianAnglesDeg.length * balloon.polarAnglesDeg.length;
    const affordable = Math.floor(maxBytes / (rowLength * Float32Array.BYTES_PER_ELEMENT));
    this.balloon = balloon;
    this.fillRow = fillRow;
    this.rowLength = rowLength;
    this.rowCount = Math.min(nodeCount, Math.max(MIN_ROWS, affordable));
    // The system hands out the memory page by page, when a row is written
    this.values = new Float32Array(this.rowCount * rowLength);
    this.rowOfNode = new Int32Array(nodeCount).fill(-1);
    this.nodeOfRow = new Int32Array(this.rowCount).fill(-1);
  }

  /** Finds the rows around a direction, linear between them, and computes those that are missing. */
  public aim(polarDeg: number, meridianDeg: number): void {
    const { polarAnglesDeg: polars, meridianAnglesDeg: meridians, symmetry } = this.balloon;
    const { shares } = this;
    const polar = findNodeBelow(polars, polarDeg);
    const nextPolar = Math.min(polars.length - 1, polar + 1);
    const tp = shareAbove(polars[polar], polars[nextPolar], polarDeg);

    let meridian = 0;
    let nextMeridian = 0;
    let tm = 0;
    const last = meridians.length - 1;
    if (last > 0) {
      let folded = meridianDeg;
      if (symmetry === 'axial') folded = 0;
      else if (symmetry === 'quadrant') {
        if (folded > 270) folded = 360 - folded;
        else if (folded > 180) folded -= 180;
        else if (folded > 90) folded = 180 - folded;
      }
      if (symmetry === 'none' && folded > meridians[last]) {
        meridian = last;
        tm = shareAbove(meridians[last], 360 + meridians[0], folded);
      } else {
        meridian = findNodeBelow(meridians, folded);
        nextMeridian = Math.min(last, meridian + 1);
        tm = shareAbove(meridians[meridian], meridians[nextMeridian], folded);
      }
    }

    const near = meridian * polars.length;
    const far = (tm > 0 ? nextMeridian : meridian) * polars.length;
    this.load(0, near + polar);
    this.load(1, near + nextPolar);
    this.load(2, far + polar);
    this.load(3, far + nextPolar);
    shares[0] = (1 - tm) * (1 - tp);
    shares[1] = (1 - tm) * tp;
    shares[2] = tm * (1 - tp);
    shares[3] = tm * tp;
  }

  private load(corner: number, node: number): void {
    let row = this.rowOfNode[node];
    if (row < 0) row = this.replaceOldest(corner, node);
    this.starts[corner] = row * this.rowLength;
  }

  private replaceOldest(corner: number, node: number): number {
    const { starts, rowLength } = this;
    let row = this.nextRow;
    // Not one of those that this direction has just asked for
    for (let c = 0; c < corner; c++) {
      if (starts[c] === row * rowLength) {
        row = (row + 1) % this.rowCount;
        c = -1;
      }
    }
    this.nextRow = (row + 1) % this.rowCount;
    const replaced = this.nodeOfRow[row];
    if (replaced >= 0) this.rowOfNode[replaced] = -1;
    this.nodeOfRow[row] = node;
    this.rowOfNode[node] = row;
    this.fillRow(this.values, row * rowLength, node);
    return row;
  }
}

/** Index of the last angle at or below `value`; the first one for a value below all. */
function findNodeBelow(angles: Float32Array, value: number): number {
  const last = angles.length - 1;
  if (last <= 0 || !(value > angles[0])) return 0;
  if (value >= angles[last]) return last;
  // Right at once in an even table
  let low = Math.floor(((value - angles[0]) * last) / (angles[last] - angles[0]));
  if (angles[low] <= value && value < angles[low + 1]) return low;
  low = 0;
  let high = last;
  while (high - low > 1) {
    const middle = (low + high) >>> 1;
    if (angles[middle] <= value) low = middle;
    else high = middle;
  }
  return low;
}

function shareAbove(low: number, high: number, value: number): number {
  const span = high - low;
  return span > 1e-9 && value > low ? (value - low) / span : 0;
}

/** Between which two frequencies of a balloon each tone lies, and where, over the logarithm. */
export interface ToneNodes {
  readonly below: Int32Array;
  readonly above: Int32Array;
  readonly share: Float64Array;
}

/** Places `frequenciesHz` among the frequencies of a balloon; outside, the nearest one counts. */
export function placeTones(balloonHz: Float32Array, frequenciesHz: Float64Array): ToneNodes {
  const count = frequenciesHz.length;
  const nodes = {
    below: new Int32Array(count),
    above: new Int32Array(count),
    share: new Float64Array(count),
  };
  const last = balloonHz.length - 1;
  frequenciesHz.forEach((hz, k) => {
    const below = findNodeBelow(balloonHz, hz);
    const above = hz > balloonHz[0] ? Math.min(last, below + 1) : below;
    const span = Math.log(balloonHz[above] / balloonHz[below]);
    nodes.below[k] = below;
    nodes.above[k] = above;
    nodes.share[k] = span > 1e-9 ? Math.log(hz / balloonHz[below]) / span : 0;
  });
  return nodes;
}

/** Rows of the amplitude against the axis at each tone. */
export function createGainRows(
  balloon: DirectivityBalloon,
  { below, above, share }: ToneNodes,
  maxBytes: number,
): DirectivityRows {
  const { attenuationDb } = balloon;
  const slice = balloon.meridianAnglesDeg.length * balloon.polarAnglesDeg.length;
  return new DirectivityRows(balloon, share.length, maxBytes, (rows, start, node) => {
    for (let k = 0; k < share.length; k++) {
      const db = attenuationDb[below[k] * slice + node];
      const nextDb = attenuationDb[above[k] * slice + node];
      rows[start + k] = Math.exp((db + (nextDb - db) * share[k]) * LN10_OVER_20);
    }
  });
}

/**
 * Rows of a balloon with off-axis phase, at its own frequencies: the level in dB, then the cosine and
 * the sine of the phase, `balloon.frequenciesHz.length` of each.
 */
export function createPhaseRows(balloon: DirectivityBalloon, maxBytes: number): DirectivityRows {
  const { attenuationDb, offAxisPhaseRad } = balloon;
  const count = balloon.frequenciesHz.length;
  const slice = balloon.meridianAnglesDeg.length * balloon.polarAnglesDeg.length;
  return new DirectivityRows(balloon, 3 * count, maxBytes, (rows, start, node) => {
    for (let f = 0; f < count; f++) {
      const phaseRad = offAxisPhaseRad?.[f * slice + node] ?? 0;
      rows[start + f] = attenuationDb[f * slice + node];
      rows[start + count + f] = Math.cos(phaseRad);
      rows[start + 2 * count + f] = Math.sin(phaseRad);
    }
  });
}

interface CachedRows {
  readonly balloon: DirectivityBalloon;
  readonly key: string;
  readonly rows: DirectivityRows;
}

/**
 * Keeps the rows of the balloons in use. A balloon counts by identity: a loudspeaker that was changed
 * comes with a new one.
 */
export class DirectivityRowsCache {
  /** Oldest use first. */
  private entries: CachedRows[] = [];
  private readonly maxBytes: number;

  constructor(maxBytes: number = MAX_DIRECTIVITY_ROWS_BYTES) {
    this.maxBytes = maxBytes;
  }

  public get byteLength(): number {
    return this.entries.reduce((sum, { rows }) => sum + rows.values.byteLength, 0);
  }

  /**
   * The rows of each of `balloons`, all different, for one calculation; `key` names the tones. What
   * `create` makes has to keep within the bytes it is given.
   */
  public take(
    balloons: readonly DirectivityBalloon[],
    key: string,
    create: (balloon: DirectivityBalloon, maxBytes: number) => DirectivityRows,
  ): DirectivityRows[] {
    const share = this.maxBytes / Math.max(1, balloons.length);
    const taken = balloons.map((balloon): CachedRows => {
      const found = this.entries.find((entry) => entry.balloon === balloon && entry.key === key);
      // One made for a project with fewer loudspeakers may be larger than its share now. A smaller
      // one stays: the curves of a single group would else throw out the rows of the whole project
      return found && found.rows.values.byteLength <= share
        ? found
        : { balloon, key, rows: create(balloon, share) };
    });
    const isReplaced = (old: CachedRows): boolean =>
      taken.some(({ balloon }) => old.balloon === balloon && old.key === key);
    let others = this.entries.filter((entry) => !isReplaced(entry));
    this.entries = [...others, ...taken];
    while (others.length > 0 && this.byteLength > this.maxBytes) {
      others = others.slice(1);
      this.entries = [...others, ...taken];
    }
    return taken.map(({ rows }) => rows);
  }
}
