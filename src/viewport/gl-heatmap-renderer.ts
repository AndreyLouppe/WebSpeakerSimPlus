// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * WebGL2 SPL Heatmap & Isoline Renderer supporting perceptual palettes (`turbo`, `inferno`, `viridis`),
 * stepped isobar fills, anti-aliased `1/2/3/6 dB` contour lines, and 2D Canvas fallback.
 */

import { buildRgbaLutBytes, createClampedTexture2D, createGlProgram } from 'stagebus/canvas';
import type { ColormapConfig, ColormapPaletteId } from '../model/project-store.js';
import { getPaletteStops } from './heatmap-palettes.js';
import { renderHeatmapPixels, type HeatmapGridInput } from './software-heatmap.js';
import type { ViewportCamera2D } from './viewport-coords.js';

export { evaluateSplLutRgb } from './heatmap-palettes.js';
export type { HeatmapGridInput } from './software-heatmap.js';

const VERTEX_SHADER_SRC = `#version 300 es
precision highp float;
const vec2 POS[4] = vec2[4](
  vec2(-1.0, -1.0),
  vec2( 1.0, -1.0),
  vec2(-1.0,  1.0),
  vec2( 1.0,  1.0)
);
out vec2 v_ndc;
void main() {
  v_ndc = POS[gl_VertexID];
  gl_Position = vec4(v_ndc, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER_SRC = `#version 300 es
precision highp float;

in vec2 v_ndc;
out vec4 outColor;

uniform sampler2D u_splTex;
uniform sampler2D u_maskTex;
uniform sampler2D u_lutTex;

uniform vec2 u_viewportPx;    // CSS width, height
uniform vec3 u_camera;        // centerX, centerV, pixelsPerMeter
uniform vec4 u_gridBounds;    // uMin, uMax, vMin, vMax
uniform vec2 u_gridDims;      // cols, rows
uniform vec4 u_colorCfg;      // minSplDb, maxSplDb, isolineStepDb, showOutsideSurfaces
uniform float u_hasMask;
uniform float u_stepped;
uniform float u_mapOpacity;    // negative: opaque, on the background

const vec3 BACKGROUND = vec3(0.024, 0.035, 0.067);

vec4 emptyColor() {
  return u_mapOpacity < 0.0 ? vec4(BACKGROUND, 1.0) : vec4(0.0);
}

float sampleSplBilinear(vec2 uv) {
  vec2 maxIdx = u_gridDims - vec2(1.0);
  vec2 fCoord = clamp(uv, 0.0, 1.0) * maxIdx;
  vec2 i0 = floor(fCoord);
  vec2 i1 = min(i0 + vec2(1.0), maxIdx);
  vec2 t = fCoord - i0;

  ivec2 p00 = ivec2(i0);
  ivec2 p10 = ivec2(i1.x, i0.y);
  ivec2 p01 = ivec2(i0.x, i1.y);
  ivec2 p11 = ivec2(i1);

  float v00 = texelFetch(u_splTex, p00, 0).r;
  float v10 = texelFetch(u_splTex, p10, 0).r;
  float v01 = texelFetch(u_splTex, p01, 0).r;
  float v11 = texelFetch(u_splTex, p11, 0).r;

  float top = mix(v00, v10, t.x);
  float bot = mix(v01, v11, t.x);
  return mix(top, bot, t.y);
}

void main() {
  vec2 screenPx = vec2(
    (v_ndc.x * 0.5 + 0.5) * u_viewportPx.x,
    (0.5 - v_ndc.y * 0.5) * u_viewportPx.y
  );

  vec2 worldUV = vec2(
    u_camera.x + (screenPx.x - u_viewportPx.x * 0.5) / u_camera.z,
    u_camera.y - (screenPx.y - u_viewportPx.y * 0.5) / u_camera.z
  );

  if (worldUV.x < u_gridBounds.x || worldUV.x > u_gridBounds.y ||
      worldUV.y < u_gridBounds.z || worldUV.y > u_gridBounds.w) {
    outColor = emptyColor();
    return;
  }

  vec2 gridUv = vec2(
    (worldUV.x - u_gridBounds.x) / max(1e-5, u_gridBounds.y - u_gridBounds.x),
    (worldUV.y - u_gridBounds.z) / max(1e-5, u_gridBounds.w - u_gridBounds.z)
  );

  float spl = sampleSplBilinear(gridUv);
  if (spl <= -110.0) {
    outColor = emptyColor();
    return;
  }

  float maskVal = 1.0;
  if (u_hasMask > 0.5) {
    ivec2 mCoord = ivec2(clamp(round(gridUv * (u_gridDims - vec2(1.0))), vec2(0.0), u_gridDims - vec2(1.0)));
    float rawMask = texelFetch(u_maskTex, mCoord, 0).r * 255.0;
    if (rawMask < 0.5) {
      maskVal = u_colorCfg.w > 0.5 ? 0.48 : 0.07;
    } else if (rawMask > 1.5) {
      maskVal = 0.80; // Stage surface
    } else {
      maskVal = 0.95; // Audience surface
    }
  } else {
    maskVal = 0.90;
  }

  float isoStep = u_colorCfg.z;
  float colorSpl = spl;
  if (u_stepped > 0.5) {
    float bandStep = isoStep > 0.5 ? isoStep : 1.5;
    colorSpl = floor(spl / bandStep) * bandStep + 0.5 * bandStep;
  }

  float normT = clamp((colorSpl - u_colorCfg.x) / max(0.5, u_colorCfg.y - u_colorCfg.x), 0.0, 1.0);
  vec3 lutRgb = texture(u_lutTex, vec2(normT, 0.5)).rgb;

  // High-contrast anti-aliased isoline contours via screen-space derivatives (fwidth)
  float contourMix = 0.0;
  if (isoStep > 0.5) {
    float scaled = spl / isoStep;
    float distToLine = abs(fract(scaled + 0.5) - 0.5);
    float fw = clamp(fwidth(scaled), 1e-4, 0.45);
    contourMix = 1.0 - smoothstep(0.0, fw * 1.45, distToLine);
  }

  vec3 baseColor = mix(BACKGROUND, lutRgb, maskVal);

  // Adaptive dark/light contour ink so lines stay crisp on both dark indigo and bright yellow
  float luma = dot(baseColor, vec3(0.299, 0.587, 0.114));
  vec3 inkColor = luma > 0.34 ? vec3(0.03, 0.05, 0.09) : vec3(0.86, 0.91, 0.97);
  float inkStrength = luma > 0.34 ? 0.78 : 0.62;

  float ink = contourMix * inkStrength * clamp(maskVal * 1.2, 0.0, 1.0);
  if (u_mapOpacity < 0.0) {
    outColor = vec4(mix(baseColor, inkColor, ink), 1.0);
    return;
  }
  // Over a layout picture: the map without the background, then the ink, premultiplied
  float line = ink * u_mapOpacity;
  float base = maskVal * u_mapOpacity * (1.0 - line);
  outColor = vec4(lutRgb * base + inkColor * line, base + line);
}
`;

/** WebGL2 SPL heatmap and isoline shader renderer with 2D Canvas fallback. */
export class GlHeatmapRenderer {
  private gl: WebGL2RenderingContext | null = null;
  private fallbackCtx: CanvasRenderingContext2D | null = null;
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private splTex: WebGLTexture | null = null;
  private maskTex: WebGLTexture | null = null;
  private lutTex: WebGLTexture | null = null;
  private uploadedPalette: ColormapPaletteId | null = null;

  private uniforms: {
    viewportPx: WebGLUniformLocation | null;
    camera: WebGLUniformLocation | null;
    gridBounds: WebGLUniformLocation | null;
    gridDims: WebGLUniformLocation | null;
    colorCfg: WebGLUniformLocation | null;
    hasMask: WebGLUniformLocation | null;
    stepped: WebGLUniformLocation | null;
    mapOpacity: WebGLUniformLocation | null;
  } | null = null;

  constructor(private readonly canvas: HTMLCanvasElement) {
    try {
      const gl = canvas.getContext('webgl2', {
        // The map is translucent over a layout picture
        alpha: true,
        antialias: false,
        preserveDrawingBuffer: true,
      });
      if (gl) {
        this.initGl(gl);
      }
    } catch {
      this.gl = null;
    }

    if (!this.gl) {
      try {
        this.fallbackCtx = canvas.getContext('2d');
      } catch {
        this.fallbackCtx = null;
      }
    }
  }

  private uploadLutPalette(gl: WebGL2RenderingContext, palette: ColormapPaletteId): void {
    if (!this.lutTex || this.uploadedPalette === palette) return;
    const lutBytes = buildRgbaLutBytes(getPaletteStops(palette), 256);
    gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, lutBytes);
    this.uploadedPalette = palette;
  }

  private initGl(gl: WebGL2RenderingContext): void {
    const prog = createGlProgram(gl, VERTEX_SHADER_SRC, FRAGMENT_SHADER_SRC);
    if (!prog) return;

    this.gl = gl;
    this.program = prog;
    this.vao = gl.createVertexArray();

    this.lutTex = createClampedTexture2D(gl, gl.LINEAR);
    this.uploadLutPalette(gl, 'turbo');

    this.splTex = createClampedTexture2D(gl, gl.NEAREST);
    this.maskTex = createClampedTexture2D(gl, gl.NEAREST);

    gl.useProgram(prog);
    gl.uniform1i(gl.getUniformLocation(prog, 'u_splTex'), 0);
    gl.uniform1i(gl.getUniformLocation(prog, 'u_maskTex'), 1);
    gl.uniform1i(gl.getUniformLocation(prog, 'u_lutTex'), 2);

    this.uniforms = {
      viewportPx: gl.getUniformLocation(prog, 'u_viewportPx'),
      camera: gl.getUniformLocation(prog, 'u_camera'),
      gridBounds: gl.getUniformLocation(prog, 'u_gridBounds'),
      gridDims: gl.getUniformLocation(prog, 'u_gridDims'),
      colorCfg: gl.getUniformLocation(prog, 'u_colorCfg'),
      hasMask: gl.getUniformLocation(prog, 'u_hasMask'),
      stepped: gl.getUniformLocation(prog, 'u_stepped'),
      mapOpacity: gl.getUniformLocation(prog, 'u_mapOpacity'),
    };
  }

  /** With `mapOpacity`, 0 to 1, the map is translucent, and nothing hides what is under the canvas around it. */
  public render(
    grid: HeatmapGridInput | null,
    camera: ViewportCamera2D,
    colormap: ColormapConfig,
    effectiveRange: { readonly minSplDb: number; readonly maxSplDb: number },
    cssWidth: number,
    cssHeight: number,
    mapOpacity?: number,
  ): void {
    if (cssWidth <= 0 || cssHeight <= 0) return;

    const minDb = effectiveRange.minSplDb;
    const maxDb = Math.max(minDb + 0.5, effectiveRange.maxSplDb);
    const palette = colormap.palette ?? 'turbo';

    const gl = this.gl;
    if (gl && this.program && this.uniforms) {
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      if (mapOpacity === undefined) gl.clearColor(0.024, 0.035, 0.067, 1.0);
      else gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      if (!grid || grid.cols < 2 || grid.rows < 2) {
        return;
      }

      gl.useProgram(this.program);
      gl.bindVertexArray(this.vao);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

      this.uploadLutPalette(gl, palette);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.splTex);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.R32F,
        grid.cols,
        grid.rows,
        0,
        gl.RED,
        gl.FLOAT,
        grid.splDb,
      );

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
      if (grid.surfaceMask) {
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.R8,
          grid.cols,
          grid.rows,
          0,
          gl.RED,
          gl.UNSIGNED_BYTE,
          grid.surfaceMask,
        );
      } else {
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.R8,
          1,
          1,
          0,
          gl.RED,
          gl.UNSIGNED_BYTE,
          new Uint8Array([1]),
        );
      }

      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.lutTex);

      gl.uniform2f(this.uniforms.viewportPx, cssWidth, cssHeight);
      gl.uniform3f(this.uniforms.camera, camera.centerX, camera.centerV, camera.pixelsPerMeter);
      gl.uniform4f(this.uniforms.gridBounds, grid.uMin, grid.uMax, grid.vMin, grid.vMax);
      gl.uniform2f(this.uniforms.gridDims, grid.cols, grid.rows);
      gl.uniform4f(
        this.uniforms.colorCfg,
        minDb,
        maxDb,
        colormap.isolineStepDb,
        colormap.showOutsideSurfaces ? 1.0 : 0.0,
      );
      gl.uniform1f(this.uniforms.hasMask, grid.surfaceMask ? 1.0 : 0.0);
      gl.uniform1f(this.uniforms.stepped, colormap.stepped ? 1.0 : 0.0);
      gl.uniform1f(this.uniforms.mapOpacity, mapOpacity ?? -1);

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      return;
    }

    // 2D canvas fallback, same picture without a GPU
    const ctx = this.fallbackCtx;
    if (!ctx) return;
    const pixels = renderHeatmapPixels(
      grid,
      camera,
      colormap,
      effectiveRange,
      cssWidth,
      cssHeight,
      this.canvas.width / cssWidth,
      mapOpacity,
    );
    ctx.putImageData(new ImageData(pixels.data, pixels.width, pixels.height), 0, 0);
  }

  public dispose(): void {
    const gl = this.gl;
    if (!gl) return;
    if (this.splTex) gl.deleteTexture(this.splTex);
    if (this.maskTex) gl.deleteTexture(this.maskTex);
    if (this.lutTex) gl.deleteTexture(this.lutTex);
    if (this.vao) gl.deleteVertexArray(this.vao);
    if (this.program) gl.deleteProgram(this.program);
    this.gl = null;
  }
}
