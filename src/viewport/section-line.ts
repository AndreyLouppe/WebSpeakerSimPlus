// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** The line of the section in the plan: where it, its label and its handle are, and how they look. */

import { readLineArrays } from '../model/line-arrays.js';
import type { ProjectScene } from '../model/project-types.js';
import {
  formatSectionPlane,
  resolveSectionPlane,
  sectionDirection,
  type SectionPlane,
} from '../model/section-plane.js';
import { getAimHandleWorldPoint } from './cad-entity-painter.js';
import { traceRoundRect, type OccupiedPillRect } from './cad-grid-ruler.js';
import { worldToScreen, type ScreenPoint2D, type ViewportCamera2D } from './viewport-coords.js';

/** Screen places of the line and of what is on it, in CSS pixels. */
export interface SectionLineLayout {
  readonly start: ScreenPoint2D;
  /** Where D grows to: the tip of the arrow. */
  readonly end: ScreenPoint2D;
  readonly pill: OccupiedPillRect;
  /** Turns the line around its point. */
  readonly handle: ScreenPoint2D;
}

const LABEL_FONT = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
/** Width of one character of that font, for the pointer: it has no canvas to measure with. */
const CHARACTER_PX = 6.02;
/** Characters left of a long name, in a wide and in a narrow view. */
const MAX_NAME_LENGTH = 24;
const MIN_NAME_LENGTH = 8;
const PILL_PADDING_PX = 12;
const PILL_HEIGHT_PX = 20;
const EDGE_GAP_PX = 10;
const HANDLE_GAP_PX = 14;
const HANDLE_RADIUS_PX = 5;
/** The handle is taken from farther than it is drawn, for a finger too. */
const HANDLE_HIT_PX = 14;
/** Nearer to the point, the handle would turn the line by leaps. */
const MIN_ARM_PX = 32;
const HANDLE_CLEARANCE_PX = 26;
const ARROW_PX = 7;
/** The colour scale lies there, over everything. */
const LEGEND = { w: 206, h: 42 } as const;

/** Text of the label: a long name is cut, the title of the section view shows it in full. */
export function sectionLineLabel(plane: SectionPlane, cssWidth: number): string {
  const { attachedTo } = plane;
  const besideName = `Section ${formatSectionPlane(plane)}`.length - (attachedTo?.name.length ?? 0);
  // The label takes half of the view at most
  const room = Math.floor((cssWidth / 2 - PILL_PADDING_PX) / CHARACTER_PX) - besideName;
  const longest = Math.max(MIN_NAME_LENGTH, Math.min(MAX_NAME_LENGTH, room));
  const isLong = attachedTo && attachedTo.name.length > longest;
  const name = isLong ? `${attachedTo.name.slice(0, longest - 1).trimEnd()}…` : '';
  return `Section ${formatSectionPlane(isLong ? { ...plane, attachedTo: { ...attachedTo, name } } : plane)}`;
}

/** Null when the line is out of sight. `labelWidth`: as measured, or about that when absent. */
export function layOutSectionLine(
  scene: ProjectScene,
  camera: ViewportCamera2D,
  cssWidth: number,
  cssHeight: number,
  labelWidth?: number,
): SectionLineLayout | null {
  const plane = resolveSectionPlane(scene);
  const onScreen = (u: number, v: number): ScreenPoint2D =>
    worldToScreen(camera, cssWidth, cssHeight, u, v);
  const through = onScreen(plane.xM, plane.yM);
  const u = sectionDirection(plane);
  const [ex, ey] = [u.x, 0 - u.y];
  const at = (t: number): ScreenPoint2D => ({ px: through.px + t * ex, py: through.py + t * ey });
  /** Where the line goes in and out of the view without a border of `dx` by `dy`. */
  const cross = (dx: number, dy: number): [number, number] | null => {
    let [from, to] = [-Infinity, Infinity];
    for (const [origin, slope, min, max] of [
      [through.px, ex, dx, cssWidth - dx],
      [through.py, ey, dy, cssHeight - dy],
    ]) {
      if (Math.abs(slope) < 1e-9) {
        if (origin < min || origin > max) return null;
        continue;
      }
      const ends = [(min - origin) / slope, (max - origin) / slope];
      from = Math.max(from, Math.min(...ends));
      to = Math.min(to, Math.max(...ends));
    }
    return from < to ? [from, to] : null;
  };

  const visible = cross(0, 0);
  if (!visible) return null;
  const w =
    (labelWidth ?? sectionLineLabel(plane, cssWidth).length * CHARACTER_PX) + PILL_PADDING_PX;
  const h = PILL_HEIGHT_PX;
  const [marginX, marginY] = [w / 2 + EDGE_GAP_PX, h / 2 + EDGE_GAP_PX];
  let t = cross(marginX, marginY)?.[1] ?? visible[1];
  const pillAt = (position: number): OccupiedPillRect => {
    const { px, py } = at(position);
    const x = Math.max(marginX, Math.min(cssWidth - marginX, px));
    const y = Math.max(marginY, Math.min(cssHeight - marginY, py));
    return { x: x - w / 2, y: y - h / 2, w, h };
  };
  const coversLegend = ({ x, y }: OccupiedPillRect): boolean =>
    x + w > cssWidth - LEGEND.w && y + h > cssHeight - LEGEND.h;
  // Back along the line, unless it runs under the scale all the way
  let clear = t;
  while (coversLegend(pillAt(clear)) && clear > visible[0]) clear -= 4;
  if (!coversLegend(pillAt(clear))) t = clear;

  const reach = Math.min(w / 2 / Math.abs(ex || 1e-9), h / 2 / Math.abs(ey || 1e-9));
  // What can be dragged there comes before the handle: it has to stand clear of it
  const others = listDraggablePoints(scene).map(([x, y]) => onScreen(x, y));
  const isFree = (arm: number): boolean => {
    const { px, py } = at(arm);
    return (
      Math.abs(arm) >= MIN_ARM_PX &&
      others.every((other) => Math.hypot(other.px - px, other.py - py) >= HANDLE_CLEARANCE_PX)
    );
  };
  const first = t - reach - HANDLE_GAP_PX;
  let arm = first;
  while (!isFree(arm) && arm > visible[0]) arm -= 4;
  return {
    start: at(visible[0]),
    end: at(visible[1]),
    pill: pillAt(t),
    handle: at(arm > visible[0] ? arm : first),
  };
}

/** Microphones, boxes and aim handles in the plan. */
export function listDraggablePoints(scene: ProjectScene): (readonly [number, number])[] {
  const { pointSources, subArrays, virtualMics } = scene;
  return [
    ...virtualMics.flatMap(({ enabled, position: { x, y } }) => (enabled ? [[x, y] as const] : [])),
    ...subArrays.map(({ origin: { x, y } }) => [x, y] as const),
    ...readLineArrays(scene).flatMap((array) => {
      const aim = getAimHandleWorldPoint('plan', array.position, array);
      return [[array.position.x, array.position.y] as const, [aim.u, aim.v] as const];
    }),
    ...pointSources.flatMap(({ position, orientation }) => {
      const aim = getAimHandleWorldPoint('plan', position, orientation);
      return [[position.x, position.y] as const, [aim.u, aim.v] as const];
    }),
  ];
}

/** The line with its arrow and label, and with its handle where it can be dragged. */
export function drawSectionLine(
  ctx: CanvasRenderingContext2D,
  scene: ProjectScene,
  camera: ViewportCamera2D,
  cssWidth: number,
  cssHeight: number,
  occupiedPills: OccupiedPillRect[],
  hasHandle: boolean = false,
): void {
  const plane = resolveSectionPlane(scene);
  const label = sectionLineLabel(plane, cssWidth);
  ctx.save();
  ctx.font = LABEL_FONT;
  const labelWidth = ctx.measureText(label).width;
  const layout = layOutSectionLine(scene, camera, cssWidth, cssHeight, labelWidth);
  if (!layout) {
    ctx.restore();
    return;
  }
  const { start, end, pill, handle } = layout;
  const strokeLine = (color: string, width: number): void => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(start.px, start.py);
    ctx.lineTo(end.px, end.py);
    ctx.stroke();
  };
  // Along the grid it is easy to follow; across the colours of the map it needs a dark edge
  if (plane.angleDeg !== 0) strokeLine('rgba(6, 9, 17, 0.55)', 3.5);
  ctx.setLineDash([7, 5]);
  if (plane.angleDeg === 0) strokeLine('rgba(56, 189, 248, 0.65)', 1.25);
  else strokeLine('rgba(125, 211, 252, 0.95)', 1.5);
  ctx.setLineDash([]);

  const u = sectionDirection(plane);
  const [back, side] = [ARROW_PX, ARROW_PX * 0.55];
  const [baseX, baseY] = [end.px - back * u.x, end.py + back * u.y];
  ctx.fillStyle = 'rgba(56, 189, 248, 0.95)';
  ctx.beginPath();
  ctx.moveTo(end.px, end.py);
  ctx.lineTo(baseX + side * u.y, baseY + side * u.x);
  ctx.lineTo(baseX - side * u.y, baseY - side * u.x);
  ctx.closePath();
  ctx.fill();

  occupiedPills.push({ x: pill.x - 3, y: pill.y - 2, w: pill.w + 6, h: pill.h + 4 });
  ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.8)';
  ctx.beginPath();
  traceRoundRect(ctx, pill.x, pill.y, pill.w, pill.h, 4);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#bae6fd';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, pill.x + pill.w * 0.5, pill.y + pill.h * 0.5);

  if (hasHandle) {
    ctx.fillStyle = '#38bdf8';
    ctx.strokeStyle = '#060911';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(handle.px, handle.py, HANDLE_RADIUS_PX, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    const size = 2 * (HANDLE_RADIUS_PX + 2);
    const half = size / 2;
    occupiedPills.push({ x: handle.px - half, y: handle.py - half, w: size, h: size });
  }
  ctx.restore();
}

/** What of the line is under the pointer. */
export function hitSectionLine(
  layout: SectionLineLayout | null,
  px: number,
  py: number,
): 'handle' | 'label' | null {
  if (!layout) return null;
  const { handle, pill } = layout;
  if (Math.hypot(px - handle.px, py - handle.py) <= HANDLE_HIT_PX) return 'handle';
  const isOnLabel =
    px >= pill.x - 3 && px <= pill.x + pill.w + 3 && py >= pill.y && py <= pill.y + pill.h;
  return isOnLabel ? 'label' : null;
}
