// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * CAD entity glyph painters for Subwoofer Arrays, Point Sources (with nominal
 * dispersion cones and aim handles), and Virtual Measurement Microphones.
 */

import type { SpeakerDefinition } from '../library/speaker-schema.js';
import type { SceneObjectRef } from '../model/group-edit.js';
import { formatFixed } from '../model/format-number.js';
import { isHighlighted } from '../model/object-selection.js';
import type { SelectedEntity } from '../model/project-store.js';
import type { ProjectScene } from '../model/project-types.js';
import {
  NEAR_PLANE_M,
  facingInSection,
  placeInView,
  resolveSectionPlane,
  worldToSection,
  type SectionPlane,
} from '../model/section-plane.js';
import { formatMirroredSourceLabel } from '../physics/radiator-expander.js';
import {
  expandSubwooferArray,
  formatSubArrayBoxCount,
  SUB_ARRAY_FALLBACK_BOX,
} from '../physics/sub-array-designer.js';
import { DEG_TO_RAD, RAD_TO_DEG, type Vec3 } from '../physics/transform3d.js';
import { traceRoundRect, type OccupiedPillRect, type ViewportMode } from './cad-grid-ruler.js';
import {
  addMapLabel,
  LABEL_RANK,
  MAP_LABEL_FONT,
  MAP_NOTE_FONT,
  writeOnMap,
  type LabelForm,
  type MapLabelQueue,
} from './map-labels.js';
import { worldToScreen, type ViewportCamera2D, type WorldPoint2D } from './viewport-coords.js';

const AIM_HANDLE_LENGTH_M = 3.2;
/** The more a source is turned out of the plane, the shorter its aim: under this, its handle is of no use. */
const MIN_HANDLE_FACING = 0.2;
/** Under this share of its length, the projected aim points nowhere: it is not drawn. */
const MIN_AIM_SHARE = 0.1;
/** Straight pieces of the edge of a coverage that the section shows shortened. */
const CONE_SEGMENTS = 24;
/** Strength of what is not in the plane of the section. */
export const FAR_OPACITY = 0.5;
/** The text keeps more of its strength than the box, to stay readable over the map. */
export const FAR_TEXT_OPACITY = 0.75;
/** Two boxes nearer than this in the section cover each other. */
const SAME_PLACE_M = 0.05;

type AnglePart = Pick<SectionPlane, 'angleDeg'>;
type PlanePart = Pick<SectionPlane, 'xM' | 'yM' | 'angleDeg'>;
const AT_ZERO: PlanePart = { xM: 0, yM: 0, angleDeg: 0 };

/**
 * A direction of a source as a view shows it: across and up, 1 long when it lies in the view. The
 * angle is its azimuth in the plan; in the section, its height above the floor in the vertical plane
 * of the source, which the plane of the section sees from the side.
 */
function directionInView(
  mode: ViewportMode,
  azimuthDeg: number,
  angleDeg: number,
  plane: AnglePart,
): WorldPoint2D {
  const angle = angleDeg * DEG_TO_RAD;
  const facing = mode === 'plan' ? 1 : facingInSection(plane, azimuthDeg);
  return { u: Math.cos(angle) * facing, v: Math.sin(angle) };
}

/** Aim of a source as a view shows it. */
function aimInView(
  mode: ViewportMode,
  { azimuthDeg, tiltDeg }: { azimuthDeg: number; tiltDeg: number },
  plane: AnglePart,
): WorldPoint2D {
  return directionInView(mode, azimuthDeg, mode === 'plan' ? azimuthDeg : tiltDeg, plane);
}

/** Computes the place of a point-source aim handle in Plan or Section view. */
export function getAimHandleWorldPoint(
  mode: ViewportMode,
  pos: Vec3,
  orientation: { azimuthDeg: number; tiltDeg: number },
  plane: PlanePart = AT_ZERO,
): WorldPoint2D {
  const at = placeInView(mode, plane, pos);
  const aim = aimInView(mode, orientation, plane);
  return { u: at.u + aim.u * AIM_HANDLE_LENGTH_M, v: at.v + aim.v * AIM_HANDLE_LENGTH_M };
}

/** Whether the aim of a source can be dragged in the view: not when it points at the reader. */
export function hasAimHandle(
  mode: ViewportMode,
  { azimuthDeg }: { azimuthDeg: number },
  plane: AnglePart,
): boolean {
  if (mode === 'plan') return true;
  return Math.abs(facingInSection(plane, azimuthDeg)) >= MIN_HANDLE_FACING;
}

/** `name`, with the distance from the plane when it is not in the section. */
export function nameWithDistance(name: string, offM: number): string {
  return Math.abs(offM) > NEAR_PLANE_M ? `${name} (${Math.abs(offM).toFixed(1)} m off)` : name;
}

/** Draws subwoofer array enclosures, acoustic origins, and mode labels on the CAD canvas. */
export function drawSubArrays(
  ctx: CanvasRenderingContext2D,
  params: {
    readonly mode: ViewportMode;
    readonly scene: ProjectScene;
    readonly speakerMap: ReadonlyMap<string, SpeakerDefinition>;
    readonly selected: SelectedEntity | null;
    readonly selectedObjects?: readonly SceneObjectRef[];
    readonly groupColors: ReadonlyMap<string, string>;
    readonly speedOfSoundMpS: number;
    readonly camera: ViewportCamera2D;
    readonly cssWidth: number;
    readonly cssHeight: number;
    readonly occupiedPills?: OccupiedPillRect[];
    readonly labels?: MapLabelQueue;
  },
): void {
  const {
    mode,
    scene,
    speakerMap,
    groupColors,
    speedOfSoundMpS,
    camera,
    cssWidth,
    cssHeight,
    occupiedPills,
    labels,
  } = params;

  const plane = resolveSectionPlane(scene);
  for (const sa of scene.subArrays) {
    const isSel = isHighlighted(params, { kind: 'sub-array', id: sa.id });
    const color = groupColors.get(sa.dspGroupId) ?? '#f59e0b';
    const box = speakerMap.get(sa.speakerId)?.dimensionsMeters ?? SUB_ARRAY_FALLBACK_BOX;
    const cabs = expandSubwooferArray(sa, speedOfSoundMpS, box);
    // A wide row is in the section as soon as one of its boxes is
    const offM =
      mode === 'plan'
        ? 0
        : Math.min(...cabs.map((cab) => Math.abs(worldToSection(plane, cab.position).offM)));
    const opacity = offM > NEAR_PLANE_M ? FAR_OPACITY : 1;

    for (const cab of cabs) {
      const at = placeInView(mode, plane, cab.position);
      const p = worldToScreen(camera, cssWidth, cssHeight, at.u, at.v);
      const facing = facingInSection(plane, cab.orientation.azimuthDeg);
      ctx.save();
      ctx.globalAlpha = opacity;
      ctx.translate(p.px, p.py);
      if (mode === 'plan') {
        ctx.rotate(-cab.orientation.azimuthDeg * DEG_TO_RAD);
      } else if (facing < 0) {
        ctx.scale(-1, 1); // Seen from the side, this box faces the other way
      }
      const across =
        mode === 'plan' || plane.angleDeg === 0
          ? box.depth
          : box.depth * Math.abs(facing) + box.width * Math.sqrt(Math.max(0, 1 - facing ** 2));
      const wPx = Math.max(6, across * camera.pixelsPerMeter);
      const hPx = Math.max(6, (mode === 'plan' ? box.width : box.height) * camera.pixelsPerMeter);

      ctx.fillStyle = cab.invertPolarity ? 'rgba(239, 68, 68, 0.4)' : 'rgba(15, 23, 42, 0.85)';
      ctx.strokeStyle = cab.invertPolarity ? '#f87171' : color;
      ctx.lineWidth = isSel ? 2 : 1.25;
      ctx.fillRect(-wPx * 0.5, -hPx * 0.5, wPx, hPx);
      ctx.strokeRect(-wPx * 0.5, -hPx * 0.5, wPx, hPx);

      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(wPx * 0.5, -hPx * 0.4);
      ctx.lineTo(wPx * 0.5, hPx * 0.4);
      ctx.stroke();
      ctx.restore();
    }

    const originAt = placeInView(mode, plane, sa.origin);
    const originScr = worldToScreen(camera, cssWidth, cssHeight, originAt.u, originAt.v);
    ctx.save();
    ctx.globalAlpha = opacity;
    if (isSel) {
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(originScr.px, originScr.py, 10, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(originScr.px, originScr.py, 5, 0, Math.PI * 2);
    ctx.fill();
    occupiedPills?.push({
      x: originScr.px - 9,
      y: originScr.py - 9,
      w: 18,
      h: 18,
    });

    ctx.font = MAP_LABEL_FONT;
    if (opacity < 1) ctx.globalAlpha = FAR_TEXT_OPACITY;
    const modeTag =
      sa.mode === 'cardioid-csa'
        ? 'CSA'
        : sa.mode === 'end-fire'
          ? 'EF'
          : sa.mode === 'delay-arc'
            ? 'ARC'
            : 'BS';
    const name = isSel ? nameWithDistance(sa.name, offM) : sa.name;
    const mutedTag = sa.muted ? ' (M)' : '';
    const writeForm = (text: string): LabelForm => {
      const width = ctx.measureText(text).width;
      const height = 13;
      const place = (x: number, y: number, penalty?: number) => ({
        x: Math.max(6, Math.min(cssWidth - width - 6, x)),
        y: Math.max(4, Math.min(cssHeight - height - 4, y)),
        penalty,
      });
      return {
        width,
        height,
        places: [
          place(originScr.px + 10, originScr.py - 18),
          place(originScr.px + 10, originScr.py + 8),
          place(originScr.px - width - 10, originScr.py - 18, 6),
          place(originScr.px - width * 0.5, originScr.py + 16, 8),
        ],
        draw: (at) => writeOnMap(ctx, text, at, { font: MAP_LABEL_FONT, color: '#fde68a' }),
      };
    };
    addMapLabel(
      ctx,
      occupiedPills,
      {
        rank: isSel ? LABEL_RANK.selected : LABEL_RANK.source,
        forms: [
          writeForm(`${name} [${formatSubArrayBoxCount(sa)} ${modeTag}]${mutedTag}`),
          writeForm(`${name}${mutedTag}`),
        ],
      },
      labels,
    );
    ctx.restore();
  }
}

/** Draws point-source loudspeaker enclosures, dispersion cones, and mirrored twins. */
export function drawPointSources(
  ctx: CanvasRenderingContext2D,
  params: {
    readonly mode: ViewportMode;
    readonly scene: ProjectScene;
    readonly speakerMap: ReadonlyMap<string, SpeakerDefinition>;
    readonly selected: SelectedEntity | null;
    readonly selectedObjects?: readonly SceneObjectRef[];
    readonly groupColors: ReadonlyMap<string, string>;
    readonly camera: ViewportCamera2D;
    readonly cssWidth: number;
    readonly cssHeight: number;
    readonly occupiedPills?: OccupiedPillRect[];
    readonly labels?: MapLabelQueue;
  },
): void {
  const {
    mode,
    scene,
    speakerMap,
    groupColors,
    camera,
    cssWidth,
    cssHeight,
    occupiedPills,
    labels,
  } = params;

  const plane = resolveSectionPlane(scene);
  for (const ps of scene.pointSources) {
    const isSel = isHighlighted(params, { kind: 'point-source', id: ps.id });
    const color = groupColors.get(ps.dspGroupId) ?? '#38bdf8';
    const spk = speakerMap.get(ps.speakerId);

    const twin = {
      name: formatMirroredSourceLabel(ps.name),
      position: { ...ps.position, y: -ps.position.y },
      orientation: {
        azimuthDeg: -ps.orientation.azimuthDeg,
        tiltDeg: ps.orientation.tiltDeg,
        rollDeg: -ps.orientation.rollDeg,
      },
    };
    const offOf = (position: Vec3): number =>
      mode === 'plan' ? 0 : Math.abs(worldToSection(plane, position).offM);
    const [own, other] = [ps.position, twin.position].map((p) => placeInView(mode, plane, p));
    const hasTwin = ps.mirrorLeftRight && Math.abs(ps.position.y) > 1e-3;
    // At 0° the section shows both at one place: it names the one that is nearer to the plane
    const isCovered =
      hasTwin && mode === 'section' && Math.hypot(own.u - other.u, own.v - other.v) < SAME_PLACE_M;
    const showsTwin = isCovered && offOf(twin.position) < offOf(ps.position) - 1e-6;

    if (hasTwin && !isCovered) {
      drawSinglePointSourceGlyph(ctx, {
        mode,
        plane,
        camera,
        cssWidth,
        cssHeight,
        position: twin.position,
        orientation: twin.orientation,
        speaker: spk,
        color,
        label: twin.name,
        offM: offOf(twin.position),
        isSelected: false,
        isMirroredTwin: true,
        muted: ps.muted,
        occupiedPills,
        labels,
      });
    }

    drawSinglePointSourceGlyph(ctx, {
      mode,
      plane,
      camera,
      cssWidth,
      cssHeight,
      position: ps.position,
      orientation: ps.orientation,
      speaker: spk,
      color,
      label: showsTwin ? twin.name : ps.name,
      offM: offOf(showsTwin ? twin.position : ps.position),
      isSelected: isSel,
      isMirroredTwin: false,
      muted: ps.muted,
      occupiedPills,
      labels,
    });
  }
}

/** Draws active virtual measurement microphones and collision-avoided SPL badge pills. */
export function drawVirtualMics(
  ctx: CanvasRenderingContext2D,
  params: {
    readonly mode: ViewportMode;
    readonly scene: ProjectScene;
    readonly selected: SelectedEntity | null;
    readonly selectedObjects?: readonly SceneObjectRef[];
    readonly micSplMap: ReadonlyMap<string, number>;
    readonly camera: ViewportCamera2D;
    readonly cssWidth: number;
    readonly cssHeight: number;
    readonly occupiedPills: OccupiedPillRect[];
    readonly labels?: MapLabelQueue;
  },
): void {
  const { mode, scene, micSplMap, camera, cssWidth, cssHeight, occupiedPills, labels } = params;
  const plane = resolveSectionPlane(scene);
  const activeMics = scene.virtualMics
    .filter((mic) => mic.enabled)
    .map((mic) => {
      const { u, v } = placeInView(mode, plane, mic.position);
      const offM = mode === 'plan' ? 0 : worldToSection(plane, mic.position).offM;
      const isSel = isHighlighted(params, { kind: 'virtual-mic', id: mic.id });
      return {
        mic,
        isSel,
        name: isSel ? nameWithDistance(mic.name, offM) : mic.name,
        opacity: Math.abs(offM) > NEAR_PLANE_M ? FAR_OPACITY : 1,
        screen: worldToScreen(camera, cssWidth, cssHeight, u, v),
      };
    });

  // Pass 1: Draw all mic dots and reserve their circles in occupiedPills so no pill covers a mic dot
  for (const { mic, isSel, opacity, screen: p } of activeMics) {
    ctx.save();
    ctx.globalAlpha = opacity;
    if (isSel) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p.px, p.py, 11, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.fillStyle = '#0f172a';
    ctx.strokeStyle = mic.color;
    ctx.lineWidth = 2.25;
    ctx.beginPath();
    ctx.arc(p.px, p.py, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = mic.color;
    ctx.beginPath();
    ctx.arc(p.px, p.py, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    occupiedPills.push({ x: p.px - 9, y: p.py - 9, w: 18, h: 18 });
  }

  // Pass 2: The readings, which get their place before the names of the loudspeakers and zones
  for (const { mic, isSel, name, opacity, screen: p } of activeMics) {
    const splVal = micSplMap.get(mic.id);
    const reading =
      splVal !== undefined && splVal > -100 ? `${formatFixed(splVal, 1)} dBA` : undefined;
    const full = formReading(ctx, { p, color: mic.color, opacity, cssWidth, cssHeight }, [
      name,
      reading,
    ]);
    addMapLabel(
      ctx,
      occupiedPills,
      {
        rank: isSel ? LABEL_RANK.selected : LABEL_RANK.reading,
        forms: reading
          ? [
              full,
              // Its color tells which microphone it is
              formReading(ctx, { p, color: mic.color, opacity, cssWidth, cssHeight }, [
                undefined,
                reading,
              ]),
            ]
          : [full],
      },
      labels,
    );
  }
}

/** The name of a microphone in grey, and its level, which counts, in white. */
function formReading(
  ctx: CanvasRenderingContext2D,
  at: {
    readonly p: { readonly px: number; readonly py: number };
    readonly color: string;
    readonly opacity: number;
    readonly cssWidth: number;
    readonly cssHeight: number;
  },
  [name, reading]: readonly [string | undefined, string | undefined],
): LabelForm {
  const { p, color, opacity, cssWidth, cssHeight } = at;
  const widthOf = (text: string | undefined, font: string): number => {
    if (!text) return 0;
    ctx.font = font;
    return ctx.measureText(text).width;
  };
  const nameWidth = widthOf(name, MAP_NOTE_FONT);
  const gap = name && reading ? 7 : 0;
  const bw = nameWidth + gap + widthOf(reading, MAP_LABEL_FONT) + 14;
  const bh = 20;
  const place = (x: number, y: number, penalty?: number) => ({
    x: Math.max(6, Math.min(cssWidth - bw - 6, x)),
    y: Math.max(6, Math.min(cssHeight - bh - 6, y)),
    penalty,
  });
  return {
    width: bw,
    height: bh,
    places: [
      place(p.px + 11, p.py - bh * 0.5),
      place(p.px - bw * 0.5, p.py - bh - 11, 2),
      place(p.px - bw * 0.5, p.py + 11, 2),
      place(p.px - 11 - bw, p.py - bh * 0.5, 4),
      place(p.px + 10, p.py - bh - 10, 6),
      place(p.px + 10, p.py + 10, 6),
      place(p.px - bw - 10, p.py - bh - 10, 8),
      place(p.px - bw - 10, p.py + 10, 8),
      place(p.px - bw * 0.5, p.py - bh - 32, 12),
      place(p.px - bw * 0.5, p.py + 32, 12),
    ],
    draw: ({ x: bx, y: by }) => {
      const nearX = Math.max(bx, Math.min(bx + bw, p.px));
      const nearY = Math.max(by, Math.min(by + bh, p.py));
      const edgeDist = Math.hypot(nearX - p.px, nearY - p.py);
      ctx.lineWidth = 1;
      ctx.strokeStyle = color;
      if (edgeDist > 9) {
        ctx.globalAlpha = 0.72 * opacity;
        ctx.beginPath();
        ctx.moveTo(p.px + ((nearX - p.px) / edgeDist) * 7, p.py + ((nearY - p.py) / edgeDist) * 7);
        ctx.lineTo(nearX, nearY);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = 'rgba(12, 13, 16, 0.92)';
      ctx.beginPath();
      traceRoundRect(ctx, bx, by, bw, bh, 5);
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const middle = by + bh * 0.5 + 0.5;
      if (name) {
        ctx.font = MAP_NOTE_FONT;
        ctx.fillStyle = '#b4bac6';
        ctx.fillText(name, bx + 7, middle);
      }
      if (reading) {
        ctx.font = MAP_LABEL_FONT;
        ctx.fillStyle = opacity < 1 ? '#b4bac6' : '#ffffff';
        ctx.fillText(reading, bx + 7 + nameWidth + gap, middle);
      }
    },
  };
}

function drawSinglePointSourceGlyph(
  ctx: CanvasRenderingContext2D,
  params: {
    mode: ViewportMode;
    plane: SectionPlane;
    camera: ViewportCamera2D;
    cssWidth: number;
    cssHeight: number;
    position: { x: number; y: number; z: number };
    orientation: { azimuthDeg: number; tiltDeg: number; rollDeg: number };
    speaker: SpeakerDefinition | undefined;
    color: string;
    label: string;
    /** Distance from the plane of the section, 0 in the plan. */
    offM: number;
    isSelected: boolean;
    isMirroredTwin: boolean;
    muted: boolean;
    occupiedPills?: OccupiedPillRect[];
    labels?: MapLabelQueue;
  },
): void {
  const {
    mode,
    plane,
    camera,
    cssWidth,
    cssHeight,
    position,
    orientation,
    speaker,
    color,
    occupiedPills,
    labels,
  } = params;
  const at = placeInView(mode, plane, position);
  const p = worldToScreen(camera, cssWidth, cssHeight, at.u, at.v);
  const aim = aimInView(mode, orientation, plane);
  const facing = mode === 'plan' ? 1 : facingInSection(plane, orientation.azimuthDeg);
  // Seen from the side, along or against D: the angles of the view are the real ones
  const isWhole = mode === 'plan' || Math.abs(facing) === 1;
  const aimAngleDeg =
    mode === 'plan'
      ? orientation.azimuthDeg
      : facing === 1
        ? orientation.tiltDeg
        : Math.atan2(aim.v, aim.u) * RAD_TO_DEG;
  const hasAim = mode === 'plan' || Math.hypot(aim.u, aim.v) >= MIN_AIM_SHARE;
  const isRolled90 = Math.abs(Math.abs(orientation.rollDeg) - 90) < 45;
  const nominalBeamDeg = speaker
    ? mode === 'plan'
      ? isRolled90
        ? speaker.nominalDispersionDeg.vertical
        : speaker.nominalDispersionDeg.horizontal
      : isRolled90
        ? speaker.nominalDispersionDeg.horizontal
        : speaker.nominalDispersionDeg.vertical
    : 80;

  ctx.save();
  const isFar = params.offM > NEAR_PLANE_M;
  ctx.globalAlpha =
    (params.muted ? 0.4 : params.isMirroredTwin ? 0.65 : 1.0) * (isFar ? FAR_OPACITY : 1);

  if (!params.muted && nominalBeamDeg < 200) {
    const coneLenPx = 6.5 * camera.pixelsPerMeter;
    const halfDeg = nominalBeamDeg * 0.5;

    ctx.beginPath();
    ctx.moveTo(p.px, p.py);
    if (isWhole) {
      const centerScreenRad = -aimAngleDeg * DEG_TO_RAD;
      const halfSpread = halfDeg * DEG_TO_RAD;
      ctx.arc(p.px, p.py, coneLenPx, centerScreenRad - halfSpread, centerScreenRad + halfSpread);
    } else {
      // The edges at half the angle above and below the aim, as the plane sees them
      for (let i = 0; i <= CONE_SEGMENTS; i++) {
        const elevation = orientation.tiltDeg + halfDeg * ((2 * i) / CONE_SEGMENTS - 1);
        const edge = directionInView(mode, orientation.azimuthDeg, elevation, plane);
        ctx.lineTo(p.px + edge.u * coneLenPx, p.py - edge.v * coneLenPx);
      }
    }
    ctx.closePath();
    ctx.fillStyle = params.isSelected ? 'rgba(56, 189, 248, 0.14)' : 'rgba(248, 250, 252, 0.05)';
    ctx.fill();
    ctx.strokeStyle = params.isSelected ? 'rgba(56, 189, 248, 0.55)' : 'rgba(248, 250, 252, 0.22)';
    ctx.lineWidth = 1;
    if (params.isMirroredTwin) ctx.setLineDash([4, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  if (!params.isMirroredTwin && hasAim) {
    const handleWorld = getAimHandleWorldPoint(mode, position, orientation, plane);
    const hScr = worldToScreen(camera, cssWidth, cssHeight, handleWorld.u, handleWorld.v);

    ctx.strokeStyle = color;
    ctx.lineWidth = params.isSelected ? 1.8 : 1.2;
    ctx.beginPath();
    ctx.moveTo(p.px, p.py);
    ctx.lineTo(hScr.px, hScr.py);
    ctx.stroke();

    if (hasAimHandle(mode, orientation, plane)) {
      ctx.fillStyle = params.isSelected ? '#ffffff' : color;
      ctx.strokeStyle = '#060911';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(hScr.px, hScr.py, params.isSelected ? 5 : 3.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  ctx.save();
  ctx.translate(p.px, p.py);
  ctx.rotate(-aimAngleDeg * DEG_TO_RAD);

  if (params.isSelected) {
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 12, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.fillStyle = '#0f172a';
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-6, -5);
  ctx.lineTo(6, -7.5);
  ctx.lineTo(6, 7.5);
  ctx.lineTo(-6, 5);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  occupiedPills?.push({ x: p.px - 9, y: p.py - 9, w: 18, h: 18 });

  ctx.font = MAP_LABEL_FONT;
  const name = params.isSelected ? nameWithDistance(params.label, params.offM) : params.label;
  const text = `${name}${params.muted ? ' (M)' : ''}`;
  if (isFar && !params.muted) ctx.globalAlpha = FAR_TEXT_OPACITY;
  const width = ctx.measureText(text).width;
  const height = 13;
  const place = (x: number, y: number, penalty?: number) => ({
    x: Math.max(6, Math.min(cssWidth - width - 6, x)),
    y: Math.max(4, Math.min(cssHeight - height - 4, y)),
    penalty,
  });
  addMapLabel(
    ctx,
    occupiedPills,
    {
      rank: params.isSelected
        ? LABEL_RANK.selected
        : params.isMirroredTwin
          ? LABEL_RANK.twin
          : LABEL_RANK.source,
      forms: [
        {
          width,
          height,
          places: [
            place(p.px + 10, p.py - 18),
            place(p.px + 10, p.py + 8),
            place(p.px - width - 10, p.py - 18, 4),
            place(p.px - width * 0.5, p.py - 24, 6),
            place(p.px - width * 0.5, p.py + 12, 6),
          ],
          draw: (at) => writeOnMap(ctx, text, at, { font: MAP_LABEL_FONT, color: '#f8fafc' }),
        },
      ],
    },
    labels,
  );

  ctx.restore();
}
