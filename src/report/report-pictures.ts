// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** The pictures of the report: plan, section and magnitude chart. Browser only. */

import { renderChartPicture, renderViewPicture } from '../export/view-picture.js';
import { SIM_PLOT_METADATA } from '../charts/wss-chart-adapter.js';
import type { ColormapConfig } from '../model/colormap-config.js';
import type { LayoutImage } from '../model/layout-images.js';
import { visibleLayoutPicture } from '../model/layout-pictures.js';
import { describeSectionPlane, resolveSectionPlane } from '../model/section-plane.js';
import { decodeLayoutImage } from '../viewport/layout-picture-layer.js';
import { fitCameraToWorldBox } from '../viewport/viewport-coords.js';
import type { ReportPicture } from './report-html.js';
import type { ReportSource } from './report-model.js';

const WIDTH = 900;
const MIN_VIEW_HEIGHT = 240;
const MAX_VIEW_HEIGHT = 520;
const CHART_HEIGHT = 300;

/** Plan, section, and the magnitude chart when a microphone is on. */
export async function renderReportPictures(
  source: ReportSource & {
    readonly colormap: ColormapConfig;
    /** Images of the layout pictures of the scene. */
    readonly layoutImages: readonly LayoutImage[];
  },
): Promise<ReportPicture[]> {
  const { planBounds: plan, virtualMics } = source.scene;
  const side = resolveSectionPlane(source.scene);
  const views = [
    {
      mode: 'plan' as const,
      title: 'Plan view',
      box: [plan.xMin, plan.xMax, plan.yMin, plan.yMax] as const,
    },
    {
      mode: 'section' as const,
      title: `Side section ${describeSectionPlane(side)}`,
      box: [side.dMin, side.dMax, side.zMin, side.zMax] as const,
    },
  ];
  const pictures: ReportPicture[] = [];
  for (const { mode, title, box } of views) {
    const [uMin, uMax, vMin, vMax] = box;
    const ratio = Math.max(1, vMax - vMin) / Math.max(1, uMax - uMin);
    const cssHeight = Math.round(
      Math.min(MAX_VIEW_HEIGHT, Math.max(MIN_VIEW_HEIGHT, WIDTH * ratio)),
    );
    const camera = fitCameraToWorldBox(uMin, uMax, vMin, vMax, WIDTH, cssHeight);
    const imageId = visibleLayoutPicture(source.scene, mode)?.imageId;
    const image = source.layoutImages.find(({ id }) => id === imageId);
    const layoutImage = image ? await decodeLayoutImage(image) : null;
    const view = { ...source, mode, camera, cssWidth: WIDTH, cssHeight, layoutImage };
    pictures.push({ title, dataUrl: renderViewPicture(view).toDataURL('image/png') });
    layoutImage?.close();
  }

  if (virtualMics.some((mic) => mic.enabled)) {
    const canvas = renderChartPicture({
      ...source,
      plotType: 'magnitude',
      cssWidth: WIDTH,
      cssHeight: CHART_HEIGHT,
    });
    pictures.push({
      title: SIM_PLOT_METADATA.magnitude.label,
      dataUrl: canvas.toDataURL('image/png'),
    });
  }
  return pictures;
}
