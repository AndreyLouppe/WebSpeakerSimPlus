// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * `Set scale` in a view: a click gives a point, a drag moves the view, and the two points are drawn
 * over the picture.
 */

import {
  layoutPixelToWorld,
  type LayoutPicture,
  type LayoutPixel,
} from '../model/layout-pictures.js';
import { panCameraByPixels, worldToScreen, type ViewportCamera2D } from './viewport-coords.js';

/** The points clicked so far, in pixels of the image. */
export interface ScalePoints {
  readonly a: LayoutPixel | null;
  readonly b: LayoutPixel | null;
}

/** A press that stays closer than this is a click. A finger is less steady than a mouse. */
const CLICK_RADIUS_PX = { touch: 10, other: 4 } as const;
/** Free radius around a point. */
const GAP_PX = 4;
const POINT_COLOR = '#facc15';
const HALO_COLOR = 'rgba(6, 9, 17, 0.85)';

interface Press {
  readonly startPx: number;
  readonly startPy: number;
  readonly radius: number;
  lastPx: number;
  lastPy: number;
  isPan: boolean;
}

/** Tells a click from a drag of the view, for a mouse, a pen and a finger. */
export class ScalePicker {
  private press: Press | null = null;

  constructor(
    private readonly onCameraChange: (camera: ViewportCamera2D) => void,
    private readonly onPick: (px: number, py: number) => void,
  ) {}

  public onPointerDown(
    ev: Pick<PointerEvent, 'button' | 'altKey' | 'pointerType'>,
    px: number,
    py: number,
  ): void {
    this.press = {
      startPx: px,
      startPy: py,
      radius: ev.pointerType === 'touch' ? CLICK_RADIUS_PX.touch : CLICK_RADIUS_PX.other,
      lastPx: px,
      lastPy: py,
      isPan: ev.button !== 0 || ev.altKey,
    };
  }

  public onPointerMove(camera: ViewportCamera2D, px: number, py: number): void {
    const { press } = this;
    if (!press) return;
    press.isPan ||= Math.hypot(px - press.startPx, py - press.startPy) >= press.radius;
    if (!press.isPan) return;
    this.onCameraChange(panCameraByPixels(camera, px - press.lastPx, py - press.lastPy));
    press.lastPx = px;
    press.lastPy = py;
  }

  /** The point is where the pointer went down. */
  public onPointerUp(): void {
    const { press } = this;
    this.press = null;
    if (press && !press.isPan) this.onPick(press.startPx, press.startPy);
  }

  /** Forgets the press. */
  public cancel(): void {
    this.press = null;
  }
}

/** Draws A, B and the line between them. The middle of each mark stays free, to see the point. */
export function drawScalePoints(
  ctx: CanvasRenderingContext2D,
  picture: LayoutPicture,
  { a, b }: ScalePoints,
  camera: ViewportCamera2D,
  cssWidth: number,
  cssHeight: number,
): void {
  const project = (pixel: LayoutPixel) => {
    const { u, v } = layoutPixelToWorld(picture, pixel);
    return worldToScreen(camera, cssWidth, cssHeight, u, v);
  };
  const marks = [
    { name: 'A', at: a && project(a) },
    { name: 'B', at: b && project(b) },
  ].flatMap(({ name, at }) => (at ? [{ name, ...at }] : []));

  ctx.save();
  ctx.beginPath();
  if (marks.length === 2) {
    const [from, to] = marks;
    const length = Math.hypot(to.px - from.px, to.py - from.py);
    const dx = (GAP_PX * (to.px - from.px)) / length;
    const dy = (GAP_PX * (to.py - from.py)) / length;
    if (length > 2 * GAP_PX) {
      ctx.moveTo(from.px + dx, from.py + dy);
      ctx.lineTo(to.px - dx, to.py - dy);
    }
  }
  for (const { px, py } of marks) {
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      ctx.moveTo(px + GAP_PX * dx, py + GAP_PX * dy);
      ctx.lineTo(px + 14 * dx, py + 14 * dy);
    }
  }
  for (const [color, width] of [
    [HALO_COLOR, 4],
    [POINT_COLOR, 1.5],
  ] as const) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }
  ctx.font = 'bold 14px Inter, system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.lineWidth = 4;
  ctx.strokeStyle = HALO_COLOR;
  ctx.fillStyle = POINT_COLOR;
  for (const { name, px, py } of marks) {
    ctx.strokeText(name, px + 6, py - 5);
    ctx.fillText(name, px + 6, py - 5);
  }
  ctx.restore();
}
