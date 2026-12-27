// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Pictures of the plan, the section and the charts, with their caption, and their way to the
 * clipboard. The drawing depends on its arguments only, not on what is on the screen, and asks for
 * no WebGL context: the browser would drop those of the two viewports after some exports.
 */

import { paintChartScene, type MagnitudeSpanMode } from 'stagebus/charts';
import {
  buildWssChartScene,
  type DistributionClassWidthDb,
  type SimPlotType,
} from '../charts/wss-chart-adapter.js';
import type { SpeakerDefinition } from '../library/speaker-schema.js';
import { resolveEffectiveSplRange } from '../model/colormap-config.js';
import { visibleLayoutPicture } from '../model/layout-pictures.js';
import {
  paintViewportCadOverlay,
  type RulerOverlayState,
  type ViewportMode,
} from '../viewport/canvas-cad-painter.js';
import { drawLayoutPicture } from '../viewport/layout-picture-painter.js';
import { renderHeatmapPixels, selectHeatmapGrid } from '../viewport/software-heatmap.js';
import type { ViewportCamera2D } from '../viewport/viewport-coords.js';
import {
  buildPictureCaption,
  paintPictureCaption,
  pictureCaptionHeight,
  type PictureContent,
  type PictureViewId,
} from './picture-caption.js';

/** Pixels of the picture per CSS pixel, whatever the screen. */
export const PICTURE_PIXEL_RATIO = 2;

const CHART_BACKGROUND = '#0b0c0e';

/** What every picture needs. */
export interface PictureSource extends PictureContent {
  readonly speakerMap: ReadonlyMap<string, SpeakerDefinition>;
  readonly cssWidth: number;
  readonly cssHeight: number;
}

/** Plan or section, as framed by `camera`. */
export interface ViewPictureSource extends PictureSource {
  readonly mode: ViewportMode;
  readonly camera: ViewportCamera2D;
  readonly ruler?: RulerOverlayState | null;
  /** Image of the layout picture of the view. Without it, only the outline of that picture is drawn. */
  readonly layoutImage?: CanvasImageSource | null;
}

/** One tab of the charts. */
export interface ChartPictureSource extends PictureSource {
  readonly plotType: SimPlotType;
  readonly magSpanMode?: MagnitudeSpanMode;
  /** Class width of the histogram, 2 dB when absent. */
  readonly classWidthDb?: DistributionClassWidthDb;
}

/** Draws the plan or the section, without selection marks nor the small colour legend. */
export function renderViewPicture(source: ViewPictureSource): HTMLCanvasElement {
  const { mode, scene, snapshot, colormap, camera, cssWidth, cssHeight } = source;
  const layoutImage = source.layoutImage ?? null;
  const picture = visibleLayoutPicture(scene, mode);
  return composePicture(source, mode, (ctx) => {
    const pixels = renderHeatmapPixels(
      selectHeatmapGrid(snapshot, mode),
      camera,
      colormap,
      resolveEffectiveSplRange(colormap, snapshot.planGrid?.stats),
      cssWidth,
      cssHeight,
      PICTURE_PIXEL_RATIO,
      picture?.mapOpacity,
    );
    const map = new ImageData(pixels.data, pixels.width, pixels.height);
    if (picture) {
      ctx.save();
      ctx.scale(PICTURE_PIXEL_RATIO, PICTURE_PIXEL_RATIO);
      drawLayoutPicture(ctx, picture, layoutImage, camera, cssWidth, cssHeight);
      ctx.restore();
      // `putImageData` would replace the picture instead of covering it
      const translucentMap = createCanvas(pixels.width, pixels.height);
      getContext(translucentMap).putImageData(map, 0, 0);
      ctx.drawImage(translucentMap, 0, 0);
    } else {
      ctx.putImageData(map, 0, 0);
    }

    // The overlay erases its canvas before it draws
    const overlay = createCanvas(pixels.width, pixels.height);
    const overlayCtx = getContext(overlay);
    overlayCtx.scale(PICTURE_PIXEL_RATIO, PICTURE_PIXEL_RATIO);
    paintViewportCadOverlay(overlayCtx, {
      mode,
      scene,
      speakerMap: source.speakerMap,
      selected: null,
      keepNames: true,
      virtualMicResponses: snapshot.virtualMics,
      camera,
      cssWidth,
      cssHeight,
      ruler: source.ruler ?? null,
      missingLayoutPicture: layoutImage ? null : picture,
    });
    ctx.drawImage(overlay, 0, 0);
  });
}

/** Draws one tab of the charts, without cursor nor equaliser handles. */
export function renderChartPicture(source: ChartPictureSource): HTMLCanvasElement {
  const { plotType, scene, snapshot, cssWidth, cssHeight } = source;
  return composePicture(source, plotType, (ctx, width, height) => {
    ctx.fillStyle = CHART_BACKGROUND;
    ctx.fillRect(0, 0, width, height);

    const chart = createCanvas(width, height);
    const chartScene = buildWssChartScene({
      plotType,
      magSpanMode: source.magSpanMode ?? 'auto-60',
      mics: scene.virtualMics,
      responses: snapshot.virtualMics,
      planGrid: snapshot.planGrid,
      activeDspGroup: null,
      classWidthDb: source.classWidthDb,
      scene,
      levelProfile: snapshot.levelProfile,
    });
    paintChartScene(
      getContext(chart),
      null,
      {
        cssWidth,
        cssHeight,
        dpr: PICTURE_PIXEL_RATIO,
        deviceWidth: width,
        deviceHeight: height,
      },
      chartScene,
      null,
    );
    ctx.drawImage(chart, 0, 0);
  });
}

/** Paints a view with `paintView`, in device pixels, then its caption under it. */
function composePicture(
  source: PictureSource,
  view: PictureViewId,
  paintView: (ctx: CanvasRenderingContext2D, width: number, height: number) => void,
): HTMLCanvasElement {
  const { cssWidth, cssHeight } = source;
  const caption = buildPictureCaption(source, view);
  const width = Math.round(PICTURE_PIXEL_RATIO * cssWidth);
  const viewHeight = Math.round(PICTURE_PIXEL_RATIO * cssHeight);
  const captionHeight = Math.round(PICTURE_PIXEL_RATIO * pictureCaptionHeight(caption, cssWidth));

  const canvas = createCanvas(width, viewHeight + captionHeight);
  const ctx = getContext(canvas);
  ctx.save();
  paintView(ctx, width, viewHeight);
  ctx.restore();
  ctx.translate(0, viewHeight);
  ctx.scale(PICTURE_PIXEL_RATIO, PICTURE_PIXEL_RATIO);
  paintPictureCaption(ctx, caption, cssWidth);
  return canvas;
}

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function getContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('The browser cannot draw a picture of this size.');
  return ctx;
}

/** Turns a drawn picture into a PNG file. */
export function encodePicture(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('The browser cannot make a PNG of this size.'));
    }, 'image/png');
  });
}

/** False on an address without encryption, and in browsers that only copy text. */
export function canCopyPictures(): boolean {
  return typeof ClipboardItem !== 'undefined' && typeof navigator.clipboard?.write === 'function';
}

/**
 * Puts a picture that may still be in the making on the clipboard. Call it within the click: the
 * browser refuses a copy that comes later. Rejects only when the picture itself fails.
 */
export async function copyPicture(
  png: Promise<Blob>,
): Promise<'copied' | 'refused' | 'unsupported'> {
  if (!canCopyPictures()) {
    await png;
    return 'unsupported';
  }
  let written: Promise<boolean>;
  try {
    const item = new ClipboardItem({ 'image/png': png });
    written = navigator.clipboard.write([item]).then(
      () => true,
      () => false,
    );
  } catch {
    written = Promise.resolve(false);
  }
  await png;
  return (await written) ? 'copied' : 'refused';
}
