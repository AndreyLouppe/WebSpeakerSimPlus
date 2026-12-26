# AGENTS.md — `WebSpeakerSim`

Operational rules and architectural invariants for coding agents modifying the standalone `WebSpeakerSim` repository. Shared DSP, acoustics, charting, state, PWA, UI, ESLint, contracts, and doc-tools primitives live in the `stagebus` dependency (`github:mkruisselbrink/stagebus`).

## Commands

- **Dev server (with `COOP`/`COEP` headers on port `5174`):** `npm run dev`
- **Dev server linked against a local `stagebus` checkout (instant HMR):** `LOCAL_STAGEBUS=../stagebus npm run dev`
- **Typecheck:** `npm run typecheck`
- **Lint:** `npm run lint`
- **Format / Check:** `npm run format` / `npm run format:check`
- **Unit & integration tests:** `npm test` (watch: `npm run test:watch`)
- **Random projects:** part of `npm test`; `WSS_RANDOM_SEED=<seed>` repeats a failure, `WSS_RANDOM_RUNS=2000` searches longer (`tests/parity/random-scenes.test.ts`)
- **Production build:** `npm run build`
- **MCP server:** `npm run mcp -- call <tool> <json>` from the sources, `npm run build:mcp` for the single file `dist-mcp/wss-mcp.mjs`
- **Playwright E2E tests (port `5174`):** `npm run test:e2e`
- **Regenerate Retina documentation screenshots:** `npm run docs:screenshots`

## Coordinate System & Acoustic Physics Invariants

- **Right-Handed Metric Venue Coordinates (`meters`):**
  - **`+X` (Throw):** Stage (`X = 0 m`) toward audience / FOH (`-X` is upstage).
  - **`+Y` (Lateral):** Stage Left (`+Y`, top of Plan View); Stage Right is `-Y` (bottom of Plan View); centerline is `Y = 0 m`.
  - **`+Z` (Elevation):** Floor (`Z = 0 m`) upward toward ceiling.
  - **Euler Aiming Sign Conventions:** Negative `tiltDeg` (`-10°`) tilts a flown enclosure downward toward the floor. On a Stage-Left (`+Y`) cabinet, negative `azimuthDeg` (`-12°`) toes inward toward centerline (`Y = 0 m`). Mirror L/R pairs invert `y` and `azimuthDeg`.
- **Dedicated Simulation Worker (`src/physics/sim.worker.ts`):**
  - Pure TypeScript + `stagebus/dsp` + `stagebus/acoustics` over contiguous `Float32Array` buffers (zero DOM / Lit imports).
  - Analytical DSP frequency-response evaluation defaults to `DSP_REFERENCE_SAMPLE_RATE_HZ = 192000` so high-frequency EQ and crossovers suffer zero bilinear Nyquist cramping near `16–20 kHz`.

## Browser Persistence Invariants (Do Not Rename)

Renaming any of these constants will break saved venue projects, imported `.gll`/`.clf`/`.frd` speaker libraries, or crash recovery:

- **`localStorage` Workspace Key:** `'wss.workspace.v1'` (`src/model/workspace-session.ts`)
- **`IndexedDB` Database:** `IDB_DATABASE_NAME = 'web-speaker-sim-db'`, `IDB_DATABASE_VERSION = 2` (`src/model/session-storage.ts`, `fallbackMode: 'memory'`)
  - `'projects'` — Named saved venue scenes & colormap configs (`SavedProjectRecord`)
  - `'speakers'` — Custom spec-built & imported `.gll` / `.clf` / `.frd` loudspeaker definitions (`SpeakerDefinition`)
  - `'file-handles'` — Active `FileSystemFileHandle` for direct `Cmd/Ctrl + S` `.wss-project.json` save-in-place
- **`IndexedDB` Database of the layout pictures:** `IDB_PICTURES_DATABASE_NAME = 'web-speaker-sim-pictures'`, `IDB_PICTURES_DATABASE_VERSION = 1` (`src/model/session-storage.ts`, `fallbackMode: 'noop'`, so that `saveLayoutImage` never calls lost bytes safe)
  - `'images'` — Bytes of the layout pictures (`LayoutImage`), which never change under one `id`
- **Portable Project Bundle Format:** `format: 'wss-project-v1'` (`.wss-project.json`, bundling scene + colormap + custom speakers, and the `layoutImages` in use, via `src/model/session-storage.ts` and `src/model/project-io.ts`)
- **Service Worker Cache Prefix:** `'wss-precache-'`, version `'v3'` (`vite.config.ts`)

## Viewport, Chart & UI Guardrails

- **Dual-Canvas Viewports (`src/viewport/`):** `<wss-viewport-panel>` uses `stagebus/canvas`'s `DualCanvasController` (`gl-heatmap-renderer.ts` for WebGL2 SPL LUTs & isoline contours + `canvas-cad-painter.ts` coordinating `cad-grid-ruler.ts`, `cad-zone-painter.ts`, and `cad-entity-painter.ts` with shared `occupiedPills` label collision avoidance and `drawColormapLegendBar`).
- **Layout pictures (`src/model/layout-pictures.ts`, `src/model/layout-images.ts`):** Read `scene.layoutPictures` with `resolveLayoutPicture()` only. The bytes never go into the scene (`localStorage` at every edit) nor to the solver, and get in through `isLayoutImage()` only: a project file may come from a stranger. On screen, an `<img>` under the map (`layout-picture-layer.ts`) that no frame redraws; without a visible picture, call the map renderers without `mapOpacity`, which keeps every pixel as it was. A file gets in through `prepareLayoutImage()` only, which always encodes it again: phones write the GPS position in their photos. `Set scale` lives in the app shell (`src/ui/scale-setting.ts`), and ends by itself in `checkScaleSetting()`.
- **Plane of the section (`src/model/section-plane.ts`):** Read `angleDeg`, `throughXM` and `attachedTo` with `resolveSectionPlane()` only, and take every place in the section from `worldToSection()`, `sectionToWorld()` and `cutZone()`: painters, gestures, solver, graph and MCP server share them. At `0°`, `D` is `X`; at another angle it starts at the point of the section. `SectionGridResult.bounds.xMin/xMax` are then `D`. Fields with their default are not saved.
- **Shape of a zone (`src/model/zone-geometry.ts`):** Read `orientationDeg`, `shape`, `straightSide`, `sweepDeg`, `innerRadiusM` and `breaks` with `resolveZoneShape()` only, and write no angle or arc formula elsewhere: map, section, painters, hit test, group edits, report and MCP server share its functions. A zone without these fields keeps the old formula, to the last bit, and a default is not saved. For many places, call `prepareEarHeight()` or `preparePlanSurfaces()` once, not `evaluateSurfaceListenerZ()` in a loop. The handles of the selected zone (`src/viewport/zone-handles.ts`) are laid out once by `ViewportGestureController.layOutZoneHandles()`, for the painter and for the hit test; saved pictures get none.
- **Virtual Mic Charts & On-Chart EQ (`src/charts/wss-chart-adapter.ts`):** Maps `VirtualMicResponse[]`, `PlanGridResult` audience histograms, and selected `DspGroup` EQ bands into `<wss-chart-panel>` (subclassing `stagebus/charts`'s `SbusChartPanelBase`). When a `DspGroup` is selected on the `Magnitude` tab, `InteractiveEqOverlay` anchors `referenceZeroDbY` to the passband mean SPL so 0 dB filter handles sit directly over the acoustic SPL traces (`txKey` coalesces pointer drags into a single Undo step).
- **Number Fields:** `src/ui/number-fields.ts` (installed once in `main.ts`) keeps the text of a focused `<input type="number">` as typed and writes the stored value on leaving or Enter; views bind `.value` and `@input` as usual and need no code of their own.
- **Predict-to-Measure `.FRD` Export:** `virtual-mic-inspector.ts` exports predicted complex transfer functions (`FreqHz\tMagDb\tPhaseDeg`) via `stagebus/acoustics`'s `serializeFrdCurve`, directly importable into `WebSoundMeter`.
- **Picture export (`src/export/`):** `renderViewPicture()` and `renderChartPicture()` depend on their arguments only and never ask for a WebGL context: after about 20 of them, the browser drops those of the two viewports. Map pixels come from `software-heatmap.ts`. `picture-caption.ts` has no DOM and makes only the canvas calls that `mcp/render/svg-canvas.ts` knows. Call `navigator.clipboard.write` within the click, with the promise of the PNG.
- **Levels against distance (`src/physics/level-profile.ts`, `src/charts/level-distance-chart.ts`):** The worker computes the profile after the maps, with `evaluatePointLevels()`, and never feeds it back: maps and microphones stay the same with or without `profileSteps`. All areas share 240 steps (60 during a drag, with the `maxBandSamples` of the coarse map) and one solver call per line; a call per area would slow every drag. `evaluate_points` of the MCP server takes its `section` from the same `cutAudienceAreas()`.
- **Sets of sources and areas (`src/model/object-sets.ts`):** Read `sourceSets` and `areaSets` with `readObjectSets()` only: a project file may come from a stranger. The chosen set is never stored, it is read from the switches, and `muted` and `enabled` stay the only switches: no calculation may look at a set.
- **Printable report (`src/report/`):** `report-model.ts` (texts) and `report-html.ts` (the document) have no DOM; the document runs and loads nothing (CSP, every text escaped), and its widest table must fit a landscape Letter page.
- **MCP server (`mcp/`):** Draws with the same painters as the viewports, through `mcp/render/svg-canvas.ts`, which only knows the canvas calls that they make today. When a painter needs another one, add it there: `mcp/render/picture.test.ts` fails otherwise. Keep `software-heatmap.ts` in step with the shader of `gl-heatmap-renderer.ts`.
- **Test Layout & Selectors:** Co-locate unit tests alongside source files (`src/**/*.test.ts`). Keep `tests/integration/` and `tests/e2e/speaker-sim.spec.ts` intact, and preserve all `data-testid` attributes.
- **SPDX Header:** Start every `.ts` / `.js` file with:
  ```ts
  // Copyright (C) 2026 WebSpeakerSim Contributors
  // SPDX-License-Identifier: MIT
  ```
  _(Files in `src/library/importers/gll/` also carry `// Ported from gll-tools (https://github.com/cwBudde/gll-tools), Copyright (c) Christian-W. Budde (MIT)` and `LICENSE.gll-tools.md`.)_

## Acoustic Solver, Subwoofer Array & Alignment Invariants

- **3D Orientation, L/R Mirroring & Householder Image-Source Reflection (`src/physics/`):**
  - `buildOrientationMatrix()` computes $R = R_z(\text{azimuth}) \cdot R_y(-\text{tilt}) \cdot R_x(\text{roll})$ where negative `tiltDeg` aims downward (`-Z`) and spherical balloon lookup angles (`polarDeg` $\in [0^\circ, 180^\circ]$, `meridianDeg` $\in [0^\circ, 360^\circ)$: `0° = +y_L` left, `90° = +z_L` top, `180° = -y_L` right, `270° = -z_L` bottom) are projected via $R^T(\mathbf{r} - \mathbf{s})$ with `MIN_PROPAGATION_DISTANCE_M = 0.25 m`.
  - When `ps.mirrorLeftRight === true` and `|ps.position.y| > 1e-3`, `expandSceneRadiators()` mirrors the twin (`${ps.id}:mirror`) across `Y = 0` by negating **`y`**, **`azimuthDeg`**, and **`rollDeg`** while keeping **`x`**, **`z`**, and **`tiltDeg`** unchanged (suppressing the twin when `|y| <= 1e-3` to prevent `+6 dB` self-stacking; only the primary cabinet draws a draggable CAD aim handle).
  - `reflectPoseAcrossPlane()` must apply the Householder reflection $M = I - 2\mathbf{n}\mathbf{n}^T$ to **both** the source position $\mathbf{s}'$ and every column of the basis matrix $R' = M R$ so floor reflections sample the cabinet's bottom lobe rather than its top lobe.
- **Precomputed Radiator Tables & Zero-Backlog Progressive Worker Coalescing (`src/physics/summation-solver.ts`, `src/physics/sim-controller.ts`):**
  - `precomputeRadiatorTables()` pre-evaluates complex on-axis drive and linear off-axis directivity gain once per radiator per band outside the `(row, col)` receptor loop (`Float64Array` complex accumulators prevent precision loss across multi-band sums).
  - `SimulationController` allows at most one `EVALUATE_SCENE` request in flight (`inFlight`), coalescing intermediate edits into `pendingQuality`. Interactive drags evaluate a `'coarse'` grid (`~46 × 46`) immediately and schedule a `95 ms` trailing `'fine'` grid (`~96 × 96`).
  - Send custom/imported speaker 3D balloons to `sim.worker.ts` only via `UPSERT_SPEAKERS` when `changeKind === 'speakers'`—never embed `SpeakerDefinition` balloon arrays inside `EVALUATE_SCENE`.
- **Audience Surface Mask (`CELL_MASK_AUDIENCE`) & `-120 dB` Sentinel (`src/physics/coverage-stats.ts`):**
  - When multiple enabled audience zones overlap at `(x, y)` (e.g. balcony overhanging orchestra), `resolvePlanPointSurface()` picks the highest-elevation (`z >= highestAudienceZ`) audience surface and prioritizes `'audience'` (`CELL_MASK_AUDIENCE = 1`) over `'stage'` (`CELL_MASK_STAGE = 2`) over background (`0`).
  - Any coverage statistic, SPL histogram (`computeAudienceDistribution`), or auto-scale range resolver (`resolveEffectiveSplRange`) must filter strictly by `surfaceMask[i] === CELL_MASK_AUDIENCE && splDb[i] > SILENCE_SPL_DB` (`-110 dB`, ignoring background cells and the `-120 dB` silence sentinel).
- **Virtual Mic Earliest-Arrival Phase Sync & Conjugate-Phasor Group Delay (`src/physics/virtual-mic-solver.ts`):**
  - `evaluateCompiledDspAtFrequency()` already includes electronic delay phase $e^{-j 2\pi f \cdot \text{delaySeconds}}$. When phase-syncing Virtual Mic responses to earliest arrival `refSec`, apply `relFlightPhase = -2 * Math.PI * freq * (path.flightSec - refSec)`—never subtract `refSec` from `totalArrivalSec`, which double-counts electronic delay phase! Compute group delay via unit-phasor conjugate product $\operatorname{atan2}(\operatorname{Im}(H_k H_{k-1}^_), \operatorname{Re}(H_k H\_{k-1}^_))$ to avoid $\pm 180^\circ$ branch-cut spikes.
- **Line arrays (`src/model/line-arrays.ts`, `src/physics/line-array.ts`, `src/physics/waveguide.ts`):** Read `scene.lineArrays` with `readLineArrays()` only, write it with `withLineArrays()`: without any, the scene has no such field. `listSources()` (`src/model/object-sets.ts`) lists everything that makes sound; do not write `[...pointSources, ...subArrays]`. Places of the boxes come from `placeLineArrayBoxes()`, aims from `prepareAimEnd()`, warnings from `computeLineArrayFigures()`: inspector, painters, report and MCP server share them. Painter and pointer take the outlines and the handle from `layOutLineArray()` (`src/viewport/line-array-layout.ts`). The waveguide factor belongs in the solvers, per frequency, and never in the balloon, whose vertical pattern stays flat for such a box. A loudspeaker without `waveguideHeightM` must skip it, to the last bit. Between the nodes of a band it is no exponential: a scene with one goes through `line-band-integral.ts`, every other scene through `band-integral.ts`, whose figures a fixture of F30 holds to the last bit.
- **Auto splay (`src/physics/auto-splay.ts`, `splay-level.ts`):** `proposeSplay()` serves inspector and MCP server, `splay-texts.ts` what is said beside its figures. It runs in a worker of its own (`auto-splay-runner.ts`), never in `sim.worker.ts`, so that the maps go on. With `free`, no angle is smaller than the one above it, in the search itself. `AutoSplaySession` (`src/ui/`) keeps panel, run and result, and drops a result once anything that its figures depend on has changed: a new input of `SplaySolver` belongs in its `readBasis()`. The space between two aims (`src/viewport/splay-region-overlay.ts`) is laid out once per change of the store and shared by section, graph and inspector; pointing at it never asks for a map, and saved pictures do without.
- **Subwoofer Array Synthesis & Inter-Group Alignment (`src/physics/sub-array-designer.ts`, `src/physics/group-sound.ts`, `src/physics/group-alignment.ts`):**
  - In `'cardioid-csa'` mode, rear cabinets at $-d/2$ are physically rotated $180^\circ$ (`azimuthDeg + 180`), polarity-inverted, and delayed by $d / c$ (`Set λ/4` updates both `spacingM` and `cardioidDepthOffsetM`, and clears `arrayWidthM`). With one layer and `boxCount % 3 === 0`, synthesize 3-box CSA triplets (1 rear inverted box at `0 dB` + 2 front boxes at `-4.5 dB` trim each); otherwise, and always with several layers (`boxesPerColumn > 1`), synthesize 2-box front/rear pairs (`-1.0 dB` rear trim).
  - Read layers, row and distances of an array through `resolveSubArrayLayout()`, the only function that knows their defaults. Always pass the `dimensionsMeters` of the chosen loudspeaker: they set the height step between layers. An absent `boxesPerColumn` is one layer that keeps the old `0.60 m` step in stacks of three, unlike `1`.
  - `computeGroupAlignmentPreview()` serves the button of the app, and its parts serve `align_groups` of the MCP server: a change of `matchPhase()`, `matchArrival()` or `observeGroup()` changes both. `observeGroup()` leaves out the own delay and polarity of a group, so that running **Apply Delay & Polarity** again changes nothing. When the target would need a negative delay, the reference waits instead. `formsCardioid()` groups always move together, muted ones too (`observeEvenMuted()`), but only heard ones count in the sound that is aligned.

## Importer, Viewport & URL State Guardrails

- **Loudspeaker Importers, GLL Meridian Mapping & `Float32Array` Serialization (`src/library/importers/`):**
  - `gll/` (`gll-binary-reader.ts`, `gll-spectrum-parser.ts`, `gll-container-parser.ts`, `gll-speaker-builder.ts`) decodes structured `EASE_GLL` v3–v6 containers (`BoxTypes`, `CaseGeometry`, `BoxInputConfig`, `SourceDefinitions`, 8-sample `BitCompression` delta spectra, `FilterGroups`) with a `32 MB` `DecompressionStream('deflate')` cap and metadata-based parametric fallback. Preserve the GLL-to-WSS meridian mapping `gllMer = (wssMer + 270) % 360` and North/South pole-deduplicated `gllResponseIndex()` so horizontal and vertical horn planes never swap.
  - `parseClfText()` reconstructs quadrant-symmetric 3D balloons from 2D H/V tables, `buildSpeakerFromFrdText()` normalizes on-axis passband peaks to `0 dB`, and `DatasheetSpecInput` uses `low3dBHz` / `high3dBHz` mapped to `lowCutHz` / `highCutHz`.
  - `serializeSpeakerToJson()` / `deserializeSpeakerFromJson()` (`format: 'wss-speaker-v1'`) must explicitly convert all `DirectivityBalloon` `Float32Array` fields to/from plain JS `number[]` arrays (`JSON.stringify` on raw `Float32Array` produces `{ "0": ... }` objects and breaks IndexedDB hydration).
- **Viewport Direct Store Subscription, Plan-Anchored Colormap & `occupiedPills` (`src/viewport/`):**
  - `<wss-viewport-panel>` and `<wss-chart-panel>` must maintain a direct `this.store.subscribe(...)` listener (in addition to `.revision`) so colormap, contour, and selection mutations trigger `requestRepaint()` immediately even when `.store` and `.snapshot` object references do not change.
  - Both Plan and Section viewports resolve `effectiveRange = resolveEffectiveSplRange(store.colormap, snapshot?.planGrid?.stats)` against **`planGrid.stats`** (rounded to `0.5 dB` anchors to prevent coarse-to-fine color flicker) so colors match across views. Direct edits to `minSplDb`/`maxSplDb` without an explicit `rangeMode` automatically switch `rangeMode` to `'manual'`.
  - In `gl-heatmap-renderer.ts`, keep `gl.NEAREST` (`UNPACK_ALIGNMENT = 1`) + manual 4-texel `sampleSplBilinear()` in GLSL for `R32F` textures (`OES_texture_float_linear` is optional), `u_stepped` quantization, and luminance-adaptive `fwidth` contour ink.
  - In `canvas-cad-painter.ts`, pass the shared `occupiedPills` array through `drawSectionLine()` (`section-line.ts`) and `drawVirtualMics()` so Virtual Mic badges and the `Section ...` pill never overlap or clip off viewport borders.
- **URL `?preset=` vs. `localStorage` Reload Precedence (`src/ui/app-shell.ts`):**
  - Track `isSceneModified = true` whenever the user mutates the scene (or when hydrating from `localStorage`), and omit `presetId` in `syncUrlBar()` (`presetId: this.isSceneModified ? undefined : this.activePresetId`). Keeping `?preset=` in the URL after scene edits causes browser reloads to re-initialize a fresh preset and overwrite the user's `localStorage` autosave.
