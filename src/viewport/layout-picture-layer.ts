// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** The layout picture under the map of a viewport: one `<img>`, that the browser moves without redrawing. */

import type { LayoutImage } from '../model/layout-images.js';
import type { LayoutPicture } from '../model/layout-pictures.js';
import { layoutPictureMatrix } from './layout-picture-painter.js';
import type { ViewportCamera2D } from './viewport-coords.js';

/** Fills `host`, which stays hidden without picture, and frees the image that it no longer shows. */
export class LayoutPictureLayer {
  private readonly img = document.createElement('img');
  private shown: { readonly image: LayoutImage; readonly url: string } | null = null;
  private failedImageId: string | null = null;

  /** `onFail` is called when the browser cannot read an image: `show` answers false from then on. */
  constructor(
    private readonly host: HTMLElement,
    onFail: () => void,
  ) {
    const { img } = this;
    img.alt = '';
    img.decoding = 'async';
    img.addEventListener('error', () => {
      if (!this.shown) return;
      this.failedImageId = this.shown.image.id;
      onFail();
    });
    host.replaceChildren(img);
  }

  /** Shows `picture` as seen by `camera`, or nothing. False when its image cannot be shown. */
  public show(
    picture: LayoutPicture | null,
    image: LayoutImage | null,
    camera: ViewportCamera2D,
    cssWidth: number,
    cssHeight: number,
  ): boolean {
    const usable = picture && image && image.id !== this.failedImageId ? image : null;
    this.load(usable);
    if (this.host.hidden !== !picture) this.host.hidden = !picture;
    if (this.img.hidden !== !usable) this.img.hidden = !usable;
    if (!picture || !usable) return !picture;

    const matrix = layoutPictureMatrix(picture, camera, cssWidth, cssHeight);
    // A style set to what it was already costs nothing: the map can change without the picture
    const { style } = this.img;
    style.width = `${picture.widthPx}px`;
    style.height = `${picture.heightPx}px`;
    style.transform = `matrix(${matrix.join(', ')})`;
    style.opacity = String(picture.opacity);
    return true;
  }

  public dispose(): void {
    this.load(null);
  }

  private load(image: LayoutImage | null): void {
    if (image?.id === this.shown?.image.id) return;
    if (this.shown) URL.revokeObjectURL(this.shown.url);
    this.shown = null;
    if (!image) {
      this.img.removeAttribute('src');
      return;
    }
    const url = URL.createObjectURL(layoutImageBlob(image));
    this.shown = { image, url };
    this.img.src = url;
  }
}

/** The only way from stored bytes to the browser: the type is one of the three of `LayoutImage`. */
export function layoutImageBlob({ bytes, mimeType }: LayoutImage): Blob {
  return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mimeType });
}

/** Decodes an image to draw it on a canvas. Null when the browser cannot read it. */
export async function decodeLayoutImage(image: LayoutImage): Promise<ImageBitmap | null> {
  try {
    return await createImageBitmap(layoutImageBlob(image));
  } catch {
    return null;
  }
}
