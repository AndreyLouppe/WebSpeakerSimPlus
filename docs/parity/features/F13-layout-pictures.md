---
id: F13
title: Layout pictures
status: done
guide: '§6.1'
---

# F13 · Layout pictures

## Goal

Put a site plan or an aerial photo behind the plan, a side drawing or a photo behind the section, to
scale, and place zones and loudspeakers on it. The picture follows the project: reload, saved
projects, project file.

## EASE Focus 3 reference

A dialog opened from the top view loads a picture, on which two markers, A and B, are dragged with the
help of a magnifier. The user types the position of A, the real length of the line A–B, and an
opacity. In the side view, each audience zone has its own picture, with A measured from the front edge
of the zone (§6.1). The guide says nothing about rotation, lock, visibility, file types, sizes or
storage. Our choice: one picture per view, in venue coordinates, with rotation and lock.

## Behaviour

- The sidebar gains the section **Layout Pictures**, with `+ Plan` and `+ Section`. Each asks for a
  file, and is disabled while its view has a picture. The new picture is whole and centred in the venue
  bounds, and selected. Its line in the tree has the usual On/Off button.
- **Inspector**: `Set scale…`; point A: X and Y (Z in the section), in metres; rotation, −180 to 180°,
  counter-clockwise, around X 0, Y 0 in the plan (the stage, once it is there) and around A in the section; picture opacity (50 % at first); map opacity (60 % at first); Visible;
  Locked; Delete; and the size, `200.0 × 100.0 m, 0.200 m per pixel`.
- **Set scale**: the view shows the picture alone, at full opacity, without the map. Click A, click B
  (wheel and Alt-drag still work), type the real distance, `Apply`. A keeps its place in the venue and
  the picture grows or shrinks around it. Escape cancels. `Apply` is disabled when A and B are less
  than 10 image pixels apart, or the distance is not between 0.1 and 10000 m. If the view is hidden,
  the layout changes to Split. It starts with the whole picture in the view, whatever its size, and ends
  with the picture and the venue in the view, or with the framing from before when it is cancelled.
- **Move**: drag the picture when it is selected, visible and not locked. Loudspeakers, microphones and
  handles come first; zones do not. Same 0.05 m snap as elsewhere. A click never selects a picture:
  that is done in the tree.
- **Locked** disables dragging, scale, position and rotation. Opacity and visibility stay available.
- Map opacity exists because the map covers its zones, and the whole section. At 100 % the zones keep
  the exact colours of the scale, and the picture is seen around them.
- Every change is one undo step, a drag or a slider too. Undo brings a deleted picture back.
- `Delete` removes the picture; `Backspace` does not, since it often follows a typed distance.
- `Fit` ignores pictures. Exported pictures (F11) and the report (F12) contain them.

Messages: `This file is not a picture the browser can read. Use JPEG, PNG or WebP.` (PDF, HEIC, damaged
file); `The browser could not keep this picture. Save the project file to keep it.` A picture of more than
400 million pixels gives `This picture is too large for the browser…`. When the bytes are
missing, the view draws the outline and the name of the picture.

## Data model

```ts
export type LayoutPictureView = 'plan' | 'section';
export interface LayoutPicture {
  readonly name: string; // file name
  readonly imageId: string;
  readonly widthPx: number; // of the stored image
  readonly heightPx: number;
  readonly anchorPx: { readonly x: number; readonly y: number }; // point A, from the top left
  readonly anchorWorldM: WorldPoint2D; // u = X, v = Y in the plan, Z in the section
  readonly metersPerPixel: number;
  readonly rotationDeg: number;
  readonly opacity: number; // 0 to 1
  readonly mapOpacity: number; // 0 to 1
  readonly visible: boolean;
  readonly locked: boolean;
}
```

`ProjectScene` gains `readonly layoutPictures?: { readonly plan?: LayoutPicture; readonly section?:
LayoutPicture }`. Absent, or not visible: today's application, to the pixel.

**Where the bytes live.** Never in the scene, which holds some 400 characters per picture: it goes to
`localStorage` at every edit (5 million characters in all) and to the solver.

- In a second IndexedDB database, `web-speaker-sim-pictures`, version 1, store `images`, key `id`:
  version 2 of the first database is frozen (`AGENTS.md`, where the new one must be added).
- In the memory of `ProjectStore`, for the whole session: undo and the project file need them at once.
- In the project file, in a new list beside `scene`, `layoutImages`, with the images in use and only
  them; no list without picture. Upstream ignores it.

An image never changes: an `id` already stored is not written again. An opened file whose image has the
`id` of another one, with other bytes, gets a new `id` for it. Bytes are stored before the scene
mentions them.

**Import.** Longest side at most 4096 px, orientation written by the phone applied, drawn on white (a
transparent plan has black lines, invisible on our dark views), always encoded again as JPEG, quality
0.85. This also removes the GPS position that phones write in photos. Tried: a photo of 48 megapixels,
14.5 MB, becomes 2.9 MB in less than 1 s; as PNG it would take 22 MB.

## Contract

`src/model/layout-pictures.ts`, no DOM:

```ts
/** Null when absent or unusable. Opacities are limited to 0–1; other bad optional values get their default. */
export function resolveLayoutPicture(
  scene: ProjectScene,
  view: LayoutPictureView,
): LayoutPicture | null;
export function fitLayoutImageSize(
  widthPx: number,
  heightPx: number,
): { readonly widthPx: number; readonly heightPx: number };
export function createLayoutPicture(
  name: string,
  image: LayoutImage,
  scene: ProjectScene,
  view: LayoutPictureView,
): LayoutPicture;
export function layoutPixelToWorld(
  picture: LayoutPicture,
  pixel: { readonly x: number; readonly y: number },
): WorldPoint2D;
export function worldToLayoutPixel(
  picture: LayoutPicture,
  world: WorldPoint2D,
): { readonly x: number; readonly y: number };
/** Null when the points or the distance are out of the limits above. */
export function calibrateLayoutPicture(
  picture: LayoutPicture,
  aPx: { readonly x: number; readonly y: number },
  bPx: { readonly x: number; readonly y: number },
  distanceM: number,
): LayoutPicture | null;
```

`src/model/layout-images.ts`, no DOM:

```ts
export interface LayoutImage {
  readonly id: string; // `img-` and 32 random hexadecimal digits
  readonly mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  readonly widthPx: number;
  readonly heightPx: number;
  readonly bytes: Uint8Array;
}
/** Item of `layoutImages`: the same fields, with `base64` instead of `bytes`. */
export function layoutImageToJson(image: LayoutImage): Record<string, string | number>;
/** Null when anything is missing or wrong: a bad image never prevents a project from opening. */
export function layoutImageFromJson(raw: unknown): LayoutImage | null;
```

Existing code gains:

- `serializeProjectBundle(scene, colormap, customSpeakers, layoutImages?: readonly LayoutImage[])`;
  `ProjectFileBundle.layoutImages: readonly LayoutImage[]`.
- `SessionStorageRepository`: `saveLayoutImage(image): Promise<boolean>`, true once the bytes have been
  read back (`IdbRepository` hides failed writes); `loadLayoutImage(id): Promise<LayoutImage | null>`.
- `ProjectStore`: `getLayoutImage(id): LayoutImage | null`, `addLayoutImage(image)`,
  `setLayoutPicture(view, picture: LayoutPicture | null)`, `updateLayoutPicture(view, patch, txKey?)`.
  `SelectedEntity` gains `{ kind: 'layout-picture'; id: LayoutPictureView }`.
- `SimulationController`: a change of `layoutPictures` alone starts no evaluation, and the scene sent
  in `EVALUATE_SCENE` has no `layoutPictures`.
- `renderHeatmapPixels(…, pixelRatio?, mapOpacity?: number)` and the same last argument in
  `GlHeatmapRenderer.render`. Without it: opaque, as today. With it: `alpha = 1 − (1 − c·o)·(1 − i·o)`,
  where `o` is the map opacity, `c` the coverage of today (0.95 audience, 0.80 stage, 0.48 or 0.07
  outside, 0.90 section) and `i` the strength of the contour ink; 0 outside the grid.
- `src/viewport/layout-picture-painter.ts`: `layoutPictureMatrix(picture, camera, cssWidth, cssHeight):
readonly [number, number, number, number, number, number]`, from image pixels to CSS pixels, in the
  order of `ctx.transform` and of the CSS `matrix()`.
- `src/ui/layout-image-import.ts`, browser: `prepareLayoutImage(file: Blob): Promise<LayoutImage>`.
- `ViewPictureSource` (F11): `layoutImage?: CanvasImageSource | null`.

On screen: an `<img>` under the map canvas, over `#060911`, placed with `layoutPictureMatrix`. It costs
nothing per frame, against about 10 ms to redraw 12 megapixels. The WebGL context needs `alpha: true`;
tried: without a picture, not one pixel changes.

Test IDs: `btn-add-layout-plan`, `btn-add-layout-section`, `layout-picture-input`, `tree-layout-plan`,
`tree-layout-section`, `inspector-layout-picture`, `btn-lp-set-scale`, `lp-distance-m`,
`btn-lp-apply-scale`, `lp-anchor-u`, `lp-anchor-v`, `lp-rotation-deg`, `lp-opacity`, `lp-map-opacity`,
`lp-visible`, `lp-locked`.

## Reference method

With `dx = (px − ax)·s`, `dy = (ay − py)·s`, `s` in metres per pixel and `t` the rotation:
`u = Au + dx·cos t − dy·sin t`, `v = Av + dx·sin t + dy·cos t`.

| Case                                                          | Expected                                              |
| ------------------------------------------------------------- | ----------------------------------------------------- |
| 1000 × 500 px, A (100, 400), B (400, 400), 60 m               | 0.2 m per pixel                                       |
| the same, A at X 0, Y −10                                     | pixel (0, 0) at (−20, 70), (1000, 500) at (180, −30)  |
| the same, rotation 90°                                        | (0, 0) at (−80, −30), B at (0, 50)                    |
| the same, rotation 30°                                        | (0, 0) at (−57.3205, 49.2820), B at (51.9615, 20)     |
| new picture, 2000 × 1000 px, plan of the club demo            | 0.0125 m per pixel, A = pixel (1000, 500) at (7.5, 0) |
| then A (500, 500), B (1500, 500), 20 m                        | 0.02 m per pixel, A at (1.25, 0)                      |
| `fitLayoutImageSize` of 8064 × 6048, 4032 × 3024, 6000 × 4000 | 4096 × 3072, 4032 × 3024, 4096 × 2731                 |

Colours, contours off, in a zone: `T` the pixel of today, `B` the background, `P` the picture mixed with
`B` at its opacity. Expected: `(T − (1 − c)·B)·o + P·(1 − c·o)`.

## Acceptance criteria

- [x] AC1: without a picture, or with a hidden one: same pixels, same project file, same results (unit,
      browser, legacy lock).
- [x] AC2: the table above within 1e-4, inverse transform within 1e-6 px (unit).
- [x] AC3: `resolveLayoutPicture` never throws on damaged data (unit).
- [x] AC4: alpha of `renderHeatmapPixels` within 1/255; colours over a white picture within 3 levels, in
      the plan and the section, on screen and in the F11 picture (unit, browser).
- [x] AC5: project file: round trip gives the same bytes; the file passes `validateWssProjectV1`; a
      damaged image is dropped and the project opens (unit).
- [x] AC6: a reload, a saved project, and the project file opened in a new browser profile all show the
      picture again (browser).
- [x] AC7: the autosave grows by less than 1000 characters per picture (browser).
- [x] AC8: moving a picture 20 times gives no new snapshot and no message to the worker; moving a
      loudspeaker afterwards does, without `layoutPictures` (unit).
- [x] AC9: photo of 8064 × 6048 with orientation 6 in its EXIF block: stored as JPEG, 3072 × 4096,
      without EXIF; a PDF gives the message and leaves the project unchanged (browser).
- [x] AC10: scale set with two clicks and a distance: within 1 % of the expected scale; Escape leaves
      everything as it was (browser).
- [x] AC11: dragging moves the picture only when it is selected, visible and unlocked; one undo per
      action; undo after a deletion shows it again (browser).
- [x] AC12: failed write (stubbed): the picture is shown, with the message (browser).

## Out of scope

Several pictures per view or one per audience zone, PDF and SVG, magnifier, levelling the line A–B,
inverted colours, replacing the file of a placed picture. Removal of unused images from the database:
a picture deleted by mistake costs more than a few megabytes. Pictures in `render_view` (F26).

## Cycle log

| Step   | Result                                                                                                                                                    |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Spec   | Translucent map, import of a 48-megapixel photo and storage limit tried in Chromium                                                                       |
| Build  | In two parts, by two agents. Gate passed at the second and at the first run                                                                               |
| Review | No major defect. Eight known points of a turned photo at the right place. 7 minor defects and 2 obstacles, all fixed but the Ctrl+Z that a checkbox keeps |
| Cost   | About 3 units                                                                                                                                             |

## Retrospective

- The review made a photo with known coordinates and did the whole task with it. That found what no
  criterion named: a site larger than the zoom allows, and a stage that swings away while the photo turns.
  A criterion for a tool should be a task from start to end, with a size taken from real use.
- The test of the slider pressed the Undo button and not Ctrl+Z, because the key did not work: the test
  went around the defect. A test that cannot use the usual way must say so in the report.

Accepted: setting the scale again moves a stage that is already in place, since A stays.

Not verified: Firefox, Safari, a real phone, a HEIC photo, a disk that is really full, two tabs at once.
