# 04. Loudspeaker Models, Spec Builder & File Importers

## 1. Unified `SpeakerDefinition` Data Model (`src/library/speaker-schema.ts`)

Regardless of whether a loudspeaker comes from the built-in library, the interactive **Datasheet Spec Builder**, or an imported `.gll`, `.clf`, or `.frd` file, the physics engine consumes a uniform `SpeakerDefinition` representation:

```text
SpeakerDefinition
 ├── id, name, manufacturer, category ('point-source' | 'subwoofer')
 ├── dimensionsMeters: { width, height, depth } & acousticCenterOffset: { x, y, z }
 ├── nominalDispersionDeg: { horizontal, vertical }
 ├── passbandHz: { low3dB, high3dB }
 ├── sensitivity1W1mDbSpl: number
 ├── maxContinuousSpl1mDb: number      # Broadband continuous thermal/excursion limit @ 1 m
 ├── defaultDspPreset?: SourceDspConfig
 └── balloon: DirectivityBalloon
      ├── frequenciesHz: Float32Array  # [F] nominal 1/3-oct or 1/12-oct centers (e.g. 20 Hz .. 20 kHz)
      ├── symmetry: 'axial' | 'quadrant' | 'mirror-horizontal' | 'none'
      ├── polarAnglesDeg: Float32Array     # [P] off-axis angles β ∈ [0°, 180°] (e.g. 5° step → 37 points)
      ├── meridianAnglesDeg: Float32Array  # [M] roll angles γ ∈ [0°, 360°) (e.g. 10° step → 36 planes)
      ├── onAxisMagDb: Float32Array        # [F] relative on-axis frequency response (dB)
      ├── onAxisPhaseRad: Float32Array     # [F] on-axis phase response (radians)
      ├── attenuationDb: Float32Array      # [F * M * P] off-axis directional attenuation ≤ 0 dB (or ±dB)
      └── offAxisPhaseRad?: Float32Array   # Optional [F * M * P] off-axis excess phase
```

### 1.1 Memory Footprint & Fast Spherical Interpolation

For a standard 24-band (`1/3`-octave `25 Hz – 20 kHz`), `10°` meridian $\times$ `5°` polar full-sphere grid (`24 × 36 × 37 = 31,968` floats), `attenuationDb` occupies just **125 KB** per speaker model (`~34 KB` with quadrant symmetry), fitting comfortably in CPU L2 cache during worker grid evaluation!

At any query direction $(\beta, \gamma)$ and frequency $f$:

1. Symmetrize $(\beta, \gamma)$ according to `balloon.symmetry`.
2. Bilinearly interpolate `attenuationDb` across the bounding $(\gamma_0, \gamma_1) \times (\beta_0, \beta_1)$ cell (and log-linearly across frequency bins when evaluating arbitrary virtual-mic frequencies).
3. Combine with `onAxisMagDb` and `onAxisPhaseRad` to return complex directional factor $D(\beta, \gamma, f) = 10^{(L_{\text{on}}(f) + \Delta L(\beta,\gamma,f))/20} \, e^{j \phi(\beta,\gamma,f)}$.

---

## 2. Analytical Parametric Models & Datasheet Spec Builder (`spec-builder.ts`)

To make the application immediately productive out of the box—and allow modeling any enclosure from its published spec sheet—`spec-builder.ts` synthesizes physically grounded 3D balloons from cabinet parameters:

1. **Low-Frequency Baffle / Piston Transition:**
   - Below cabinet baffle diffraction frequency $f_{\text{baffle}} = c / (\pi W_{\text{eff}})$, radiation transitions smoothly toward omnidirectional ($0\text{ dB}$ rear loss for sealed/reflex boxes, or intrinsic cardioid dipole/gradient pattern if specified).
   - Above $f_{\text{baffle}}$, circular/elliptical piston directivity $2 J_1(k a \sin\beta) / (k a \sin\beta)$ governs mid-bass narrowing.
2. **High-Frequency Constant-Directivity Horn Ellipsoid:**
   - Above horn control frequency $f_{\text{horn}}$, off-axis attenuation follows a smooth super-elliptical Gaussian horn law calibrated so the **exact $-6\text{ dB}$ beamwidth** equals `nominalDispersionDeg.horizontal` in the $\gamma = 0^\circ / 180^\circ$ plane and `nominalDispersionDeg.vertical` in the $\gamma = \pm 90^\circ$ plane:
     $$\Delta L_{\text{horn}}(\alpha_H, \alpha_V) = -6.0 \left[ \left(\frac{\alpha_H}{\Theta_H / 2}\right)^2 + \left(\frac{\alpha_V}{\Theta_V / 2}\right)^2 \right]^p$$
   - Supports asymmetric vertical horns (e.g., $+20^\circ$ up / $-40^\circ$ down) as well as symmetric horns (e.g., $90^\circ \times 60^\circ$, $90^\circ \times 40^\circ$, $60^\circ \times 40^\circ$).
3. **Passband Minimum-Phase Response:**
   - Synthesizes realistic high-pass (e.g., 4th-order reflex roll-off at `low3dB`) and high-frequency roll-off (`high3dB`) magnitude **and phase** so subwoofer-to-top crossover summation reflects real acoustic phase rotation!

---

## 3. Built-in Loudspeaker Library (`builtin-speakers.ts`)

Ships with calibrated generic active PA enclosures ready for simulation:

- **Point-Source Tops:**
  - `Compact 8" 2-Way Active Top` (`90° × 70°`, `65 Hz – 20 kHz`, `125 dB Max SPL`)
  - `Standard 10" 2-Way Active Top` (`90° × 60°`, `58 Hz – 20 kHz`, `128 dB Max SPL`)
  - `High-Output 12" 2-Way Active Top` (`90° × 45°`, `50 Hz – 20 kHz`, `132 dB Max SPL`)
  - `Long-Throw 15" 2-Way Active Top` (`60° × 40°`, `45 Hz – 20 kHz`, `135 dB Max SPL`)
- **Subwoofers:**
  - `Compact 15" Bass-Reflex Sub` (`40 Hz – 120 Hz`, `131 dB Max SPL`)
  - `Touring 18" Bass-Reflex Sub` (`35 Hz – 120 Hz`, `135 dB Max SPL`)
  - `High-SPL Dual-18" Bass-Reflex Sub` (`30 Hz – 110 Hz`, `140 dB Max SPL`)

---

## 4. Client-Side File Importers (`src/library/importers/`)

All file imports run 100% locally in the browser and persist imported `SpeakerDefinition` entries into `IndexedDB`—noproprietary manufacturer files are bundled in the repository.

### 4.1 Binary `.gll` Importer (`gll-importer.ts` & `gll/*`)

- Ported from the clean-room `EASE_GLL` parser in [`cwBudde/gll-tools`](https://github.com/cwBudde/gll-tools) (Copyright (c) Christian-W. Budde, MIT License — see [`src/library/importers/gll/LICENSE.gll-tools.md`](../../src/library/importers/gll/LICENSE.gll-tools.md)).
- **`gll-binary-reader.ts`:** Little-endian `GllByteReader`, block-bounded `ObjectLSCBuffer` iterator, GLL 8-sample group `BitCompression` delta decompressor (`decompressBitArray`), and Web Streams `DecompressionStream('deflate')` zlib inflator.
- **`gll-spectrum-parser.ts`:** Decodes both `CLogSpectrumLP` (`v0`) and `TransferFunctionLsPs` (`v1`) `ComplexSequence` records, maps GLL balloon symmetry codes (`Axial`, `Quarter`, `Vertical`, `Horizontal`, `None`) and North/South pole-deduplicated meridian indices, and performs complex-pressure bilinear interpolation mapped from GLL's meridian frame (`0° = +Z` top, `90° = +Y` right) into `WebSpeakerSim`'s local cabinet frame (`0° = +y_L` left, `90° = +z_L` top).
- **`gll-container-parser.ts` & `gll-speaker-builder.ts`:** Parses `EASE_GLL` v3–v6 `Header` → `GenSystem` → `Database` (`BoxTypes`, `CaseGeometry` bounding-box dimensions, `BoxInputConfig` source-to-filter links, `SourceDefinitions` with `BalloonData` + `OnAxisSpectrum`, and `FilterGroups` with `LogSpectrum` & `IIR` crossovers evaluated via `stagebus/dsp`), coherently summing multi-way driver placements (`LF` + `HF` with geometric offset phase) into ready-to-simulate `SpeakerDefinition` models.

### 4.2 Polar Text `.clf` & `.frd` / CSV Importers (`clf-importer.ts`, `curve-text.ts`, `curve-speaker.ts`)

- **`.clf` Tab-Delimited Text:** Parses metadata headers (`<CABINET>`, `<SENSITIVITY>`, `<MAXSPL>`, `<SYMMETRY>`) and horizontal/vertical/spherical band attenuation tables.
- **Curves (`.frd`, `.txt`, `.csv`):** `readCurveText()` finds the columns by their names (Hornresp, REW) or takes the first three, reads decimal commas, and throws a `CurveFileError` whose text is written for the user. `inspectCurve()` guesses kind and range for the form (`src/ui/inspectors/curve-form.ts`). `buildSpeakerFromCurve()` takes the floor out, once, and makes the energy mean in the used range `0 dB`, so that `maxContinuousSpl1mDb` is the level of pink noise. The pattern is parametric.
- **Loudest level (`src/library/max-level.ts`):** `settleMaxLevel()` is the only place that turns a data sheet figure or the power of the drivers into a level in free air.

### 4.3 Boxes Calculated From a Plan (`src/library/recipe/`)

A **recipe** (`wss-recipe-v1`, JSON) holds what the plan of a box and the data sheets of its drivers say. `readRecipe()` is strict: an unknown field, a missing one or a value out of `RECIPE_LIMITS` throws a `RecipeError` that names the field. `SpeakerDefinition.recipe` keeps the recipe with the loudspeaker, so that it can be changed later.

- **`solveBox()`** solves a small network in the frequency domain: motor and suspension of the driver, chambers as compliances, horns and ports as transmission lines, mouths as pistons that radiate into half space and into each other. Pieces of a horn are cut into short sections with exact matrices for straight tubes. Losses in air and walls are left out, as in Hornresp.
- **Conventions:** `c = 344 m/s`, `ρ = 1.205 kg/m³` (those of Hornresp), `2.83 V`, `1 m`. `powerDb` is the level from the acoustic power, which Hornresp plots. The app uses `pressureDb`, that on the axis: up to `0.7 dB` more for big mouths.
- **Loudest level:** the lower of two voltages. One gives the driver its power. At the other, continuous noise in the used range moves the cone to its `Xmax`, with the peak of the noise at twice its effective value.
- **`calculateRecipe()`** hands the curve to `buildSpeakerFromCurve()`, which takes out the floor. The sound starts at the front of the box.
- **Tests:** textbook formulas for closed and vented boxes, and results that Hornresp exported (`tests/fixtures/hornresp/box-results.json`). Change nothing in `box-model.ts` without them.

**Tops with several ways** (`ways` in place of `driver` and `box`):

- **Sound of a way:** a level with its range, a curve, or a driver with its box, which goes through the same `solveBox()`. A curve has no phase, so `minimumPhaseRad()` works it out. A curve measured in a large wall loses `6 dB` where the box is small against the wave.
- **What is missing between the ways** is set way by way. `settleDelays()` lines a way without `delayMs` up with its neighbour, over half an octave to each side of their crossover, and keeps a polarity that is given. A way without `gainDb` comes to the mean level of those that have one, or else of the quietest. `linedUp` and `levelled` of the result name these ways, and its notes tell the reader.
- **Angles:** `anglesDeg` of a way are those of its horn. `anglesDeg` of the recipe are those of the whole box, which contain its crossovers already: all ways then play from one point, and their places only delay them.
- **Loudest level:** pink noise through the filters of each way, against its power and, with a driver, its travel. The first way to give up sets the level. Only ISO third octaves are averaged.
- **How good it is:** `docs/parity/poc-recipes.md`, against 12 makers' files.

**Recipes written by an AI.** `skills/speaker-recipe/` holds the instructions, the format with all limits, and examples. `ai-instructions.ts` joins these files into one text, which the button `Copy instructions for an AI` and the MCP tool `build_speaker` hand out. `findRecipes()` in `recipe-text.ts` takes the recipes out of an answer, whatever stands around them: code blocks, sentences, typographic quotes, inch signs inside a text, remarks, a comma too many. Everything else has to be right: `readRecipe()` names the field, and the user can copy that message back to the AI.

The form is `src/ui/inspectors/plan-form.ts`, with `plan-fields.ts` (driver and box) and `top-form.ts` (ways). What is typed, and the way to a recipe and back, are in `plan-draft.ts` and `top-draft.ts`; `any-draft.ts` holds either kind.

### 4.4 Where the Figures Come From (`src/library/data-sources.ts`)

`SpeakerDefinition.dataSources` labels response, coverage and loudest level. Read it with `resolveDataSources()` only, which works the labels out for loudspeakers stored without them; `readDataSources()` checks those of a file. Catalog, inspectors, report and MCP server take their words from `listDataSources()` and `describeEstimates()`. An import that fills a gap must label it `estimated` or say it in `importNotes`.
