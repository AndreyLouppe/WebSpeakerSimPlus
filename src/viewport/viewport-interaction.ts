// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Hit-testing and interactive drag/aim/pan/ruler gesture state machine for
 * Plan and Side Section viewports (`src/viewport/viewport-interaction.ts`).
 */

import { getBuiltinSpeakerMap } from '../library/builtin-speakers.js';
import type { SpeakerDefinition } from '../library/speaker-schema.js';
import { lowestLineArrayZ } from '../model/group-edit.js';
import { readLineArrays } from '../model/line-arrays.js';
import type { ProjectStore } from '../model/project-store.js';
import type { LineArrayInstance, ProjectScene } from '../model/project-types.js';
import { formatFixed } from '../model/format-number.js';
import {
  facingInSection,
  moveInView,
  placeInView,
  resolveSectionPlane,
  sectionDirection,
  wrapSectionAngle,
  type SectionPlane,
} from '../model/section-plane.js';
import { worldToZone } from '../model/zone-geometry.js';
import { RAD_TO_DEG, type Vec3 } from '../physics/transform3d.js';
import { hasAimHandle } from './cad-entity-painter.js';
import {
  getAimHandleWorldPoint,
  type RulerOverlayState,
  type ViewportMode,
} from './canvas-cad-painter.js';
import {
  becomesDrag,
  dragGroup,
  finishClick,
  pressInGroup,
  type PendingPress,
} from './group-gestures.js';
import {
  dragPicture,
  finishPicturePress,
  pressOnPicture,
  type PicturePress,
} from './layout-picture-gestures.js';
import { hitLineArray, pointerAngleDeg } from './line-array-layout.js';
import { hitSectionLine, layOutSectionLine } from './section-line.js';
import {
  directionFrom,
  panCameraByPixels,
  roundStep,
  screenToWorld,
  worldToScreen,
  type ScreenPoint2D,
  type ViewportCamera2D,
  type WorldPoint2D,
} from './viewport-coords.js';
import {
  dragZone,
  hitZoneHandle,
  layOutZoneHandles,
  pressZoneHandle,
  type ZoneDrag,
  type ZoneHandle,
  type ZoneHandleLayout,
} from './zone-handles.js';

/** Discriminated hit-test result for interactive CAD entities in the viewport. */
export type HitTarget =
  | { readonly kind: 'aim-handle'; readonly sourceId: string }
  | { readonly kind: 'point-source'; readonly id: string }
  | { readonly kind: 'sub-array'; readonly id: string }
  | { readonly kind: 'line-array'; readonly id: string }
  | { readonly kind: 'line-array-handle'; readonly id: string }
  | { readonly kind: 'virtual-mic'; readonly id: string }
  | { readonly kind: 'zone-handle'; readonly zoneId: string; readonly handle: ZoneHandle }
  | { readonly kind: 'slice-line' }
  | { readonly kind: 'slice-handle' }
  | { readonly kind: 'surface'; readonly id: string };

/**
 * Hit-tests CAD handles, entities, section slice line, and surfaces at `(px, py)`. `zoneHandles`: those of the
 * selected zone, as they are drawn. `speakerMap`: the loudspeakers that set the size of the line arrays.
 */
export function hitTestViewport(
  mode: ViewportMode,
  scene: ProjectScene,
  camera: ViewportCamera2D,
  cssWidth: number,
  cssHeight: number,
  px: number,
  py: number,
  zoneHandles: ZoneHandleLayout | null = null,
  speakerMap: ReadonlyMap<string, SpeakerDefinition> = getBuiltinSpeakerMap(),
): HitTarget | null {
  const hitRadiusPx = 12;
  const plane = resolveSectionPlane(scene);
  const onScreen = (position: Vec3): ScreenPoint2D => {
    const { u, v } = placeInView(mode, plane, position);
    return worldToScreen(camera, cssWidth, cssHeight, u, v);
  };

  const view = { mode, speakerMap, camera, cssWidth, cssHeight };

  // 1. Aim Handles of Point Sources and Line Arrays (highest priority for easy aiming)
  for (const ps of scene.pointSources) {
    if (!hasAimHandle(mode, ps.orientation, plane)) continue;
    const hw = getAimHandleWorldPoint(mode, ps.position, ps.orientation, plane);
    const hs = worldToScreen(camera, cssWidth, cssHeight, hw.u, hw.v);
    if (Math.hypot(px - hs.px, py - hs.py) <= hitRadiusPx) {
      return { kind: 'aim-handle', sourceId: ps.id };
    }
  }

  const turned = hitLineArray(scene, view, px, py, 'handle');
  if (turned) return { kind: 'line-array-handle', id: turned.id };

  // 2. Virtual Microphones
  for (const mic of scene.virtualMics) {
    if (!mic.enabled) continue;
    const ms = onScreen(mic.position);
    if (Math.hypot(px - ms.px, py - ms.py) <= hitRadiusPx) {
      return { kind: 'virtual-mic', id: mic.id };
    }
  }

  // 3. Point Source Bodies
  for (const ps of scene.pointSources) {
    const ss = onScreen(ps.position);
    if (Math.hypot(px - ss.px, py - ss.py) <= hitRadiusPx + 2) {
      return { kind: 'point-source', id: ps.id };
    }
  }

  // 4. Line Arrays, by any of their boxes, which are drawn over the subwoofers
  const lineArray = hitLineArray(scene, view, px, py, 'box');
  if (lineArray) return { kind: 'line-array', id: lineArray.id };

  // 5. Subwoofer Array Origins
  for (const sa of scene.subArrays) {
    const sas = onScreen(sa.origin);
    if (Math.hypot(px - sas.px, py - sas.py) <= hitRadiusPx + 2) {
      return { kind: 'sub-array', id: sa.id };
    }
  }

  // 6. Handles of the selected Zone (Plan View)
  const handle = hitZoneHandle(zoneHandles, px, py);
  if (zoneHandles && handle) return { kind: 'zone-handle', zoneId: zoneHandles.zoneId, handle };

  // 7. Line of the Section (Plan View)
  if (mode === 'plan') {
    const layout = layOutSectionLine(scene, camera, cssWidth, cssHeight);
    const part = hitSectionLine(layout, px, py);
    if (part) return { kind: part === 'handle' ? 'slice-handle' : 'slice-line' };
  }

  // 8. Audience / Stage Surfaces (Plan View interior click)
  if (mode === 'plan') {
    const wp = screenToWorld(camera, cssWidth, cssHeight, px, py);
    for (let i = scene.surfaces.length - 1; i >= 0; i--) {
      const sf = scene.surfaces[i];
      if (!sf.enabled) continue;
      if (worldToZone(sf, wp.u, wp.v).isInside) return { kind: 'surface', id: sf.id };
    }
  }

  return null;
}

type ActiveGesture =
  | { readonly kind: 'press'; readonly press: PendingPress; lastPx: number; lastPy: number }
  | { readonly kind: 'pan'; lastPx: number; lastPy: number }
  | { readonly kind: 'picture'; readonly press: PicturePress }
  | { readonly kind: 'ruler'; start: WorldPoint2D }
  | {
      readonly kind: 'drag-point-source';
      readonly id: string;
      readonly offsetU: number;
      readonly offsetV: number;
    }
  | { readonly kind: 'aim-point-source'; readonly id: string }
  | { readonly kind: 'drag-zone'; readonly drag: ZoneDrag }
  | {
      readonly kind: 'drag-sub-array';
      readonly id: string;
      readonly offsetU: number;
      readonly offsetV: number;
    }
  | {
      readonly kind: 'drag-line-array';
      readonly id: string;
      readonly offsetU: number;
      readonly offsetV: number;
      readonly press: ShortPress;
    }
  | {
      readonly kind: 'turn-line-array';
      readonly id: string;
      /** The angle at the press, and the direction of the pointer seen from the reference point. */
      readonly angleDeg: number;
      readonly pointerDeg: number;
      readonly press: ShortPress;
    }
  | {
      readonly kind: 'drag-mic';
      readonly id: string;
      readonly offsetU: number;
      readonly offsetV: number;
    }
  | {
      readonly kind: 'drag-slice';
      readonly start: WorldPoint2D;
      /** The plane at the press: the line moves away from there at right angles to itself. */
      readonly plane: SectionPlane;
      readonly press: ShortPress;
    }
  /** `offsetDeg`: from the direction of the pointer, seen from the point of the plane, to the angle. */
  | {
      readonly kind: 'turn-slice';
      /** The angle at the press, and the direction of the pointer seen from the point of the plane. */
      readonly angleDeg: number;
      readonly pointerDeg: number;
      readonly press: ShortPress;
    };

/** A press on the line of the section or on a line array, which is no drag until the pointer has moved. */
interface ShortPress {
  readonly px: number;
  readonly py: number;
  isDrag: boolean;
}

/** A smaller way is the wobble of a press, which would free an attached section or move an array. */
const MIN_DRAG_PX = 3;

/** Stateful pointer gesture controller for panning, entity dragging, aiming, and ruler measurement. */
export class ViewportGestureController {
  private gesture: ActiveGesture | null = null;
  /** The object that the section follows, as it was at the press on the section view. */
  private followed: { at: Vec3; plane: SectionPlane; hasMoved: boolean } | null = null;
  public rulerToolActive = false;
  public rulerOverlay: RulerOverlayState | null = null;

  constructor(
    private readonly mode: ViewportMode,
    private readonly store: ProjectStore,
    private readonly onCameraChange: (nextCam: ViewportCamera2D) => void,
    private readonly onOverlayDirty: () => void,
  ) {}

  public get isDragging(): boolean {
    return this.gesture !== null;
  }

  /**
   * The handles of the zone that is selected alone, in the plan. While `Select several` is on, a press adds or
   * takes away, so there are none.
   */
  public layOutZoneHandles(
    camera: ViewportCamera2D,
    cssWidth: number,
    cssHeight: number,
  ): ZoneHandleLayout | null {
    const { scene, selectedObjects, selectSeveral } = this.store;
    const drag = this.gesture?.kind === 'drag-zone' ? this.gesture.drag : null;
    if (this.mode !== 'plan' || (selectSeveral && !drag)) return null;
    return layOutZoneHandles(scene, selectedObjects, camera, cssWidth, cssHeight, drag);
  }

  /**
   * How far the object that the section follows was moved since the press on the section view, which
   * moves along with it: `moved 1.00 m along, 0.20 m up`. Null while it is where it was.
   */
  public get movedText(): string | null {
    const from = this.gesture ? this.followed : null;
    const now = from && findFollowed(this.store.scene);
    if (!from || !now) return null;
    const u = sectionDirection(from.plane);
    const along = (now.x - from.at.x) * u.x + (now.y - from.at.y) * u.y;
    const up = now.z - from.at.z;
    from.hasMoved ||= Math.hypot(along, up) > 1e-6;
    if (!from.hasMoved) return null;
    return `moved ${formatFixed(along, 2)} m along, ${formatFixed(up, 2)} m up`;
  }

  public onPointerDown(
    ev: PointerEvent,
    camera: ViewportCamera2D,
    cssWidth: number,
    cssHeight: number,
    px: number,
    py: number,
  ): void {
    const worldPt = screenToWorld(camera, cssWidth, cssHeight, px, py);
    const at = this.mode === 'section' ? findFollowed(this.store.scene) : null;
    this.followed = at && { at, plane: resolveSectionPlane(this.store.scene), hasMoved: false };
    // With Ctrl or Cmd, a press concerns the zone, not its handle
    const isAdding = ev.ctrlKey || ev.metaKey;
    const hit = hitTestViewport(
      this.mode,
      this.store.scene,
      camera,
      cssWidth,
      cssHeight,
      px,
      py,
      isAdding ? null : this.layOutZoneHandles(camera, cssWidth, cssHeight),
      this.store.getSpeakerMap(),
    );

    // Shift is for the ruler, except on a handle that turns, which it does in larger steps
    const isTurning =
      hit?.kind === 'slice-handle' || (hit?.kind === 'zone-handle' && hit.handle.isAngle);
    if (this.rulerToolActive || (ev.shiftKey && !isTurning)) {
      this.gesture = { kind: 'ruler', start: worldPt };
      this.rulerOverlay = { start: worldPt, end: worldPt };
      this.onOverlayDirty();
      return;
    }

    if (ev.button === 1 || ev.altKey) {
      this.gesture = { kind: 'pan', lastPx: px, lastPy: py };
      return;
    }

    const pointer = { px, py, world: worldPt };
    const picturePress = pressOnPicture(this.store, this.mode, hit, ev, pointer);
    if (picturePress) {
      this.gesture = { kind: 'picture', press: picturePress };
      this.store.holdTransaction();
      return;
    }

    if (!hit) {
      this.gesture = { kind: 'pan', lastPx: px, lastPy: py };
      return;
    }

    const press = pressInGroup(this.store, this.mode, hit, ev, pointer);
    if (press) {
      if (press !== 'done') this.gesture = { kind: 'press', press, lastPx: px, lastPy: py };
      return;
    }

    switch (hit.kind) {
      case 'aim-handle': {
        this.store.setSelection({ kind: 'point-source', id: hit.sourceId });
        this.gesture = { kind: 'aim-point-source', id: hit.sourceId };
        return;
      }
      case 'point-source': {
        this.store.setSelection({ kind: 'point-source', id: hit.id });
        const ps = this.store.scene.pointSources.find((p) => p.id === hit.id);
        if (!ps) return;
        this.gesture = {
          kind: 'drag-point-source',
          id: hit.id,
          ...this.offsetFrom(worldPt, ps.position),
        };
        return;
      }
      case 'sub-array': {
        this.store.setSelection({ kind: 'sub-array', id: hit.id });
        const sa = this.store.scene.subArrays.find((s) => s.id === hit.id);
        if (!sa) return;
        this.gesture = {
          kind: 'drag-sub-array',
          id: hit.id,
          ...this.offsetFrom(worldPt, sa.origin),
        };
        return;
      }
      case 'line-array':
      case 'line-array-handle': {
        this.store.setSelection({ kind: 'line-array', id: hit.id });
        const la = readLineArrays(this.store.scene).find(({ id }) => id === hit.id);
        if (!la) return;
        const press = { px, py, isDrag: false };
        if (hit.kind === 'line-array') {
          const offset = this.offsetFrom(worldPt, la.position);
          this.gesture = { kind: 'drag-line-array', id: hit.id, ...offset, press };
        } else {
          const plane = resolveSectionPlane(this.store.scene);
          const pointerDeg = pointerAngleDeg(this.mode, plane, la, worldPt);
          if (pointerDeg === null) return;
          const angleDeg = this.mode === 'plan' ? la.azimuthDeg : la.tiltDeg;
          this.gesture = { kind: 'turn-line-array', id: hit.id, angleDeg, pointerDeg, press };
        }
        this.store.holdTransaction();
        return;
      }
      case 'virtual-mic': {
        this.store.setSelection({ kind: 'virtual-mic', id: hit.id });
        const mic = this.store.scene.virtualMics.find((m) => m.id === hit.id);
        if (!mic) return;
        this.gesture = {
          kind: 'drag-mic',
          id: hit.id,
          ...this.offsetFrom(worldPt, mic.position),
        };
        return;
      }
      case 'zone-handle': {
        const drag = pressZoneHandle(this.store, hit.zoneId, hit.handle, pointer);
        if (!drag) return;
        this.gesture = { kind: 'drag-zone', drag };
        this.store.holdTransaction();
        return;
      }
      case 'slice-line': {
        const plane = resolveSectionPlane(this.store.scene);
        const press = { px, py, isDrag: false };
        this.gesture = { kind: 'drag-slice', start: worldPt, plane, press };
        this.store.holdTransaction();
        return;
      }
      case 'slice-handle': {
        const plane = resolveSectionPlane(this.store.scene);
        this.gesture = {
          kind: 'turn-slice',
          angleDeg: plane.angleDeg,
          pointerDeg: directionFrom(pointOf(plane), worldPt),
          press: { px, py, isDrag: false },
        };
        this.store.holdTransaction();
        return;
      }
      case 'surface':
        return; // `pressInGroup` follows every press in a zone
    }
  }

  private offsetFrom(pointer: WorldPoint2D, position: Vec3): { offsetU: number; offsetV: number } {
    const { u, v } = placeInView(this.mode, resolveSectionPlane(this.store.scene), position);
    return { offsetU: u - pointer.u, offsetV: v - pointer.v };
  }

  /**
   * Where the object at `position` goes when the pointer is at `pointer`. The plane is read again each
   * time: one that follows the object has moved with it, and so has the view.
   */
  private dragTo(
    position: Vec3,
    pointer: WorldPoint2D,
    { offsetU, offsetV }: { readonly offsetU: number; readonly offsetV: number },
    lowestZ = 0.05,
  ): Vec3 {
    const u = roundStep(pointer.u + offsetU, 0.05);
    const v = roundStep(pointer.v + offsetV, 0.05);
    const isSection = this.mode === 'section';
    return moveInView(this.mode, resolveSectionPlane(this.store.scene), position, {
      u,
      v: isSection ? Math.max(lowestZ, v) : v,
    });
  }

  public onPointerMove(
    camera: ViewportCamera2D,
    cssWidth: number,
    cssHeight: number,
    px: number,
    py: number,
    ev: Pick<PointerEvent, 'shiftKey'> = { shiftKey: false },
  ): void {
    const g = this.gesture;
    if (!g) return;

    if (g.kind === 'press' && !becomesDrag(g.press, px, py)) return;

    if (g.kind === 'pan' || (g.kind === 'press' && g.press.drag === 'pan')) {
      const dx = px - g.lastPx;
      const dy = py - g.lastPy;
      g.lastPx = px;
      g.lastPy = py;
      this.onCameraChange(panCameraByPixels(camera, dx, dy));
      return;
    }

    if (g.kind === 'drag-zone') {
      dragZone(this.store, g.drag, camera, cssWidth, cssHeight, px, py, ev.shiftKey);
      return;
    }

    const worldPt = screenToWorld(camera, cssWidth, cssHeight, px, py);
    if (
      g.kind === 'drag-slice' ||
      g.kind === 'turn-slice' ||
      g.kind === 'drag-line-array' ||
      g.kind === 'turn-line-array'
    ) {
      g.press.isDrag ||= Math.hypot(px - g.press.px, py - g.press.py) >= MIN_DRAG_PX;
      if (!g.press.isDrag) return;
    }

    switch (g.kind) {
      case 'press': {
        dragGroup(this.store, this.mode, g.press, worldPt);
        return;
      }
      case 'picture': {
        dragPicture(this.store, g.press, px, py, worldPt);
        return;
      }
      case 'ruler': {
        this.rulerOverlay = { start: g.start, end: worldPt };
        this.onOverlayDirty();
        return;
      }
      case 'drag-slice': {
        const { plane, start } = g;
        if (plane.angleDeg === 0) {
          this.store.setSliceYM(roundStep(worldPt.v, 0.1), 'drag-slice-y');
          return;
        }
        const u = sectionDirection(plane);
        const step = roundStep((worldPt.v - start.v) * u.x - (worldPt.u - start.u) * u.y, 0.1);
        this.store.setSectionPlane(
          {
            throughXM: roundStep(plane.xM - step * u.y, 0.001),
            sliceYM: roundStep(plane.yM + step * u.x, 0.001),
          },
          'drag-slice-y',
        );
        return;
      }
      case 'turn-slice': {
        const plane = resolveSectionPlane(this.store.scene);
        const by = wrapSectionAngle(directionFrom(pointOf(plane), worldPt) - g.pointerDeg);
        // In steps from the angle at the press; with Shift, to the multiples of 15°
        const turned = wrapSectionAngle(
          ev.shiftKey ? roundStep(g.angleDeg + by, 15) : g.angleDeg + roundStep(by, 1),
        );
        if (turned === plane.angleDeg) return;
        this.store.setSectionPlane({ angleDeg: turned }, 'turn-slice');
        return;
      }
      case 'drag-point-source': {
        const ps = this.store.scene.pointSources.find((p) => p.id === g.id);
        if (!ps) return;
        const position = this.dragTo(ps.position, worldPt, g);
        this.store.updatePointSource(g.id, { position }, `drag-ps-${g.id}`);
        return;
      }
      case 'aim-point-source': {
        const ps = this.store.scene.pointSources.find((p) => p.id === g.id);
        if (!ps) return;
        const plane = resolveSectionPlane(this.store.scene);
        const at = placeInView(this.mode, plane, ps.position);
        // The section shows the aim of a source that is turned out of the plane shortened
        const facing =
          this.mode === 'section' ? facingInSection(plane, ps.orientation.azimuthDeg) : 1;
        const du = (worldPt.u - at.u) / facing;
        const dv = worldPt.v - at.v;
        if (Math.hypot(du, dv) < 0.15) return;
        const angleDeg = roundStep(Math.atan2(dv, du) * RAD_TO_DEG, 0.5);
        const orientation =
          this.mode === 'plan'
            ? { ...ps.orientation, azimuthDeg: angleDeg }
            : { ...ps.orientation, tiltDeg: Math.max(-85, Math.min(85, angleDeg)) };
        this.store.updatePointSource(g.id, { orientation }, `aim-ps-${g.id}`);
        return;
      }
      case 'drag-sub-array': {
        const sa = this.store.scene.subArrays.find((s) => s.id === g.id);
        if (!sa) return;
        const origin = this.dragTo(sa.origin, worldPt, g);
        this.store.updateSubArray(g.id, { origin }, `drag-sa-${g.id}`);
        return;
      }
      case 'drag-line-array': {
        const la = readLineArrays(this.store.scene).find(({ id }) => id === g.id);
        if (!la) return;
        const position = this.dragTo(la.position, worldPt, g, lowestLineArrayZ(la));
        this.store.updateLineArray(g.id, { position }, `drag-la-${g.id}`);
        return;
      }
      case 'turn-line-array': {
        const la = readLineArrays(this.store.scene).find(({ id }) => id === g.id);
        if (la) this.turnLineArray(la, g, worldPt);
        return;
      }
      case 'drag-mic': {
        const mic = this.store.scene.virtualMics.find((m) => m.id === g.id);
        if (!mic) return;
        const position = this.dragTo(mic.position, worldPt, g);
        this.store.updateVirtualMic(g.id, { position }, `drag-mic-${g.id}`);
        return;
      }
    }
  }

  /** Turns with the pointer, from the angle at the press: the array does not leap to a pointer beside its handle. */
  private turnLineArray(
    la: LineArrayInstance,
    from: { readonly angleDeg: number; readonly pointerDeg: number },
    pointer: WorldPoint2D,
  ): void {
    const plane = resolveSectionPlane(this.store.scene);
    const pointerDeg = pointerAngleDeg(this.mode, plane, la, pointer);
    if (pointerDeg === null) return;
    const by = wrapSectionAngle(pointerDeg - from.pointerDeg);
    const turned = roundStep(from.angleDeg + by, 0.5);
    const patch =
      this.mode === 'plan'
        ? { azimuthDeg: wrapSectionAngle(turned) }
        : { tiltDeg: Math.max(-90, Math.min(90, turned)) };
    this.store.updateLineArray(la.id, patch, `turn-la-${la.id}`);
  }

  public onPointerUp(): void {
    if (this.gesture?.kind === 'press' && !this.gesture.press.isDrag) {
      finishClick(this.store, this.gesture.press);
    }
    if (this.gesture?.kind === 'picture') finishPicturePress(this.store, this.gesture.press);
    this.onPointerCancel();
  }

  /** Ends the gesture where it is, without the click that a release would be. */
  public onPointerCancel(): void {
    if (this.gesture) {
      const hadReadout = this.gesture.kind === 'drag-zone';
      this.gesture = null;
      this.store.endTransaction();
      if (hadReadout) this.onOverlayDirty();
    }
  }

  public clearRuler(): void {
    this.rulerOverlay = null;
    this.onOverlayDirty();
  }
}

/** Place of the object that the section follows; a zone cannot be dragged in the section. */
function findFollowed(scene: ProjectScene): Vec3 | null {
  const { attachedTo } = resolveSectionPlane(scene);
  const byId = <T extends { readonly id: string }>(items: readonly T[]): T | undefined =>
    items.find(({ id }) => id === attachedTo?.id);
  if (attachedTo?.kind === 'source') return byId(scene.pointSources)?.position ?? null;
  if (attachedTo?.kind === 'array') return byId(scene.subArrays)?.origin ?? null;
  if (attachedTo?.kind === 'line-array') return byId(readLineArrays(scene))?.position ?? null;
  if (attachedTo?.kind === 'mic') return byId(scene.virtualMics)?.position ?? null;
  return null;
}

/** The point that the section turns around, in the plan. */
function pointOf({ xM, yM }: SectionPlane): WorldPoint2D {
  return { u: xM, v: yM };
}
