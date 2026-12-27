// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Audience Listening Plane and Stage Rejection Zone painter for Plan and Section views.
 */

import type { SceneObjectRef } from '../model/group-edit.js';
import { isHighlighted } from '../model/object-selection.js';
import type { SelectedEntity } from '../model/project-store.js';
import type { AudienceSurface, ProjectScene } from '../model/project-types.js';
import { resolveSectionPlane, type SectionPlane, type ZoneCut } from '../model/section-plane.js';
import {
  cutZonePieces,
  isArcZone,
  middleOf,
  outlineOf,
  resolveZoneShape,
} from '../model/zone-geometry.js';
import type { OccupiedPillRect, ViewportMode } from './cad-grid-ruler.js';
import {
  addMapLabel,
  LABEL_RANK,
  MAP_NOTE_FONT,
  writeOnMap,
  type MapLabelQueue,
} from './map-labels.js';
import { worldToScreen, type ScreenPoint2D, type ViewportCamera2D } from './viewport-coords.js';

/** An arc is drawn as chords that are off by less than anyone sees. */
const OUTLINE_ERROR_PX = 0.2;

/** Draws enabled audience listening planes and stage rejection zones in Plan or Section view. */
export function drawSurfaces(
  ctx: CanvasRenderingContext2D,
  params: {
    readonly mode: ViewportMode;
    readonly scene: ProjectScene;
    readonly selected: SelectedEntity | null;
    readonly selectedObjects?: readonly SceneObjectRef[];
    readonly camera: ViewportCamera2D;
    readonly cssWidth: number;
    readonly cssHeight: number;
    readonly occupiedPills?: OccupiedPillRect[];
    readonly labels?: MapLabelQueue;
  },
): void {
  const { mode, scene, camera, cssWidth, cssHeight, occupiedPills, labels } = params;

  const plane = resolveSectionPlane(scene);
  for (const surf of scene.surfaces) {
    if (!surf.enabled) continue;
    const isSel = isHighlighted(params, { kind: 'surface', id: surf.id });
    const isStage = surf.role === 'stage';

    if (mode === 'plan') {
      const shape = resolveZoneShape(surf);
      const isAlongX = shape.orientationDeg === 0 && !isArcZone(shape);
      const toScreen = ({ x, y }: { readonly x: number; readonly y: number }): ScreenPoint2D =>
        worldToScreen(camera, cssWidth, cssHeight, x, y);
      const corners = outlineOf(surf, OUTLINE_ERROR_PX / camera.pixelsPerMeter).map(toScreen);
      const frontLeft = corners[corners.length - 1];

      ctx.save();
      ctx.beginPath();
      corners.forEach(({ px, py }, i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
      ctx.closePath();

      if (isStage) {
        ctx.fillStyle = 'rgba(15, 23, 42, 0.35)';
        ctx.fill();
        ctx.strokeStyle = isSel ? '#fde047' : 'rgba(245, 158, 11, 0.85)';
      } else {
        ctx.strokeStyle = isSel ? '#ffffff' : 'rgba(226, 232, 240, 0.82)';
      }
      ctx.lineWidth = isSel ? 2.4 : 1.5;
      ctx.stroke();

      ctx.font = MAP_NOTE_FONT;
      const width = ctx.measureText(surf.name).width;
      const height = 13;
      const place = (x: number, y: number, penalty?: number) => ({
        x: Math.max(6, Math.min(cssWidth - width - 6, x)),
        y: Math.max(6, Math.min(cssHeight - 16, y)),
        penalty,
      });
      // The corner of a turned or curved zone can leave no room beside it: its name stands inside, beside its
      // center line, where a section often runs
      const middle = toScreen(middleOf(surf, 0.7, 0.5));
      const right = Math.max(...corners.map(({ px }) => px));
      const bottom = Math.max(...corners.map(({ py }) => py));
      const places = isAlongX
        ? [
            place(frontLeft.px + 6, frontLeft.py + 5),
            place(right - width - 6, frontLeft.py + 5, 1),
            place(frontLeft.px + 6, bottom - height - 5, 1),
            place(right - width - 6, bottom - height - 5, 1),
          ]
        : [place(middle.px - width / 2, middle.py - 6)];
      addMapLabel(
        ctx,
        occupiedPills,
        {
          rank: isSel ? LABEL_RANK.selected : LABEL_RANK.zone,
          forms: [
            {
              width,
              height,
              places,
              draw: (at) =>
                writeOnMap(ctx, surf.name, at, {
                  font: MAP_NOTE_FONT,
                  color: isStage ? '#fcd34d' : '#e2e8f0',
                }),
            },
          ],
        },
        labels,
      );
      ctx.restore();
    } else {
      const { pieces, inSlice } = layOutInSection(plane, surf);
      if (pieces.length === 0) continue;

      const toScreen = (d: number, z: number): ScreenPoint2D =>
        worldToScreen(camera, cssWidth, cssHeight, d, z);
      /** One line through the pieces that touch, `aboveM` over the floor; a step is an upright part of it. */
      const strokeAbove = (aboveM: number): void => {
        ctx.beginPath();
        pieces.forEach((piece, i) => {
          const from = toScreen(piece.dStart, piece.zStart + aboveM);
          const to = toScreen(piece.dEnd, piece.zEnd + aboveM);
          const before = pieces.at(i - 1);
          if (i === 0 || before?.dEnd !== piece.dStart) ctx.moveTo(from.px, from.py);
          else if (before.zEnd !== piece.zStart) ctx.lineTo(from.px, from.py);
          ctx.lineTo(to.px, to.py);
        });
        ctx.stroke();
      };
      const e0 = toScreen(pieces[0].dStart, pieces[0].zStart + surf.earHeightM);

      ctx.save();
      ctx.globalAlpha = inSlice ? 1.0 : 0.4;

      ctx.strokeStyle = isStage ? '#f59e0b' : isSel ? '#ffffff' : '#cbd5e1';
      ctx.lineWidth = isSel ? 3 : 2.2;
      strokeAbove(0);

      ctx.strokeStyle = isStage ? 'rgba(251, 191, 36, 0.7)' : 'rgba(56, 189, 248, 0.85)';
      ctx.lineWidth = 1.25;
      ctx.setLineDash([5, 4]);
      strokeAbove(surf.earHeightM);
      ctx.setLineDash([]);

      const text = `${surf.name} (+${surf.earHeightM.toFixed(2)}m)`;
      ctx.font = MAP_NOTE_FONT;
      const width = ctx.measureText(text).width;
      const height = 13;
      const place = (x: number, y: number, penalty?: number) => ({
        x: Math.max(6, Math.min(cssWidth - width - 6, x)),
        y: Math.max(2, Math.min(cssHeight - height - 6, y)),
        penalty,
      });
      const last = pieces[pieces.length - 1];
      const e1 = toScreen(last.dEnd, last.zEnd + surf.earHeightM);
      addMapLabel(
        ctx,
        occupiedPills,
        {
          rank: isSel ? LABEL_RANK.selected : LABEL_RANK.zone,
          forms: [
            {
              width,
              height,
              places: [
                place(e0.px + 4, e0.py - 3 - height),
                place(e1.px - width - 4, e1.py - 3 - height, 1),
              ],
              draw: (at) =>
                writeOnMap(ctx, text, at, {
                  font: MAP_NOTE_FONT,
                  color: isStage ? '#fcd34d' : '#bae6fd',
                }),
            },
          ],
        },
        labels,
      );
      ctx.restore();
    }
  }
}

/** What the section shows of a zone, and whether the plane really runs through it. */
function layOutInSection(
  plane: SectionPlane,
  zone: AudienceSurface,
): { readonly pieces: readonly ZoneCut[]; readonly inSlice: boolean } {
  const shape = resolveZoneShape(zone);
  if (plane.angleDeg !== 0 || shape.orientationDeg !== 0 || isArcZone(shape)) {
    return { pieces: cutZonePieces(plane, zone), inSlice: true };
  }
  // At 0° a zone along X shows its whole length, also beside the plane
  const { profile, front } = shape;
  const pieces = profile.slice(1).flatMap((to, i): ZoneCut[] => {
    const from = profile[i];
    if (to.d === from.d) return [];
    return [{ dStart: front.x + from.d, dEnd: front.x + to.d, zStart: from.z, zEnd: to.z }];
  });
  const sides = outlineOf(zone).map(({ y }) => y);
  const inSlice = plane.yM >= Math.min(...sides) - 1e-4 && plane.yM <= Math.max(...sides) + 1e-4;
  return { pieces, inSlice };
}
