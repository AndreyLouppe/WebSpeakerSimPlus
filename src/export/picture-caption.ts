// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Caption under an exported picture: project, date, view, analysed band, then the colour scale of a
 * map or the microphones of a chart. No DOM: it draws on any object with the canvas methods.
 */

import { slugify } from 'stagebus/utils';
import {
  explainMissingLevelLines,
  formatLevel,
  formatLevelChange,
  groupLinesByArea,
  listLevelLines,
} from '../charts/level-distance-chart.js';
import {
  SIM_PLOT_METADATA,
  buildMicLegend,
  type MagnitudeSpanMode,
  computeAudienceDistribution,
  describeAboveWindow,
  explainMissingDistribution,
  type MicLegendEntry,
  type SimPlotType,
} from '../charts/wss-chart-adapter.js';
import {
  resolveEffectiveSplRange,
  resolveMapColors,
  type ColormapConfig,
  type SplRange,
} from '../model/colormap-config.js';
import { listActiveTexts } from '../model/object-sets.js';
import type { AnalysisBandSelection, ProjectScene } from '../model/project-types.js';
import { formatRelativeReading, readRelativeMap } from '../model/relative-reading.js';
import { describeSectionPlane, resolveSectionPlane } from '../model/section-plane.js';
import { describeBreaks, describeSpecialShape } from '../model/zone-text.js';
import { resolveBandwidthOctaves } from '../physics/analysis-bands.js';
import type { SimulationSnapshot } from '../physics/sim-controller.js';
import { resolveBroadbandPrecision } from '../physics/broadband-tones.js';
import { resolveSummationSettings } from '../physics/summation-mode.js';
import { formatBandFrequency, resolveBandwidthOption } from '../ui/topbar/analysis-band-options.js';
import { nameUnusualPrecision } from '../ui/topbar/precision-options.js';
import { nameUnusualSummation } from '../ui/topbar/summation-options.js';
import {
  drawColormapSlices,
  formatScaleDb,
  formatScaleOffsetDb,
  type ViewportMode,
} from '../viewport/cad-grid-ruler.js';

/** A view that can be saved as a picture. */
export type PictureViewId = ViewportMode | SimPlotType;

/** What the views show, whatever the picture. */
export interface PictureContent {
  readonly scene: ProjectScene;
  readonly snapshot: SimulationSnapshot;
  readonly colormap: ColormapConfig;
  readonly now: Date;
  /** Of the magnitudes: a line says when curves leave the window. */
  readonly magSpanMode?: MagnitudeSpanMode;
}

/** Texts and colour scale of a caption. */
export interface PictureCaption {
  readonly projectName: string;
  readonly viewTitle: string;
  readonly bandText: string | null;
  readonly dateText: string;
  /** Which sources and which areas are on, on a line of their own; empty when all are. */
  readonly activeTexts: readonly string[];
  /** Null on charts. */
  readonly scale: {
    readonly minDb: number;
    readonly maxDb: number;
    /** `dB` for a single band. */
    readonly unit: 'dBA' | 'dBC' | 'dBZ' | 'dB';
    readonly ticksDb: readonly number[];
    readonly colormap: ColormapConfig;
    /** On the relative map, the levels are numbered from the average. */
    readonly relative?: SplRange['relative'];
  } | null;
  /** Figures of the relative map, or the peak above the window of the magnitudes; absent without either. */
  readonly reading?: string;
  /** Microphones of a chart, or lines of the levels against distance; empty on maps and on the histogram. */
  readonly legend: readonly MicLegendEntry[];
  /** What a reader who does not know the application needs: axes, colours, lines, labels. */
  readonly note: string;
}

/** Under this width, the whole caption is scaled down. */
const MIN_LAYOUT_WIDTH = 480;
const LEGEND_COLUMN_WIDTH = 300;
const LEGEND_ROW_HEIGHT = 15;
const HEIGHT_WITH_SCALE = 91;
const HEIGHT_WITHOUT_SCALE = 63;
const ACTIVE_LINE_HEIGHT = 16;
const READING_HEIGHT = 15;
const PADDING_X = 10;
const GAP = 12;
const MAX_TICKS = 10;

/** `as before` alone would not say before what; longer, it would not fit under a narrow view. */
const OLD_PRECISION = 'as before (1 tone)';
/** Room that the name of a band keeps, in px, before the texts after it are cut too. */
const MIN_BAND_NAME_WIDTH = 40;

const FONT_FAMILY = "'IBM Plex Sans', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
const BACKGROUND = '#15181d';
const BORDER = '#444b59';
const TEXT_PRIMARY = '#eef0f3';
const TEXT_SECONDARY = '#c8cdd6';

/** Gathers the texts of the caption of `view`. */
export function buildPictureCaption(content: PictureContent, view: PictureViewId): PictureCaption {
  const { scene, snapshot, colormap, now } = content;
  const bandText = pictureBandText(scene, view);
  return {
    projectName: scene.name,
    viewTitle: describeView(scene, view),
    bandText,
    dateText: formatPictureDate(now),
    activeTexts: listActiveTexts(scene),
    scale: isMap(view) ? buildScale(scene.bandSelection, snapshot, colormap) : null,
    legend: buildLegend(content, view),
    ...(isMap(view) && buildReading(scene.bandSelection, snapshot, colormap)),
    ...(view === 'magnitude' && buildAboveWindow(content)),
    note: describeReading(content, view),
  };
}

function buildAboveWindow({
  snapshot,
  magSpanMode,
}: PictureContent): { readonly reading: string } | null {
  const note = describeAboveWindow(snapshot.virtualMics, magSpanMode);
  return note === null ? null : { reading: note };
}

function buildLegend({ scene, snapshot }: PictureContent, view: PictureViewId): MicLegendEntry[] {
  if (view === 'level-distance') {
    const lines = listLevelLines(scene, snapshot.levelProfile);
    const hasSeveralAreas = groupLinesByArea(lines).length > 1;
    return lines.map(({ color, name, areaName, frontDb, rearDb, changeDb }) => ({
      color,
      name: hasSeveralAreas ? `${name} · ${areaName}` : name,
      detail: `(${formatLevel(frontDb)} → ${formatLevel(rearDb)} dB, ${formatLevelChange(changeDb)})`,
    }));
  }
  if (isMap(view) || view === 'histogram') return [];
  return buildMicLegend(scene.virtualMics, snapshot.virtualMics);
}

function isMap(view: PictureViewId): view is ViewportMode {
  return view === 'plan' || view === 'section';
}

/** The band of the maps, of the histogram and of the levels against distance; the other charts show every frequency. */
export function pictureBandText(scene: ProjectScene, view: PictureViewId): string | null {
  const showsBand = isMap(view) || view === 'histogram' || view === 'level-distance';
  return showsBand ? formatBandText(scene) : null;
}

function describeView(scene: ProjectScene, view: PictureViewId): string {
  if (view === 'plan') return 'Plan view';
  const plane = describeSectionPlane(resolveSectionPlane(scene));
  if (view === 'section') return `Side section ${plane}`;
  if (view === 'level-distance') return `Level along the section ${plane}`;
  return SIM_PLOT_METADATA[view].label;
}

function buildScale(
  band: AnalysisBandSelection,
  snapshot: SimulationSnapshot,
  colormap: ColormapConfig,
): PictureCaption['scale'] {
  const range = resolveEffectiveSplRange(colormap, snapshot.planGrid?.stats);
  const { minSplDb, maxSplDb, relative } = range;
  return {
    minDb: minSplDb,
    maxDb: maxSplDb,
    unit: levelUnit(band),
    // The borders of the calm band and its middle
    ticksDb: relative
      ? [-1, 0, 1].map((side) => relative.averageDb + side * relative.toleranceDb)
      : scaleTicksDb(minSplDb, maxSplDb, colormap.isolineStepDb),
    colormap,
    ...(relative && { relative }),
  };
}

function buildReading(
  band: AnalysisBandSelection,
  snapshot: SimulationSnapshot,
  colormap: ColormapConfig,
): { readonly reading: string } | null {
  const figures = readRelativeMap(colormap, snapshot.planGrid);
  return figures && { reading: formatRelativeReading(figures, levelUnit(band)) };
}

/** The analysed band, with its width, then the precision and the summation when they are not the default. */
export function formatBandText(scene: ProjectScene): string {
  const { bandSelection } = scene;
  const parts =
    bandSelection.kind === 'single'
      ? [
          formatBandFrequency(bandSelection.frequencyHz),
          resolveBandwidthOption(resolveBandwidthOctaves(bandSelection)).label.toLowerCase(),
        ]
      : [bandSelection.label, ...unusualPrecision(scene)];

  return [...parts, ...unusualSummation(scene)].join(', ');
}

/** The precision of a broadband selection in a few words, nothing for the default. */
function unusualPrecision(scene: ProjectScene): string[] {
  const name = nameUnusualPrecision(scene);
  if (name === null) return [];
  return [
    resolveBroadbandPrecision(scene) === 1 ? OLD_PRECISION : `${name.toLowerCase()} precision`,
  ];
}

/** The summation between sources in a few words, nothing for the default. */
function unusualSummation(scene: ProjectScene): string[] {
  const { mode, transitionHz } = resolveSummationSettings(scene);
  if (mode === 'hybrid') return [`phase up to ${formatBandFrequency(transitionHz)}`];
  return mode === 'power' ? [`${nameUnusualSummation(mode)?.toLowerCase()} sum`] : [];
}

function describeReading(content: PictureContent, view: PictureViewId): string {
  const { scene, snapshot, colormap } = content;
  if (isMap(view)) {
    const isAngled = view === 'section' && resolveSectionPlane(scene).angleDeg !== 0;
    const reading = [
      isAngled ? 'D: distance along the section' : '',
      describeMapReading(scene, colormap),
      describeZones(scene, view),
    ];
    return reading.filter(Boolean).join(' · ');
  }
  if (view === 'histogram') {
    const distribution = computeAudienceDistribution(snapshot.planGrid);
    if (!distribution) return explainMissingDistribution(scene, snapshot.planGrid);
    const average = `${distribution.averageDb.toFixed(1)} ${levelUnit(scene.bandSelection)}`;
    return `Audience area in % · green: ±3 dB around the average, ${average}`;
  }
  if (view === 'level-distance') return describeLevelLines(scene, snapshot);
  const [summation] = unusualSummation(scene);
  const levels = summation ? [`dBA: ${summation}`] : [];
  if (view === 'arrivals') {
    return ['Level in dB, time in ms', 'dashed: reflections', ...levels].join(' · ');
  }
  // The other charts always add with phase, whatever the mode; the levels in the legend do not
  const curves = view === 'magnitude' && summation ? [`sources: ${summation}`] : levels;
  return ['Frequency in Hz', 't₀: first arrival', ...curves].join(' · ');
}

/** Shape and direction in the plan, breaks of the floor in the section; nothing for zones that have none. */
function describeZones(scene: ProjectScene, view: ViewportMode): string {
  const describe = view === 'plan' ? describeSpecialShape : describeBreaks;
  return scene.surfaces
    .filter(({ enabled }) => enabled)
    .flatMap((zone) => {
      const text = describe(zone);
      return text ? [`${zone.name}: ${text}`] : [];
    })
    .join(' · ');
}

function describeLevelLines(scene: ProjectScene, snapshot: SimulationSnapshot): string {
  const areas = groupLinesByArea(listLevelLines(scene, snapshot.levelProfile)).map(
    ([line]) => line,
  );
  const listAreas = (style: string, dashPx: number): string[] => {
    const names = areas.filter((l) => l.lineDash[0] === dashPx).map((l) => l.areaName);
    return names.length > 0 ? [`${style}: ${names.join(', ')}`] : [];
  };
  const isAngled = resolveSectionPlane(scene).angleDeg !== 0;
  return [
    `Level in ${levelUnit(scene.bandSelection)}, distance ${isAngled ? 'along the section' : 'X'} in m`,
    ...(areas.length > 1 ? [...listAreas('dashed', 6), ...listAreas('dotted', 2)] : []),
    explainMissingLevelLines(scene, snapshot.levelProfile),
  ]
    .filter(Boolean)
    .join(' · ');
}

function describeMapReading(
  { bandSelection, virtualMics }: ProjectScene,
  colormap: ColormapConfig,
): string {
  const { isolineStepDb } = colormap;
  const lines = isolineStepDb > 0 ? [`One line every ${formatScaleDb(isolineStepDb)} dB`] : [];
  // The labels show the whole spectrum, whatever band the map shows
  const hasOtherLabels = levelUnit(bandSelection) !== 'dBA' && virtualMics.some((m) => m.enabled);
  const labels = hasOtherLabels ? ['microphone labels: all bands, in dBA'] : [];
  return [...lines, ...labels].join(' · ');
}

/** `dB` for a single band, else the unit of its weighting. */
export function levelUnit(band: AnalysisBandSelection): 'dBA' | 'dBC' | 'dBZ' | 'dB' {
  return band.kind === 'single' ? 'dB' : `dB${band.weighting}`;
}

/** Local date and time, `2026-12-24 15:04`. */
export function formatPictureDate(now: Date): string {
  const two = (value: number): string => String(value).padStart(2, '0');
  const date = [now.getFullYear(), two(now.getMonth() + 1), two(now.getDate())].join('-');
  return `${date} ${two(now.getHours())}:${two(now.getMinutes())}`;
}

/** Name of the PNG file: project, view, the band when the view has one, then what is on when not all is. */
export function pictureFileName(
  projectName: string,
  view: PictureViewId,
  bandText: string | null,
  activeTexts: readonly string[] = [],
): string {
  const details = [bandText ?? '', ...activeTexts].map((text) => slugify(text)).filter(Boolean);
  return `${[slugify(projectName, 'project'), view, ...details].join('-')}.png`;
}

/** Numbered levels between the ends of a colour scale: multiples of the contour step, 10 at most. */
export function scaleTicksDb(minDb: number, maxDb: number, isolineStepDb: number): number[] {
  if (!(maxDb > minDb)) return [];
  let step = isolineStepDb > 0 ? isolineStepDb : 3;
  for (;;) {
    // Half a step from both ends, so that a number never touches the next one
    const first = Math.ceil((minDb + step / 2) / step - 1e-6);
    const last = Math.floor((maxDb - step / 2) / step + 1e-6);
    const count = Math.max(0, last - first + 1);
    if (count <= MAX_TICKS) return Array.from({ length: count }, (_, i) => (first + i) * step);
    step *= 2;
  }
}

/** Height of the caption in CSS pixels, under a view of `cssWidth`. */
export function pictureCaptionHeight(caption: PictureCaption, cssWidth: number): number {
  const { width, scale } = resolveLayout(cssWidth);
  const extraHeight = activeLineHeight(caption) + (caption.reading ? READING_HEIGHT : 0);
  if (caption.scale) return (HEIGHT_WITH_SCALE + extraHeight) * scale;
  const rows = Math.ceil(caption.legend.length / countLegendColumns(width));
  return (HEIGHT_WITHOUT_SCALE + extraHeight + LEGEND_ROW_HEIGHT * rows) * scale;
}

function activeLineHeight({ activeTexts }: PictureCaption): number {
  return activeTexts.length > 0 ? ACTIVE_LINE_HEIGHT : 0;
}

function resolveLayout(cssWidth: number): { readonly width: number; readonly scale: number } {
  return {
    width: Math.max(MIN_LAYOUT_WIDTH, cssWidth),
    scale: Math.min(1, cssWidth / MIN_LAYOUT_WIDTH),
  };
}

function countLegendColumns(layoutWidth: number): number {
  return Math.floor(layoutWidth / LEGEND_COLUMN_WIDTH);
}

/** Paints the caption from the origin of `ctx`, over `cssWidth` × `pictureCaptionHeight`. */
export function paintPictureCaption(
  ctx: CanvasRenderingContext2D,
  caption: PictureCaption,
  cssWidth: number,
): void {
  const { width, scale } = resolveLayout(cssWidth);
  const height = pictureCaptionHeight(caption, cssWidth) / scale;
  const right = width - PADDING_X;

  ctx.save();
  ctx.scale(scale, scale);
  ctx.fillStyle = BACKGROUND;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = BORDER;
  ctx.fillRect(0, 0, width, 1);
  ctx.textBaseline = 'middle';

  ctx.font = `11px ${FONT_FAMILY}`;
  ctx.fillStyle = TEXT_SECONDARY;
  ctx.textAlign = 'right';
  ctx.fillText(caption.dateText, right, 16);
  const dateWidth = ctx.measureText(caption.dateText).width;

  ctx.font = `bold 13px ${FONT_FAMILY}`;
  ctx.fillStyle = TEXT_PRIMARY;
  ctx.textAlign = 'left';
  const nameRoom = right - dateWidth - GAP - PADDING_X;
  ctx.fillText(cutText(ctx, caption.projectName, nameRoom), PADDING_X, 16);

  ctx.font = `11px ${FONT_FAMILY}`;
  ctx.fillStyle = TEXT_SECONDARY;
  ctx.fillText(joinViewAndBand(ctx, caption, right - PADDING_X), PADDING_X, 34);

  if (caption.activeTexts.length > 0) {
    ctx.fillStyle = TEXT_PRIMARY;
    ctx.fillText(joinActiveTexts(ctx, caption.activeTexts, right - PADDING_X), PADDING_X, 50);
  }

  ctx.save();
  ctx.translate(0, activeLineHeight(caption));
  if (caption.scale) paintScale(ctx, caption.scale, right);
  else paintLegend(ctx, caption.legend, width);
  ctx.restore();

  ctx.fillStyle = TEXT_SECONDARY;
  ctx.textAlign = 'left';
  if (caption.reading) {
    const y = height - 10 - READING_HEIGHT;
    ctx.fillText(cutText(ctx, caption.reading, right - PADDING_X), PADDING_X, y);
  }
  ctx.fillText(cutText(ctx, caption.note, right - PADDING_X), PADDING_X, height - 10);
  ctx.restore();
}

/** When the band is too long, its name is cut, not the width, the precision or the summation after it. */
function joinViewAndBand(
  ctx: CanvasRenderingContext2D,
  { viewTitle, bandText }: PictureCaption,
  room: number,
): string {
  if (bandText === null) return viewTitle;
  const start = `${viewTitle} · `;
  const bandRoom = room - ctx.measureText(start).width;
  if (ctx.measureText(bandText).width <= bandRoom) return start + bandText;
  // The name can hold commas too
  const ends = [...bandText.matchAll(/, /g)].map(({ index }) => bandText.slice(index));
  const roomBefore = (text: string): number => bandRoom - ctx.measureText(text).width;
  const end = ends.find((text) => roomBefore(text) >= MIN_BAND_NAME_WIDTH) ?? ends.at(-1) ?? '';
  const nameRoom = roomBefore(end);
  return start + cutText(ctx, bandText.slice(0, bandText.length - end.length), nameRoom) + end;
}

/** When there is no room, the names are cut, not the counts after them. */
function joinActiveTexts(
  ctx: CanvasRenderingContext2D,
  texts: readonly string[],
  room: number,
): string {
  const separator = ' · ';
  let restRoom = room - ctx.measureText(separator).width * (texts.length - 1);
  const cut = texts.map((text, i) => {
    // A short text leaves its room to the others
    const needed = texts.slice(i + 1).reduce((sum, t) => sum + ctx.measureText(t).width, 0);
    const own = Math.max(restRoom / (texts.length - i), restRoom - needed);
    const countAt = text.lastIndexOf(' (');
    const count = countAt < 0 ? '' : text.slice(countAt);
    const nameRoom = own - ctx.measureText(count).width;
    const result = cutText(ctx, text.slice(0, text.length - count.length), nameRoom) + count;
    restRoom -= ctx.measureText(result).width;
    return result;
  });
  return cut.join(separator);
}

function paintScale(
  ctx: CanvasRenderingContext2D,
  { minDb, maxDb, unit, ticksDb, colormap, relative }: NonNullable<PictureCaption['scale']>,
  right: number,
): void {
  const label = (db: number): string =>
    relative ? formatScaleOffsetDb(db - relative.averageDb) : formatScaleDb(db);
  // On the relative map the end colours hold everything beyond, and differences are in plain dB
  const minText = `${relative ? '≤ ' : ''}${label(minDb)}`;
  const maxText = `${relative ? '≥ ' : ''}${label(maxDb)} ${relative ? 'dB' : unit}`;
  const middle = 52;
  const barHeight = 10;
  const barY = middle - barHeight / 2;
  const barX = PADDING_X + ctx.measureText(minText).width + 6;
  const barWidth = right - ctx.measureText(maxText).width - 6 - barX;

  ctx.fillStyle = TEXT_PRIMARY;
  ctx.textAlign = 'left';
  ctx.fillText(minText, PADDING_X, middle);
  ctx.textAlign = 'right';
  ctx.fillText(maxText, right, middle);

  const slices = Math.round(barWidth);
  const colors = resolveMapColors(colormap, { minSplDb: minDb, maxSplDb: maxDb, relative });
  drawColormapSlices(ctx, colors, minDb, maxDb, barX, barY, barWidth, barHeight, slices);

  ctx.fillStyle = TEXT_SECONDARY;
  ctx.textAlign = 'center';
  for (const db of ticksDb) {
    const x = barX + ((db - minDb) / (maxDb - minDb)) * barWidth;
    ctx.fillRect(x - 0.5, barY + barHeight, 1, 3);
    ctx.fillText(label(db), x, 67);
  }
}

function paintLegend(
  ctx: CanvasRenderingContext2D,
  legend: PictureCaption['legend'],
  layoutWidth: number,
): void {
  const columns = countLegendColumns(layoutWidth);
  const columnWidth = (layoutWidth - 2 * PADDING_X) / columns;
  const dotWidth = 13;
  ctx.textAlign = 'left';
  legend.forEach(({ color, name, detail }, i) => {
    const x = PADDING_X + (i % columns) * columnWidth;
    const y = 51 + Math.floor(i / columns) * LEGEND_ROW_HEIGHT;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x + 4, y, 4, 0, Math.PI * 2);
    ctx.fill();

    const reading = ` ${detail}`;
    const nameRoom = columnWidth - dotWidth - GAP - ctx.measureText(reading).width;
    ctx.fillStyle = TEXT_SECONDARY;
    ctx.fillText(cutText(ctx, name, nameRoom) + reading, x + dotWidth, y);
  });
}

/** `text`, or its longest beginning that fits in `room` with `…` after it. */
function cutText(ctx: CanvasRenderingContext2D, text: string, room: number): string {
  if (ctx.measureText(text).width <= room) return text;
  const characters = Array.from(text);
  const cutAt = (length: number): string => `${characters.slice(0, length).join('').trimEnd()}…`;
  let fits = 0;
  let tooLong = characters.length;
  while (tooLong - fits > 1) {
    const middle = (fits + tooLong) >> 1;
    if (ctx.measureText(cutAt(middle)).width <= room) fits = middle;
    else tooLong = middle;
  }
  return cutAt(fits);
}
