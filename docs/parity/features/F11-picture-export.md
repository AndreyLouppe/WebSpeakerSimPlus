---
id: F11
title: Picture export and clipboard
status: done
guide: '§4.10'
---

# F11 · Picture export and clipboard

## Goal

Save the plan, the section or the chart as a PNG, or copy it to paste into a message or a document.
The picture explains itself to someone who has never seen the application: colour scale with its
unit, project, analysed band, date.

## EASE Focus 3 reference

A menu entry lists the windows that hold a picture, asks for a place and a format, then opens the
file. A right click on a view offers to save or to copy it (§4.10). The guide does not name the
formats, the resolution, or any caption. Our choice: PNG only, twice the size on screen, always with
a caption, and a visible button on each view, because a touch screen has no right click.

## Behaviour

- Each view header gains one icon button, `Picture`, at most 26 px wide: after `Fit` in the plan and
  the section, at the right end of the chart header. It opens a popover with **Copy picture** and
  **Save as PNG**. It is disabled until the first map exists.
- The header of the plan and the section stays one line high: title and pointer reading are cut with
  "…" when room is short. Today it grows from 24 to 36 px in a narrow window as soon as the pointer
  enters, and the map jumps.
- The picture shows what the view shows: same framing, ruler if there is one, same chart tab and span.
  It leaves out what only helps editing: selection marks, chart cursor, equaliser handles, and the
  small colour legend, replaced by the caption.
- After an edit, the export waits for the fine map.
- **Save** downloads `<project>-<view>-<band>.png`. **Copy** says `Picture copied.`
- When the browser refuses: `Clipboard access refused. Use "Save as PNG".` Nothing is downloaded
  without a click. When the browser cannot copy pictures at all (plain `http`, old versions), the
  entry is disabled, with the reason as its title.

**The picture** is opaque, at 2 pixels per CSS pixel whatever the screen: the view, then under it a
strip with:

1. the project name, and at the right the local date and time, `2026-12-24 15:04`;
2. the view and the band: `Plan view · Broadband Pink (A-Weighted)`. Views are called `Plan view`,
   `Side section at Y = 0.0 m`, or the `label` of `SIM_PLOT_METADATA`. Among charts, only the histogram
   has a band;
3. for a map, the colour scale: `91` at its left end, `112 dBA` at its right end, numbered ticks
   between them, in steps when the map is. For a chart, one entry per microphone, as in its header:
   coloured dot, `FOH Mix Position (108.0 dBA · t₀ 36.8 ms)`. None for the histogram;
4. a note for someone who does not know the application: step of the contour lines, axes and units,
   average of the histogram or reason why it is empty, how sources add up when it is not the default,
   and, on the map of a single band, `microphone labels: all bands, in dBA`.

The strip is laid out for a width of at least 480 px and scaled down as a whole under a narrower
view. A project name, a band or a microphone name that is still too long is cut with "…"; dates,
figures and units never are.

## Data model

No change.

## Contract

Starts from a branch that has `renderHeatmapPixels` (`src/viewport/software-heatmap.ts`).

`src/export/picture-caption.ts`, no DOM: works in Node with any object that has the canvas methods.

```ts
export type PictureViewId = ViewportMode | SimPlotType;
export interface PictureContent {
  readonly scene: ProjectScene;
  readonly snapshot: SimulationSnapshot;
  readonly colormap: ColormapConfig;
  readonly now: Date;
}
export interface PictureCaption {
  readonly projectName: string;
  readonly viewTitle: string;
  readonly bandText: string | null;
  readonly dateText: string;
  /** Null on charts. */
  readonly scale: {
    readonly minDb: number;
    readonly maxDb: number;
    readonly unit: 'dBA' | 'dBC' | 'dBZ' | 'dB'; // 'dB' for a single band
    readonly ticksDb: readonly number[];
    readonly colormap: ColormapConfig;
  } | null;
  /** `name`: `FOH Mix Position`, `detail`: `(108.0 dBA · t₀ 36.8 ms)`. */
  readonly legend: readonly {
    readonly color: string;
    readonly name: string;
    readonly detail: string;
  }[];
  readonly note: string;
}
export function buildPictureCaption(content: PictureContent, view: PictureViewId): PictureCaption;
export function pictureCaptionHeight(caption: PictureCaption, cssWidth: number): number;
export function paintPictureCaption(
  ctx: CanvasRenderingContext2D,
  caption: PictureCaption,
  cssWidth: number,
): void;
export function pictureFileName(
  projectName: string,
  view: PictureViewId,
  bandText: string | null,
): string;
export function formatBandText(scene: ProjectScene): string;
export function formatPictureDate(now: Date): string;
export function scaleTicksDb(minDb: number, maxDb: number, isolineStepDb: number): number[];
```

- `formatBandText`: the `label` of a broadband selection. Otherwise `63 Hz, pure tone`,
  `1.25 kHz, 1/3 octave`, `1 kHz, 1 octave`, `1 kHz, 3 octaves`, from `bandwidthOctaves` (F01). Once
  F02 is there, hybrid adds `, phase up to 250 Hz` and power adds `, power sum`.
- `scaleTicksDb`: multiples of the contour step (3 when it is 0) at least half a step away from both
  ends; the step doubles until 10 ticks at most remain.
- `pictureFileName`: parts made with `slugifyFilename`, fallback `project`; no last part without band.
- `pictureCaptionHeight`, in CSS px, with `k = min(1, cssWidth / 480)`: `91·k` with a scale, otherwise
  `(63 + 15·rows)·k`, `rows = ceil(entries / columns)`, `columns = floor(max(480, cssWidth) / 300)`.
- `paintPictureCaption` uses paths, rectangles, text and scaling, no `drawImage`, so that the MCP
  server (F26) can use it with its own canvas.

`src/export/view-picture.ts`, browser only:

```ts
export const PICTURE_PIXEL_RATIO = 2;
export interface PictureSource extends PictureContent {
  readonly speakerMap: ReadonlyMap<string, SpeakerDefinition>;
  readonly cssWidth: number;
  readonly cssHeight: number;
}
export interface ViewPictureSource extends PictureSource {
  readonly mode: ViewportMode;
  readonly camera: ViewportCamera2D;
  readonly ruler?: RulerOverlayState | null;
}
export interface ChartPictureSource extends PictureSource {
  readonly plotType: SimPlotType;
  readonly magSpanMode?: MagnitudeSpanMode;
}
export function renderViewPicture(source: ViewPictureSource): HTMLCanvasElement;
export function renderChartPicture(source: ChartPictureSource): HTMLCanvasElement;
export function canCopyPictures(): boolean;
/** Rejects only when the picture itself fails. */
export function copyPicture(png: Promise<Blob>): Promise<'copied' | 'refused' | 'unsupported'>;
```

Size in pixels: `round(2·cssWidth)` by `round(2·cssHeight) + round(2·captionHeight)`. The two render
functions depend on their arguments only: the report (F12) calls them for views that are not on the
screen.

Test IDs, inside `viewport-plan`, `viewport-section` and `chart-drawer`: `btn-picture`,
`btn-picture-copy`, `btn-picture-save`.

**Traps found while trying.**

- No WebGL here: after about 20 exports with one context each, the browser drops those of the two
  views on screen. Map pixels come from `renderHeatmapPixels`.
- `paintViewportCadOverlay` erases its canvas first: give it its own, then draw it over the map.
- `paintChartScene` (`stagebus/charts`, no GL renderer, no cursor) leaves the background transparent:
  fill it with `#0b0c0e`.
- Call `navigator.clipboard.write` within the click, with a `ClipboardItem` that holds the _promise_ of
  the PNG. With a finished blob, the browser refuses as soon as the map took a few seconds.

## Reference method

| Input of `scaleTicksDb` | Ticks                        |
| ----------------------- | ---------------------------- |
| 91, 112, 3 (or 0)       | 93, 96, 99, 102, 105, 108    |
| 76, 112, 3              | 84, 90, 96, 102, 108         |
| 101.5, 107.5, 1         | 102, 103, 104, 105, 106, 107 |

A plan of 461 × 493 gives 922 × 1161 pixels. A magnitude chart of 926 × 184 with three microphones
gives 1852 × 524. File names: the club demo gives
`live-club-12-mains-cardioid-subs-front-fills-plan-broadband-pink-a-weighted.png`, a project called
`日本` gives `project-phase.png`.

Map: the WebGL canvas of the view at a device pixel ratio of 2, contours off. Largest difference
measured: 1 level out of 255. With contours, the two maps do not draw the lines alike.

## Acceptance criteria

- [x] AC1: ticks, band texts, date, file names and strip heights as above (unit).
- [x] AC2: caption of the club demo: scale 91 to 112 `dBA`, three legend entries on the magnitude
      chart, none on the histogram, no band except on the histogram and the maps (unit).
- [x] AC3: on a recording context with 6 px per character, the strip of a 333 px wide view shows every
      text in full, except a 120-character project name, cut with "…" (unit).
- [x] AC4: PNG size as above, the same at device pixel ratios 1 and 2 (browser).
- [x] AC5: contours off, at least 99 % of the pixels not covered by the overlay are within 2 levels of
      the WebGL canvas, plan and section (browser).
- [x] AC6: 30 exports in a row: no `webgl2` context is requested, and the canvases of both views keep
      their context, size and pixels (browser).
- [x] AC7: the picture is the same with and without a selected source; asked during a drag, it contains
      the fine map (browser).
- [x] AC8: copy: the PNG read back from the clipboard has the size of AC4. With a `write` that rejects,
      the message appears and nothing is downloaded. Without `ClipboardItem`, the entry is disabled
      (browser, with stubs for the last two).
- [x] AC9: every chart tab exports a picture that is not empty (browser).
- [x] AC10: header height is the same with and without the pointer in the view, at 1024 and 1280 px
      (browser).
- [x] AC11: a view of 1500 × 900 CSS px is drawn and encoded in less than 1 s (browser).

## Out of scope

Right click menu, other formats, choice of the resolution, light colours for paper, all views in one
file. Copying in Safari and Firefox follows the same standard but cannot be run here: to be tried by
hand before a release.

## Cycle log

| Step   | Result                                                                                                                  |
| ------ | ----------------------------------------------------------------------------------------------------------------------- |
| Spec   | Drawing at 2×, clipboard and caption tried in Chromium; 3000 × 1800 px in 0.4 s                                         |
| Build  | 29 unit and 16 browser tests                                                                                            |
| Review | Pictures true to the screen: 3 venues, 5 charts, 3 summation modes. 1 major and 7 minor defects, fixed but for one part |
| Cost   | About 2.5 units, spec not included                                                                                      |

## Retrospective

Found by the review, after a green gate:

- The pictures were exact but did not explain themselves: a map of 63 Hz from 118 to 139 dB carried a
  microphone label of 108 dBA. The tests compared pixels and texts with the spec, and the spec had not
  asked what a stranger would misread. The strip now ends with a note.
- The export took the tab, the framing and the message from the application at the end of the wait. It now
  keeps those of the click, and speaks even when the view was closed (learning L11).
- Escape closed no menu of the application: the shortcut router cancels the key before the browser sees
  it. Fixed for all menus.

Accepted: a project opened while an export waits (about 0.1 s) is the one that is exported.

Not verified: Safari, Firefox, touch, a refusal by a real browser. The screenshots of the user guide do
not show the new button yet.
