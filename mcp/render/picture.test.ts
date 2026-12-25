// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { inflateSync } from 'node:zlib';
import { Resvg } from '@resvg/resvg-wasm';
import { describe, expect, it } from 'vitest';
import { DEMO_VENUE_PRESETS } from '../../src/library/demo-presets.js';
import { DEFAULT_COLORMAP_CONFIG } from '../../src/model/colormap-config.js';
import { parseBand } from '../lib/bands.js';
import { createProject, type Project } from '../lib/project-file.js';
import { convertToPng, drawPicture, type PictureRequest } from './picture.js';
import { encodePng } from './png.js';
import { SvgCanvas, type SvgFontSet } from './svg-canvas.js';

const REQUEST: PictureRequest = {
  view: 'plan',
  band: parseBand('A', 'third'),
  widthPx: 900,
  range: null,
  heatmap: true,
  mics: true,
};

function openDemo(id: string): Project {
  const preset = DEMO_VENUE_PRESETS.find((candidate) => candidate.id === id);
  if (!preset) throw new Error(`No demo venue ${id}.`);
  return createProject('demo', {}, preset.createScene(), DEFAULT_COLORMAP_CONFIG, []);
}

/** Pixels of a picture, as RGBA. */
function rasterize(svg: string): { width: number; pixels: Uint8Array } {
  const image = new Resvg(svg).render();
  return { width: image.width, pixels: image.pixels };
}

/** Rows of an RGB PNG written without filters, as `encodePng` does. */
function decodePng(png: Uint8Array): { width: number; height: number; rows: Uint8Array } {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  const length = view.getUint32(33);
  return { width, height, rows: inflateSync(png.subarray(41, 41 + length)) };
}

describe('drawPicture', () => {
  it.each(DEMO_VENUE_PRESETS.map(({ id }) => id))('draws both views of %s', async (id) => {
    for (const view of ['plan', 'section'] as const) {
      // The painters may only make the canvas calls that SvgCanvas knows: a new one fails here.
      const picture = await drawPicture(openDemo(id), { ...REQUEST, view });
      expect(picture.widthPx).toBe(900);
      // Any three letters can turn up in the bytes of the map.
      const drawing = picture.svg.replace(/base64,[^"]+/, '');
      expect(drawing).not.toMatch(/NaN|undefined|Infinity/);

      const png = await convertToPng(picture);
      const header = new DataView(png.buffer, png.byteOffset + 16, 8);
      expect([header.getUint32(0), header.getUint32(4)]).toEqual([900, picture.heightPx]);
    }
  });

  it('shows the levels pixel for pixel, without smoothing', async () => {
    const { svg } = await drawPicture(openDemo('club-cardioid-pa'), REQUEST);
    const map = decodePng(Buffer.from(/base64,([^"]+)"/.exec(svg)?.[1] ?? '', 'base64'));
    const mapAlone = svg.replace(/(<image [^>]+>)[\s\S]*(<\/svg>)/, '$1$2');
    const { width, pixels } = rasterize(mapAlone);
    expect(width).toBe(map.width);

    let worst = 0;
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < width; x++) {
        for (let c = 0; c < 3; c++) {
          const drawn = pixels[(y * width + x) * 4 + c];
          const expected = map.rows[y * (1 + width * 3) + 1 + x * 3 + c];
          worst = Math.max(worst, Math.abs(drawn - expected));
        }
      }
    }
    expect(worst).toBe(0);
  });

  it('uses the range given, and draws the geometry alone on demand', async () => {
    const project = openDemo('club-cardioid-pa');
    const ranged = await drawPicture(project, { ...REQUEST, range: { minDb: 80, maxDb: 110 } });
    expect([ranged.minDb, ranged.maxDb]).toEqual([80, 110]);
    expect(ranged.svg).toContain('110 dB');

    const geometry = await drawPicture(project, { ...REQUEST, heatmap: false });
    expect(geometry.svg).not.toContain(' dB<');
    expect(geometry.svg).toContain('<text');
  });

  it('draws the front of a box turned backwards on the side of the stage, as the app does', () => {
    const canvas = new SvgCanvas({} as SvgFontSet);
    canvas.translate(100, 50);
    canvas.scale(-1, 1);
    canvas.beginPath();
    canvas.moveTo(10, -4);
    canvas.lineTo(10, 4);
    canvas.stroke();
    expect(canvas.toSvgElements()).toMatch(/M90 46 ?L90 54/);
  });

  it('keeps names that look like markup as text', async () => {
    const project = openDemo('club-cardioid-pa');
    const [zone, ...zones] = project.scene.surfaces;
    const scene = {
      ...project.scene,
      surfaces: [{ ...zone, name: '<script>&"\u0007' }, ...zones],
    };
    const { svg } = await drawPicture({ ...project, scene }, REQUEST);
    expect(svg).toContain('&lt;script&gt;&amp;&quot;');
    expect(svg).not.toContain('<script');
  });
});

describe('encodePng', () => {
  it('writes the size and the colours, without the alpha channel', () => {
    const data = Uint8Array.of(1, 2, 3, 255, 4, 5, 6, 0);
    const { width, height, rows } = decodePng(encodePng({ width: 1, height: 2, data }));
    expect([width, height]).toEqual([1, 2]);
    expect([...rows]).toEqual([0, 1, 2, 3, 0, 4, 5, 6]);
  });

  it('gives each block the checksum of the PNG standard', () => {
    // The checksum of the empty IEND block is a constant of the format.
    const png = encodePng({ width: 1, height: 1, data: new Uint8Array(4) });
    expect([...png.subarray(-4)]).toEqual([0xae, 0x42, 0x60, 0x82]);
  });
});
