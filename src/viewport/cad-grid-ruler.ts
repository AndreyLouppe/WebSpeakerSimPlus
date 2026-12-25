// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Metric coordinate grid, ground/slice datum lines, interactive acoustic ruler,
 * and SPL colorbar legend painters for the 2D CAD viewport.
 */

import { resolveMapColors, type ColormapConfig, type SplRange } from '../model/colormap-config.js';
import type { ProjectScene } from '../model/project-types.js';
import { DEFAULT_GROUND_REFLECTOR } from '../physics/transform3d.js';
import { evaluateSplLutRgb } from './gl-heatmap-renderer.js';
import {
  chooseMetricGridStepM,
  screenToWorld,
  worldToScreen,
  type ViewportCamera2D,
  type WorldPoint2D,
} from './viewport-coords.js';

/** 2D viewport projection mode (`plan` for X-Y or `section` for X-Z). */
export type ViewportMode = 'plan' | 'section';

/** World-space endpoints for the interactive acoustic ruler overlay. */
export interface RulerOverlayState {
  readonly start: WorldPoint2D;
  readonly end: WorldPoint2D;
}

/** Screen-space bounding box reserved by a rendered pill or badge to avoid overlap. */
export interface OccupiedPillRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** Traces a rounded rectangle path with fallback for contexts lacking `roundRect`. */
export function traceRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, r);
  } else {
    ctx.rect(x, y, w, h);
  }
}

/** Draws the metric coordinate grid and axis tick labels for the active viewport. */
export function drawMetricGrid(
  ctx: CanvasRenderingContext2D,
  camera: ViewportCamera2D,
  cssWidth: number,
  cssHeight: number,
  mode: ViewportMode,
): void {
  const step = chooseMetricGridStepM(camera.pixelsPerMeter);
  const topLeft = screenToWorld(camera, cssWidth, cssHeight, 0, 0);
  const botRight = screenToWorld(camera, cssWidth, cssHeight, cssWidth, cssHeight);

  const uStart = Math.floor(topLeft.u / step) * step;
  const uEnd = Math.ceil(botRight.u / step) * step;
  const vStart = Math.floor(botRight.v / step) * step;
  const vEnd = Math.ceil(topLeft.v / step) * step;

  ctx.save();
  ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';

  for (let u = uStart; u <= uEnd + 1e-6; u += step) {
    const px = worldToScreen(camera, cssWidth, cssHeight, u, 0).px;
    const isZero = Math.abs(u) < 1e-5;
    ctx.strokeStyle = isZero ? 'rgba(148, 163, 184, 0.45)' : 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = isZero ? 1.4 : 1;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, cssHeight);
    ctx.stroke();

    ctx.fillStyle = 'rgba(203, 213, 225, 0.72)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`${formatMeterTick(u)}m`, px, cssHeight - 4);
  }

  for (let v = vStart; v <= vEnd + 1e-6; v += step) {
    const py = worldToScreen(camera, cssWidth, cssHeight, 0, v).py;
    const isZero = Math.abs(v) < 1e-5;
    ctx.strokeStyle = isZero ? 'rgba(148, 163, 184, 0.45)' : 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = isZero ? 1.4 : 1;
    ctx.beginPath();
    ctx.moveTo(0, py);
    ctx.lineTo(cssWidth, py);
    ctx.stroke();

    ctx.fillStyle = 'rgba(203, 213, 225, 0.72)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const prefix = mode === 'section' ? 'Z ' : '';
    ctx.fillText(`${prefix}${formatMeterTick(v)}m`, 6, py);
  }

  ctx.restore();
}

/** Draws the Z=0 ground datum in Section view or the section slice line in Plan view. */
export function drawDatumOrSliceLine(
  ctx: CanvasRenderingContext2D,
  scene: ProjectScene,
  camera: ViewportCamera2D,
  cssWidth: number,
  cssHeight: number,
  mode: ViewportMode,
  occupiedPills: OccupiedPillRect[],
): void {
  if (mode === 'section') {
    const groundRef = scene.reflectors.find((r) => r.id === DEFAULT_GROUND_REFLECTOR.id);
    const y0 = worldToScreen(camera, cssWidth, cssHeight, 0, 0).py;
    ctx.save();
    ctx.strokeStyle = groundRef?.enabled ? 'rgba(16, 185, 129, 0.7)' : 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = groundRef?.enabled ? 2 : 1;
    if (!groundRef?.enabled) ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(0, y0);
    ctx.lineTo(cssWidth, y0);
    ctx.stroke();
    ctx.restore();
    return;
  }

  const sliceY = scene.sectionBounds.sliceYM;
  const pSlice = worldToScreen(camera, cssWidth, cssHeight, 0, sliceY);
  ctx.save();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
  ctx.lineWidth = 1.25;
  ctx.setLineDash([7, 5]);
  ctx.beginPath();
  ctx.moveTo(0, pSlice.py);
  ctx.lineTo(cssWidth, pSlice.py);
  ctx.stroke();
  ctx.setLineDash([]);

  const label = `Section Y = ${sliceY.toFixed(1)} m`;
  ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
  const tw = ctx.measureText(label).width + 12;
  const sx = cssWidth - tw - 10;
  const sy = pSlice.py - 10;
  occupiedPills.push({ x: sx - 3, y: sy - 2, w: tw + 6, h: 24 });
  ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.8)';
  ctx.beginPath();
  traceRoundRect(ctx, sx, sy, tw, 20, 4);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#bae6fd';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, cssWidth - tw * 0.5 - 10, pSlice.py);
  ctx.restore();
}

/** Fills a bar with the colours of the map from `minDb` to `maxDb`, in steps when the map is. */
export function drawColormapSlices(
  ctx: CanvasRenderingContext2D,
  colors: ReturnType<typeof resolveMapColors>,
  minDb: number,
  maxDb: number,
  x: number,
  y: number,
  width: number,
  height: number,
  slices: number,
): void {
  const spanDb = maxDb - minDb;
  const sliceW = width / slices;
  for (let i = 0; i < slices; i++) {
    const f = (i + 0.5) / slices;
    let spl = minDb + f * spanDb;
    if (colors.stepped) {
      const bStep = colors.isolineStepDb > 0 ? colors.isolineStepDb : 1.5;
      spl = Math.floor(spl / bStep) * bStep + 0.5 * bStep;
    }
    const normT = Math.max(0, Math.min(1, (spl - minDb) / spanDb));
    const [r, g, b] = evaluateSplLutRgb(normT, colors.palette);
    ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
    // Each slice reaches under the next one, so that no gap shows between them
    const left = i * sliceW;
    ctx.fillRect(x + left, y, Math.min(Math.ceil(sliceW + 0.5), width - left), height);
  }
}

/** Level at a tick of the colour scale, without decimals when it has none. */
export function formatScaleDb(levelDb: number): string {
  return Number.isInteger(levelDb) ? String(levelDb) : levelDb.toFixed(1);
}

/** A level of the relative map, seen from the average: `−3`, `0`, `+3`. */
export function formatScaleOffsetDb(offsetDb: number): string {
  const text = formatScaleDb(Math.abs(Math.round(offsetDb * 10) / 10));
  if (text === '0') return text;
  return `${offsetDb > 0 ? '+' : '−'}${text}`;
}

/** Corner of the view that the legend bar keeps for itself, from its bottom right. */
export function legendBarCorner(isRelative: boolean): {
  readonly width: number;
  readonly height: number;
} {
  // The relative map has a title, and wider labels at the ends of its bar
  return isRelative ? { width: 242, height: 64 } : { width: 206, height: 42 };
}

/** Draws the floating SPL colormap legend bar and isoline tick markers. */
export function drawColormapLegendBar(
  ctx: CanvasRenderingContext2D,
  colormap: ColormapConfig,
  effectiveRange: SplRange,
  cssWidth: number,
  cssHeight: number,
): void {
  if (cssWidth < 240 || cssHeight < 95) return;
  const { relative } = effectiveRange;
  // The relative map needs a title over its bar
  const titleH = relative ? 12 : 0;

  const pillW = relative ? 236 : 200;
  const pillH = 34 + titleH;
  const x = cssWidth - pillW - 10;
  const y = cssHeight - pillH - 18;
  const barX = x + 9;
  const barY = y + 6 + titleH;
  const barW = pillW - 18;
  const barH = 9;

  const minDb = effectiveRange.minSplDb;
  const maxDb = Math.max(minDb + 0.5, effectiveRange.maxSplDb);
  const spanDb = maxDb - minDb;
  const iso = colormap.isolineStepDb;

  ctx.save();
  ctx.fillStyle = 'rgba(6, 9, 17, 0.88)';
  ctx.strokeStyle = 'rgba(51, 65, 85, 0.92)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  traceRoundRect(ctx, x, y, pillW, pillH, 5);
  ctx.fill();
  ctx.stroke();

  const colors = resolveMapColors(colormap, effectiveRange);
  drawColormapSlices(ctx, colors, minDb, maxDb, barX, barY, barW, barH, 76);

  if (iso > 0 && spanDb / iso <= 40) {
    const firstIso = Math.ceil((minDb + 1e-4) / iso) * iso;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.lineWidth = 1;
    for (let db = firstIso; db < maxDb - 1e-4; db += iso) {
      const tx = barX + ((db - minDb) / spanDb) * barW;
      ctx.beginPath();
      ctx.moveTo(tx, barY);
      ctx.lineTo(tx, barY + barH);
      ctx.stroke();
    }
  }

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
  ctx.lineWidth = 0.8;
  ctx.strokeRect(barX, barY, barW, barH);

  const midDb = 0.5 * (minDb + maxDb);
  ctx.font = '9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillStyle = '#cbd5e1';
  ctx.textBaseline = 'bottom';

  if (relative) {
    ctx.textAlign = 'center';
    ctx.fillText(`0 = average, ${relative.averageDb.toFixed(1)} dB`, x + pillW / 2, barY - 2);
    // At the ends and at the three borders between them; the unit goes with the last one
    for (let i = 0; i <= 4; i++) {
      const label = formatScaleOffsetDb((i - 2) * relative.toleranceDb);
      ctx.textAlign = i === 0 ? 'left' : i === 4 ? 'right' : 'center';
      // The end colours hold everything beyond
      const text = i === 0 ? `≤ ${label}` : i === 4 ? `≥ ${label} dB` : label;
      ctx.fillText(text, barX + (barW * i) / 4, y + pillH - 4);
    }
    ctx.restore();
    return;
  }

  ctx.textAlign = 'left';
  ctx.fillText(`${formatScaleDb(minDb)}`, barX, y + pillH - 4);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#94a3b8';
  ctx.fillText(
    iso > 0 ? `${formatScaleDb(midDb)} (${iso}dB)` : `${formatScaleDb(midDb)}`,
    barX + barW * 0.5,
    y + pillH - 4,
  );

  ctx.textAlign = 'right';
  ctx.fillStyle = '#f8fafc';
  ctx.fillText(`${formatScaleDb(maxDb)} dB`, barX + barW, y + pillH - 4);

  ctx.restore();
}

/** Draws the interactive distance and propagation-time ruler measurement overlay. */
export function drawRulerOverlay(
  ctx: CanvasRenderingContext2D,
  ruler: RulerOverlayState,
  camera: ViewportCamera2D,
  cssWidth: number,
  cssHeight: number,
  speedOfSoundMpS: number,
): void {
  const s0 = worldToScreen(camera, cssWidth, cssHeight, ruler.start.u, ruler.start.v);
  const s1 = worldToScreen(camera, cssWidth, cssHeight, ruler.end.u, ruler.end.v);
  const du = ruler.end.u - ruler.start.u;
  const dv = ruler.end.v - ruler.start.v;
  const distM = Math.hypot(du, dv);
  const flightMs = (distM / Math.max(250, speedOfSoundMpS)) * 1000;
  const angleDeg = (Math.atan2(dv, du) * 180) / Math.PI;

  ctx.save();
  ctx.strokeStyle = '#fde047';
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 3]);
  ctx.beginPath();
  ctx.moveTo(s0.px, s0.py);
  ctx.lineTo(s1.px, s1.py);
  ctx.stroke();
  ctx.setLineDash([]);

  for (const pt of [s0, s1]) {
    ctx.fillStyle = '#fde047';
    ctx.beginPath();
    ctx.arc(pt.px, pt.py, 4, 0, Math.PI * 2);
    ctx.fill();
  }

  const label = `${distM.toFixed(2)} m · ${flightMs.toFixed(2)} ms · ${angleDeg.toFixed(1)}°`;
  ctx.font = 'bold 11px ui-monospace, SFMono-Regular, Menlo, monospace';
  const tw = ctx.measureText(label).width + 14;
  const midX = 0.5 * (s0.px + s1.px);
  const midY = 0.5 * (s0.py + s1.py) - 16;

  ctx.fillStyle = 'rgba(6, 9, 17, 0.92)';
  ctx.strokeStyle = '#fde047';
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  traceRoundRect(ctx, midX - tw * 0.5, midY - 11, tw, 22, 5);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#fef08a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, midX, midY);
  ctx.restore();
}

function formatMeterTick(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}
