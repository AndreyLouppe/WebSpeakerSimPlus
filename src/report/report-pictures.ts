// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** The pictures of the report: plan, section and magnitude chart. Browser only. */

import { renderChartPicture, renderViewPicture } from '../export/view-picture.js';
import { SIM_PLOT_METADATA } from '../charts/wss-chart-adapter.js';
import type { ColormapConfig } from '../model/colormap-config.js';
import { fitCameraToWorldBox } from '../viewport/viewport-coords.js';
import type { ReportPicture } from './report-html.js';
import type { ReportSource } from './report-model.js';

const WIDTH = 900;
const MIN_VIEW_HEIGHT = 240;
const MAX_VIEW_HEIGHT = 520;
const CHART_HEIGHT = 300;

/** Plan, section, and the magnitude chart when a microphone is on. */
export function renderReportPictures(
  source: ReportSource & { readonly colormap: ColormapConfig },
): ReportPicture[] {
  const { planBounds: plan, sectionBounds: side, virtualMics } = source.scene;
  const views = [
    {
      mode: 'plan' as const,
      title: 'Plan view',
      box: [plan.xMin, plan.xMax, plan.yMin, plan.yMax] as const,
    },
    {
      mode: 'section' as const,
      title: `Side section at Y = ${side.sliceYM.toFixed(1)} m`,
      box: [side.xMin, side.xMax, side.zMin, side.zMax] as const,
    },
  ];
  const pictures = views.map(({ mode, title, box }) => {
    const [uMin, uMax, vMin, vMax] = box;
    const ratio = Math.max(1, vMax - vMin) / Math.max(1, uMax - uMin);
    const cssHeight = Math.round(
      Math.min(MAX_VIEW_HEIGHT, Math.max(MIN_VIEW_HEIGHT, WIDTH * ratio)),
    );
    const camera = fitCameraToWorldBox(uMin, uMax, vMin, vMax, WIDTH, cssHeight);
    const canvas = renderViewPicture({ ...source, mode, camera, cssWidth: WIDTH, cssHeight });
    return { title, dataUrl: canvas.toDataURL('image/png') };
  });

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
