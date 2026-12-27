// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Names and readings on the map, in the order of what matters: they are collected while the objects are
 * drawn, then the most important one gets its place first, and a name without room is left out.
 */

import type { OccupiedPillRect } from './cad-grid-ruler.js';

/** Font of the names on the map. */
export const MAP_LABEL_FONT = "600 11px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
/** Font of what is said of a name, and of the names of areas. */
export const MAP_NOTE_FONT = "11px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

/** Lower numbers get their place first. From `source` on, a label without room is left out. */
export const LABEL_RANK = { selected: 0, reading: 1, source: 2, zone: 3, twin: 4 } as const;

/** Share of a label that may lie on something else before it is shortened or left out. */
const MAX_COVERED_SHARE = 0.08;

/** Upper left corner of a label. The penalty makes a free place count as if so many px² were covered. */
export interface LabelPlace {
  readonly x: number;
  readonly y: number;
  readonly penalty?: number;
}

/** One way to write a label. */
export interface LabelForm {
  readonly width: number;
  readonly height: number;
  readonly places: readonly LabelPlace[];
  readonly draw: (at: LabelPlace) => void;
}

/** A label that waits for its place. */
export interface MapLabel {
  readonly rank: number;
  /** The usual form, then a shorter one for where that has no room. */
  readonly forms: readonly [LabelForm, ...LabelForm[]];
}

/** What the painters add their labels to. */
export type MapLabelQueue = MapLabel[];

/** Total area of `occupied` under a rectangle. */
export function rectOverlapArea(
  x: number,
  y: number,
  w: number,
  h: number,
  occupied: readonly OccupiedPillRect[],
): number {
  let area = 0;
  for (const other of occupied) {
    const overlapX = Math.min(x + w, other.x + other.w) - Math.max(x, other.x);
    const overlapY = Math.min(y + h, other.y + other.h) - Math.max(y, other.y);
    if (overlapX > 0 && overlapY > 0) area += overlapX * overlapY;
  }
  return area;
}

/** The first place without an overlap, or the one with the least. */
export function chooseBestRectPlacement(
  places: readonly LabelPlace[],
  w: number,
  h: number,
  occupied: readonly OccupiedPillRect[],
): LabelPlace {
  let best = places[0];
  let bestScore = Infinity;
  for (const place of places) {
    const penalty = place.penalty ?? 0;
    const score = rectOverlapArea(place.x, place.y, w, h, occupied) + penalty;
    if (score === 0) return place;
    if (score < bestScore) {
      bestScore = score;
      best = place;
    }
  }
  return best;
}

/** Draws a label now, or later with the others when there is a queue. The state of `ctx` is kept for it. */
export function addMapLabel(
  ctx: CanvasRenderingContext2D,
  occupied: OccupiedPillRect[] | undefined,
  label: MapLabel,
  queue: MapLabelQueue | undefined,
): void {
  if (!queue) {
    drawForm(label.forms[0], occupied ?? [], occupied);
    return;
  }
  const { globalAlpha } = ctx;
  queue.push({
    rank: label.rank,
    forms: label.forms.map((form) => ({
      ...form,
      draw: (at: LabelPlace) => {
        ctx.save();
        ctx.globalAlpha = globalAlpha;
        form.draw(at);
        ctx.restore();
      },
    })) as unknown as MapLabel['forms'],
  });
}

/**
 * Gives each label of the queue its place, the most important first. `keepNames` leaves out no source: a printed
 * picture cannot be zoomed.
 */
export function drawMapLabels(
  queue: MapLabelQueue,
  occupied: OccupiedPillRect[],
  keepNames = false,
): void {
  const mayLeaveOutFrom = keepNames ? LABEL_RANK.zone : LABEL_RANK.source;
  for (const { rank, forms } of [...queue].sort((a, b) => a.rank - b.rank)) {
    const form = forms.find((other) => hasRoom(other, occupied));
    if (form) drawForm(form, occupied, occupied);
    else if (rank < mayLeaveOutFrom) drawForm(forms[forms.length - 1], occupied, occupied);
  }
}

function hasRoom({ width, height, places }: LabelForm, occupied: readonly OccupiedPillRect[]) {
  const { x, y } = chooseBestRectPlacement(places, width, height, occupied);
  return rectOverlapArea(x, y, width, height, occupied) <= MAX_COVERED_SHARE * width * height;
}

function drawForm(
  { width, height, places, draw }: LabelForm,
  occupied: readonly OccupiedPillRect[],
  reserveIn: OccupiedPillRect[] | undefined,
): void {
  const at = chooseBestRectPlacement(places, width, height, occupied);
  draw(at);
  reserveIn?.push({ x: at.x - 2, y: at.y - 1, w: width + 4, h: height + 2 });
}

/** Writes a name with a dark edge, readable on any colour of the map. */
export function writeOnMap(
  ctx: CanvasRenderingContext2D,
  text: string,
  { x, y }: LabelPlace,
  style: { readonly font: string; readonly color: string },
): void {
  ctx.font = style.font;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.strokeStyle = 'rgba(6, 9, 17, 0.9)';
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = style.color;
  ctx.fillText(text, x, y);
}
