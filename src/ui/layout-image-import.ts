// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** From a file of the user to the image of a layout picture. Browser only. */

import {
  createLayoutImageId,
  isLayoutImage,
  readImageHeader,
  type LayoutImage,
} from '../model/layout-images.js';
import { fitLayoutImageSize } from '../model/layout-pictures.js';

/** Shown for a PDF, a HEIC photo or a damaged file. */
export const LAYOUT_PICTURE_UNREADABLE =
  'This file is not a picture the browser can read. Use JPEG, PNG or WebP.';

/** Shown instead of a long wait that ends with nothing. */
export const LAYOUT_PICTURE_TOO_LARGE =
  'This picture is too large for the browser. Save it with 8000 pixels at most on its longest side.';

/** 20,000 × 20,000 still opens in Chromium. A larger one fails, or keeps the computer busy for long. */
const MAX_SOURCE_PIXELS = 400_000_000;
/** The size stands near the start, after the thumbnail that a phone writes. */
const HEADER_BYTES = 1_000_000;

/** Types for the file dialog. With this list, a phone turns its HEIC photos into JPEG by itself. */
export const LAYOUT_PICTURE_FILE_TYPES = 'image/jpeg,image/png,image/webp';

const JPEG_QUALITY = 0.85;

/**
 * Upright, at most 4096 px long, on white: the black lines of a transparent plan would be invisible on
 * the dark views. Always encoded again, which leaves out the place where a phone took the photo.
 * Throws when the browser cannot read the file: a `RangeError` when it is too large.
 */
export async function prepareLayoutImage(file: Blob): Promise<LayoutImage> {
  const header = readImageHeader(new Uint8Array(await file.slice(0, HEADER_BYTES).arrayBuffer()));
  if (header && header.widthPx * header.heightPx > MAX_SOURCE_PIXELS) {
    throw new RangeError('Too many pixels');
  }
  const source = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const { widthPx, heightPx } = fitLayoutImageSize(source.width, source.height);
    const canvas = document.createElement('canvas');
    canvas.width = widthPx;
    canvas.height = heightPx;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('No canvas');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, widthPx, heightPx);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, widthPx, heightPx);
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY);
    });
    if (!blob) throw new Error('No JPEG');
    const image: LayoutImage = {
      id: createLayoutImageId(),
      mimeType: 'image/jpeg',
      widthPx,
      heightPx,
      bytes: new Uint8Array(await blob.arrayBuffer()),
    };
    // What the project file would refuse later must not get into the project
    if (!isLayoutImage(image)) throw new Error('Unexpected image');
    return image;
  } finally {
    source.close();
  }
}
