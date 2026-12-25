// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Layout pictures in a view: their place on the screen, and what stands for one that is missing. */

import type { LayoutPicture } from '../model/layout-pictures.js';
import { worldToScreen, type ViewportCamera2D } from './viewport-coords.js';

/** What the views show around the map and behind a layout picture. */
export const VIEW_BACKGROUND = '#060911';

const OUTLINE_COLOR = '#94a3b8';
const NAME_FONT = '11px Inter, system-ui, sans-serif';
const NAME_MARGIN_PX = 8;

/** From image pixels to CSS pixels, in the order of `ctx.transform` and of the CSS `matrix()`. */
export function layoutPictureMatrix(
  picture: LayoutPicture,
  camera: ViewportCamera2D,
  cssWidth: number,
  cssHeight: number,
): readonly [number, number, number, number, number, number] {
  const { anchorPx, anchorWorldM, metersPerPixel, rotationDeg } = picture;
  const anchor = worldToScreen(camera, cssWidth, cssHeight, anchorWorldM.u, anchorWorldM.v);
  const scale = metersPerPixel * camera.pixelsPerMeter;
  const angle = (rotationDeg * Math.PI) / 180;
  const cos = scale * Math.cos(angle);
  const sin = scale * Math.sin(angle);
  return [
    cos,
    -sin,
    sin,
    cos,
    anchor.px - cos * anchorPx.x - sin * anchorPx.y,
    anchor.py + sin * anchorPx.x - cos * anchorPx.y,
  ];
}

/** Draws the image on the bare background of a view, which it fills. */
export function drawLayoutPicture(
  ctx: CanvasRenderingContext2D,
  picture: LayoutPicture,
  image: CanvasImageSource | null,
  camera: ViewportCamera2D,
  cssWidth: number,
  cssHeight: number,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, cssWidth, cssHeight);
  ctx.clip();
  ctx.fillStyle = VIEW_BACKGROUND;
  ctx.fillRect(0, 0, cssWidth, cssHeight);
  if (image) {
    ctx.imageSmoothingQuality = 'high';
    ctx.globalAlpha = picture.opacity;
    ctx.transform(...layoutPictureMatrix(picture, camera, cssWidth, cssHeight));
    ctx.drawImage(image, 0, 0, picture.widthPx, picture.heightPx);
  }
  ctx.restore();
}

/** Draws the outline and the name of a picture whose image is not there. */
export function drawMissingLayoutPicture(
  ctx: CanvasRenderingContext2D,
  picture: LayoutPicture,
  camera: ViewportCamera2D,
  cssWidth: number,
  cssHeight: number,
): void {
  const [a, b, c, d, e, f] = layoutPictureMatrix(picture, camera, cssWidth, cssHeight);
  const { widthPx, heightPx } = picture;
  const corners = [
    [0, 0],
    [widthPx, 0],
    [widthPx, heightPx],
    [0, heightPx],
  ].map(([x, y]) => ({ x: a * x + c * y + e, y: b * x + d * y + f }));

  ctx.save();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  corners.forEach(({ x, y }, i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.closePath();
  ctx.stroke();

  // At the upper left of what is seen of it, level whatever the rotation
  const xs = corners.map(({ x }) => x);
  const ys = corners.map(({ y }) => y);
  const left = Math.max(0, Math.min(...xs));
  const top = Math.max(0, Math.min(...ys));
  if (left < Math.min(cssWidth, Math.max(...xs)) && top < Math.min(cssHeight, Math.max(...ys))) {
    ctx.font = NAME_FONT;
    ctx.fillStyle = OUTLINE_COLOR;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(`${picture.name} (picture missing)`, left + NAME_MARGIN_PX, top + NAME_MARGIN_PX);
  }
  ctx.restore();
}
