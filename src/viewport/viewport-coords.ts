// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * 1:1 aspect-locked 2D CAD camera transforms & bilinear SPL grid sampling (`src/viewport/viewport-coords.ts`).
 *
 * Both Plan View (world X horizontal, world Y vertical) and Section View (world X horizontal,
 * world Z vertical) map +X to screen right and +V (+Y or +Z) to screen up.
 */

import { RAD_TO_DEG } from '../physics/transform3d.js';

/** What part of the world a viewport shows. */
export interface ViewportCamera2D {
  /** World X coordinate at viewport center in meters. */
  readonly centerX: number;
  /** World vertical coordinate (Y in Plan, Z in Section) at viewport center in meters. */
  readonly centerV: number;
  /** CSS pixels per world meter (uniform in both axes to preserve true angles). */
  readonly pixelsPerMeter: number;
}

/** 2D viewport coordinates in CSS pixels. */
export interface ScreenPoint2D {
  readonly px: number;
  readonly py: number;
}

/** 2D world coordinates in meters (`u` = X, `v` = Y or Z). */
export interface WorldPoint2D {
  readonly u: number;
  readonly v: number;
}

/** A part of the world plane of a view, in meters. */
export interface WorldBox {
  readonly uMin: number;
  readonly uMax: number;
  readonly vMin: number;
  readonly vMax: number;
}

/** The smallest box that holds both. */
export function uniteBoxes(a: WorldBox, b: WorldBox): WorldBox {
  return {
    uMin: Math.min(a.uMin, b.uMin),
    uMax: Math.max(a.uMax, b.uMax),
    vMin: Math.min(a.vMin, b.vMin),
    vMax: Math.max(a.vMax, b.vMax),
  };
}

/** Computes a 1:1 aspect-locked camera fitting the specified world bounding box. */
export function fitCameraToWorldBox(
  uMin: number,
  uMax: number,
  vMin: number,
  vMax: number,
  viewportWidthPx: number,
  viewportHeightPx: number,
  paddingFraction: number = 0.08,
  minPixelsPerMeter: number = 2,
): ViewportCamera2D {
  const spanU = Math.max(1, uMax - uMin);
  const spanV = Math.max(1, vMax - vMin);
  const usableW = Math.max(64, viewportWidthPx * (1 - 2 * paddingFraction));
  const usableH = Math.max(64, viewportHeightPx * (1 - 2 * paddingFraction));
  const pixelsPerMeter = Math.max(minPixelsPerMeter, Math.min(usableW / spanU, usableH / spanV));

  return {
    centerX: 0.5 * (uMin + uMax),
    centerV: 0.5 * (vMin + vMax),
    pixelsPerMeter,
  };
}

/** Projects a world `(u, v)` coordinate in meters to CSS pixel coordinates. */
export function worldToScreen(
  cam: ViewportCamera2D,
  widthPx: number,
  heightPx: number,
  u: number,
  v: number,
): ScreenPoint2D {
  return {
    px: widthPx * 0.5 + (u - cam.centerX) * cam.pixelsPerMeter,
    py: heightPx * 0.5 - (v - cam.centerV) * cam.pixelsPerMeter,
  };
}

/** Unprojects CSS pixel coordinates back into world `(u, v)` meters. */
export function screenToWorld(
  cam: ViewportCamera2D,
  widthPx: number,
  heightPx: number,
  px: number,
  py: number,
): WorldPoint2D {
  const inv = 1 / Math.max(1e-4, cam.pixelsPerMeter);
  return {
    u: cam.centerX + (px - widthPx * 0.5) * inv,
    v: cam.centerV - (py - heightPx * 0.5) * inv,
  };
}

/** Returns a new camera panned by `(deltaPx, deltaPy)` CSS pixels. */
export function panCameraByPixels(
  cam: ViewportCamera2D,
  deltaPx: number,
  deltaPy: number,
): ViewportCamera2D {
  const inv = 1 / Math.max(1e-4, cam.pixelsPerMeter);
  return {
    centerX: cam.centerX - deltaPx * inv,
    centerV: cam.centerV + deltaPy * inv,
    pixelsPerMeter: cam.pixelsPerMeter,
  };
}

/** Zooms the camera by `zoomFactor` while keeping the world point under the cursor fixed. */
export function zoomCameraAtScreenPoint(
  cam: ViewportCamera2D,
  widthPx: number,
  heightPx: number,
  cursorPx: number,
  cursorPy: number,
  zoomFactor: number,
  minPixelsPerMeter: number = 1.5,
): ViewportCamera2D {
  const anchor = screenToWorld(cam, widthPx, heightPx, cursorPx, cursorPy);
  const nextPpm = Math.max(minPixelsPerMeter, Math.min(250, cam.pixelsPerMeter * zoomFactor));
  return {
    centerX: anchor.u - (cursorPx - widthPx * 0.5) / nextPpm,
    centerV: anchor.v + (cursorPy - heightPx * 0.5) / nextPpm,
    pixelsPerMeter: nextPpm,
  };
}

/** Direction of a place seen from another one, in degrees, counter-clockwise from the first axis. */
export function directionFrom(from: WorldPoint2D, to: WorldPoint2D): number {
  return Math.atan2(to.v - from.v, to.u - from.u) * RAD_TO_DEG;
}

/** The nearest multiple of `step`. */
export function roundStep(value: number, step: number): number {
  return Math.round(value / step) * step;
}

/** Picks a clean human-readable metric grid step (0.5, 1, 2, 5, 10, 20 m) given `pixelsPerMeter`. */
export function chooseMetricGridStepM(pixelsPerMeter: number): number {
  const minPixelSpacing = 48;
  const rawStep = minPixelSpacing / Math.max(1e-3, pixelsPerMeter);
  const candidates = [0.25, 0.5, 1, 2, 5, 10, 20, 50];
  for (const step of candidates) {
    if (step >= rawStep) return step;
  }
  return 100;
}

/** Bilinearly samples a scalar SPL grid `[rows * cols]` at world `(u, v)`. */
export function sampleScalarGridBilinear(
  splDb: Float32Array,
  cols: number,
  rows: number,
  uMin: number,
  uMax: number,
  vMin: number,
  vMax: number,
  u: number,
  v: number,
): number | null {
  if (u < uMin || u > uMax || v < vMin || v > vMax || cols < 2 || rows < 2) {
    return null;
  }
  const fx = ((u - uMin) / Math.max(1e-6, uMax - uMin)) * (cols - 1);
  const fy = ((v - vMin) / Math.max(1e-6, vMax - vMin)) * (rows - 1);

  const c0 = Math.min(cols - 2, Math.max(0, Math.floor(fx)));
  const r0 = Math.min(rows - 2, Math.max(0, Math.floor(fy)));
  const tx = fx - c0;
  const ty = fy - r0;

  const v00 = splDb[r0 * cols + c0];
  const v10 = splDb[r0 * cols + c0 + 1];
  const v01 = splDb[(r0 + 1) * cols + c0];
  const v11 = splDb[(r0 + 1) * cols + c0 + 1];

  const top = v00 + (v10 - v00) * tx;
  const bot = v01 + (v11 - v01) * tx;
  return top + (bot - top) * ty;
}
