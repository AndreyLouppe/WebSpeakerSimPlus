# WebSpeakerSim — UI, Inspectors & Acoustic Reference

**WebSpeakerSim** is an offline-capable 3D direct-field and planar-reflection loudspeaker venue simulator with synchronized 2D Plan and Side Section CAD viewports. It runs as an installable PWA or locally via `npm run dev` (`http://localhost:5173`).

> **Looking for step-by-step system design walkthroughs?** See the **[FOH Tutorial Series (`docs/tutorials/`)](./tutorials/README.md)** for club front-fill & cardioid sub design, custom raked/balcony venues, outdoor end-fire & delay-ring alignment, and Predict-to-Measure field verification.

<!-- screenshot
app: wss
scene: wss-guide-01-workspace-overview
description: Full WebSpeakerSim workspace showing synchronized 2D Plan View and Side Section SPL heatmaps, Virtual Mic response drawer, Scene Tree, and Point Source inspector.
-->

![WebSpeakerSim Workspace Overview](./images/01-workspace-overview.png)

---

## 1. 3D Venue Coordinate System & Built-In Presets

All spatial coordinates use a right-handed metric coordinate system in **meters (`m`)**:

| Axis                | Positive Direction                                                                       | Stage vs. FOH House Convention                                                                          |
| :------------------ | :--------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------ |
| **`X` (Throw)**     | `+X` points from stage (`0 m`) toward the audience / FOH (`-X` is upstage)               | Downstage edge sits near `X = 0 m`.                                                                     |
| **`Y` (Lateral)**   | `+Y` is **Stage Left** (top of Plan View); `-Y` is **Stage Right** (bottom of Plan View) | From the FOH mix position looking toward the stage, `+Y` is **House Right** and `-Y` is **House Left**. |
| **`Z` (Elevation)** | `+Z` points upward toward the ceiling                                                    | Main venue floor datum is `Z = 0 m`.                                                                    |

- **Aiming Sign Conventions:**
  - **`Tilt (°)`:** Negative angles (`-11°`) aim a flown cabinet **downward** toward the floor; positive angles (`+4°`) tilt upward (e.g., low stage-lip front fills aiming up toward standing ear height).
  - **`Azimuth (°)`:** Counter-clockwise in Plan View (`0°` points straight down `+X`; on a `+Y` cabinet, `-12°` toes inward toward centerline `Y = 0 m`).
  - **`Roll (°)`:** Rotates the enclosure around its aiming axis (`90°` swaps horizontal and vertical horn dispersion planes when laying a 2-way wedge/front-fill cabinet on its side).
- **Built-In Venue Presets (`Venue` selector):**
  1. **`Live Club — 12" Mains + Cardioid Subs + Front Fills`** (`18 m × 12 m` standing club, flown `12"` tops, `4`-box `63 Hz` CSA sub stack, `8"` stage-lip fills).
  2. **`Outdoor Field — 15" Mains + End-Fire Subs + Delay Ring`** (`55 m × 30 m` festival field, `15"` long-throw mains, `4`-deep end-fire dual-`18"` subs, time-aligned `12"` delay towers at `X = 26 m`).
  3. **`Raked Auditorium & Balcony — Multi-Tier Point Sources`** (`26 m` theater with raked orchestra seating, overhanging upper balcony, balcony delay fills, and `6`-box electronic delay-arc subs).

---

## 2. Top Control Bar & Coverage Readouts

### Scene, Project & History Controls

- **Project menu (first button):** Shows the name of the project (with a dot when it differs from its example) and opens the **`Project`** menu: **`Save file`** (`Cmd / Ctrl + S` direct in-place `.wss-project.json` file save on Chromium with automatic file-handle recall across reloads, or download fallback), **`Save a copy…`**, **`Open file…`**, **`Save in this browser`**, **`Saved in this browser…`** (the list, with **`Reset Local Autosave`**), **`Report…`**, and `3` examples to start from.
- **`Undo` / `Redo` (`↶` / `↷`):** Steps backward/forward through up to `60` scene mutations (continuous CAD drags and EQ handle scrubs coalesce via `txKey` into single undo steps).
- **Window Controls Overlay (Installed PWA):** When installed as a desktop PWA, the locked `40 px` studio bar merges directly into the native OS titlebar (`window-controls-overlay`).

### Analysis Band, Ground Bounce & Heatmap Popover

<!-- screenshot
app: wss
scene: wss-guide-02-mains-4khz-gap
description: Live Club venue analyzed at 4 kHz with stage-lip front fills muted and Stepped Isobars active, exposing the front-center high-frequency gap between L/R main horns.
-->

![Mains Only at 4 kHz with Stepped Isobars Highlighting Front-Center Gap](./images/02-mains-4khz-gap.png)

- **`Band`:**
  - **Broadband Weighted Spectra:** `Broadband Pink (dBA)`, `Broadband Pink (dBC)`, `Broadband Pink (dBZ)`, `Live Music Contour (dBA)`, `Live Music Contour (dBC)`, `Subband Average (31.5–100 Hz dBC)`.
  - **Single Bands:** Every ISO 1/3-octave center from `25 Hz` to `20 kHz`. A frequency from a project file or a link that is not in the list appears as an extra entry with its real value.
- **`Precision ▾`:** The button next to `Band` always shows the width in force: `Tone`, `1/3 oct`, `1 oct`, `3 oct`, or `Precision` for a broadband spectrum. It adds the summation between sources when that is not the default: `1/3 oct · Hybrid`, `Power`, and the precision of a broadband spectrum when it is not `Standard`: `High`.
  - **`Bandwidth`:** `Pure tone` (default), `1/3 octave`, `1 octave`, or `3 octaves` around the single band's center. A pure tone shows the interference at one exact frequency; a band shows the mean energy of pink noise over its width, so narrow comb-filter nulls fill in and the coverage itself becomes readable. The level is a mean, not a sum: a source with a flat response shows the same `dB` at every width. A band stops at `20 Hz` and `20 kHz`, where the loudspeaker data end.
  - The width stays in force when you choose another center, also after a broadband spectrum. `Undo`, project files, and the page address keep it. With `3 octaves`, the coarse map during a drag can be `0.7 dB` off in the demo venues; the fine map that follows corrects it.
  - **What the level of a single band means:** Every loudspeaker plays its whole maximum level in the band you look at, as with a tone. A `132 dB` top therefore shows `132 dB` at `1 m` in every band. Pink noise spreads its power over all bands, so an analyser shows about `15 dB` less in each 1/3 octave. Compare places and bands with these maps; read the level of music from a broadband spectrum.
  - **`Precision`** (broadband spectra only): How many pure tones stand for each 1/3 octave. With few tones, places next to each other differ by interference at just these tones, which nobody hears in broadband sound. The line under the control says how far a place can be off for the band and weighting you look at: the table below is for the full range with A weighting, ranges that start at `1 kHz` or above are less exact, and with an equaliser filter that raises more than `6 dB` at a `Q` above `10` the error can be three times as large. `Undo` and project files keep the setting; the page address does not. The map during a drag uses 4 tones at most, and the fine map that follows uses the precision you chose. Single bands and the microphones do not follow it. At `Standard` or finer, microphones read about `0.3 dB` lower than the map on average, and up to `1.5 dB` off at single places; with `Draft` and `As before` they can differ by more.

    | Precision      | Tones | 999 places of 1000 within | As a rule | When                                                                   |
    | :------------- | :---- | :------------------------ | :-------- | :--------------------------------------------------------------------- |
    | `Draft`        | `4`   | `1.5 dB`                  | `0.3 dB`  | First tries with many boxes on a slow computer                         |
    | **`Standard`** | `8`   | `0.6 dB`                  | `0.15 dB` | Everything else, reports included                                      |
    | `High`         | `16`  | `0.3 dB`                  | `0.06 dB` | Two layouts whose maps are close; about twice the time                 |
    | `Very high`    | `32`  | `0.1 dB`                  | `0.02 dB` | A check of the figures of another precision; about four times the time |
    | `As before`    | `1`   | `3.3 dB`                  | `0.8 dB`  | Only to compare with a report from before December 2026                |

  - **`Between sources`:** How separate sources add up on the maps, in the statistics, and in the level and magnitude of the virtual microphones.
    - `With phase` (default): every source interferes with every other one, as in still air.
    - `Power`: the energies of the sources add up, without interference between them. Two equal sources give `+3 dB` instead of `+6 dB` or a null.
    - `Hybrid`: with phase in the low end, as power above. Outdoors, with wind and tens of meters between two boxes, the fine interference pattern of the high end does not hold still: hybrid leaves it out and shows the coverage, but keeps the interference between subs and mains.
  - **`Phase up to (Hz)`:** The middle of the change in `Hybrid`, `250 Hz` by default, from `20` to `20000`. The change takes one octave: all phase half an octave below, half and half at this frequency, all power half an octave above.
  - A left/right pair is two sources. The boxes of one subwoofer array are one source, and so are a source and its ground reflection: they always add with their phase. `Undo` and project files keep the setting; the page address does not.
  - `Phase`, `Group delay`, `Arrivals`, the `.frd` export, and the automatic time alignment always use the sum with phase, because they are compared with measurements. The `Response` tab says so when the setting is not the default.
- **`Ground` (`G`) and `Colours ▾`:** The left button toggles the 1st-order `Z = 0 m` planar image-source reflection (`+6 dB` coherent sub coupling and midband floor comb filtering); the right button, or a click on the color scale in a map, opens the **Colours of the maps** popover:
  - **`Highlight Outside`:** `Off` (default), or `±2`, `±3`, `±4` or `±6 dB around the average`. The relative map paints what lies within this tolerance in one grey-green, what is louder in orange and what is quieter in blue, darkest at twice the tolerance and beyond. The average is that of the levels in dB over the audience areas that are on (the same as in the top bar); the ground and the stage have no say in it. Below the control: `Average 102.0 dBA. Within ±3 dB: 71 % of the audience, louder: 12 %, quieter: 17 %`, also written in the caption of saved pictures; the share within ±3 dB is the `Within ±3 dB` figure of the top bar. The colour bar counts from the average (`0`) and its ends hold everything beyond (`≤ −6`, `≥ +6 dB` for ±3), the button of the menu shows `±3 rel`, and the color window, palette and stepped isobars wait until you choose `Off`. The same control is in the inspector of the venue. Without sound in any audience area, the map keeps its usual colours and their controls.
  - **`SPL Color Window`:** `Auto ±3 dB` (`6 dB` window), `Auto ±6 dB` (`12 dB` window), `Auto 21 dB` (default), `Auto 36 dB` (wide range for stage sub rejection), or `Manual Min / Max`. Both Plan and Section heatmaps lock to the Audience Plan grid scale so colors match across viewports.
  - **`Color Palette`:** `Rainbow` (`Turbo` high-contrast), `Thermal` (`Inferno` monotonic luminance), or `Viridis` (perceptually uniform, colorblind-safe).
  - **`Isobar Contours` & `Stepped Isobars`:** Overlays `1 dB`, `2 dB`, `3 dB`, or `6 dB` isolines (`Off` disables contours) and quantizes continuous gradients into discrete dB bands, alongside the live worker **`Solver`** compute time in `ms`.
- **Task — find where the audience is too quiet:**
  1. Open the heatmap menu and set `Highlight Outside` to `±3 dB`: blue areas are too quiet, orange ones too loud.
  2. Read the shares under the control. A front row that is much louder raises the average, so check the orange areas first.
  3. Choose `4 kHz` under `Band`, then `1/3 octave` under `Precision`: a broadband map can look even while the highs are missing. A pure tone does not judge coverage: it shows interference stripes, so choose 1/3 octave or wider. The menu says both when they apply.
  4. Aim, move or add a loudspeaker toward the blue, and watch the share of `quieter` fall.
- **Task — choose the precision of a broadband map:**
  1. Stay with `Standard` to aim, compare and report. Its error at single places is smaller than what you can hear, and the mean of the audience and the share within `±3 dB` hardly change above it.
  2. When two layouts differ by a few tenths of a dB, choose `High` for both, and look whether the difference stays.
  3. When you open an old project, its broadband figures have changed: about the same on average, different at single places, by up to `4 dB` in most cases and by more in subwoofer and other narrow ranges. The share within `±3 dB` of the mean moved by up to `5` points in the demos (club from `82` to `86 %`). A dot on the `Precision` button and a note in its panel say so once. To compare with a report from before December 2026, choose `As before`, read the figures, then go back with `Undo`.
  4. Do not take the error under the control for that of the real event. It is the error of the calculation alone. Temperature, humidity and wind, the ground, walls and people, and the tolerances of the boxes and their placement easily make 1 dB and more, above all in the high end and far away. `Very high` makes none of this smaller: measure on site.
- **`Speakers` (`L`):** Opens the loudspeaker library: `Catalog`, `Build from a data sheet`, and `Import a file` (`.gll`, `.clf`, `.frd`).

### Live Coverage Metrics & Layout Switcher

<!-- screenshot
app: wss
scene: wss-guide-03-frontfills-histogram
description: Balanced Broadband Pink (dBA) club coverage with stage-lip front fills active, Auto ±6 dB 2 dB isobars, and Audience SPL Histogram distribution.
-->

![Balanced Broadband Coverage & Audience SPL Histogram](./images/03-frontfills-coverage-histogram.png)

The largest figures of the top bar are the answer for the audience:

- **`Average`:** Mean SPL across active `'audience'` surface cells for the currently selected `Band`.
- **`Within ±3 dB`:** Percentage of active audience cells within `±3 dB` of `Average`, green from `75%`.
- **`Quieter on stage`:** `Mean Audience SPL − Mean Stage SPL` in dB (positive values mean the audience is louder than the stage deck; negative values mean stage wash exceeds audience level).
- **`Sim`:** Worker evaluation time in `ms` (interactive drags compute a fast `~46×46` coarse grid immediately followed `95 ms` later by a `~96×96` fine grid).
- **No maps:** When the calculation fails, or does not answer for `10` seconds, a red line above the maps says so. The maps, levels and curves of before are taken away, because the project may have changed since: an empty map does not mean silence. **`Retry`** starts the calculation anew; until an answer comes, the button reads `Starting again…`, at most for another `10` seconds. When it fails again, undo the last change (`Cmd / Ctrl + Z`), or save the project and reload the page. A slow computer that is still at work does not bring this line.
- **Layout Buttons (`Split` / `Plan` / `Section` / `Charts`):** View both CAD panes side by side (`1`), solo Plan (`2`) or Section (`3`), and toggle the bottom Virtual Mic chart drawer.

---

## 3. Synchronized CAD Viewports (`Plan View` & `Side Section`)

Each viewport header contains its own **`Ruler`** toggle, **`Fit`** camera reset button, and **`Picture`** button (camera icon, see below), plus the color scale at the bottom right; with both maps in view, it stands once, in the plan.

| Gesture                                                   | Action                                                                                                   |
| :-------------------------------------------------------- | :------------------------------------------------------------------------------------------------------- |
| **Click entity**                                          | Selects a Point Source, Subwoofer Array, Virtual Mic, or Zone in the Right Inspector.                    |
| **Drag entity**                                           | Moves `(X, Y)` in Plan View; in Side Section, along the section and up or down (one Undo step).          |
| **`Ctrl` / `Cmd` + Click entity**                         | Adds it to the selection or takes it away. It never moves.                                               |
| **Drag one of several selected entities**                 | Moves them all: this one snaps to `5 cm`, the others keep their distance to it.                          |
| **Click one of several selected entities**                | Selects it alone.                                                                                        |
| **Drag the selected layout picture**                      | Moves it, unless it is locked (see below). A drag that starts in a zone moves the picture too.           |
| **Drag white aim handle**                                 | Aims Point Source **Azimuth (`°`)** in Plan View or **Tilt (`°`)** in Side Section.                      |
| **Drag the `Section …` label** in Plan View               | Moves the section sideways, in steps of `0.1 m`. It then follows no object.                              |
| **Drag the round handle on the section line**             | Turns the section around its point, in steps of `1°`; with `Shift`, to multiples of `15°`.               |
| **Drag a handle of the selected zone** in Plan View       | Moves, turns or resizes the zone (see below). Beside its handles, a drag in a zone pans the view.        |
| **Drag empty space** / **Middle-drag** / **`Alt + Drag`** | Pans the viewport camera.                                                                                |
| **Mouse wheel / trackpad pinch**                          | Zooms smoothly around the cursor position.                                                               |
| **`Shift + Drag`** (or **`Ruler`** mode + drag)           | Draws an acoustic distance & flight-time ruler (`m` and `ms` at current atmospheric speed of sound $c$). |
| **Double-click viewport** (or click **`Fit`**)            | Fits the camera cleanly to the venue grid bounds.                                                        |

> **In-canvas Virtual Mic pills:** Badges next to Virtual Microphones in Plan and Side Section always display each mic's **broadband `dBA`** level for quick reference, while topbar `Average` / `Within ±3 dB` / `Quieter on stage` track the active `Band`.

### See the Section Along a Turned Loudspeaker

1. Click the loudspeaker, then **`Section through it`** at the end of its panel.
2. The dashed line in the plan runs along its aim; the Side Section shows its beam and what it covers.
3. Turn or move the loudspeaker: the section follows. **`By distance`** follows too.
4. Drag the handle or the label of the line for another direction: the section is then free again.
5. To go back, click an empty place of the plan, or **`Venue and display`** in the list, and under **`Section`** choose `Free position`, `Point Y` `0`, `Angle` `0`.

Good to know:

- **`Through`** in the venue settings lists every source, array, microphone and audience zone. Through a zone, it runs along the middle in the direction of the zone. A microphone has no aim: the section goes through it at `0°`. If the object is deleted, the section stays where it was.
- **`D`** is the distance along the section, from its point. At `0°` the scale shows `X` as always; at another angle, the pointer reads `D`, `X`, `Y` and `Z`.
- Loudspeakers and microphones more than `1 m` beside the section are pale; a selected one shows its distance: `Front Fill L (2.9 m off)`. The level of a microphone is always that of its own place.
- The aim and the coverage in the Side Section are those of the box seen from the side: a box turned away from the section has a shorter, steeper aim, and one turned backwards points backwards. A box turned almost towards you has no aim line.
- While you drag the object that the section follows, the pointer reading also says how far it went: `moved 1.00 m along, 0.20 m up`.
- What you drag in the Side Section keeps its distance to the section. A layout picture of the section shows at `0°` only; the list of the scene then says `Section picture: 0° only`.

### Put a Photo or a Plan Behind the Views

Each view can have one picture behind it: a site plan or an aerial photo behind the Plan View, a side drawing or a photo behind the Side Section. To place loudspeakers on an aerial photo of a field:

1. Under the list of objects, beside **`Picture behind`**, press **`+ Plan`** and choose a `JPEG`, `PNG`, or `WebP` file. Save a page of a `PDF` as a picture first. The photo appears at half strength under the map, as wide as the venue.
2. Press **`Set scale…`**. The Plan View shows the photo alone. Click `A`, then `B`, at both ends of a distance that you know: a long one, such as the length of a pitch or the side of a building, is more precise. The wheel zooms, and dragging moves the view. Another click moves the nearer point, and `Escape` cancels.
3. Type the distance in meters and press **`Apply`**. `A` stays where it is, and the photo grows or shrinks around it. The view then shows the whole photo and the venue. Setting the scale again later moves a stage that is already in place.
4. Drag the photo until the front edge of the stage is at `X = 0`, on the centerline `Y = 0`, or type the position of `A`. It snaps to `5 cm`.
5. Turn the photo with **`Rotation`** or its slider until the audience is to the right of the stage: in the Plan View, the sound goes toward `+X`. It turns around `X = 0`, `Y = 0`, so the stage stays there.
6. Tick **`Locked`**. Dragging now moves the view again, and the photo stays in place while you work.
7. The map only covers the venue bounds. For a field, enlarge them under `Venue and display`, then place the zones and the loudspeakers.

- **Dragging:** Only a picture that is selected, visible, and not locked can be dragged. Loudspeakers, microphones, and handles come first. A click never selects a picture: use its line in the list of objects. A picture that covers the view leaves no empty space to drag: move the view with `Alt + Drag`, or lock the picture.
- **`Picture opacity`** and **`Map opacity`:** The map covers its zones and the whole section, so lower its opacity to see the picture through it. At `100 %`, the zones have the exact colors of the scale.
- **`Visible`**, or the `On` / `Off` button in the list of objects, hides a picture without losing its scale. **`Delete`** or the `Delete` key removes it, and Undo brings it back.
- **Side Section:** There, the picture turns around `A`.
- **Where it is kept:** In this browser, and in the `.wss-project.json` file. The original file is not changed or needed again: the application keeps a copy of at most `4096` pixels on its longest side, without the place and time that a phone writes in its photos. When the browser cannot keep it, a message asks you to save the project file.
- The pictures are also in the exported views and in the report. `Fit` ignores them.

### Save or Copy a Picture

The camera button **`Picture`**, in the header of the Plan View, of the Side Section, and of the charts, opens a menu with two entries:

- **`Copy picture`:** Puts the view on the clipboard, to paste into a message or a document. When the browser refuses, a message says so: use `Save as PNG`. The entry is gray where the browser cannot copy pictures, for example on an address that starts with `http://` (`localhost` works).
- **`Save as PNG`:** Downloads `<project>-<view>-<band>.png`. When not all sources or areas are on, the name also says which are.

The picture shows the view as it is framed on the screen, with the ruler if there is one, or the open chart tab with its span or class width. It has `2` pixels per screen unit on every screen, so a larger view gives a larger picture. Selection marks, the chart cursor, and the EQ handles stay out. After an edit, it waits for the fine map.

A strip under the view makes the picture clear to someone who does not have the project:

- the project name, with the date and time of the export;
- the view and, for the maps, the histogram and `By distance`, the analyzed band with its width, the precision when it is not `Standard`, and the summation between sources, for example `63 Hz, 1/3 octave, power sum` or `Broadband Pink (A-Weighted), high precision`;
- when not all is on, which [sources and areas](#listen-to-a-part-of-the-system-sources-and-areas) are, for example `Sources: Subs only (2 of 5)`;
- for a map, the color scale with its unit, `dBA`, `dBC`, `dBZ`, or `dB` for a single band; for a chart, the color, the level, and the arrival time of each microphone;
- a line that explains the rest: the step between contour lines, the units of the axes, the average of the histogram, and, on the map of a single band, that the microphone labels show all bands in `dBA`.

The picture of `By distance` lists its lines with their levels at the front and rear edges and the change between them, and names the areas that are dashed or dotted.

The other figures beside the `Spread` (`Within ±3 dB`, `Points`…) are not in the picture.

### Print a Report

**`Report…`** in the project menu opens a document with what is needed to set up the system on site: the conditions of the calculation, the plan, the section and the magnitude chart, the coverage figures, the zones, every box with its position, angles, lowest and highest point, gain, delay and polarity, the settings of the DSP groups, and the microphones. A mirrored source has its own line, and `(off)` marks what is muted or disabled. The totals of a box include its DSP group: in the processor, set the values of the group and those of the box, or the totals alone. A box at the top of the first page says how to read places and angles; `X`, `Y` and `Z` are the center of a box, and `Lowest point` is its height above the floor.

When not all sources or audience areas are on, a line under the title says which are: the figures and the pictures are then those of that part only.

Tick the sections at the left; the preview at the right is the document that is printed. The choice lasts until the page is reloaded. The report describes the project as it was when the dialog opened. For a broadband spectrum, the line `Precision` under the coverage figures says how far the figures can be off.

- **`Print / Save as PDF`:** Opens the print dialog of the browser. Pages are in landscape, on the paper chosen there.
- **`Download .html`:** Saves `<project>-report.html`, one file with its pictures inside. It opens without a network and prints from any browser. Use it when printing from the dialog does not work.

---

## 4. List of Objects & Property Panels

The list of objects has four parts: `Loudspeakers`, `Processing` (the filters and the groups), `Microphones` and `Venue`, each object with an `On` / `Muted` or `On` / `Off` button. Under them, **`Sets`** (`Sources` and `Areas`) choose what is on together. The panel of the selected object is on the right of the maps, or under the list in a window narrower than `1360 px`.

### Listen to a Part of the System (`Sources` and `Areas`)

Which part of the system causes what you hear at a place? Is the balcony alone evenly covered? The two lists answer in one click. `Sources` holds the point sources and the subwoofer arrays, `Areas` the audience zones; a list is there when the project has at least two of them.

1. Switch objects on and off with their buttons in the tree. The list shows `Custom (3 of 5)`.
2. Press **`Save`**, type a name such as `Subs only`, and press `Enter`. `Escape` or `Cancel` leaves without saving. With the name of an existing set, the button says `Replace`: that set takes what is on now. A combination that already has a name is not stored twice, and `All` and `Custom` cannot be names.
3. Choose `All` or a set in the list, such as `Subs only (2 of 5)`. What it holds goes on, the rest of the list goes off, in one undo step. With the keyboard, the arrows go through the list one set after the other; press `Tab` to leave it before you use the shortcuts, `Ctrl + Z` included.

- The pencil opens the list of all sets. Change a name in its field, then press `Enter` or leave the field. The bin deletes the name; what is on stays on. The pencil or `Escape` closes the list. Sets are saved with the project.
- A set also turns on the DSP groups of its sources: a muted group would keep them silent. It mutes no group. `All` turns on everything, also what you had muted for another reason; Undo brings that back.
- A mirrored source and its twin go on and off together. An object that you add later is in no set: `Subs (6 of 14)` tells you that the set does not hold all of them. To add it, switch it on with the others and save under the same name.
- An area that is off is left out of `Average`, `Within ±3 dB`, the histogram, and the other coverage figures. Stage zones and microphones never change.
- **Before you compare two sets, fix the colors.** The automatic color range follows the areas that are on and the sources that are heard, so the same color can mean another level on each map. Choose `Manual Min / Max` under `SPL Color Window`.
- The map, the charts, and the figures then show that part only, not the whole system. Pictures and the report say so, and in `By distance` the white line is then called `Heard` instead of `All`.

### Several Objects at Once (`Arrange`)

Point sources, subwoofer arrays, zones, and microphones can be selected together, in the views and in the scene tree: `Ctrl` or `Cmd` and a click adds an object or takes it away. Without a keyboard, open **`Arrange`** under the title of the inspector and press **`Select several`**: each click or tap then does the same, until you press it again. A press does not move objects in this mode, so turn it off before you drag the group. Zones cover most of the plan: while several objects are selected, a drag that starts in a zone moves the view.

With several objects, the inspector shows how many there are, their names, **`Delete`**, and the **`Arrange`** section:

- **`X`, `Y`, `Z`:** `−` and `+` move all objects by the step written between them, from `0.01` to `100 m`. A move down stops for all when the lowest source, array, or microphone is at `0.05 m`.
- **`Turn`:** `↺` turns counter-clockwise seen from above, `↻` clockwise, by `0.1` to `180°`. The center is the average place of the sources, arrays, and microphones. A single source or array turns on the spot, a zone around the middle of its front edge. Zones turn with the others.
- **`Duplicate`** puts copies `1 m` further along `X` and selects them. **`Copy`** and **`Paste`** do the same, `1 m` further at each paste, also into another project opened in the same page. A copy of `Main L` is called `Main L (2)`.
- **`Flip`:** Left and right change sides about the same center, and the directions are mirrored. One exception: in a centered cardioid row with an odd number of boxes, the single box stays at the left end.
- **`Spread evenly`**, from three objects or piles: the first and the last one stay, the others go on the straight line between them, at equal distances. Heights and directions stay. It works along `X` or `Y`, whichever the objects extend over most.
- **`Copy to other side`:** A mirror image across the center line, `Main R` for `Main L`. The two halves of a **`Symmetric L/R Pair`** become two separate sources, with no change in the sound. Nothing is copied to a place that is already taken. A centered cardioid row with an odd number of boxes keeps its single box at the left end.
- **`Next to`** and **`On top`**, **`Below`**, **`Left`**, **`Right`:** Put the boxes against those of the object in the list, from their real size. The list starts with the nearest object, or with the original of a fresh copy, so `Duplicate` then `On top`, repeated, builds a pile. Boxes that stand on each other count as one pile: `On top` goes above all of it, `Left` and `Right` stand as low as it does. The second box of an L/R pair is in the list too. `Left` and `Right` are seen from behind. One source or array alone takes the direction of the other object; several keep theirs and move as one block. A button is gray when there is not enough room, or when the two boxes of an L/R pair would meet on the center line.
- **`On ground`:** Puts the lowest underside at `Z = 0`.

Each action is one undo step. The same move or turn repeated within `0.8 s` continues the step. In a **`Symmetric L/R Pair`**, an action applies to the selected side and the twin stays its mirror image: a move along `Y` widens or narrows the pair, a turn toes it in or out.

The keys are in section 6. They have no effect in a text field, or while a dialog or a menu is open. `Delete` removes only what you selected yourself, not the source that is selected when a project opens.

While you type in a number field, the text stays as you type it, `-0.5` or `1.50` included, and each complete number applies at once. `Enter` or leaving the field shows the value that is stored, for example `0` for a negative delay.

### Point Source Inspector (`+ Top` / `P`)

- **Loudspeaker:** Editable **`Name`**, **`Loudspeaker`** model selector, **`DSP Group`** assignment, **`Symmetric L/R Pair`** (`Main L` automatically generates a mirrored `Main R` across `Y = 0` with inverted `Y`, `Azimuth`, and `Roll`), and **`Mute`**.
- **Position and aim:** `X, throw (m)`, `Y, side (m)`, `Z, height (m)`, `Azimuth (°)`, `Tilt (°)`, and `Roll (°)`.
- **Level and delay:** Individual enclosures provide **`Trim Gain (dB)`**, **`Trim Delay (ms)`**, and **`Invert Cabinet Polarity (Ø)`** for per-box shading/time-smearing, while crossovers, multi-band EQ, and system alignment delays live on the assigned **DSP Group**.

### Subwoofer Array Designer (`+ Sub` / `S`)

<!-- screenshot
app: wss
scene: wss-guide-04-subs-broadside-63hz
description: Omnidirectional Broadside Line subwoofer array at 63 Hz spilling low-frequency energy backward onto the stage deck (-4.6 dB on stage).
-->

![Broadside Subwoofer Array Spilling 63 Hz Energy onto Stage](./images/04-subs-broadside-63hz.png)

<!-- screenshot
app: wss
scene: wss-guide-05-subs-cardioid-63hz
description: Quarter-wave Cardioid Stack (CSA) subwoofer array at 63 Hz steering constructive bass forward while carving a deep cancellation null across the stage (+5.6 dB on stage).
-->

![Quarter-Wave Cardioid Subwoofer Stack Carving a Stage Null at 63 Hz](./images/05-subs-cardioid-63hz.png)

- **Array Modes:**
  - **`Broadside Line`:** Standard floor-stacked or flown lateral line (`0 ms` inter-box delay, normal polarity).
  - **`Cardioid Stack (CSA)`:** Front/rear directional stacks with rear enclosures physically rotated `180°`, polarity-inverted (`Ø`), and delayed by $d / c$. Clicking **`Set λ/4 (<m>)`** sets both lateral spacing and front-to-rear depth offset to $\lambda / 4$ at **`Tune Freq (Hz)`**. With one layer, when **`Per layer`** is a multiple of `3` (`3, 6, 9..`), WebSpeakerSim synthesizes 3-box CSA triplets (`2` front boxes at `-4.5 dB` trim + `1` rear inverted box at `0 dB`); otherwise it synthesizes 2-box front/rear pairs (`-1.0 dB` rear trim), and an odd box stays alone, facing the audience.
  - **`End-Fire`:** Longitudinal front-to-back line along `Azimuth` with progressive electronic delay $\tau_k = k \cdot d / c$ steering constructive summation forward and multi-null comb cancellation onto the stage.
  - **`Electronic Delay Arc`:** Broadside line with symmetric convex electronic delay steering widening horizontal low-frequency coverage to **`Arc Angle (°)`** without curving cabinets physically.
- **`Per layer (1–24)` and `Layers (1–6)`:** Boxes in one layer, and layers stacked on one another with the real height of the chosen loudspeaker. With two layers or more, every box of the layer becomes a column whose boxes share delay, polarity, and gain. The line below counts them, for example `2 front/rear pairs × 2 high = 8 boxes`, and the label in the drawings reads `[4×2 CSA]`.
- **`Row`:** `Centred` on the origin, or `To the left` or `To the right` of it, seen from behind the array, facing the audience. To one side, the first box, pair, or stack stands on the origin, and the row is exactly one half of a centered row, delays included. End-Fire has no row: its first box stands on the origin.
- **`Spacing (m)` or `Width (m)`:** Both go from the middle of a box, pair, or stack to the middle of another: the next one for the spacing, from the first to the last for the width. The one you typed last stays when the number of boxes or the mode changes; the other one follows, in gray. The width counts once you press `Enter` or leave the field. The spacing never goes below `0.30 m`.
- **Clearance line:** The free space between boxes, and the height of the lowest underside above `Z = 0`. It turns red when boxes overlap or go below the ground. **`On ground`** puts the underside at `Z = 0`. Projects saved by earlier versions stack triplets every `0.60 m`: when the box is higher, **`Use box height`** corrects it.
- **Frequency limit line:** Up to which frequency the distances hold the pattern. The lowest limit that applies is shown, with $c$ the speed of sound and $d$ the distance:
  - **Spacing of a row without delay** (`Broadside`, `CSA`): $2c / (3d)$, `⅔` of a wavelength.
  - **Spacing of an `Electronic Delay Arc`:** $c / (2d)$, `½` of a wavelength.
  - **Spacing in `End-Fire`, and front/rear distance (`CSA Depth`):** $c / (3d)$, `⅓` of a wavelength.
  - The line turns amber when the low-pass of the DSP group is higher, and gives the largest distance that would do. EASE Focus 3 counts half a wavelength of the spacing: hover the line to read that figure.
- **Generated Enclosure Schedule:** Lists every box, to place and set them on site. The line above it gives the reference point, the azimuth, and what the DSP group adds to every box.
  - **`Fwd` and `Left`:** Distances from the origin along the azimuth and to its left, so they stay the same when the whole array turns. **`Base`** is the height of the underside above `Z = 0`.
  - **`Faces`, `Delay`, `Pol`, `Gain`:** `Front` or `Rear`, then the settings of the box itself; `Ø` is an inverted polarity.
  - **Cardioid arrays:** The tool puts the sound source at the center of the box, so the boxes it draws are not where the grilles have to be. On site, set the front/rear distance between the grilles. Back to back, grilles are at least two box depths apart; stacked, one.

### Line Arrays (`+ Line`)

A line array is one source made of 1 to 24 boxes whose front edges touch. `+ Line` hangs a pair of six boxes. The section draws every box to scale and, for the selected array, its aim down to the ears.

**Set the angles of a flown array for an audience 25 m deep** (a zone from `X = 3 m` to `28 m`, `14 m` wide, a pair at `X = 0`, `Z = 6 m`):

1. Click `+ Line`, set the height in `Z (m)`, and click `Add box` until there are eight boxes.
2. In `Splay preset`, choose `J`: the upper boxes stay together for the far rows, the lower ones open towards the front. The preset stays while you change `First to last (°)` or add a box, until you change an angle by hand or remove a box.
3. Lower `Tilt, top box (°)` until box 1 shows an `Aim m` a little short of the last row: `-9.5°` gives `25.6 m`.
4. Raise `First to last (°)` until the last box aims at the first rows: `18°` gives `5.5 m`. `over` means past the last row, `below` in front of the first one.
5. Look at the plan at `4 kHz`, then at `8 kHz`, each in `1/3 oct` (`1/3 octave` under `Precision`; a pure tone shows interference stripes): open a box where it is too loud, close it where it is too quiet. Even out what is left with the gain (`dB`) of single boxes.
6. Then look at `100 Hz`, `250 Hz` and `1 kHz`, each in `1/3 oct`, with `Ground` on. At `1 kHz` the angles still count. At `100 Hz` and `250 Hz` they change little, and not always for the better, so do not chase an even map there with the splay: what decides is elsewhere, such as the two arrays of a pair against each other, the ground reflection, and the height.
7. Clear what the inspector shows in amber: an angle wider than the box allows, or less than `2.5 m` above the audience.

With these values and `Ground` on, 96 % of the audience is within ±3 dB of the average (broadband, A-weighted). With all angles at `0°`, it is 84 %. In `1/3 oct`:

| Band     | All angles `0°` | These angles | What the angles can do                                                                                    |
| -------- | --------------- | ------------ | --------------------------------------------------------------------------------------------------------- |
| `100 Hz` | 41 %            | 40 %         | Nothing. One array alone gives 86 %: the two of the pair interfere.                                       |
| `250 Hz` | 16 %            | 15 %         | Nothing. With `Ground` off it is 45 %: the ground reflection decides. `Z` at `8 m` gives 39 % with it on. |
| `1 kHz`  | 31 %            | 67 %         | Much.                                                                                                     |
| `4 kHz`  | 28 %            | 87 %         | Most of the work.                                                                                         |
| `8 kHz`  | 22 %            | 76 %         | Most of the work.                                                                                         |

**Let the application propose the angles** (the same zone, height and eight boxes, from an array just added):

1. Click `+ Line`, set `Z (m)`, and click `Add box` until there are eight boxes. Their angles do not matter yet.
2. Click `Auto splay…` above the list of boxes. Keep a tick at each zone that this array has to cover; only zones on its axis are listed. Leave `Free angles`: no angle is then smaller than the one above it, except under a box of a mixed array that allows no more. `One angle` and `Growing angles` are easier to hang and less even, `Keep the tilt` leaves the tilt. All zones are ticked again for another array or project.
3. Click `Calculate`. Nothing changes yet. Compare `now` and `new`, where `✓` marks the better one: `Mean` is the level, `Spread` how uneven it is, `Weakest` how far the weakest place is under the mean, `at m` where that is. **Read the level with the spread:** hung straight at `0°`, this array sounds even too (`1.6 dB` before and after), because it shoots over everybody; the proposal is `14.7 dB` louder.
4. Click `Apply`: one step to undo. Here: tilt `-7°`, then `0.5 · 1 · 1 · 1 · 2 · 6.5 · 10°`.
5. Judge it on the map, all sources on, `Ground` as on site: `1 kHz`, `2 kHz`, `4 kHz` and `8 kHz`, each in `1/3 oct` (`1/3 octave` under `Precision`). Here about 93 % of the audience is within ±3 dB at `4 kHz` and 95 % at `8 kHz`, against 87 % and 76 % with the `J` above.
6. Then `100 Hz`, `250 Hz` and `500 Hz`, each in `1/3 oct`, before and after `Apply`. The angles change the lows too, but the calculation does not look at them: here `500 Hz` gets better (45 % to 59 %) and `250 Hz` worse (22 % to 14 %). If the lows are uneven, change the height, the distance between the arrays or the subwoofers, and calculate again after a new height.

- **What it judges:** Direct sound of this array alone, muted or not, along its axis at ear height: not its symmetric counterpart, the ground, the other sources, or the seats beside the axis. It is a starting point for generic boxes, not the proposal of a manufacturer.
- **What it says in amber:** What angles cannot do, such as `The weakest place stays 9 dB under the mean at 8 kHz, near the array (3.5 m): more boxes, or a front fill`. What may help depends on where that place is: near the array, a lower array (only one flown high enough), more boxes, or a front fill; far away, more boxes or a higher array; in between, nothing is proposed. With `Keep the tilt`, the kept tilt is named instead: calculate without it to compare.
- **`changed: calculate again`:** The array, a zone, its DSP group, the air or a loudspeaker is no longer what the result was made for. Selecting something else stops a calculation; a finished result waits until you come back.

**Find the angle that makes a peak or a hole:** open `By distance` under the views and choose `Section through it`. Point at a `Splay°` field, or go to it with `Tab`: the space between the aims of its two boxes is marked in the section, with the audience that lies between them, and in the graph the distances of that audience. An aisle or the space under a balcony where nobody sits belongs to no pair of boxes, so the marks can come in several pieces. The other way round, point at the graph or between two aims in the section, or tap there: the field of that angle is framed, and scrolls into view. Saved pictures are without the marks.

- **`Setup`:** `Flown` hangs from the front top edge of the top box, `Ground-stacked` stands on the front bottom edge of the lowest one. `X`, `Y`, `Z`, and the tilt are those of that box. Boxes are always counted from the top.
- **Splay angle:** The angle between a box and the one above, `0°` to `45°`. The first line of the table sets the loudspeaker or the angle of all boxes.
- **In the views:** Click any box to select the array, and drag it to move the whole array in steps of `5 cm`. The round handle turns it: the direction in the plan, the tilt of the whole array in the section. The angles between the boxes stay.
- **`Section through it`:** Turns the section along the array, where you see the aim of every box: solid down to the ears, dashed where it goes past the audience. Lines that spread further and further apart are the gaps you open with the splay angles.
- **`Arrange` and groups:** Line arrays move, turn, flip, and copy like other sources, alone or in a group. `On top`, `Next to`, and the ground use the real outline of the curved array, not its reference point.
- **Alignment:** A DSP group of line arrays can be the reference or the target in `Auto Time-Alignment` of a microphone, such as with the subwoofers at `90 Hz`.
- **`Copy setup to…`:** Gives the setup, boxes, angles, gains, tilt, and height of this array to others. They keep `X`, `Y`, and their direction.
- **A box of your own:** Enter `Waveguide height (m)` under `Build from a data sheet`, in metres from `0.05` to `1` (`25 cm` is `0.25`), and `Largest splay (°)` if you know it; left empty, the inspector says that no largest angle is known. A loudspeaker without a waveguide height is not offered in line arrays: the height gives a box its vertical pattern. One that a project puts in an array plays like a point source, and the inspector says so.
- **`Symmetric L/R Pair` over uneven ground:** the lowest edge and the warning under `2.5 m` are those of the lower of the two arrays, and name its side.

**What the model can and cannot say:**

- The two line array loudspeakers of the library are a `Generic model, not a product`: levels and angles of a real system differ. A `GLL` file of a line array gives you the real boxes: the sources of a box are calculated one by one, with the largest splay angle of its rigging. `CLF` files are read without their waveguide.
- Each generic box is a flat, evenly driven vertical line. Real boxes are slightly curved, with gaps between them: levels above `8 kHz` are optimistic.
- Close to the array, levels are less exact. Eight boxes at `8 kHz` are up to `0.6 dB` off at `8 m` and `1.7 dB` at `4 m`. They are exact from about `10 · h² · f / c` on (`h`: height of one waveguide, `c`: speed of sound), `15 m` for `0.25 m` at `8 kHz`; the inspector gives the distance for your boxes. In the nearest metres, levels can be `3 dB` off. In a band of noise, places almost under the array can be `2 dB` off.
- **This is no rigging plan.** Weights, loads, and rigging points are not computed. Ask the manufacturer's software and a qualified rigger.

### DSP Processor Group Inspector (`+ Group`)

- **Group Output:** `Gain (dB)`, `Delay (ms)`, `Invert Polarity (Ø)`, and `Mute Group`.
- **High-Pass & Low-Pass Crossovers:** `Butterworth` (`12`, `18`, `24`, `48 dB/oct`) and `Linkwitz-Riley` (`12`, `24`, `48 dB/oct`) filters.
- **Parametric EQ (`1` to `8` bands):** `Peaking`, `Low Shelf`, `High Shelf`, `Notch`, and `All-Pass` bands (`192 kHz` analytical evaluation). Selecting a DSP Group while viewing the **`Response`** chart overlays interactive green **`EQ1..EQn`** handles anchored to the passband SPL mean (`Drag` = Freq/Gain, **`Shift + Drag / Wheel`** = `Q`).

### Filter the Whole System, Compare With and Without, Listen to One Group

**`Global Filter`**, the first row under `Processing`, acts on every loudspeaker, on top of the filter of its group: a gain, a high-pass, a low-pass, and up to `8` EQ bands. Use it for what the master of the processor or the console would do. Its bands have handles on the **`Response`** chart like those of a group. It has no delay and no polarity, which would change no level when all loudspeakers get them. `Reset` makes it flat.

- **`Bypass`** shows the sound without the filters, and keeps them. In a DSP group, it turns off the high-pass, the low-pass, and the EQ; gain, delay, polarity, and mute stay. In the global filter, it turns off everything, the gain included. A group without its crossover also has another phase: align groups with the bypass off.
- **`S`** (solo), beside the mute switch of a group, mutes the other groups. Click `S` of several groups to hear them together. A second click takes a group out; with the last one, the solo ends and the others get back the state that they had before. When you move a mute switch by hand, or choose a set that moves one, the solo ends and the switches stay as they are.
- While a solo or a bypass is on, a line over the maps says so, for example `Solo: Tops · Bypassed: Subs, Global Filter`. Pictures and the report say it too, and both are saved with the project. The global filter itself is in the report, in a table of its own: the totals of the boxes do not hold it.

**`Filters ▾`**, in the inspector of a group and of the global filter, takes filters to other programs and back:

| Entry                    | What it does                                                                                                   |
| ------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `Export…`                | Saves `<name>.wss-filter.json` with all settings except mute, for another group or project                     |
| `Copy as text`           | Copies lines such as `Filter 1: ON PK Fc 63.0 Hz Gain -5.0 dB Q 4.00`, as Room EQ Wizard and Equalizer APO use |
| `Export response (.frd)` | Saves level and phase of the filters alone, `20 Hz` to `20 kHz`, `48` points per octave                        |
| `Import…`                | Reads a `.wss-filter.json` or such a text                                                                      |

- An import first says what it will replace, what it leaves out, and what stays as it is. `Replace` does it, in one undo step. A file that cannot be read changes nothing.
- A text replaces the EQ. Gain, high-pass, and low-pass change only when the text holds them. Delay and polarity are not part of such a text.
- Up to `8` bands are read. Lines without a known filter, such as `Modal` or `LS 6dB`, are left out and named.
- `LS 12dB` and `HS 12dB` name the corner of a shelf, as in Equalizer APO: the import turns it into the middle of the slope, which `Freq` is here, and says so.
- Programs do not agree on the `Q` of a shelf, or on the width of a band given in octaves. Compare the curve after an import.
- The `.frd` holds what the bypass turns off: for a group, no gain, delay, or polarity; for the global filter, its gain too.
- EASE Focus filters (`.xgfb`) cannot be read or written: the format is not public.

### Virtual Microphone Inspector (`+ Mic` / `M`) & Bottom Chart Drawer

<!-- screenshot
app: wss
scene: wss-guide-06-virtual-mic-alignment
description: Raked Auditorium & Balcony preset with Upper Balcony Virtual Mic selected, Phase plot open, and Auto Time-Alignment locking balcony delay fills to the proscenium hang.
-->

![Raked Auditorium Balcony Time Alignment on Virtual Mic Phase Plot](./images/06-virtual-mic-time-alignment.png)

- **`Predicted here`:** Displays broadband **`dBA`**, **`dBC`**, **`dBZ`**, first-arrival flight reference **`t₀ (ms)`**, and per-radiator arrival breakdown (direct hangs + ground reflections).
- **Auto Time-Alignment:** Sets the delay and the polarity of a **`Target`** DSP group so that its sound adds up with that of a **`Reference`** group at this microphone.
  - **`Align Freq (Hz)`:** Leave it empty: it shows in gray the crossover found in the filters of the two groups. The delay and the polarity are then those that give the loudest sum over the octave around it, filters included. Type a frequency (`20` to `20000`) to align around another one; it is forgotten when you choose other groups.
  - **`none: first arrivals`:** The groups share no crossover, such as mains and a front fill or a delay tower. Their first sounds are brought together, and the polarity does not change.
  - **Before you apply:** The panel shows the delay and the polarity before and after, and how far the sum stays below a sum in perfect phase, such as `Loss around 90 Hz: 1.7 → 0.1 dB`: at the crossover, or in the lowest octave that both groups play.
  - **The reference waits:** A delay cannot be negative. When the target would need one, it goes to `0` and the reference gets the rest.
  - **Cardioid in two groups:** When subwoofers that face the audience and subwoofers turned backwards have a group each, both get the same change: the cardioid stays as you set it. The panel names the group that moves along. A half that is muted moves along too, marked `(muted)`: otherwise the cardioid would be wrong once you turn it on again.
  - **Other groups:** The panel names a group, muted or not, that will no longer be in phase with one that moves, such as the subwoofers when you align the kicks with the tops. Align it again afterwards. With three ways, start with the tops and go down, always with the group just aligned as the reference.
  - **`Apply Delay & Polarity`:** Changes all these groups in one undo step. It is disabled when the groups are already aligned, when one makes no sound, when first arrivals together would lower the sum (one group is inverted: type a frequency), and when both play the same band but are turned away from each other: a subwoofer turned backwards needs the delay of a cardioid pair, not this one.
- **`Export response (.frd)`:** Downloads `<mic-slug>-predicted.frd` (`20 Hz – 20 kHz` complex response phase-referenced to earliest acoustic arrival `t₀`) for field verification in `WebSoundMeter`. The curve is always the sum with phase, whatever `Between sources` says.
- **Chart Tabs:** `Response` (over `30`, `60` or `80 dB`), `Phase`, `Group delay` (magnitude-gated within `50 dB` of peak so deep comb nulls do not distort the `ms` scale), `Arrivals` (stem plot of direct vs. dashed ground-reflection arrivals), `Spread` (with `Class: 1 / 2 / 3 / 6 dB`), and `By distance` (level of each group from the first row to the last one).
- **`Response` over `30 dB`:** For the details of mids and highs. With subwoofers far above them, the window stays with the mids and highs (from `125 Hz` up), and the bass goes out at the top. One note above the graph, and in saved pictures under the names of the microphones, then gives the highest level that you do not see, of all curves: `Above the window: up to 136.2 dB at 63 Hz`. To compare the bass with the rest, take `60 dB`.
- **`Spread`:** Shows how evenly the level of the selected `Band` is spread over the enabled `Audience` zones. Stage zones and the floor outside the zones never count.
  - **`Class`:** Width of one bar, `2 dB` by default. One bar is centered on the average (dashed line), and bars that lie entirely within `±3 dB` of it are green. With `6 dB`, the center bar is the share of the audience within `±3 dB`; with `3 dB`, the share within `±1.5 dB`. The width is not saved with the project and returns to `2 dB` when the charts are closed.
  - **Range:** The graph covers the quietest and the loudest point, but at least `12 dB` and at most `24 dB` on each side of the average, completed to a whole bar. Points farther away are not drawn: the last line of the column gives their shares, `above` and `below`.
  - **Figures:** `Average` (the same as in the top bar), `Std deviation` (the smaller, the more even), `Minimum`, `Maximum`, the shares `Within ±3 dB` (green from `75%`) and `Within ±6 dB` (green from `90%`, a common goal for even coverage), the number of `Points`, and the share of them `In the graph`.
  - **Cursor:** Hover a bar to read its limits, its share, and its distance from the average.
  - **Empty graph:** The column says why: `No audience zone` (none is enabled) or `No sound in the audience` (for example when every source is muted).
- **`By distance`:** Shows how the level of the selected `Band` falls from the first row to the last one, for all sources together (`All`, white; `Heard` when some are off) and for each DSP group alone, in its color. Subs that lose 12 dB over the audience and tops that lose 5 are in balance at one distance only: here you see where.
  - **Where:** In the plane of the side section, at ear height on each enabled `Audience` zone that it cuts. Drag the label of the section line in the plan, or type `Point Y (m)` in the venue settings, to look beside the axis. The horizontal axis is `X`, the distance from the stage edge, not the distance to a loudspeaker. When the section is turned, it is the distance `D` along the section, and `Start` replaces `Front`. The first zone is drawn solid, the second dashed, the third dotted: under a balcony, you see both floors.
  - **Column:** `Front (dB)` is the level at the front edge of each zone, `Change` what it gains or loses up to the rear edge, `−12.1`. A smaller change is not always better: when a group is badly delayed, `All` can lose level in the middle and fall less. Look at the line between both edges too. A group that is too quiet for the graph leaves it at the bottom; below `0 dB`, where nobody hears it, it has no figure. The column is hidden in a narrow window.
  - **Cursor:** Hover the graph, or slide a finger over it, to read each line, with its change since the front edge of its zone in brackets. To find where the balance changes, compare the brackets of two groups in one zone: when the subs have lost 6 dB more than the tops, they are 6 dB lower in the mix than in the first row. The brackets start again in each zone: from one zone to the next, compare the levels.
  - **Which band:** Three looks, in this order.
    1. `Broadband Pink (dBZ)` compares how subs, kicks and tops fall, each in its own range. With A weighting, the subs count by their highest notes.
    2. **`4 kHz`, then `8 kHz`, in `1/3 octave`, for the first rows.** Below flown tops, the highs can be missing while the lows are strong, and no broadband line shows it: the mids hide it. If the line of the tops rises from the front edge to the middle, the first rows need front fills or another aim.
    3. The crossover, such as `80 Hz`, to see what a delay or a polarity does to `All`. In a broadband level the same error hardly shows.
  - **Beside the axis too:** At `Y = 0`, both sides of a symmetric pair arrive together, which happens at no other seat. In the mids and highs, move the section `0.5` to `2 m` to the side as well, or read them in `Power` summation.
  - **`All` below a group:** The groups work against each other there: check their delay and polarity. Subs that are partly turned backwards, with a group for each direction, add up in the audience up to the frequency that their spacing is made for; well above it, `All` may drop below the subs that face the audience. A low-pass keeps them out of that range.
  - **What it does not show:** Only one line across the audience, not the seats beside it: use the maps and the histogram for these. No band by band comparison: change the `Band`. The pattern of a pure tone from 500 Hz up is finer than the points of the lines, and the figures then depend on where the edges fall in it: a note advises `1/3 octave`. During a drag, the lines are rougher until you stop.
  - **Empty graph:** It says why: `No audience zone`, `The section at Y = 9.0 m cuts no audience zone`, or `No sound in the audience`.

### Audience & Stage Zones (`+ Zone`) and Environment & Venue Bounds

<!-- screenshot
app: wss
scene: wss-guide-08-zone-and-env-inspectors
regions: [viewport-section, inspector-pane]
description: Side Section slice through raked orchestra and overhanging upper balcony paired with the Atmosphere, Colormap & Venue Grid Bounds inspector.
-->

![Raked Auditorium Side Section & Editable Venue Grid Bounds Inspector](./images/08-zone-and-environment-inspectors.png)

- **Audience / Stage Zone Inspector:**
  - **`Role`:** `Audience` (contributes to `Average`, `Within ±3 dB`, and `Spread`; overhanging elevated balconies take precedence over lower orchestra floors in Plan View) or `Stage` (contributes to `Quieter on stage`).
  - **`Shape`:** `Trapezoid` (equal widths make a rectangle), `Right-angled` with its left or right side straight, `Circular sector` and `Ring sector`. A change of shape keeps the front, the depth and about the size. The sweep angle and the inner radius stay with the zone while its shape has no use for them, and come back with a sector or a ring. Left and right are those of someone who stands at the front and looks along the zone.
  - **`Direction (°)`:** Seen from above, `0°` leads away from the stage, positive towards stage left, like the azimuth of a loudspeaker. The zone turns around the middle of its front edge. A trapezoid at `0°` shows `X Start (m)`, `X End (m)` and `Y Center`; every other zone shows `Front X (m)`, `Front Y (m)` and `Depth (m)`.
  - **Size:** `Front width (m)` and `Back width (m)`, or `Sweep angle (°)` and `Inner radius (m)`. A sector begins at its corner. The front of a ring is the middle of its inner arc, the edge towards the stage.
  - **Handles in the plan:** The arrows in the middle move the selected zone, in steps of `5 cm`. The ball on the rod turns it around its front point, in steps of `1°`; with `Shift`, to multiples of `15°`. The bar at the back sets the depth, from `0.5 m` on. The square at a back corner sets the back width, or the sweep angle of a sector or a ring (with `Shift` too). The value shows beside the handle, and each drag is one Undo step. The breaks of the floor keep their distance from the front, so a depth pulled in past one leaves it out, and the floor still ends at `Floor at back`. The value then says the new slope, `Depth 9.40 m · last part 22.8 % up`, as it does whenever the slope of the last part changes. A handle steps aside for a loudspeaker, a microphone or the label of the section. On a small zone only those with room are shown: zoom in for the others, or use the fields.
  - **`Floor`:** `Floor at front (m)`, `Floor at back (m)` and `Ear height (m)` (about `1.65` standing, `1.20` seated). **`Add a break`** puts a point between both where the slope changes. A new break goes between the last one and the back, and changes nothing until you type its values. **To make a step,** add two breaks, type the same `From front (m)` for both and give the second the floor behind the step: of two breaks at one distance, the one that comes from behind stays behind. Tab follows the order of the picture once you have left the list. The words under the drawing then read `a step of 0.5 m up` (or `down`). The place of the step itself belongs to the higher side. In a sector or a ring, the heights follow the arcs. The line under the drawing gives the slopes in percent. The Raked Auditorium balcony rises from `4.8 m` to `7.0 m`, for example.
  - **`X Start` past `X End`:** The zone is then taken the other way round, as a trapezoid with one slope: the inspector says that breaks, shape and direction do not count. Turning it forwards again with a handle or `Direction` keeps the breaks, each at its place, and drops shape and direction.
  - **`Copy the slope to…`:** Gives heights, breaks and ear height to the zones you choose. The breaks are stretched to their depth.
  - **`Continue behind`:** Adds a zone that begins at the back of this one, in the same direction, as wide, level at the height of that back.
  - **Beyond the venue:** `Only 34 % of this zone is inside the venue: …` or `This zone is outside the venue: …` says that the map, the average and the other figures leave the rest out. Enlarge the venue under `Venue and display`, or move the zone. The report says it under its list of zones.
  - **`Continue beside`** (sector and ring): Adds the same zone to the left, turned about the centre of the circle by the sweep angle, and selects it, so that the next one goes on from there. Widen the venue if the note says that it lies beyond.
  - **Shared ground:** `Shares 12.0 m² with …` names a second zone on the same ground. The map counts each place once: the higher audience zone, and the audience before the stage. This is meant for a balcony; between two zones on the ground, turn or move one of them until the note is gone.

**Level ground first, then a slope**, for example 6 m level and 11 m at 8 %:

1. Click the zone in the scene tree. Its `Depth`, or `X End` less `X Start`, is the whole length: 17 m.
2. Under `Floor`, set `Floor at back (m)` to the height reached at the end: 11 m at 8 % are `0.88`.
3. Click `Add a break`, and set `From front (m)` to `6` and its `Floor (m)` to `0`.
4. Read the line under the drawing: `level for 6 m, then 8 % up for 11 m`.
5. Click `Section through it`: the side section shows the floor and, dashed, the ears.

- **`Venue and display`:**
  - **`Project Name` & `Drive Offset (dB)`:** Global system headroom offset relative to each loudspeaker's continuous Max SPL @ `1 m`.
  - **Air** (ISO 9613-1): `Temp (°C)`, `Humidity (%)`, and `Pressure (kPa)` with live speed-of-sound readout (`c = 343.2 m/s`).
  - **Ground reflection (`Z = 0`):** `Reflection` (`0.00` anechoic free-field to `1.00` rigid concrete acoustic mirror).
  - **Map colours:** Full range, palette, contour step, manual `Min`/`Max`, `Stepped Isobar Color Bands`, and **`Show SPL Outside Audience Zones`**.
  - **Calculated area (m):** Editable **`X Min`**, **`X Max`**, **`Y Min`**, **`Y Max`** and **`Ceiling Z Max`**.
  - **Section:** What the side section goes **`Through`**, or a free **`Point X (m)`**, **`Point Y (m)`** and **`Angle (°)`** (from above, like an azimuth).

---

## 5. Loudspeaker Library, Spec Builder & Importers (`L`)

### Build From a Data Sheet

<!-- screenshot
app: wss
scene: wss-guide-07-speaker-spec-builder
regions: [speaker-library-modal]
padding: 20
description: Loudspeaker Library modal open on the Datasheet Spec Builder tab for synthesizing custom 3D dispersion balloons from H x V coverage and passband specs.
-->

![Loudspeaker Library Datasheet Spec Builder Modal](./images/07-speaker-library-spec-builder.png)

For a loudspeaker whose maker offers no file. Type what the data sheet says, and leave out what it doesn't: the app takes a typical value and marks it as estimated.

- **Loudest level:** the continuous level at 1 m. From a peak level the app takes `6 dB` off, and marks the result as estimated.
- **Where was this level measured?** Asked for subwoofers. Their data sheets mostly count a floor (`half space`, `2π`). The app adds the floor of your venue itself, so it takes `6 dB` off such a figure.
- The response is a typical one for the range that you type: a data sheet holds no curve that the app can read. If you have the curve as a file, import it instead.

### Build From a Plan

<!-- screenshot
app: wss
scene: wss-guide-10-build-from-plan
regions: [speaker-library-modal]
padding: 20
description: Loudspeaker Library modal on the Build from a plan tab, with the driver, a bass-reflex box and its ports filled in.
-->

![Loudspeaker Library with the plan of a bass-reflex box filled in](./images/10-build-from-plan.png)

For a loudspeaker that you build yourself. Type what the plan and the data sheets of the drivers say, and the app calculates the curve and the loudest level. First choose what you build: `A subwoofer or bass bin`, or `A top with several ways`.

#### Let an AI read the plan

You have a drawing, a PDF or a screenshot, and don't want to type every figure? Any AI chat that reads pictures can do it.

1. Open `Let an AI fill in the form, or paste a recipe`, and click `Copy instructions for an AI`.
2. Paste them into the chat, send the plan with them, and name the exact model of each driver. Answer what it asks.
3. Copy its whole answer, paste it into the field, and click `Fill in the form`.
4. Look at the result, and at the list `Taken by the recipe because the plan does not say it`: these are the guesses of the AI. Correct what you know better, then `Add to my library`.

- **The app names a mistake?** Click `Copy this for the AI`, paste it into the same chat, and bring the new answer back: it takes the place of the one before. When a text holds several versions of a recipe, the app takes the last one and says so.
- **Check three things yourself,** because an AI misreads drawings: the outer size, the length of the horn, and the figures of the driver against its data sheet.
- **Nothing is sent by the app.** You carry the text, and choose the AI. What you put into the chat goes to its provider.
- **An assistant with tools** can go further: with the [MCP server](../mcp/README.md), it calculates the recipe itself (`build_speaker`), corrects it, and puts the loudspeaker into your project. The instructions are also a skill, in `skills/speaker-recipe/`.

#### A subwoofer or bass bin

1. **Which driver?** The figures stand under `Thiele-Small` on its data sheet. Needed are `Fs`, `Re`, `Sd`, and either `Bl` with `Mms`, or `Qes` with `Vas`. With `Power`, `Impedance` and `Xmax` the app works out the loudest level. Without `Xmax` it counts the power only, which can be too much in the bass. Without power or impedance it takes a cautious guess.
2. **Which kind of box?** Bass reflex, closed box, horn in front of the driver, tapped horn, or horn behind the driver (scoop).
3. **How big is it outside,** and in which range do you use it? Leave empty what you don't know.
4. The result appears at the bottom while you type. `Add to my library`, close the window, press `+ Sub`, and choose the box as the model.

- **Areas** are in `cm²`. Sizes in `cm` do as well: `15 x 40` for a slot, `2 x ø10` for two round ports. Type large numbers without a separator: `1800`, not `1,800`.
- **Horns:** draw a line through the middle of the horn, from its narrow start to the mouth, and cut it into straight pieces. Type the area at the start, and for each piece the area at its end and its length along that line. Then say after which piece the cone plays into the horn.
- **What sets the loudest level:** the power of the driver, or how far its cone can move. The form says which, and at which power the cone reaches its `Xmax`.
- **Yellow lines** name what does not fit: figures of the driver that contradict each other, a box smaller than the air in it, a port so small that it makes noise.
- **`Change`** in the catalog opens the plan again. The change also reaches the boxes that you have placed. The plan stays in the project and in the `JSON` file.
- **A recipe or a Hornresp design:** open `Let an AI fill in the form, or paste a recipe` and paste the text there, or drop the file on `Import a file`. It fills in the form. In Hornresp, a design is saved with `File > Export > Hornresp Record`. A recipe is a small text file with the same figures, which somebody sends you or an AI writes from a plan.

How far to trust it: the calculation gives the same curves as Hornresp, within `0.1 dB` in our tests. The real box also depends on its walls, its bends and its driver. Up to about `300 Hz` a folded horn behaves as calculated, above that less and less. How the box plays to the sides is estimated from its size. Not possible yet: band-pass boxes, passive radiators, Paraflex, compound horns, a port between cone and horn, and damping material.

#### A top with several ways

<!-- screenshot
app: wss
scene: wss-guide-11-build-a-top
regions: [speaker-library-modal]
padding: 20
description: Loudspeaker Library modal on the Build from a plan tab, with the low way of a two-way top filled in.
-->

![Loudspeaker Library with the ways of a top filled in](./images/11-build-a-top.png)

A way is one part of the sound: `Low`, `Mid` or `High`. A top has two to four.

1. **Whose angles do you know?** Those on the data sheet of a horn belong to that horn. Those on the data sheet of a finished box belong to the whole box.
2. **For each way, what do you have?**
   - `One line of the data sheet`: the sensitivity, and from where to where it plays. For a horn, take the figures of the driver on that horn.
   - `A curve as a file`: more exact. A text file with frequency and level (`.frd`, `.txt`, `.csv`), at `2.83 V` and `1 m`.
   - `Calculate it from driver and box`: for the lowest way, such as a bass horn or a reflex box. Sure up to about `400 Hz`.
3. **Power and impedance** of each way give the loudest level. Take the continuous power, `AES` or `RMS`, never `Peak`.
4. **Crossovers:** frequency and slope between two ways.
5. **Delays and levels between the ways?** These are the settings of the processor: delay, level and polarity of each way. Leave empty what you don't know: the app lines the ways up, brings them to the same level, and says what it took.
6. **How big is it outside?** Then `Add to my library`, close the window, press `+ Top`, and choose it as the model.

- **Which way sets the loudest level** stands above the result. Often it is the high way, or the low one when the high way is turned down a lot.
- **Delays matter most.** For 10 of 12 boxes of known makers, lining the ways up gave what the maker does. For the other two, the sound around the crossover was up to `6 dB` off. Type the real settings when you have them.
- **`Its middle above the bottom`**, the height of the middle of a horn or cone in the box, places the ways above each other. That makes the holes above and below the axis, around the crossovers. Without it they are missing.

How far to trust it: against 12 makers' files, the level inside the angles of the horn was off by about `1 dB`, and `2 dB` at `8 kHz`. Beside and behind the box it is less exact. No top that somebody built was measured for this.

### Catalog & File Import Tab (`.GLL`, `.CLF`, `.FRD`, `.JSON`)

<!-- screenshot
app: wss
scene: wss-guide-09-speaker-file-import
regions: [speaker-library-modal]
padding: 20
description: Loudspeaker Library modal after importing a custom polar dispersion file into the Catalog with status confirmation.
-->

![Loudspeaker Library File Import Tab with Imported Polar Balloon](./images/09-projects-and-speaker-import.png)

- **Catalog:** All loudspeakers, built in and your own. `About` shows the curve, the pattern, and where the figures come from. `JSON` saves one as a file for somebody else. `Change` opens the plan of a box that the app calculated. `Delete` is for your own only.

#### Which figures can be trusted

`About` gives the source of response, coverage and loudest level: `Measured`, `Simulated`, `Data sheet`, `Maker's file`, `Estimated`, or `Not said`. What is estimated also stands in yellow under the name, in the properties of the placed loudspeaker, and in the report.

| Estimated     | Still good for                   | Not for                             |
| ------------- | -------------------------------- | ----------------------------------- |
| Loudest level | Comparing places, aiming, delays | Reading decibels, choosing the size |
| Coverage      | Distances, delays, subwoofers    | The sides of the audience, gaps     |
| Response      | Levels as a whole                | Balance of lows, mids and highs     |

- **Import File Tab:**
  - **`.gll`:** Client-side binary `EASE_GLL` (`v3–v6`) files, with every box in them: 3D patterns, crossovers, size, maximum level, delay of the processor, and splay angles of the rigging. A box that can be driven in several ways appears once for each. Rigging frames are left out.
    - A box stands by its center, and sounds from where its drivers are: a cardioid box that plays backwards sounds from its rear. In a subwoofer array, the places are those of the sound. In a line array you place the front of the boxes, and the sound starts as far behind it as the file says.
    - A horn that throws wider to one side, such as `90L`, is not turned round by `Symmetric L/R Pair`. Place each side by itself, with `90L` on one and `90R` on the other.
    - The delay in the file is part of the sound, up to `30 ms` for subwoofers. The delays that you set come on top.
    - The maximum is the continuous level: for full-range boxes in their own file about `12 dB` below the peak level of a data sheet. The same box in the file of another system can be up to `7 dB` lower. For subwoofers, data sheets count differently, often with `6 dB` for a floor; here the floor is `Ground`.
    - The maximum is that for pink noise. Boxes imported before 29 December 2026 can be wrong, depending on their maker: up to `27 dB` too high or `36 dB` too low, `3 ms` early, or without the crossover in their file. Import them again.
    - In EASE Focus, `Ver.` is the angle of the rigging frame, and the boxes can hang some degrees off it. Here `Tilt` is the direction of the top box. To copy an array, copy the directions of its boxes. EASE Focus places some boxes by an edge, such as the lower front edge of a subwoofer; here `X`, `Y` and `Z` are those of the center.
    - When a file holds no measured pattern or no maximum level, the message after the import says what was made up.
    - Files imported before 27 December 2026 have width and height of their horns swapped, and an estimated level. Import them again: boxes with the same id are replaced, and the message names them. Delete the other old ones, and choose the new ones in your projects.
  - **`.clf`:** Parses `CLF` text polar tables (`<HORIZONTAL>` / `<VERTICAL>`) into quadrant-symmetric 3D balloons.
  - **`.frd`, `.txt`, `.csv`:** A response curve, from a simulation or a measurement. See below.
  - **Hornresp designs and recipes:** open the form of [Build From a Plan](#build-from-a-plan), filled in.
  - **`.json`:** Imports `.wss-speaker.json` definitions.
  - `This file is damaged, or not a loudspeaker file.` means that nothing was imported from it. Download it again.

#### A box of your own, from its curve

1. Save the curve as text. In Hornresp, open the chart `Acoustical Power` and choose `File > Export > SPL + Phase`; the export of all chart data works too. In REW, use `File > Export > Export measurement as text`.
2. Drop the file on `Import a file`. A form opens, with what the file tells filled in.
3. Answer what you know, and leave the rest. Every answer replaces a guess.
4. `Add to my library`. The new loudspeaker opens in the catalog. Close the window, press `+ Top` or `+ Sub`, and choose it as the model.

- **Where the box stood:** Hornresp counts a floor with `Ang 2.0 x Pi`, its usual setting, and so does a measurement with the microphone on the ground. The app takes that floor out, because it adds the one of your venue: `6 dB` for a subwoofer at all frequencies, for a simulated top only where its front is narrow against the wave.
- **How loud it gets:** `Work it out from the power of the drivers` needs a curve at `2.83 V` and `1 m`, as Hornresp gives it. It leaves out the travel of the cones, which can set a lower limit in the bass. A plan under `Build from a plan` takes it into account.
- **How wide it plays:** a curve on the axis cannot say it. For a top, take the angles from the data sheet of its horn.
- Loudspeakers from curves that were added before 29 December 2026 keep their old figures. Their level was made up, and a floor in the curve counted twice, `6 dB` too much. From a full export of Hornresp, the app had read the wrong column. Import those again.

---

## 6. Persistence & Keyboard Shortcuts

- **Autosave & URL Sync:** Scene and colormap edits debounce-save to `localStorage` after **`220 ms`**. Unmodified built-in presets keep `?preset=<id>` in the URL for quick sharing; once you customize the scene, `?preset=` is cleared from the URL so browser reloads restore your exact `localStorage` design rather than resetting to the factory preset. The analysis band is in the URL too: `?band=1000&bw=octave` opens the `1 kHz` band one octave wide (`bw=third`, `octave`, or `three`; a pure tone without `bw`).
- **`Saved in this browser…`:** Keeps named projects in this browser, until its data are cleared. A `.wss-project.json` file is the only copy that also outlives the browser and goes to other computers.

### Can I Close This Tab?

Yes, as long as nothing below was said. Each tab keeps its own work: a reload, or opening a closed tab again, brings back what was in it. A new tab starts with the last work of any tab.

**A crash:** The browser writes the autosave to the disk a little late. When the browser or the computer is killed, the last minute of the work in the last tab can be lost. Save the project file, or choose `Save in this browser`, before anything that you cannot repeat.

**Several tabs:** A new or duplicated tab says `Also open in another tab. Each tab keeps its own work.` Nothing is locked. The browser remembers only one last work for new tabs, so when you edit in a second tab, the work of the first one goes to `Saved in this browser…` of the project menu as `Unsaved work of another tab: <name>, 26 Dec, 14:05`. You can load or delete it like any project. It is out of sight while the autosave holds newer work of that tab. Only work is put aside: a preset as delivered, or a saved project that nobody has changed, is not, also not for other colours, isolines, layout or band. `5` entries are kept; those out of sight leave first, then the oldest. A file that `Cmd / Ctrl + S` writes to belongs to the tab that opened it; do not open one file in two tabs, since the last one that saves wins.

**`The browser could not keep your work. Save it as a file.`** The storage of the browser is full, switched off (as in some private windows), or does not answer. Your work is still in this tab, but may be gone when you close it. Choose `Save a copy…` in the project menu. The autosave says it once, and tries again with each edit; the list of saved projects and the loudspeaker library say it each time. To make room, delete projects or loudspeakers that you no longer need.

**`This file is damaged, or not a project of WebSpeakerSim.`** Your open project stays as it is. Try another copy of the file: one that was cut while it was downloaded cannot be repaired.

| Shortcut                                        | Action                                                                            |
| :---------------------------------------------- | :-------------------------------------------------------------------------------- |
| `Cmd / Ctrl + S`                                | Save scene directly to active `.wss-project.json` file (or open Save File picker) |
| `Cmd / Ctrl + Z`                                | Undo last scene edit                                                              |
| `Cmd / Ctrl + Shift + Z` / `Ctrl + Y`           | Redo scene edit                                                                   |
| `P`                                             | Add Point Source (`+ Top`)                                                        |
| `S`                                             | Add Subwoofer Array (`+ Sub`)                                                     |
| `M`                                             | Add Virtual Microphone (`+ Mic`)                                                  |
| `G`                                             | Toggle 1st-order Ground Bounce                                                    |
| `Ctrl / Cmd + Click`                            | Add an object to the selection or take it away                                    |
| `←` / `→` and `↓` / `↑`                         | Move the selected objects along `X` and along `Y` by one step                     |
| `Page Down` / `Page Up`                         | Move the selected objects down or up by one step                                  |
| `R` / `Shift + R`                               | Turn the selected objects counter-clockwise or clockwise                          |
| `Cmd / Ctrl + C`, `V`, `D`                      | Copy, paste, duplicate the selected objects                                       |
| `Delete` / `Backspace`                          | Delete the selected objects                                                       |
| `L`                                             | Open Loudspeaker Library / Spec Builder / Importer                                |
| `1` / `2` / `3`                                 | Switch viewport layout (`Split` / `Plan` / `Section`)                             |
| `?`                                             | Open or close Help, Keyboard Shortcuts & GitHub dialog                            |
| `Escape`                                        | Close open modal or clear selection                                               |
| `Shift + Drag` (in viewport)                    | Measure acoustic distance (`m`) & flight time (`ms`)                              |
| `Shift + Drag` / `Shift + Wheel` (on EQ handle) | Adjust DSP Group EQ band `Q` (`0.25 .. 36`)                                       |

---

## 7. Working with an AI Assistant

`mcp/` holds a server that gives an AI assistant, such as Claude Code or Claude Desktop, the same engine and the same views as the application. It reads and writes `.wss-project.json` files: save your project, let the assistant change or compare it, then open the result here with **`Open file…`** in the project menu. See [`mcp/README.md`](../mcp/README.md) to connect it.
