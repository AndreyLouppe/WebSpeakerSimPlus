// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Plan and section pictures, drawn with the painters of the app and without a browser. */

import { Resvg, initWasm } from '@resvg/resvg-wasm';
import type { ColormapConfig } from '../../src/model/colormap-config.js';
import {
  resolveEffectiveSplRange,
  resolveRelativeToleranceDb,
} from '../../src/model/colormap-config.js';
import { levelUnit } from '../../src/export/picture-caption.js';
import { formatRelativeReading, readRelativeMap } from '../../src/model/relative-reading.js';
import type { ProjectScene } from '../../src/model/project-types.js';
import { resolveSectionPlane } from '../../src/model/section-plane.js';
import { resolveGridSteps } from '../../src/physics/grid-steps.js';
import {
  evaluatePlanGrid,
  evaluateSectionGrid,
  expandSceneRadiators,
} from '../../src/physics/summation-solver.js';
import { evaluateVirtualMicFromRadiators } from '../../src/physics/virtual-mic-solver.js';
import { paintViewportCadOverlay } from '../../src/viewport/canvas-cad-painter.js';
import { renderHeatmapPixels } from '../../src/viewport/software-heatmap.js';
import { fitCameraToWorldBox } from '../../src/viewport/viewport-coords.js';
import type { Band } from '../lib/bands.js';
import type { Project } from '../lib/project-file.js';
import { readFontMetrics } from './font-metrics.js';
import { encodePng } from './png.js';
import { loadResource } from './resources.js';
import { SvgCanvas, type SvgFontFace, type SvgFontSet } from './svg-canvas.js';

/** What to draw. */
export interface PictureRequest {
  readonly view: 'plan' | 'section';
  readonly band: Band;
  readonly widthPx: number;
  /** Colours of the levels; `null` for the range the app would choose. */
  readonly range: { readonly minDb: number; readonly maxDb: number } | null;
  /** Without the levels, the picture shows the geometry alone. */
  readonly heatmap: boolean;
  /** Microphones and their labels, which can hide what is under them. */
  readonly mics: boolean;
}

/** A finished picture, as SVG, with its size and its range. */
export interface Picture {
  readonly svg: string;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly minDb: number;
  readonly maxDb: number;
  /** Figures of the relative map, when it is drawn. */
  readonly reading?: string;
}

interface DrawingTools {
  readonly fonts: SvgFontSet;
  readonly fontFiles: Uint8Array[];
}

/** The app is drawn on a screen of this width, or close to it, so that texts stay readable. */
const MIN_CSS_WIDTH = 480;
const MAX_CSS_WIDTH = 1000;
const USUAL_PIXEL_RATIO = 1.5;
/** Limits of height over width: the ruler and the legend need some room. */
const MIN_ASPECT = 0.36;
const MAX_ASPECT = 1.25;

let drawingTools: Promise<DrawingTools> | null = null;

/** Draws one view of the project. */
export async function drawPicture(project: Project, request: PictureRequest): Promise<Picture> {
  const { view, band, widthPx, heatmap, mics } = request;
  const { fonts } = await loadDrawingTools();
  const { speakers } = project;
  const scene: ProjectScene = {
    ...project.scene,
    bandSelection: band.selection,
    ...(!mics && { virtualMics: [] }),
  };
  const colormap: ColormapConfig = request.range
    ? {
        ...project.colormap,
        // A range that was asked for takes the place of the relative map
        relativeToleranceDb: undefined,
        rangeMode: 'manual',
        minSplDb: request.range.minDb,
        maxSplDb: request.range.maxDb,
      }
    : project.colormap;

  const isPlan = view === 'plan';
  const plan = scene.planBounds;
  const section = resolveSectionPlane(scene);
  const [xMin, xMax] = isPlan ? [plan.xMin, plan.xMax] : [section.dMin, section.dMax];
  const [vMin, vMax] = isPlan ? [plan.yMin, plan.yMax] : [section.zMin, section.zMax];
  const cssWidth = clamp(widthPx / USUAL_PIXEL_RATIO, MIN_CSS_WIDTH, MAX_CSS_WIDTH);
  const pixelRatio = widthPx / cssWidth;
  const heightPx = Math.round(
    widthPx * clamp((vMax - vMin) / (xMax - xMin), MIN_ASPECT, MAX_ASPECT),
  );
  const cssHeight = heightPx / pixelRatio;
  const camera = fitCameraToWorldBox(xMin, xMax, vMin, vMax, cssWidth, cssHeight);

  const { planStepM, sectionStepM } = resolveGridSteps(scene, 'fine');
  // As in the app, the colours of both views follow the levels of the plan.
  const isRelative = resolveRelativeToleranceDb(colormap) !== null;
  const needsPlan = heatmap && (isPlan || isRelative || colormap.rangeMode !== 'manual');
  const planGrid = needsPlan ? evaluatePlanGrid(scene, speakers, planStepM) : null;
  const range = resolveEffectiveSplRange(colormap, planGrid?.stats);
  const sectionGrid =
    heatmap && !isPlan ? evaluateSectionGrid(scene, speakers, sectionStepM) : null;
  const grid = isPlan ? planGrid : sectionGrid;

  const radiators = heatmap ? expandSceneRadiators(scene, speakers) : [];
  const canvas = new SvgCanvas(fonts);
  paintViewportCadOverlay(canvas.asContext(), {
    mode: view,
    scene,
    speakerMap: speakers,
    selected: null,
    keepNames: true,
    virtualMicResponses: heatmap
      ? scene.virtualMics
          .filter((mic) => mic.enabled)
          .map((mic) => evaluateVirtualMicFromRadiators(mic, scene, radiators))
      : [],
    camera,
    cssWidth,
    cssHeight,
    ruler: null,
    ...(heatmap && { colormap, effectiveSplRange: range }),
  });

  const pixels = renderHeatmapPixels(
    grid && { ...grid, uMin: xMin, uMax: xMax, vMin, vMax },
    camera,
    colormap,
    range,
    cssWidth,
    cssHeight,
    pixelRatio,
  );
  const figures = isRelative && heatmap ? readRelativeMap(colormap, planGrid) : null;
  const reading = figures
    ? formatRelativeReading(figures, levelUnit(band.selection))
    : isRelative && heatmap
      ? 'No audience area with sound: nothing to compare with'
      : undefined;
  const background = `data:image/png;base64,${encodePng(pixels).toString('base64')}`;
  return {
    svg:
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ` +
      `width="${widthPx}" height="${heightPx}" viewBox="0 0 ${cssWidth} ${cssHeight}">\n` +
      `<image width="${cssWidth}" height="${cssHeight}" preserveAspectRatio="none" ` +
      `image-rendering="optimizeSpeed" xlink:href="${background}"/>\n` +
      `${canvas.toSvgElements()}\n</svg>\n`,
    widthPx,
    heightPx,
    minDb: range.minSplDb,
    maxDb: range.maxSplDb,
    ...(reading && { reading }),
  };
}

/** Turns a picture into a PNG file. */
export async function convertToPng(picture: Picture): Promise<Uint8Array> {
  const { fontFiles } = await loadDrawingTools();
  const drawing = new Resvg(picture.svg, {
    fitTo: { mode: 'width', value: picture.widthPx },
    font: { fontBuffers: fontFiles, defaultFontFamily: 'Inter' },
  });
  try {
    const image = drawing.render();
    try {
      return image.asPng();
    } finally {
      image.free();
    }
  } finally {
    drawing.free();
  }
}

/** Reads the fonts and starts the SVG renderer, once. */
function loadDrawingTools(): Promise<DrawingTools> {
  drawingTools ??= (async () => {
    await initWasm(loadResource('svgRenderer'));
    const files = {
      sansRegular: loadResource('sansRegular'),
      sansBold: loadResource('sansBold'),
      monoRegular: loadResource('monoRegular'),
      monoBold: loadResource('monoBold'),
    };
    const face = (family: string, regular: Uint8Array, bold: Uint8Array): SvgFontFace => ({
      family,
      regular: readFontMetrics(regular),
      bold: readFontMetrics(bold),
    });
    return {
      fonts: {
        sans: face('Inter, sans-serif', files.sansRegular, files.sansBold),
        mono: face('JetBrains Mono, monospace', files.monoRegular, files.monoBold),
      },
      fontFiles: Object.values(files),
    };
  })();
  return drawingTools;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
