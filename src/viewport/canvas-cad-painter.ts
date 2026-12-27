// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * HiDPI 2D Canvas CAD Overlay coordinator for Plan View (X-Y) and Side Section View (X-Z).
 */

import { computeSpeedOfSoundMpS } from 'stagebus/acoustics';
import type { SpeakerDefinition } from '../library/speaker-schema.js';
import type { SceneObjectRef } from '../model/group-edit.js';
import type { LayoutPicture } from '../model/layout-pictures.js';
import type { ColormapConfig, SelectedEntity } from '../model/project-store.js';
import type { SplRange } from '../model/colormap-config.js';
import type { ProjectScene } from '../model/project-types.js';
import { resolveSectionPlane } from '../model/section-plane.js';
import type { VirtualMicResponse } from '../physics/virtual-mic-solver.js';
import {
  drawPointSources,
  drawSubArrays,
  drawVirtualMics,
  getAimHandleWorldPoint,
} from './cad-entity-painter.js';
import {
  drawColormapLegendBar,
  legendBarCorner,
  drawGroundLine,
  drawMetricGrid,
  drawRulerOverlay,
  type OccupiedPillRect,
  type RulerOverlayState,
  type ViewportMode,
} from './cad-grid-ruler.js';
import { drawSurfaces } from './cad-zone-painter.js';
import { drawMissingLayoutPicture } from './layout-picture-painter.js';
import { drawLineArrays } from './line-array-painter.js';
import { drawMapLabels, type MapLabelQueue } from './map-labels.js';
import { drawSectionLine } from './section-line.js';
import { drawSplayRegion, type SplayRegionShape } from './splay-region-overlay.js';
import type { ViewportCamera2D } from './viewport-coords.js';
import { drawZoneHandles, drawZoneReadout, type ZoneHandleLayout } from './zone-handles.js';

export { getAimHandleWorldPoint, type RulerOverlayState, type ViewportMode };

/** Input snapshot and configuration options for `paintViewportCadOverlay`. */
export interface CadPaintOptions {
  readonly mode: ViewportMode;
  readonly scene: ProjectScene;
  readonly speakerMap: ReadonlyMap<string, SpeakerDefinition>;
  readonly selected: SelectedEntity | null;
  /** What is highlighted. Without it, `selected` alone. */
  readonly selectedObjects?: readonly SceneObjectRef[];
  readonly virtualMicResponses: readonly VirtualMicResponse[];
  readonly camera: ViewportCamera2D;
  readonly cssWidth: number;
  readonly cssHeight: number;
  readonly ruler: RulerOverlayState | null;
  readonly colormap?: ColormapConfig;
  readonly effectiveSplRange?: SplRange;
  /** The layout picture of the view, when its image cannot be shown: drawn as an outline. */
  readonly missingLayoutPicture?: LayoutPicture | null;
  /** For a picture: no loudspeaker without its name, even where the names touch. */
  readonly keepNames?: boolean;
  /** Draws the handle that turns the section: on screen only, a picture cannot be dragged. */
  readonly hasHandles?: boolean;
  /** The handles of the selected zone, as the pointer finds them: on screen only too. */
  readonly zoneHandles?: ZoneHandleLayout | null;
  /** The space between two aims of the selected line array that is pointed at: on screen only too. */
  readonly splayRegion?: SplayRegionShape | null;
}

/** Paints the full 2D CAD overlay layer (grid, surfaces, sources, mics, ruler, and legend). */
export function paintViewportCadOverlay(
  ctx: CanvasRenderingContext2D,
  opts: CadPaintOptions,
): void {
  const {
    mode,
    scene,
    speakerMap,
    selected,
    selectedObjects,
    virtualMicResponses,
    camera,
    cssWidth,
    cssHeight,
  } = opts;
  if (cssWidth <= 0 || cssHeight <= 0) return;

  ctx.clearRect(0, 0, cssWidth, cssHeight);

  const groupColors = new Map<string, string>();
  for (const g of scene.dspGroups) {
    groupColors.set(g.id, g.color);
  }
  const micSplMap = new Map<string, number>();
  for (const mr of virtualMicResponses) {
    micSplMap.set(mr.micId, mr.broadbandSplADb);
  }

  const plane = resolveSectionPlane(scene);
  drawMetricGrid(ctx, camera, cssWidth, cssHeight, mode, plane);
  if (opts.missingLayoutPicture) {
    drawMissingLayoutPicture(ctx, opts.missingLayoutPicture, camera, cssWidth, cssHeight);
  }

  const occupiedPills: OccupiedPillRect[] = [];
  if (opts.colormap && opts.effectiveSplRange) {
    const { width, height } = legendBarCorner(opts.effectiveSplRange.relative !== undefined);
    occupiedPills.push({
      x: Math.max(0, cssWidth - width),
      y: Math.max(0, cssHeight - height),
      w: width - 2,
      h: height - 2,
    });
  }
  if (mode === 'section') drawGroundLine(ctx, scene, camera, cssWidth, cssHeight);
  else drawSectionLine(ctx, scene, camera, cssWidth, cssHeight, occupiedPills, opts.hasHandles);

  const labels: MapLabelQueue = [];
  drawSurfaces(ctx, {
    mode,
    scene,
    selected,
    selectedObjects,
    camera,
    cssWidth,
    cssHeight,
    occupiedPills,
    labels,
  });

  // Under the objects, which the pointer finds first too
  if (opts.zoneHandles) drawZoneHandles(ctx, opts.zoneHandles, occupiedPills);

  const c = computeSpeedOfSoundMpS(scene.atmosphere);
  drawSubArrays(ctx, {
    mode,
    scene,
    speakerMap,
    selected,
    selectedObjects,
    groupColors,
    speedOfSoundMpS: c,
    camera,
    cssWidth,
    cssHeight,
    occupiedPills,
    labels,
  });

  drawLineArrays(ctx, {
    mode,
    scene,
    speakerMap,
    selected,
    selectedObjects,
    groupColors,
    camera,
    cssWidth,
    cssHeight,
    occupiedPills,
    labels,
  });
  if (opts.splayRegion && mode === 'section') {
    drawSplayRegion(ctx, opts.splayRegion, camera, cssWidth, cssHeight, occupiedPills);
  }

  drawPointSources(ctx, {
    mode,
    scene,
    speakerMap,
    selected,
    selectedObjects,
    groupColors,
    camera,
    cssWidth,
    cssHeight,
    occupiedPills,
    labels,
  });

  drawVirtualMics(ctx, {
    mode,
    scene,
    selected,
    selectedObjects,
    micSplMap,
    camera,
    cssWidth,
    cssHeight,
    occupiedPills,
    labels,
  });

  drawMapLabels(labels, occupiedPills, opts.keepNames);

  if (opts.zoneHandles) drawZoneReadout(ctx, opts.zoneHandles, cssWidth, cssHeight);
  if (opts.ruler) {
    drawRulerOverlay(ctx, opts.ruler, camera, cssWidth, cssHeight, c);
  }

  if (opts.colormap && opts.effectiveSplRange) {
    drawColormapLegendBar(ctx, opts.colormap, opts.effectiveSplRange, cssWidth, cssHeight);
  }
}
