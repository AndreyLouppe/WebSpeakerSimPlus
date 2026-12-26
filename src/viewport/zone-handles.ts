// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** The handles of the selected zone in the plan: where they are, how they look and what a drag of one does. */

import { formatFixed, formatShort } from '../model/format-number.js';
import type { SceneObjectRef } from '../model/group-edit.js';
import type { ProjectStore } from '../model/project-store.js';
import type { AudienceSurface, ProjectScene } from '../model/project-types.js';
import { sectionDirection, wrapSectionAngle } from '../model/section-plane.js';
import {
  forwardZone,
  isArcZone,
  middleOf,
  moveZone,
  resolveZoneShape,
  withOrientation,
  worldToZone,
  zoneToWorld,
  type ZoneShape,
} from '../model/zone-geometry.js';
import { describeDepthChange } from '../model/zone-text.js';
import { legendBarCorner, traceRoundRect, type OccupiedPillRect } from './cad-grid-ruler.js';
import { layOutSectionLine, listDraggablePoints } from './section-line.js';
import {
  directionFrom,
  roundStep,
  screenToWorld,
  worldToScreen,
  type ScreenPoint2D,
  type ViewportCamera2D,
  type WorldPoint2D,
} from './viewport-coords.js';

/** `size` is a back corner: it sets the back width, or the sweep angle of a sector or a ring. */
export type ZoneHandlePart = 'move' | 'turn' | 'depth' | 'size';

/** A place on the zone as `middleOf` takes it; the ball of the rod stands `armPx` in front of it. */
interface HandleSpot {
  readonly share: number;
  readonly aside: number;
  readonly armPx: number;
}

/** One handle and where it is on the screen. */
export interface ZoneHandle {
  readonly part: ZoneHandlePart;
  readonly spot: HandleSpot;
  readonly at: ScreenPoint2D;
  readonly cursor: string;
  /** Whether Shift takes larger steps, and not the ruler. */
  readonly isAngle: boolean;
}

/** The handles of one zone, as they are drawn and as the pointer finds them. */
export interface ZoneHandleLayout {
  readonly zoneId: string;
  readonly orientationDeg: number;
  /** Where the rod begins. */
  readonly front: ScreenPoint2D;
  readonly handles: readonly ZoneHandle[];
  /** The value that the drag has reached, `Depth 12.40 m`. */
  readonly readout: string | null;
}

/** A drag of one handle. */
export interface ZoneDrag {
  readonly zoneId: string;
  readonly handle: ZoneHandle;
  readonly startPx: number;
  readonly startPy: number;
  /** The zone as it was at the press. */
  readonly pressed: AudienceSurface;
  /** The value of the handle at the press, and what the pointer reads there. */
  readonly value: number;
  readonly pointer: number;
  /** From the pointer to the front point, for a move. */
  readonly offset: WorldPoint2D;
  /** How far the pointer has turned since the press, also past half a turn. */
  turnedDeg: number;
  lastDeg: number;
  isDrag: boolean;
}

/** A handle is taken from farther than it is drawn, for a finger too. */
const HANDLE_HIT_PX = 14;
/** Two handles nearer than this would take each other's presses; so would an object and a handle. */
const CLEARANCE_PX = 2 * HANDLE_HIT_PX;
/** A shorter way is the wobble of a press. */
const MIN_DRAG_PX = 3;
const EDGE_GAP_PX = 10;
const HANDLE_RADIUS_PX = 6;
const STEP_M = 0.05;
const MIN_DEPTH_M = 0.5;

const onZone = (share: number, aside: number): HandleSpot => ({ share, aside, armPx: 0 });
const atFront = (armPx: number): HandleSpot => ({ share: 0, aside: 0, armPx });

/** Where each handle may stand, the best place first: the next one is for when something is in the way. */
const SPOTS = {
  move: [0, 0.4, -0.4, 0.8, -0.8].flatMap((aside) =>
    [0.5, 0.35, 0.65, 0.2, 0.8].map((share) => onZone(share, aside)),
  ),
  // A negative arm lies on the zone, for a front at the border of the view
  turn: [40, 56, 72, 96, 128, 160, -40, -56, -72, -96, -128, -160].map(atFront),
  depth: [0, 0.35, -0.35, 0.7, -0.7, 0.5, -0.5, 0.2, -0.2].map((aside) => onZone(1, aside)),
} as const;

/** The straight side of a right-angled zone stays, so its corner has nothing to change. */
function spotsOf(part: ZoneHandlePart, { kind, straightSide }: ZoneShape): readonly HandleSpot[] {
  if (part !== 'size') return SPOTS[part];
  if (kind !== 'right-trapezoid') return [onZone(1, 1), onZone(1, -1)];
  return [onZone(1, straightSide === 'left' ? -1 : 1)];
}

/** The most useful first: what finds no room is left out. */
const PARTS: readonly ZoneHandlePart[] = ['move', 'turn', 'depth', 'size'];

/**
 * The handles of the zone that is selected alone, or the one being dragged, which keeps its place on the zone.
 * They stand clear of what can be dragged there, and of each other. Null when there is none.
 */
export function layOutZoneHandles(
  scene: ProjectScene,
  selected: readonly SceneObjectRef[],
  camera: ViewportCamera2D,
  cssWidth: number,
  cssHeight: number,
  drag: ZoneDrag | null = null,
): ZoneHandleLayout | null {
  const only = selected.length === 1 && selected[0].kind === 'surface' ? selected[0].id : null;
  const zoneId = drag?.zoneId ?? only;
  const zone = scene.surfaces.find(({ id }) => id === zoneId);
  if (!zone || (!zone.enabled && !drag)) return null;
  const shape = resolveZoneShape(zone);
  const onScreen = ({ x, y }: { readonly x: number; readonly y: number }): ScreenPoint2D =>
    worldToScreen(camera, cssWidth, cssHeight, x, y);
  const placeOf = ({ share, aside, armPx }: HandleSpot): ScreenPoint2D =>
    onScreen(
      armPx === 0
        ? middleOf(zone, share, aside)
        : zoneToWorld(zone, -armPx / camera.pixelsPerMeter, 0),
    );
  const layout = {
    zoneId: zone.id,
    orientationDeg: shape.orientationDeg,
    front: onScreen(shape.front),
  };
  if (drag) {
    const handle = { ...drag.handle, at: placeOf(drag.handle.spot) };
    return {
      ...layout,
      handles: [handle],
      readout: drag.isDrag ? describeValue(zone, drag) : null,
    };
  }

  const taken = listDraggablePoints(scene).map(([x, y]) => onScreen({ x, y }));
  // Without the measured width of its label, so that the pointer finds the handles where they are drawn
  const line = layOutSectionLine(scene, camera, cssWidth, cssHeight);
  if (line) taken.push(line.handle);
  const legend = legendBarCorner(true);
  const isFree = ({ px, py }: ScreenPoint2D): boolean =>
    px >= EDGE_GAP_PX &&
    px <= cssWidth - EDGE_GAP_PX &&
    py >= EDGE_GAP_PX &&
    py <= cssHeight - EDGE_GAP_PX &&
    !(px > cssWidth - legend.width && py > cssHeight - legend.height) &&
    !(line && distanceToRect(line.pill, px, py) < HANDLE_HIT_PX) &&
    isClearOf(taken, { px, py });
  const isInView = ({ px, py }: ScreenPoint2D): boolean =>
    px >= 0 && px <= cssWidth && py >= 0 && py <= cssHeight;

  const handles: ZoneHandle[] = [];
  const isClearOfHandles = (at: ScreenPoint2D): boolean =>
    isClearOf(
      handles.map((handle) => handle.at),
      at,
    );
  for (const part of PARTS) {
    // A zone without a depth has no direction
    if (part !== 'move' && !(shape.depthM > 0)) continue;
    let places = spotsOf(part, shape).map((spot) => ({ spot, at: placeOf(spot) }));
    // Beside the middle of the back, the depth keeps off the corners: there it would be taken for the width
    if (part === 'depth') {
      const corners = spotsOf('size', shape).map(placeOf);
      places = places.filter(({ spot, at }) => spot.aside === 0 || isClearOf(corners, at));
    }
    // Under a crowd of microphones, the zone can still be moved by the rim of its handle
    // The depth and the turn have places to spare: one too near another handle is no place
    const hasSpares = part === 'turn' || part === 'depth';
    const place =
      places.find(({ at }) => isFree(at) && (!hasSpares || isClearOfHandles(at))) ??
      (part === 'move' && isInView(places[0].at) ? places[0] : undefined);
    // On a small zone, a handle that went aside for another one would be taken for a third
    if (!place || !isClearOfHandles(place.at)) continue;
    const isAngle = part === 'turn' || (part === 'size' && isArcZone(shape));
    handles.push({ part, ...place, isAngle, cursor: cursorOf(part, shape, place.spot) });
  }
  return { ...layout, handles, readout: null };
}

/** The handle under the pointer: the nearest one. */
export function hitZoneHandle(
  layout: ZoneHandleLayout | null,
  px: number,
  py: number,
): ZoneHandle | null {
  const distanceTo = ({ at }: ZoneHandle): number => Math.hypot(px - at.px, py - at.py);
  const [nearest] = [...(layout?.handles ?? [])].sort((a, b) => distanceTo(a) - distanceTo(b));
  return nearest && distanceTo(nearest) <= HANDLE_HIT_PX ? nearest : null;
}

/** Begins at a press on a handle. */
export function pressZoneHandle(
  store: ProjectStore,
  zoneId: string,
  handle: ZoneHandle,
  pointer: { readonly px: number; readonly py: number; readonly world: WorldPoint2D },
): ZoneDrag | null {
  const zone = findZone(store, zoneId);
  if (!zone) return null;
  const { px, py, world } = pointer;
  const { front } = resolveZoneShape(zone);
  return {
    zoneId,
    handle,
    startPx: px,
    startPy: py,
    pressed: zone,
    value: valueOf(zone, handle.part),
    pointer: readPointer(zone, handle, world),
    offset: { u: front.x - world.u, v: front.y - world.v },
    turnedDeg: 0,
    lastDeg: directionFrom(pivotOf(zone, handle.part), world),
    isDrag: false,
  };
}

/** Takes the zone to where the pointer is. */
export function dragZone(
  store: ProjectStore,
  drag: ZoneDrag,
  camera: ViewportCamera2D,
  cssWidth: number,
  cssHeight: number,
  px: number,
  py: number,
  isShift: boolean,
): void {
  const zone = findZone(store, drag.zoneId);
  drag.isDrag ||= Math.hypot(px - drag.startPx, py - drag.startPy) >= MIN_DRAG_PX;
  if (!zone || !drag.isDrag) return;
  const world = screenToWorld(camera, cssWidth, cssHeight, px, py);
  const { part, isAngle, spot } = drag.handle;
  const edit = (change: (zone: AudienceSurface) => AudienceSurface): void =>
    store.editSurface(drag.zoneId, change, `drag-zone-${part}-${drag.zoneId}`);

  if (part === 'move') {
    const { front } = resolveZoneShape(zone);
    const x = roundStep(world.u + drag.offset.u, STEP_M) - front.x;
    const y = roundStep(world.v + drag.offset.v, STEP_M) - front.y;
    if (x !== 0 || y !== 0) edit((from) => moveZone(from, { x, y, z: 0 }));
    return;
  }

  let next: number;
  if (isAngle) {
    const direction = directionFrom(pivotOf(zone, part), world);
    drag.turnedDeg += wrapSectionAngle(direction - drag.lastDeg);
    drag.lastDeg = direction;
    // Both sides of an arc go apart by as much
    const by = part === 'turn' ? drag.turnedDeg : 2 * spot.aside * drag.turnedDeg;
    // In steps from the angle at the press; with Shift, to the multiples of 15°
    const angle = isShift ? roundStep(drag.value + by, 15) : drag.value + roundStep(by, 1);
    next = part === 'turn' ? wrapSectionAngle(angle) : Math.min(360, Math.max(1, angle));
  } else {
    const by = readPointer(zone, drag.handle, world) - drag.pointer;
    next = Math.max(part === 'depth' ? MIN_DEPTH_M : 0, roundStep(drag.value + by, STEP_M));
  }
  if (next === valueOf(zone, part)) return;
  edit((from) => {
    if (part === 'turn') return withOrientation(from, next);
    const forward = forwardZone(from);
    if (part === 'depth') return { ...forward, xEnd: forward.xStart + next };
    return isAngle ? { ...forward, sweepDeg: next } : { ...forward, widthEnd: next };
  });
}

/** The handles of the selected zone, under the objects that come before them. */
export function drawZoneHandles(
  ctx: CanvasRenderingContext2D,
  { handles, front, orientationDeg }: ZoneHandleLayout,
  occupiedPills: OccupiedPillRect[],
): void {
  const { x, y } = sectionDirection({ angleDeg: orientationDeg });
  const strokePath = (color: string, width: number, points: readonly ScreenPoint2D[]): void => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    points.forEach(({ px, py }, i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
    ctx.stroke();
  };
  ctx.save();
  for (const { part, at } of handles) {
    if (part === 'turn') {
      strokePath('rgba(6, 9, 17, 0.75)', 4.5, [front, at]);
      strokePath('#f8fafc', 1.8, [front, at]);
    }
    /** `a` along the zone and `l` to its left, in pixels from the handle. */
    const beside = (a: number, l: number): ScreenPoint2D => ({
      px: at.px + a * x - l * y,
      py: at.py - a * y - l * x,
    });
    const r = HANDLE_RADIUS_PX;
    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#060911';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    if (part === 'move' || part === 'turn') {
      ctx.arc(at.px, at.py, part === 'move' ? r + 4 : r, 0, Math.PI * 2);
    } else {
      // A bar across the way that it goes: along the back, or along the side
      const [a, l] = part === 'depth' ? [r - 2, r + 3] : [r - 1, r - 1];
      const corners = [beside(-a, -l), beside(a, -l), beside(a, l), beside(-a, l)];
      corners.forEach(({ px, py }, i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
      ctx.closePath();
    }
    ctx.fill();
    ctx.stroke();
    if (part === 'move') {
      // Four arrows, upright on a turned zone too: at an angle, the cross would mean "close"
      for (const [ex, ey] of [
        [1, 0],
        [0, 1],
        [-1, 0],
        [0, -1],
      ]) {
        const from = (a: number, l: number): ScreenPoint2D => ({
          px: at.px + a * ex - l * ey,
          py: at.py + a * ey + l * ex,
        });
        strokePath('#060911', 1.4, [at, from(r + 1, 0)]);
        strokePath('#060911', 1.4, [from(r - 1.5, -2.5), from(r + 1, 0), from(r - 1.5, 2.5)]);
      }
    }
    const half = r + 5;
    occupiedPills.push({ x: at.px - half, y: at.py - half, w: 2 * half, h: 2 * half });
  }
  ctx.restore();
}

/** The value reached, beside the handle and over everything. */
export function drawZoneReadout(
  ctx: CanvasRenderingContext2D,
  { handles, readout }: ZoneHandleLayout,
  cssWidth: number,
  cssHeight: number,
): void {
  if (!readout) return;
  const { px, py } = handles[0].at;
  ctx.save();
  ctx.font = 'bold 11px ui-monospace, SFMono-Regular, Menlo, monospace';
  const [w, h] = [ctx.measureText(readout).width + 14, 22];
  const x = Math.max(6, Math.min(cssWidth - w - 6, px - w / 2));
  // Above, where no finger covers it
  const above = py - HANDLE_HIT_PX - 14 - h;
  const y = Math.min(cssHeight - h - 6, above >= 6 ? above : Math.max(6, py + HANDLE_HIT_PX + 14));
  ctx.fillStyle = 'rgba(6, 9, 17, 0.92)';
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  traceRoundRect(ctx, x, y, w, h, 5);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#f8fafc';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(readout, x + w / 2, y + h / 2);
  ctx.restore();
}

function findZone(store: ProjectStore, zoneId: string): AudienceSurface | undefined {
  return store.scene.surfaces.find(({ id }) => id === zoneId);
}

/** What the handle sets. */
function valueOf(zone: AudienceSurface, part: ZoneHandlePart): number {
  const shape = resolveZoneShape(zone);
  if (part === 'turn') return shape.orientationDeg;
  if (part === 'depth') return shape.depthM;
  if (part === 'size') return isArcZone(shape) ? shape.sweepDeg : shape.widthEnd;
  return 0;
}

/** What a length would be with its handle at the pointer, up to a constant. */
function readPointer(
  zone: AudienceSurface,
  { part, spot }: ZoneHandle,
  { u, v }: WorldPoint2D,
): number {
  const shape = resolveZoneShape(zone);
  const place = worldToZone(zone, u, v);
  if (part === 'size') {
    // Of a right-angled zone, only this side moves; of the other, both
    return place.v * spot.aside * (shape.kind === 'right-trapezoid' ? 1 : 2);
  }
  // Pulled through the corner of a sector to its other side, the zone does not grow again
  const { front } = shape;
  const back = middleOf(zone, 1, spot.aside);
  const isBeyond =
    (u - front.x) * (back.x - front.x) + (v - front.y) * (back.y - front.y) < 0 && place.d > 0;
  return isBeyond ? 0 : place.d;
}

/** What a turn goes around: the front point, or for a sweep the center of the arcs. */
function pivotOf(zone: AudienceSurface, part: ZoneHandlePart): WorldPoint2D {
  const { x, y } =
    part === 'size'
      ? zoneToWorld(zone, -resolveZoneShape(zone).innerRadiusM, 0)
      : resolveZoneShape(zone).front;
  return { u: x, v: y };
}

function describeValue(zone: AudienceSurface, drag: ZoneDrag): string {
  const {
    handle: { part, isAngle },
  } = drag;
  const { front } = resolveZoneShape(zone);
  if (part === 'move')
    return `Front X ${formatFixed(front.x, 2)} m, Y ${formatFixed(front.y, 2)} m`;
  const value = valueOf(zone, part);
  if (part === 'turn') return `Direction ${formatShort(value)}°`;
  if (part === 'depth') {
    return `Depth ${formatFixed(value, 2)} m${describeDepthChange(drag.pressed, zone)}`;
  }
  return isAngle ? `Sweep angle ${formatShort(value)}°` : `Back width ${formatFixed(value, 2)} m`;
}

function cursorOf(part: ZoneHandlePart, shape: ZoneShape, { aside }: HandleSpot): string {
  if (part === 'move') return 'move';
  if (part === 'turn') return 'grab';
  const outwards = isArcZone(shape) ? (aside * shape.sweepDeg) / 2 : 0;
  const angle = shape.orientationDeg + outwards + (part === 'size' ? 90 : 0);
  const eighth = ((Math.round(angle / 45) % 4) + 4) % 4;
  return ['ew-resize', 'nesw-resize', 'ns-resize', 'nwse-resize'][eighth];
}

function isClearOf(others: readonly ScreenPoint2D[], { px, py }: ScreenPoint2D): boolean {
  return others.every((other) => Math.hypot(other.px - px, other.py - py) >= CLEARANCE_PX);
}

function distanceToRect({ x, y, w, h }: OccupiedPillRect, px: number, py: number): number {
  return Math.hypot(Math.max(x - px, 0, px - x - w), Math.max(y - py, 0, py - y - h));
}
