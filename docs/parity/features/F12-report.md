---
id: F12
title: Printable report
status: done
guide: '§4.11'
---

# F12 · Printable report

## Goal

Print the whole project, or save it as a PDF, and set up the system on site with that paper alone:
where each box goes, how high, at which angles, and what to enter in the processor.

## EASE Focus 3 reference

A small window offers three check boxes (audience zones, receivers, side view), then writes a PDF or
an RTF (§4.11). The guide only says that the document holds what is needed to install the system; it
does not list the fields. The contents and the roundings below are our choice.

## Behaviour

- The **Scene** popover gains `Report…`. It opens a dialog: check boxes at the left, at the right a
  preview of the very document that is printed. All boxes are ticked at first; the choice lasts until
  the page is reloaded.
- The report describes the project as it is once the fine map is there, so that texts and map agree. Until
  then the preview says `Preparing…` and both buttons are disabled. **Print** also waits for the preview to
  be complete after each change of the boxes. They are also disabled when no box
  is ticked.
- **Print / Save as PDF** prints the preview only. During printing, the title of the page is the title
  of the report: browsers propose it as the name of the PDF.
- **Download .html** saves the same document as `<project>-report.html`: one file with its pictures
  inside, readable offline and printable from any browser.
- If printing fails: `Printing is not available here. Download the .html and print it from there.`

The document is black on white, in landscape, on the paper chosen in the print dialog. A table that
continues on the next page repeats its header, title and note included; a row, a picture or a table of up
to 14 rows is never cut in two. A box at the top says how to read places and angles: origin, stage left, and
the sign of azimuth, tilt and roll. Escape closes the dialog, also from inside the preview.

## Data model

No change. F23 will add title, company, author and notes to the section `project`.

## Contract

Needs F11 (`src/export/`).

`src/report/report-model.ts`, no DOM:

```ts
export type ReportSectionId =
  | 'project'
  | 'conditions'
  | 'pictures'
  | 'coverage'
  | 'zones'
  | 'sources'
  | 'sub-arrays'
  | 'dsp-groups'
  | 'microphones';
export interface ReportTable {
  readonly title: string | null;
  readonly note: string | null;
  readonly columns: readonly string[];
  readonly rows: readonly (readonly string[])[];
}
export interface ReportSection {
  readonly id: ReportSectionId;
  readonly title: string;
  readonly tables: readonly ReportTable[];
}
export interface ReportModel {
  readonly title: string; // `<project name> - report 2026-12-24`
  readonly legend: readonly string[]; // how to read places; empty without a section that has any
  readonly sections: readonly ReportSection[];
}
export interface ReportSource {
  readonly scene: ProjectScene;
  readonly speakerMap: ReadonlyMap<string, SpeakerDefinition>;
  readonly snapshot: SimulationSnapshot;
  readonly now: Date;
}
/** The nine sections in their order, with the titles used by the check boxes and the headings. */
export const REPORT_SECTIONS: readonly { readonly id: ReportSectionId; readonly title: string }[];
export function buildReportModel(
  source: ReportSource,
  include: ReadonlySet<ReportSectionId>,
): ReportModel;
/** Heights of the lowest and highest corner of a box centred on `centreZM`. */
export function computeBoxHeightRangeM(
  centreZM: number,
  orientation: EulerOrientationDeg,
  dimensions: CabinetDimensionsMeters,
): { readonly lowestM: number; readonly highestM: number };
```

`src/report/report-html.ts`, no DOM:

```ts
export interface ReportPicture {
  readonly title: string;
  readonly dataUrl: string; // data:image/png;base64,…
}
/** A complete HTML document. The pictures go into the section `pictures`. */
export function renderReportHtml(model: ReportModel, pictures: readonly ReportPicture[]): string;
```

Inline style, no script, no reference to another file, every text escaped, `<title>` = `model.title`,
one `<section data-section="<id>">` per section, and
`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">`:
a project received from someone else must not be able to run anything.

`src/report/report-pictures.ts`, browser only: `renderReportPictures(source: ReportSource &
{ readonly colormap: ColormapConfig }): ReportPicture[]` gives the plan, the section, and the magnitude
chart when a microphone is on, with the functions of F11. Width 900 CSS px. Height of a view: 900 ×
its height in metres ÷ its width in metres, between 240 and 520, framed on the venue bounds. Height of
the chart: 300.

`src/ui/modals/wss-report-modal.ts`: `<wss-report-modal>`. The preview is an
`<iframe srcdoc sandbox="allow-same-origin allow-modals">`; printing is `contentWindow.print()`. Tried
under the COOP and COEP headers of this site: it loads, shows its pictures, and prints alone. Without
`allow-modals`, `print()` does nothing and says nothing. Test IDs: `btn-open-report`, `report-modal`,
`report-preview`, `btn-print-report`, `btn-download-report`, `report-include-<id>`.

### Contents

Sections with their title and the columns of their tables, in order:

- `project` **Project**: Item, Value. Items: `Project`, `Date`.
- `conditions` **Conditions**: Item, Value. Items: `Analysed band` (`formatBandText`), `Drive offset`,
  `Temperature`, `Relative humidity`, `Air pressure`, `Speed of sound`, `Ground reflection`,
  `Section plane`.
- `pictures` **Views**: no table.
- `coverage` **Coverage**: Item, Value. Items: `Mean level`, `Lowest level`, `Highest level`,
  `Standard deviation`, `Within ±3 dB of the mean`, `Mean level on stage`, `Audience minus stage`.
- `zones` **Audience and stage zones**: Name, Use, X start (m), X end (m), Centre Y (m), Width at start
  (m), Width at end (m), Z start (m), Z end (m), Ear height (m).
- `sources` **Point sources**: Name, Loudspeaker, DSP group, X (m), Y (m), Z (m), Azimuth (°),
  Tilt (°), Roll (°), Lowest point (m), Highest point (m), Gain (dB), Delay (ms), Polarity, Total gain
  (dB), Total delay (ms), Total polarity. Note: `X, Y and Z are those of the centre of the box.
Gain, delay and polarity are those of the box alone. The totals include its DSP group.`
- `sub-arrays` **Subwoofer arrays**: one table per array, its name as title: Box, X (m), Y (m), Z (m),
  Azimuth (°), then the same eight columns from Lowest point on. Note:
  `Touring 18" Bass-Reflex Subwoofer · Cardioid Stack (CSA) · 4 boxes · Cardioid Sub Array`.
  The note of the point sources follows.
- `dsp-groups` **DSP groups** (note: these values are already in the totals): Name, Gain (dB), Delay (ms), Polarity, High-pass, Low-pass. A second
  table, `Equaliser`, when there is a band: DSP group, Band, Type, Frequency (Hz), Gain (dB), Q, State.
- `microphones` **Microphones**: Name, X (m), Y (m), Z (m), Level (dBA), Level (dBC), First arrival (ms).

Rules:

- Lengths and delays have 2 decimals; angles, gains and levels 1; percentages none, as in the
  inspectors. Frequencies and Q are written as typed, with 2 decimals at most. No value is written
  `-0.0`. A missing value is `—`.
- In the totals, gains and delays add up, and two inversions cancel out.
- Polarity is `Normal` or `Inverted`, use is `Audience` or `Stage`, state is `On` or `Off`, a filter is
  `LR 24 dB/oct, 90 Hz` or `Off`. Modes, slopes and band types have the names of the inspectors.
- Nothing is left out. A mirrored source has a second line, with its own name, position and angles
  (`formatMirroredSourceLabel`). Every box of `expandSubwooferArray` has a line, also beyond the 12 of
  the inspector. What is muted, disabled, or in a muted group is marked `(off)` after its name. A
  loudspeaker missing from the library reads `Unknown model (<id>)`, without heights, and a note says that it
  is not in the simulation. The gain of an equaliser band whose type has none is `—`.

## Reference method

Half the height of a tilted box: `½·(|sin t|·depth + |cos t·sin r|·width + |cos t·cos r|·height)`, with
`t` the tilt and `r` the roll. To check it, rotate the eight corners. Club demo, 20 °C:

| Line                           | Values, in the order of the columns                                                                                   |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `Main L`, after the group      | 0.40, 4.50, 3.80, -12.0, -11.0, 0.0, 3.46, 4.14, 0.0, 0.00, Normal, 0.0, 1.80, Normal                                 |
| `Main R`                       | the same with Y -4.50 and azimuth 12.0                                                                                |
| `Front Fill R`                 | 0.10, -1.60, 1.05, 0.0, 4.0, -90.0, 0.92, 1.18, 0.0, 0.00, Normal, -6.0, 3.40, Normal                                 |
| `Center Cardioid Subs P1-Rear` | 0.08, -0.70, 0.35, 180.0, heights, -1.0, 2.47, Inverted, 2.0, 2.47, Inverted                                          |
| Conditions                     | `Broadband Pink (A-Weighted)`, `-6.0 dB`, `20.0 °C`, `50 %`, `101.3 kPa`, `343.8 m/s`, `On, factor 0.90`, `Y = 0.0 m` |
| Coverage, fine map             | `105.9 dBA`, `99.1 dBA`, `110.6 dBA`, `2.2 dB`, `82 %`, `102.0 dBA`, `3.9 dB`                                         |

The heights of the sub boxes, 0.005 and 0.695 m, fall on a rounding tie: check them before rounding.

## Acceptance criteria

- [x] AC1: the lines above, exactly (unit; coverage from a stubbed snapshot).
- [x] AC2: `computeBoxHeightRangeM` within 1 mm of the eight rotated corners, 200 random orientations
      (unit).
- [x] AC3: completeness: an array of 24 boxes, eight equaliser bands with two off, a muted source, a
      muted group, a disabled zone and microphone, an unknown model, an inverted box in an inverted
      group (unit).
- [x] AC4: `include` decides alone which sections appear, always in the same order (unit).
- [x] AC5: names that contain `<script>`, `"` and `<img onerror>` appear as plain text; the document
      runs nothing and requests nothing (unit and browser).
- [x] AC6: the downloaded file, opened alone and offline, shows three pictures 1800 px wide, and no
      table is wider than a landscape A4 or Letter page (browser).
- [x] AC7: the print button calls `print` once, on the preview, under the title of the report, and the
      title of the page comes back afterwards, also after a failure (browser, `print` stubbed).
- [x] AC8: a PDF made by Chromium from the downloaded file has landscape pages; table headers are header
      groups, and neither rows nor figures may break (browser, computed styles).
- [x] AC9: mean level, share within ±3 dB, microphone levels and box delays equal those shown by the
      top bar and the inspectors (browser).
- [x] AC10: club demo: ready in less than 2 s, less than 10 MB (browser; 0.4 s and 4 MB when tried).

## Out of scope

PDF or RTF written by the application, French (F24), company data (F23), text export (F25), pictures
in light colours, choice of the framing. Printing from the preview in Safari and Firefox cannot be
tried here; the downloaded file is the way out.

## Cycle log

| Step   | Result                                                                                                                                           |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Spec   | Preview, printing and width of the 17 columns tried in Chromium, COOP and COEP active                                                            |
| Build  | By a cheaper model, gate passed at the first run                                                                                                 |
| Review | 1,912 lines of 153 scenes: totals equal to those of the solver. 2 major and 7 minor defects, all fixed but the cut height label of the side view |
| Cost   | About 0.8 units                                                                                                                                  |

## Retrospective

- Every number was right, and the paper was still not safe to use alone: it did not say that Z is the centre
  of the box, nor which way an angle turns. The spec listed columns and not what a reader has to know. For
  a document, the spec should name its reader and what they already know.
- Reading the pages as pictures found what no test looks at: half empty pages. Five pages became four.
- The focus after a dialog can only move once the dialog is closed: nothing outside an open one can take it.

Accepted: the top height label of the side view is cut in some pictures (F11).

Not verified: a real print dialog, Firefox, Safari, imported loudspeakers.
