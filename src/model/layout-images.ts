// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Bytes of the layout pictures, and their form in a project file. No DOM. A project file may come from
 * a stranger: nothing gets in without the checks of `isLayoutImage`.
 */

/** Longest side of a stored image. */
export const MAX_LAYOUT_IMAGE_SIDE_PX = 4096;
/** Several times the largest image that an import gives. */
export const MAX_LAYOUT_IMAGE_BYTES = 24 * 1024 * 1024;

/** The formats of the stored images. SVG is none of them: it can hold scripts and links. */
export type LayoutImageType = 'image/jpeg' | 'image/png' | 'image/webp';

/** An image that a layout picture shows. It never changes: other bytes get another `id`. */
export interface LayoutImage {
  /** `img-` and 32 random hexadecimal digits. */
  readonly id: string;
  readonly mimeType: LayoutImageType;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly bytes: Uint8Array;
}

/** What the first bytes of an image say. */
interface ImageHeader {
  readonly mimeType: LayoutImageType;
  readonly widthPx: number;
  readonly heightPx: number;
}

/** Bytes turned into text at once: more would be too many arguments for a function. */
const CHUNK = 0x8000;

/** Whether `value` is written like the ID of an image. */
export function isLayoutImageId(value: unknown): value is string {
  return typeof value === 'string' && /^img-[0-9a-f]{32}$/.test(value);
}

/** An ID for a new image. */
export function createLayoutImageId(): string {
  const digits = crypto.getRandomValues(new Uint8Array(16));
  return `img-${Array.from(digits, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

/** Whether every field is right, and the bytes are an image of the type and size that they claim. */
export function isLayoutImage(value: unknown): value is LayoutImage {
  if (typeof value !== 'object' || value === null) return false;
  const { id, mimeType, widthPx, heightPx, bytes } = value as Partial<Record<string, unknown>>;
  if (!isLayoutImageId(id) || !(bytes instanceof Uint8Array)) return false;
  if (bytes.length > MAX_LAYOUT_IMAGE_BYTES) return false;
  const header = readImageHeader(bytes);
  return (
    header !== null &&
    header.mimeType === mimeType &&
    header.widthPx === widthPx &&
    header.heightPx === heightPx &&
    Math.min(header.widthPx, header.heightPx) >= 1 &&
    Math.max(header.widthPx, header.heightPx) <= MAX_LAYOUT_IMAGE_SIDE_PX
  );
}

/** Item of `layoutImages`: the same fields, with `base64` instead of `bytes`. */
export function layoutImageToJson(image: LayoutImage): Record<string, string | number> {
  const { id, mimeType, widthPx, heightPx, bytes } = image;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return { id, mimeType, widthPx, heightPx, base64: btoa(binary) };
}

/** Null when anything is missing or wrong: a bad image never prevents a project from opening. */
export function layoutImageFromJson(raw: unknown): LayoutImage | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { id, mimeType, widthPx, heightPx, base64 } = raw as Partial<Record<string, unknown>>;
  if (typeof base64 !== 'string' || base64.length > (MAX_LAYOUT_IMAGE_BYTES * 4) / 3 + 4) {
    return null;
  }
  let binary: string;
  try {
    binary = atob(base64);
  } catch {
    return null;
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const image = { id, mimeType, widthPx, heightPx, bytes };
  return isLayoutImage(image) ? image : null;
}

/** The images of a project file that its scene uses, without those that are damaged. */
export function readLayoutImages(raw: unknown, idsInUse: readonly string[]): LayoutImage[] {
  if (!Array.isArray(raw)) return [];
  const items: unknown[] = raw;
  return idsInUse.flatMap((id) => {
    const item = items.find((other) => (other as { id?: unknown } | null)?.id === id);
    return layoutImageFromJson(item) ?? [];
  });
}

/**
 * Type and size as written in the image itself. A small file can announce an image that would fill the
 * memory once decoded.
 */
export function readImageHeader(bytes: Uint8Array): ImageHeader | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const hasText = (offset: number, text: string): boolean =>
    [...text].every((char, i) => bytes[offset + i] === char.charCodeAt(0));
  try {
    if (hasText(0, '\x89PNG\r\n\x1a\n') && hasText(12, 'IHDR')) {
      return { mimeType: 'image/png', widthPx: view.getUint32(16), heightPx: view.getUint32(20) };
    }
    if (hasText(0, 'RIFF') && hasText(8, 'WEBP')) {
      const size = readWebpSize(view, hasText);
      return size && { mimeType: 'image/webp', ...size };
    }
    if (hasText(0, '\xff\xd8\xff')) {
      const size = readJpegSize(view);
      return size && { mimeType: 'image/jpeg', ...size };
    }
  } catch {
    // The bytes end before the size
  }
  return null;
}

function readWebpSize(
  view: DataView,
  hasText: (offset: number, text: string) => boolean,
): Omit<ImageHeader, 'mimeType'> | null {
  if (hasText(12, 'VP8X')) {
    const size = (offset: number): number =>
      1 + view.getUint16(offset, true) + view.getUint8(offset + 2) * 0x10000;
    return { widthPx: size(24), heightPx: size(27) };
  }
  if (hasText(12, 'VP8L') && view.getUint8(20) === 0x2f) {
    const bits = view.getUint32(21, true);
    return { widthPx: 1 + (bits & 0x3fff), heightPx: 1 + ((bits >>> 14) & 0x3fff) };
  }
  if (hasText(12, 'VP8 ') && hasText(23, '\x9d\x01\x2a')) {
    return {
      widthPx: view.getUint16(26, true) & 0x3fff,
      heightPx: view.getUint16(28, true) & 0x3fff,
    };
  }
  return null;
}

/** The size is in the first "start of frame" segment. */
function readJpegSize(view: DataView): Omit<ImageHeader, 'mimeType'> | null {
  let offset = 2;
  while (view.getUint8(offset) === 0xff) {
    const marker = view.getUint8(offset + 1);
    if (marker === 0xff) {
      offset += 1; // Padding between segments
      continue;
    }
    // C4, C8 and CC are no frames; DA starts the pixels
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { widthPx: view.getUint16(offset + 7), heightPx: view.getUint16(offset + 5) };
    }
    if (marker === 0xda) return null;
    offset += 2 + view.getUint16(offset + 2);
  }
  return null;
}
