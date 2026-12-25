// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * A 2D canvas context that writes SVG, so that the app's own overlay painters
 * (`src/viewport/canvas-cad-painter.ts`) can draw without a browser. It supports the calls those
 * painters make: paths, rectangles, text, dashes, translation, rotation and uniform scale.
 */

import type { FontMetrics } from './font-metrics.js';

/** Fonts of a drawing: a family name known to the SVG renderer, with its metrics by weight. */
export interface SvgFontFace {
  readonly family: string;
  readonly regular: FontMetrics;
  readonly bold: FontMetrics;
}

/** The two families the painters ask for. */
export interface SvgFontSet {
  readonly sans: SvgFontFace;
  readonly mono: SvgFontFace;
}

interface ParsedFont {
  readonly face: SvgFontFace;
  readonly metrics: FontMetrics;
  readonly sizePx: number;
  readonly bold: boolean;
}

interface DrawState {
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  lineJoin: CanvasLineJoin;
  lineCap: CanvasLineCap;
  globalAlpha: number;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  lineDash: number[];
  /** Transform `[a, b, c, d, e, f]`, as in `CanvasRenderingContext2D.setTransform`. */
  matrix: readonly [number, number, number, number, number, number];
}

const INITIAL_STATE: DrawState = {
  fillStyle: '#000000',
  strokeStyle: '#000000',
  lineWidth: 1,
  lineJoin: 'miter',
  lineCap: 'butt',
  globalAlpha: 1,
  font: '10px sans-serif',
  textAlign: 'start',
  textBaseline: 'alphabetic',
  lineDash: [],
  matrix: [1, 0, 0, 1, 0, 0],
};

/** Records canvas drawing calls as SVG elements. */
export class SvgCanvas {
  private state: DrawState = { ...INITIAL_STATE };
  private readonly stack: DrawState[] = [];
  private readonly elements: string[] = [];
  private path = '';
  private hasCurrentPoint = false;

  constructor(private readonly fonts: SvgFontSet) {}

  /** The recorder seen as the context type the painters expect. */
  public asContext(): CanvasRenderingContext2D {
    return this as unknown as CanvasRenderingContext2D;
  }

  /** The SVG elements drawn so far. */
  public toSvgElements(): string {
    return this.elements.join('\n');
  }

  public get fillStyle(): string {
    return this.state.fillStyle;
  }
  public set fillStyle(value: string) {
    this.state.fillStyle = value;
  }
  public get strokeStyle(): string {
    return this.state.strokeStyle;
  }
  public set strokeStyle(value: string) {
    this.state.strokeStyle = value;
  }
  public get lineWidth(): number {
    return this.state.lineWidth;
  }
  public set lineWidth(value: number) {
    this.state.lineWidth = value;
  }
  public get lineJoin(): CanvasLineJoin {
    return this.state.lineJoin;
  }
  public set lineJoin(value: CanvasLineJoin) {
    this.state.lineJoin = value;
  }
  public get lineCap(): CanvasLineCap {
    return this.state.lineCap;
  }
  public set lineCap(value: CanvasLineCap) {
    this.state.lineCap = value;
  }
  public get globalAlpha(): number {
    return this.state.globalAlpha;
  }
  public set globalAlpha(value: number) {
    this.state.globalAlpha = value;
  }
  public get font(): string {
    return this.state.font;
  }
  public set font(value: string) {
    this.state.font = value;
  }
  public get textAlign(): CanvasTextAlign {
    return this.state.textAlign;
  }
  public set textAlign(value: CanvasTextAlign) {
    this.state.textAlign = value;
  }
  public get textBaseline(): CanvasTextBaseline {
    return this.state.textBaseline;
  }
  public set textBaseline(value: CanvasTextBaseline) {
    this.state.textBaseline = value;
  }

  public setLineDash(segments: number[]): void {
    this.state.lineDash = [...segments];
  }

  public save(): void {
    this.stack.push({ ...this.state });
  }

  public restore(): void {
    const previous = this.stack.pop();
    if (previous) this.state = previous;
  }

  public setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void {
    this.state.matrix = [a, b, c, d, e, f];
  }

  public translate(x: number, y: number): void {
    const [a, b, c, d, e, f] = this.state.matrix;
    this.state.matrix = [a, b, c, d, e + a * x + c * y, f + b * x + d * y];
  }

  /** By the same factor on both axes, or by its opposite on one of them, for a mirror image. */
  public scale(x: number, y: number): void {
    const [a, b, c, d, e, f] = this.state.matrix;
    this.state.matrix = [a * x, b * x, c * y, d * y, e, f];
  }

  public rotate(angle: number): void {
    const [a, b, c, d, e, f] = this.state.matrix;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    this.state.matrix = [
      a * cos + c * sin,
      b * cos + d * sin,
      c * cos - a * sin,
      d * cos - b * sin,
      e,
      f,
    ];
  }

  /** Nothing to erase: a recording starts empty and the painters clear only once, at the start. */
  public clearRect(): void {}

  public beginPath(): void {
    this.path = '';
    this.hasCurrentPoint = false;
  }

  public closePath(): void {
    if (this.hasCurrentPoint) this.path += 'Z';
  }

  public moveTo(x: number, y: number): void {
    this.path += `M${this.point(x, y)}`;
    this.hasCurrentPoint = true;
  }

  public lineTo(x: number, y: number): void {
    this.path += `${this.hasCurrentPoint ? 'L' : 'M'}${this.point(x, y)}`;
    this.hasCurrentPoint = true;
  }

  public rect(x: number, y: number, w: number, h: number): void {
    this.moveTo(x, y);
    this.lineTo(x + w, y);
    this.lineTo(x + w, y + h);
    this.lineTo(x, y + h);
    this.closePath();
  }

  public roundRect(x: number, y: number, w: number, h: number, radius: number): void {
    const r = Math.max(0, Math.min(radius, w / 2, h / 2));
    this.moveTo(x + r, y);
    this.lineTo(x + w - r, y);
    this.arcTo90(x + w, y + r, r);
    this.lineTo(x + w, y + h - r);
    this.arcTo90(x + w - r, y + h, r);
    this.lineTo(x + r, y + h);
    this.arcTo90(x, y + h - r, r);
    this.lineTo(x, y + r);
    this.arcTo90(x + r, y, r);
    this.closePath();
  }

  public arc(
    x: number,
    y: number,
    radius: number,
    startAngle: number,
    endAngle: number,
    counterclockwise: boolean = false,
  ): void {
    const full = Math.PI * 2;
    const direction = counterclockwise ? -1 : 1;
    let sweep = direction * (endAngle - startAngle);
    if (sweep >= full) sweep = full;
    else sweep = ((sweep % full) + full) % full;

    this.lineTo(x + radius * Math.cos(startAngle), y + radius * Math.sin(startAngle));
    // SVG cannot draw a full turn with one arc, so the turn is cut in parts of 120° or less.
    const parts = Math.max(1, Math.ceil(sweep / ((full / 3) * 1.0001)));
    for (let i = 1; i <= parts; i++) {
      const angle = startAngle + (direction * sweep * i) / parts;
      this.arcSegment(
        x + radius * Math.cos(angle),
        y + radius * Math.sin(angle),
        radius,
        !counterclockwise,
      );
    }
  }

  public fill(): void {
    if (this.path) this.elements.push(`<path d="${this.path}"${this.fillAttributes()}/>`);
  }

  public stroke(): void {
    if (this.path) {
      this.elements.push(`<path d="${this.path}" fill="none"${this.strokeAttributes()}/>`);
    }
  }

  public fillRect(x: number, y: number, w: number, h: number): void {
    this.withTemporaryPath(() => {
      this.rect(x, y, w, h);
      this.fill();
    });
  }

  public strokeRect(x: number, y: number, w: number, h: number): void {
    this.withTemporaryPath(() => {
      this.rect(x, y, w, h);
      this.stroke();
    });
  }

  public measureText(text: string): TextMetrics {
    const font = this.parseFont();
    return { width: font.metrics.measure(text) * font.sizePx } as TextMetrics;
  }

  public fillText(text: string, x: number, y: number): void {
    this.text(text, x, y, this.fillAttributes());
  }

  public strokeText(text: string, x: number, y: number): void {
    this.text(text, x, y, ` fill="none"${this.strokeAttributes()}`);
  }

  private text(text: string, x: number, y: number, paint: string): void {
    const font = this.parseFont();
    const { ascent, descent } = font.metrics;
    const { textAlign, textBaseline, matrix } = this.state;
    const width = font.metrics.measure(text) * font.sizePx;
    const dx =
      textAlign === 'center'
        ? -width / 2
        : textAlign === 'right' || textAlign === 'end'
          ? -width
          : 0;
    const dy =
      font.sizePx *
      (textBaseline === 'middle'
        ? (ascent - descent) / 2
        : textBaseline === 'bottom' || textBaseline === 'ideographic'
          ? -descent
          : textBaseline === 'top' || textBaseline === 'hanging'
            ? ascent
            : 0);
    const isPlain = matrix[0] === 1 && matrix[1] === 0 && matrix[2] === 0 && matrix[3] === 1;
    const position = isPlain
      ? ` x="${num(x + dx + matrix[4])}" y="${num(y + dy + matrix[5])}"`
      : ` x="${num(x + dx)}" y="${num(y + dy)}" transform="matrix(${matrix.map(num).join(' ')})"`;
    this.elements.push(
      `<text${position} font-family="${escapeXml(font.face.family)}" font-size="${num(font.sizePx)}"` +
        `${font.bold ? ' font-weight="700"' : ''}${paint}>${escapeXml(text)}</text>`,
    );
  }

  private parseFont(): ParsedFont {
    const { font } = this.state;
    const sizePx = Number(/([\d.]+)px/.exec(font)?.[1] ?? 10);
    const bold = /\b(bold|[6-9]00)\b/.test(font);
    const face = /mono/i.test(font) ? this.fonts.mono : this.fonts.sans;
    return { face, metrics: bold ? face.bold : face.regular, sizePx, bold };
  }

  private withTemporaryPath(draw: () => void): void {
    const { path, hasCurrentPoint } = this;
    this.beginPath();
    draw();
    this.path = path;
    this.hasCurrentPoint = hasCurrentPoint;
  }

  private point(x: number, y: number): string {
    const [a, b, c, d, e, f] = this.state.matrix;
    return `${num(a * x + c * y + e)} ${num(b * x + d * y + f)}`;
  }

  private lengthScale(): number {
    const [a, b, c, d] = this.state.matrix;
    return Math.sqrt(Math.abs(a * d - b * c));
  }

  private arcTo90(x: number, y: number, radius: number): void {
    this.arcSegment(x, y, radius, true);
  }

  private arcSegment(x: number, y: number, radius: number, clockwise: boolean): void {
    const r = num(radius * this.lengthScale());
    this.path += `A${r} ${r} 0 0 ${clockwise ? 1 : 0} ${this.point(x, y)}`;
    this.hasCurrentPoint = true;
  }

  private fillAttributes(): string {
    const { fillStyle, globalAlpha } = this.state;
    return ` fill="${escapeXml(fillStyle)}"${globalAlpha < 1 ? ` fill-opacity="${num(globalAlpha)}"` : ''}`;
  }

  private strokeAttributes(): string {
    const { strokeStyle, lineWidth, lineJoin, lineCap, lineDash, globalAlpha } = this.state;
    const scale = this.lengthScale();
    return (
      ` stroke="${escapeXml(strokeStyle)}" stroke-width="${num(lineWidth * scale)}"` +
      (lineJoin === 'miter' ? ' stroke-miterlimit="10"' : ` stroke-linejoin="${lineJoin}"`) +
      (lineCap === 'butt' ? '' : ` stroke-linecap="${lineCap}"`) +
      (lineDash.length
        ? ` stroke-dasharray="${lineDash.map((v) => num(v * scale)).join(' ')}"`
        : '') +
      (globalAlpha < 1 ? ` stroke-opacity="${num(globalAlpha)}"` : '')
    );
  }
}

/** Formats a coordinate with a precision of a thousandth, without trailing zeros. */
function num(value: number): string {
  return Number.isFinite(value) ? String(Math.round(value * 1000) / 1000) : '0';
}

/** Escapes text for XML and drops the control characters XML 1.0 does not allow. */
export function escapeXml(text: string): string {
  return (
    text
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
  );
}
