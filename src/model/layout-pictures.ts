// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Pictures behind the plan and the section: where they are in the venue, and at which scale. No DOM. */

import type { WorldPoint2D } from '../viewport/viewport-coords.js';
import { isLayoutImageId, MAX_LAYOUT_IMAGE_SIDE_PX, type LayoutImage } from './layout-images.js';
import type { ProjectScene } from './project-types.js';
import { resolveSectionPlane } from './section-plane.js';

/** The view that a picture belongs to. */
export type LayoutPictureView = 'plan' | 'section';

/** A point of the image in pixels, from its top left corner. */
export interface LayoutPixel {
  readonly x: number;
  readonly y: number;
}

/** A picture placed behind a view. Its bytes are a `LayoutImage`, never part of the scene. */
export interface LayoutPicture {
  /** File name. */
  readonly name: string;
  readonly imageId: string;
  readonly widthPx: number;
  readonly heightPx: number;
  /** Point A in the image. */
  readonly anchorPx: LayoutPixel;
  /** Point A in the venue: `u` = X, `v` = Y in the plan, Z in the section. */
  readonly anchorWorldM: WorldPoint2D;
  readonly metersPerPixel: number;
  /** Counter-clockwise around A. */
  readonly rotationDeg: number;
  /** 0 to 1. */
  readonly opacity: number;
  /** Opacity of the map over the picture, 0 to 1. */
  readonly mapOpacity: number;
  readonly visible: boolean;
  readonly locked: boolean;
}

/** At most one picture per view. */
export type LayoutPictures = { readonly [view in LayoutPictureView]?: LayoutPicture };

/** The views that can have a picture. */
export const LAYOUT_PICTURE_VIEWS: readonly LayoutPictureView[] = ['plan', 'section'];

/** Least distance between A and B, in pixels of the image, to set a scale. */
export const MIN_CALIBRATION_PX = 10;
/** Shortest real distance to set a scale. */
export const MIN_CALIBRATION_M = 0.1;
/** Longest real distance to set a scale. */
export const MAX_CALIBRATION_M = 10_000;

const DEFAULT_NAME = 'Picture';
const DEFAULT_OPACITY = 0.5;
const DEFAULT_MAP_OPACITY = 0.6;
const MAX_NAME_LENGTH = 200;
/** Far beyond any venue, and small enough for the browser to place the picture. */
const MAX_COORDINATE = 1e6;

/** Null when absent or unusable. Opacities are limited to 0–1; other bad optional values get their default. */
export function resolveLayoutPicture(
  scene: ProjectScene,
  view: LayoutPictureView,
): LayoutPicture | null {
  const raw = asRecord(asRecord(scene.layoutPictures)?.[view]);
  if (!raw) return null;
  const { imageId, widthPx, heightPx, metersPerPixel } = raw;
  const anchorPx = asRecord(raw.anchorPx);
  const anchorWorldM = asRecord(raw.anchorWorldM);
  if (
    !isLayoutImageId(imageId) ||
    !isSide(widthPx) ||
    !isSide(heightPx) ||
    !isCoordinate(metersPerPixel) ||
    metersPerPixel <= 0 ||
    !isCoordinate(anchorPx?.x) ||
    !isCoordinate(anchorPx.y) ||
    !isCoordinate(anchorWorldM?.u) ||
    !isCoordinate(anchorWorldM.v)
  ) {
    return null;
  }
  return {
    name: typeof raw.name === 'string' ? raw.name.slice(0, MAX_NAME_LENGTH) : DEFAULT_NAME,
    imageId,
    widthPx,
    heightPx,
    anchorPx: { x: anchorPx.x, y: anchorPx.y },
    anchorWorldM: { u: anchorWorldM.u, v: anchorWorldM.v },
    metersPerPixel,
    rotationDeg: isCoordinate(raw.rotationDeg) ? wrapDegrees(raw.rotationDeg) : 0,
    opacity: limitOpacity(raw.opacity, DEFAULT_OPACITY),
    mapOpacity: limitOpacity(raw.mapOpacity, DEFAULT_MAP_OPACITY),
    visible: typeof raw.visible === 'boolean' ? raw.visible : true,
    locked: typeof raw.locked === 'boolean' ? raw.locked : false,
  };
}

/** Whether a view can show its picture. That of the section fits the plane at 0° only. */
export function canShowLayoutPicture(scene: ProjectScene, view: LayoutPictureView): boolean {
  return view === 'plan' || resolveSectionPlane(scene).angleDeg === 0;
}

/** The picture to draw behind a view: null when there is none, or when it is hidden. */
export function visibleLayoutPicture(
  scene: ProjectScene,
  view: LayoutPictureView,
): LayoutPicture | null {
  const picture = resolveLayoutPicture(scene, view);
  return picture?.visible && canShowLayoutPicture(scene, view) ? picture : null;
}

/** IDs of the images that the scene uses, hidden pictures too, each of them once. */
export function layoutImageIdsInUse(scene: ProjectScene): readonly string[] {
  const ids = LAYOUT_PICTURE_VIEWS.flatMap((view) => resolveLayoutPicture(scene, view) ?? []);
  return [...new Set(ids.map(({ imageId }) => imageId))];
}

/** Size to store: the same shape, with the longest side within the limit. */
export function fitLayoutImageSize(
  widthPx: number,
  heightPx: number,
): { readonly widthPx: number; readonly heightPx: number } {
  const factor = Math.min(1, MAX_LAYOUT_IMAGE_SIDE_PX / Math.max(widthPx, heightPx));
  return {
    widthPx: Math.max(1, Math.round(widthPx * factor)),
    heightPx: Math.max(1, Math.round(heightPx * factor)),
  };
}

/** A new picture, whole and centred in the venue bounds. */
export function createLayoutPicture(
  name: string,
  image: LayoutImage,
  scene: ProjectScene,
  view: LayoutPictureView,
): LayoutPicture {
  const { planBounds: plan, sectionBounds: side } = scene;
  const [uMin, uMax, vMin, vMax] =
    view === 'plan'
      ? [plan.xMin, plan.xMax, plan.yMin, plan.yMax]
      : [side.xMin, side.xMax, side.zMin, side.zMax];
  const { id, widthPx, heightPx } = image;
  return {
    name: name.slice(0, MAX_NAME_LENGTH),
    imageId: id,
    widthPx,
    heightPx,
    anchorPx: { x: widthPx / 2, y: heightPx / 2 },
    anchorWorldM: { u: (uMin + uMax) / 2, v: (vMin + vMax) / 2 },
    metersPerPixel: Math.min((uMax - uMin) / widthPx, (vMax - vMin) / heightPx),
    rotationDeg: 0,
    opacity: DEFAULT_OPACITY,
    mapOpacity: DEFAULT_MAP_OPACITY,
    visible: true,
    locked: false,
  };
}

/** Where a pixel of the image is in the venue. */
export function layoutPixelToWorld(picture: LayoutPicture, pixel: LayoutPixel): WorldPoint2D {
  const { anchorPx, anchorWorldM, metersPerPixel } = picture;
  const { cos, sin } = rotationOf(picture);
  const dx = (pixel.x - anchorPx.x) * metersPerPixel;
  const dy = (anchorPx.y - pixel.y) * metersPerPixel;
  return {
    u: anchorWorldM.u + dx * cos - dy * sin,
    v: anchorWorldM.v + dx * sin + dy * cos,
  };
}

/** The pixel of the image, possibly outside of it, at a point of the venue. */
export function worldToLayoutPixel(picture: LayoutPicture, world: WorldPoint2D): LayoutPixel {
  const { anchorPx, anchorWorldM, metersPerPixel } = picture;
  const { cos, sin } = rotationOf(picture);
  const du = (world.u - anchorWorldM.u) / metersPerPixel;
  const dv = (world.v - anchorWorldM.v) / metersPerPixel;
  return {
    x: anchorPx.x + du * cos + dv * sin,
    y: anchorPx.y + du * sin - dv * cos,
  };
}

/**
 * The picture at the scale where A and B are `distanceM` apart. A becomes its anchor and keeps its
 * place in the venue. Null when the points or the distance are out of the limits above.
 */
export function calibrateLayoutPicture(
  picture: LayoutPicture,
  aPx: LayoutPixel,
  bPx: LayoutPixel,
  distanceM: number,
): LayoutPicture | null {
  const distancePx = Math.hypot(bPx.x - aPx.x, bPx.y - aPx.y);
  const isUsable =
    distancePx >= MIN_CALIBRATION_PX &&
    distanceM >= MIN_CALIBRATION_M &&
    distanceM <= MAX_CALIBRATION_M &&
    Number.isFinite(distancePx);
  if (!isUsable) return null;
  return {
    ...picture,
    anchorPx: { x: aPx.x, y: aPx.y },
    anchorWorldM: layoutPixelToWorld(picture, aPx),
    metersPerPixel: distanceM / distancePx,
  };
}

/** Whether a point of the venue is on the picture. */
export function isOnLayoutPicture(picture: LayoutPicture, world: WorldPoint2D): boolean {
  const { x, y } = worldToLayoutPixel(picture, world);
  return x >= 0 && y >= 0 && x <= picture.widthPx && y <= picture.heightPx;
}

/** The upright box around the picture, turned as it is. */
export function layoutPictureBounds(picture: LayoutPicture): {
  readonly uMin: number;
  readonly uMax: number;
  readonly vMin: number;
  readonly vMax: number;
} {
  const { widthPx, heightPx } = picture;
  const corners = [
    { x: 0, y: 0 },
    { x: widthPx, y: 0 },
    { x: 0, y: heightPx },
    { x: widthPx, y: heightPx },
  ].map((pixel) => layoutPixelToWorld(picture, pixel));
  const us = corners.map(({ u }) => u);
  const vs = corners.map(({ v }) => v);
  return {
    uMin: Math.min(...us),
    uMax: Math.max(...us),
    vMin: Math.min(...vs),
    vMax: Math.max(...vs),
  };
}

function rotationOf({ rotationDeg }: Pick<LayoutPicture, 'rotationDeg'>): {
  readonly cos: number;
  readonly sin: number;
} {
  const angle = (rotationDeg * Math.PI) / 180;
  return { cos: Math.cos(angle), sin: Math.sin(angle) };
}

function asRecord(value: unknown): Readonly<Record<string, unknown>> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function isSide(value: unknown): value is number {
  return Number.isInteger(value) && isCoordinate(value) && value > 0;
}

function isCoordinate(value: unknown): value is number {
  return typeof value === 'number' && Math.abs(value) <= MAX_COORDINATE;
}

function limitOpacity(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(1, value))
    : fallback;
}

/** Turned to `rotationDeg` around a point of the view, which stays on the same pixel. */
export function turnLayoutPicture(
  picture: LayoutPicture,
  rotationDeg: number,
  { u, v }: WorldPoint2D,
): LayoutPicture {
  const { anchorWorldM } = picture;
  const { cos, sin } = rotationOf({ rotationDeg: rotationDeg - picture.rotationDeg });
  const [du, dv] = [anchorWorldM.u - u, anchorWorldM.v - v];
  return {
    ...picture,
    rotationDeg,
    anchorWorldM: { u: u + du * cos - dv * sin, v: v + du * sin + dv * cos },
  };
}

/** The same angle within −180 to 180°. */
export function wrapDegrees(angle: number): number {
  return Math.abs(angle) <= 180 ? angle : angle - 360 * Math.round(angle / 360);
}

/** The scene with `newId` in the pictures that show the image `oldId`. */
export function replaceLayoutImageId(
  scene: ProjectScene,
  oldId: string,
  newId: string,
): ProjectScene {
  const { layoutPictures = {} } = scene;
  const entries = Object.entries(layoutPictures).map(([view, picture]) => [
    view,
    picture?.imageId === oldId ? { ...picture, imageId: newId } : picture,
  ]);
  return { ...scene, layoutPictures: Object.fromEntries(entries) };
}
