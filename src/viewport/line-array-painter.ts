// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Draws line arrays, box by box and true to scale, with the coverage in plan and the aims in the section. */

import type { SpeakerDefinition } from '../library/speaker-schema.js';
import { prepareAimEnd, type AimEnd } from '../model/aim-distance.js';
import type { SceneObjectRef } from '../model/group-edit.js';
import { readLineArrays } from '../model/line-arrays.js';
import { isHighlighted } from '../model/object-selection.js';
import type { SelectedEntity } from '../model/project-store.js';
import type { LineArrayInstance, ProjectScene } from '../model/project-types.js';
import {
  NEAR_PLANE_M,
  placeInView,
  resolveSectionPlane,
  worldToSection,
  type SectionPlane,
} from '../model/section-plane.js';
import type { PlacedBox } from '../physics/line-array.js';
import { listLineArrayTwins } from '../physics/radiator-expander.js';
import {
  DEG_TO_RAD,
  buildOrientationMatrix,
  getForwardAxis,
  type Vec3,
} from '../physics/transform3d.js';
import {
  FAR_OPACITY,
  FAR_TEXT_OPACITY,
  chooseBestRectPlacement,
  nameWithDistance,
} from './cad-entity-painter.js';
import type { OccupiedPillRect, ViewportMode } from './cad-grid-ruler.js';
import { layOutLineArray, type LineArrayLayout, type ScreenPoint } from './line-array-layout.js';
import { worldToScreen, type ViewportCamera2D } from './viewport-coords.js';

/** Radius of the coverage in plan, as for point sources. */
const COVERAGE_LENGTH_M = 6.5;
/** Length of an aim that meets no ears; one that goes down ends at the ground. */
const OPEN_AIM_LENGTH_M = 30;
/** Two arrays nearer than this in the section cover each other. */
const SAME_PLACE_M = 0.05;

interface ViewParams {
  readonly mode: ViewportMode;
  readonly speakerMap: ReadonlyMap<string, SpeakerDefinition>;
  readonly camera: ViewportCamera2D;
  readonly cssWidth: number;
  readonly cssHeight: number;
  readonly occupiedPills?: OccupiedPillRect[];
}

/** Draws every line array with its symmetric counterpart. */
export function drawLineArrays(
  ctx: CanvasRenderingContext2D,
  params: ViewParams & {
    readonly scene: ProjectScene;
    readonly selected: SelectedEntity | null;
    readonly selectedObjects?: readonly SceneObjectRef[];
    readonly groupColors: ReadonlyMap<string, string>;
  },
): void {
  const { mode, scene, groupColors } = params;
  const arrays = readLineArrays(scene);
  if (arrays.length === 0) return;

  const plane = resolveSectionPlane(scene);
  const offOf = ({ position }: LineArrayInstance): number =>
    mode === 'plan' ? 0 : Math.abs(worldToSection(plane, position).offM);
  for (const array of arrays) {
    const isSelected = isHighlighted(params, { kind: 'line-array', id: array.id });
    const look = { color: groupColors.get(array.dspGroupId) ?? '#38bdf8', plane };
    const [own, twin] = listLineArrayTwins(array);
    let name = own.name;
    let offM = offOf(own);
    if (twin) {
      const [a, b] = [own, twin].map(({ position }) => placeInView(mode, plane, position));
      // At 0° the section shows both at one place: it names the one that is nearer to the plane
      if (mode === 'section' && Math.hypot(a.u - b.u, a.v - b.v) < SAME_PLACE_M) {
        if (offOf(twin) < offM - 1e-6) [name, offM] = [twin.name, offOf(twin)];
      } else {
        drawArray(ctx, params, twin, { ...look, offM: offOf(twin), isTwin: true });
      }
    }
    const aimEnds = isSelected && mode === 'section' ? prepareAimEnd(scene) : undefined;
    drawArray(ctx, params, { ...own, name }, { ...look, offM, isSelected, aimEnds });
  }
}

function drawArray(
  ctx: CanvasRenderingContext2D,
  params: ViewParams,
  array: LineArrayInstance,
  look: {
    readonly color: string;
    readonly plane: SectionPlane;
    /** Distance from the plane of the section, 0 in the plan. */
    readonly offM: number;
    readonly isSelected?: boolean;
    readonly isTwin?: boolean;
    /** Given when the aims are drawn. */
    readonly aimEnds?: ReturnType<typeof prepareAimEnd>;
  },
): void {
  const { mode, speakerMap, camera, cssWidth, cssHeight } = params;
  const { color, plane, offM, isSelected = false, isTwin = false, aimEnds } = look;
  const toScreen = (point: Vec3): ScreenPoint => {
    const { u, v } = placeInView(mode, plane, point);
    const { px, py } = worldToScreen(camera, cssWidth, cssHeight, u, v);
    return [px, py];
  };
  const { placed, boxes, reference, handle } = layOutLineArray(array, { ...params, plane });
  const isFar = offM > NEAR_PLANE_M;

  ctx.save();
  ctx.globalAlpha = (array.muted ? 0.4 : isTwin ? 0.65 : 1) * (isFar ? FAR_OPACITY : 1);

  if (mode === 'plan' && !array.muted) {
    const top = speakerMap.get(array.boxes[0].speakerId);
    drawCoverage(ctx, reference, {
      azimuthDeg: array.azimuthDeg,
      widthDeg: top?.nominalDispersionDeg.horizontal ?? 90,
      radiusPx: COVERAGE_LENGTH_M * camera.pixelsPerMeter,
      isSelected,
      isTwin,
    });
  }
  if (aimEnds) {
    for (const box of placed) {
      drawAim(ctx, box, aimEnds(box.position, box.azimuthDeg, box.tiltDeg), toScreen);
    }
  }

  // From the bottom up: seen from above, the top box covers the others
  for (let i = boxes.length - 1; i >= 0; i--) {
    const { outline, front } = boxes[i];
    tracePolygon(ctx, outline);
    ctx.fillStyle = speakerMap.has(array.boxes[i].speakerId)
      ? 'rgba(15, 23, 42, 0.9)'
      : 'rgba(239, 68, 68, 0.4)';
    ctx.fill();
    ctx.strokeStyle = isSelected ? '#ffffff' : color;
    ctx.lineWidth = isSelected ? 1.5 : 1;
    ctx.stroke();

    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    tracePolygon(ctx, front);
    ctx.stroke();
  }

  // No label over the boxes, whose angles are to be seen
  const points = boxes.flatMap(({ outline }) => outline);
  const [left, top] = [0, 1].map((axis) => Math.min(...points.map((point) => point[axis])));
  const [right, bottom] = [0, 1].map((axis) => Math.max(...points.map((point) => point[axis])));
  params.occupiedPills?.push({ x: left, y: top, w: right - left, h: bottom - top });
  if (handle && !isTwin) drawHandle(ctx, handle, color, isSelected);
  const [px, py] = reference;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(px, py, isSelected ? 5 : 3.5, 0, Math.PI * 2);
  ctx.fill();
  drawName(ctx, params, array, { px, py, offM, isSelected, isFar });
  ctx.restore();
}

function drawCoverage(
  ctx: CanvasRenderingContext2D,
  [px, py]: ScreenPoint,
  look: {
    readonly azimuthDeg: number;
    readonly widthDeg: number;
    readonly radiusPx: number;
    readonly isSelected: boolean;
    readonly isTwin: boolean;
  },
): void {
  const middle = -look.azimuthDeg * DEG_TO_RAD;
  const half = (look.widthDeg / 2) * DEG_TO_RAD;
  ctx.beginPath();
  ctx.moveTo(px, py);
  ctx.arc(px, py, look.radiusPx, middle - half, middle + half);
  ctx.closePath();
  ctx.fillStyle = look.isSelected ? 'rgba(56, 189, 248, 0.14)' : 'rgba(248, 250, 252, 0.05)';
  ctx.fill();
  ctx.strokeStyle = look.isSelected ? 'rgba(56, 189, 248, 0.55)' : 'rgba(248, 250, 252, 0.22)';
  ctx.lineWidth = 1;
  if (look.isTwin) ctx.setLineDash([4, 4]);
  ctx.stroke();
  ctx.setLineDash([]);
}

/** The handle of the array, as that of a point source. */
function drawHandle(
  ctx: CanvasRenderingContext2D,
  { from, to }: NonNullable<LineArrayLayout['handle']>,
  color: string,
  isSelected: boolean,
): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = isSelected ? 1.8 : 1.2;
  ctx.beginPath();
  ctx.moveTo(...from);
  ctx.lineTo(...to);
  ctx.stroke();
  ctx.fillStyle = isSelected ? '#ffffff' : color;
  ctx.strokeStyle = '#060911';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(...to, isSelected ? 5 : 3.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

/** To the ears, with a dot there; dashed when it meets none. */
function drawAim(
  ctx: CanvasRenderingContext2D,
  { position, azimuthDeg, tiltDeg }: PlacedBox,
  end: AimEnd,
  toScreen: (point: Vec3) => ScreenPoint,
): void {
  const aim = getForwardAxis(buildOrientationMatrix({ azimuthDeg, tiltDeg, rollDeg: 0 }));
  const length =
    aim.z < 0 && position.z > 0
      ? Math.min(OPEN_AIM_LENGTH_M, -position.z / aim.z)
      : OPEN_AIM_LENGTH_M;
  const target =
    end.kind === 'hit'
      ? end.point
      : {
          x: position.x + aim.x * length,
          y: position.y + aim.y * length,
          z: position.z + aim.z * length,
        };
  const [fromX, fromY] = toScreen(position);
  const [toX, toY] = toScreen(target);
  ctx.save();
  if (end.kind !== 'hit') ctx.setLineDash([3, 5]);
  ctx.beginPath();
  ctx.moveTo(fromX, fromY);
  ctx.lineTo(toX, toY);
  // Across the colours of the map it needs a dark edge
  ctx.strokeStyle = 'rgba(6, 9, 17, 0.6)';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.strokeStyle = '#e0f2fe';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.setLineDash([]);
  if (end.kind === 'hit') {
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#060911';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(toX, toY, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function drawName(
  ctx: CanvasRenderingContext2D,
  { cssWidth, cssHeight, occupiedPills }: ViewParams,
  { name, boxes, muted }: LineArrayInstance,
  at: {
    readonly px: number;
    readonly py: number;
    readonly offM: number;
    readonly isSelected: boolean;
    readonly isFar: boolean;
  },
): void {
  const { px, py } = at;
  occupiedPills?.push({ x: px - 9, y: py - 9, w: 18, h: 18 });
  const label = `${at.isSelected ? nameWithDistance(name, at.offM) : name} [${boxes.length}]${muted ? ' (M)' : ''}`;
  ctx.font = 'bold 10px -apple-system, BlinkMacSystemFont, sans-serif';
  if (at.isFar && !muted) ctx.globalAlpha = FAR_TEXT_OPACITY;
  const width = ctx.measureText(label).width;
  const height = 13;
  const place = (x: number, y: number, penalty?: number) => ({
    x: Math.max(6, Math.min(cssWidth - width - 6, x)),
    y: Math.max(4, Math.min(cssHeight - height - 4, y)),
    penalty,
  });
  const { x, y } = chooseBestRectPlacement(
    [
      place(px + 10, py - 18),
      place(px - width / 2, py - 24, 4),
      place(px - width - 10, py - 18, 6),
      place(px + 10, py + 8, 8),
    ],
    width,
    height,
    occupiedPills ?? [],
  );
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.strokeStyle = 'rgba(6, 9, 17, 0.9)';
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  ctx.strokeText(label, x, y);
  ctx.fillStyle = '#f8fafc';
  ctx.fillText(label, x, y);
  occupiedPills?.push({ x: x - 2, y: y - 1, w: width + 4, h: height + 2 });
}

function tracePolygon(ctx: CanvasRenderingContext2D, points: readonly ScreenPoint[]): void {
  ctx.beginPath();
  points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.closePath();
}
