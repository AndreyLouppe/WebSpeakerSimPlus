---
id: F26
title: MCP server
status: done
guide: 'none: asked by the user, beyond EASE Focus 3'
---

# F26 · MCP server

## Goal

An AI assistant (Claude Code, Claude Desktop, or a script) can build a system, change it, compute it,
compare variants and look at the maps, without a browser and without guessing: it uses the engine and
the painters of the app, on the project files the user opens in the app.

## EASE Focus 3 reference

None. EASE Focus 3 has no automation interface.

## Behaviour

A local server over standard input and output (Model Context Protocol). It keeps no state: every tool
takes the path of a `.wss-project.json` file. The same file also works as a command line tool.

| Tool                | What it does                                                                                  |
| ------------------- | --------------------------------------------------------------------------------------------- |
| `list_speakers`     | Built-in loudspeakers and those of a project; details and beam widths of one of them          |
| `create_project`    | New file, empty, from a demo venue, or from another project                                   |
| `describe_project`  | Everything in the project with the IDs, plus a list of likely mistakes                        |
| `edit_project`      | Adds, changes, removes; all or nothing; can write to another file                             |
| `align_groups`      | Delays and polarities that bring groups in phase at a point                                   |
| `evaluate_coverage` | Level statistics on the audience zones, for several bands and several files                   |
| `evaluate_points`   | Levels at the microphones, at any point, along a line; per group; arrival times               |
| `sweep`             | Tries combinations of values, ranks them, optionally realigns the groups for each combination |
| `render_view`       | Plan or section picture, as in the app                                                        |

### One way to name a value

`<id>.<field>`, with the field names of the project file: `tops.position.z`, `subs.dsp.delayMs`,
`floor.xEnd`. Also `scene.<field>`, `colormap.<field>`, and `venue.xMin|xMax|yMin|yMax|zMax`, which
changes the plan and the section together as the app does. Intermediate names may be left out when
the end is unique: `tops.z`, `subs.lowPass.frequencyHz`. When it is not, the error lists the possible
names. `edit_project` takes `set: { "<name>": value }`; `evaluate_*`, `align_groups`, `sweep` and
`render_view` take the same `set` as a trial that is not written; `sweep` takes the same names with a
list or a range of values.

### Bands

`63`, `"1k"`, `"1.25 kHz"`; `"A"`, `"C"`, `"Z"` (pink noise 31.5 Hz to 16 kHz); `"music-A"`,
`"music-C"`; `"sub"` (31.5 to 100 Hz, C). Single frequencies are read as 1/3-octave bands (F01) unless
`bandwidth` says otherwise.

A range such as `"40-100"` or `"2000-8000"` is one band. Up to three octaves, it is the band of F01 with
these edges: centre at the geometric mean, width `log2(high / low)` octaves. A wider one is the unweighted
average of the 1/3-octave centres it contains.

### Alignment

For the groups listed, or for all groups that have a source, ordered from low to high frequency by
their filters. The group whose sound arrives last keeps its delay. From that one outwards, each group
is set against its neighbour at their common crossover frequency:

- `arrival`: same first arrival, polarity from the phase of the filters. Two neighbours without a crossover, such as the mains
  and a front fill, keep their polarity against each other.
- `phase` (default): starting from `arrival`, the delay within half a period and the polarity that
  give the highest level of the sum, over one octave around the crossover. It needs a crossover between
  neighbours. The "Auto Time-Alignment" button of the app gives the same for two groups (F28).

Two neighbours can play the same band: mains and front fill, or subwoofers of which some are turned
backwards. When the call names no group, the quieter of the two is not aligned, as long as two groups
remain. It moves with the louder one instead (same change of delay and polarity), so that what they do
together stays the same. When the call names the groups, nobody is left out. The answer says which
groups moved this way, and warns about two groups of the same band turned away from each other: a
cardioid pair needs another delay than the one that brings both sounds together.

Delays are never negative: when one would be, all the groups wait by the same amount. The answer gives,
for each pair, how far the sum is below a perfect in-phase sum, before and after, and the level of one
group minus the other around the crossover.

### Answers that cannot be misread

A wrong answer that looks right costs more than an error. So:

- With `set`, the calculations also show the file as it is, and the change.
- `sweep` says when a varied field changes nothing, when the best value is the last one tried, when the
  best setting is quieter than the project, and when it brings a new mistake, such as a box among the
  listeners. `maxDropDb` leaves out the settings that lose level.
- The list of likely mistakes always appears after an edit, also when it is empty.
- What the call did not ask for in so many words is said: a venue made larger, a loudspeaker replaced,
  a colour scale switched to manual.
- An answer of more than 40,000 characters is cut at the end of a line, and says what to ask instead.

### Safety of files

- Only `.wss-project.json` files are written, plus `.png` or `.svg` for pictures. An existing file is
  replaced only by the tool that edits it, or with `overwrite: true`.
- A write goes to a temporary file, then replaces the old one. If anything in a call is wrong,
  nothing is written. Edits of the same file sent together are all kept.
- A file that its owner made read-only is not replaced; the others keep their permissions.
- Files of more than 64 MB are neither read nor written. A byte order mark is accepted.
- Fields unknown to this version, and loudspeakers stored in the file, are kept. A project with a type
  of filter or equaliser that the engine does not know, or with a line break or an invisible character
  in an ID, is refused with the reason: its figures or its tables would be wrong.
- Error messages say what is wrong and what is possible; they never quote the content of a file that
  is not a project.
- Relative paths start from `WSS_MCP_ROOT`, otherwise from the project folder given by the client
  (`CLAUDE_PROJECT_DIR`), otherwise from the current folder.

## Data model

No change to the project format.

## Contract

### Code

- `mcp/tools.ts` exports `createTools(options: { readonly root: string }): readonly ToolDefinition[]`;
  relative paths start from `root`. A tool has `name`, `title`, `description`, `inputSchema` (zod
  object), `annotations` and `run(args, context?): Promise<ToolResult>`, where `args` is checked by
  `run` itself, `ToolResult = { text: string; data: unknown; image?: { mimeType: string; bytes:
Uint8Array } }` and `context = { signal?: AbortSignal; onProgress?(done: number, total: number,
message: string): void }`. A failure is a thrown `ToolError` (`mcp/lib/errors.ts`).
- `mcp/main.ts`: without argument, the server on standard input and output; `tools [name]` prints the
  documentation; `call <tool> <json | @file | -> [--json]` runs one tool and prints its text, or its
  `data` as JSON. Exit code 1 and the message on standard error when a tool fails.
- `mcp/start.mjs` starts it from the repository; `npm run build:mcp` writes `dist-mcp/wss-mcp.mjs`, a
  single file that needs only Node.js 20 or later. `.mcp.json` declares the server for Claude Code.
- `src/physics/grid-steps.ts`: `resolveGridSteps(scene, quality)`, used by the app and the server.
- `src/viewport/software-heatmap.ts`: `renderHeatmapPixels(...)`, the map without a GPU, used by the
  server and by the app when WebGL2 is missing.

### Arguments and `data` of the tools

Only `create_project`, `edit_project` and `render_view` (with `saveAs`) write files. Unknown arguments
are refused.

```ts
/** Meters. Without z: ear height of the zone at that place, otherwise of the project. */
type Point = { x: number; y: number; z?: number; name?: string };
/** A point, or the ID of a microphone. */
type Place = string | Point;
type Band = string | number;
type Bandwidth = 'tone' | 'third' | 'octave' | 'three'; // 'third' when absent
type Changes = Record<string, unknown>; // name -> value

// list_speakers: with `id`, one entry with its details
type A1 = { project?: string; search?: string; id?: string };
type D1 = { speakers: SpeakerInfo[] };
type SpeakerInfo = {
  id: string; name: string; manufacturer: string; category: 'point-source' | 'subwoofer';
  stored: boolean; // in the project file, not built in
  horizontalDeg: number; verticalDeg: number; low3dBHz: number; high3dBHz: number;
  maxContinuousSpl1mDb: number; sensitivity1W1mDbSpl: number;
  dimensionsMeters: { width: number; height: number; depth: number };
  beamwidth?: { frequencyHz: number; horizontalDeg: number; verticalDeg: number }[]; // -6 dB
  response?: { frequencyHz: number; levelDb: number }[]; // on axis, relative
};

// create_project: `from` is "empty" (when absent), a demo venue ID, or a project
type A2 = { project: string; name?: string; from?: string; overwrite?: boolean };
type ProjectInfo = {
  project: string; // absolute path
  scene: ProjectScene; colormap: ColormapConfig; storedSpeakers: string[]; warnings: string[];
  boxes: GeneratedSubCabinet[]; // every box of the sub arrays, as the app places and drives it
};

// describe_project: data is a ProjectInfo
type A3 = { project: string; set?: Changes };

// edit_project: removes, then adds, then sets. Objects use the field names of the project file.
type A4 = {
  project: string; set?: Changes; remove?: string[]; saveAs?: string; overwrite?: boolean;
  name?: string; // new `scene.name`
  add?: {
    // `spec` needs its `id` too; an ID already stored in the file is replaced
    speakers?: ({ file: string; id?: string; name?: string } | { spec: DatasheetSpecInput })[];
    groups?: { id: string; name?; color?; dsp?: /* any part of SourceDspConfig */ }[];
    sources?: { id: string; speakerId: string; position: Point; dspGroupId?; name?; orientation?;
      mirrorLeftRight?; trimGainDb?; trimDelayMs?; invertPolarity?; muted? }[];
    subArrays?: { id: string; speakerId: string; mode; boxCount: number; origin: Point; dspGroupId?;
      name?; azimuthDeg?; spacingM?; cardioidDepthOffsetM?; tuningFrequencyHz?; arcAngleDeg?; muted? }[];
    zones?: { id: string; xStart: number; xEnd: number; widthStart: number; widthEnd?; yCenter?;
      zStart?; zEnd?; earHeightM?; role?; name?; enabled? }[];
    mics?: { id: string; position: Point; name?; color?; enabled? }[];
  };
};
type D4 = ProjectInfo & {
  changes: { name: string; before: unknown; after: unknown }[]; // full names
  added: string[]; removed: string[];
};

// align_groups: `set` holds the full names `<group>.dsp.delayMs` and `<group>.dsp.invertPolarity` of
// the groups aligned and of those left out
type A5 = {
  project: string; at: Place; groups?: string[]; method?: 'phase' | 'arrival';
  crossoverHz?: number; // two groups only, when their filters do not tell
  set?: Changes;
};
type D5 = {
  set: Changes;
  pairs: { // neighbours that share a crossover
    low: string; high: string; crossoverHz: number; levelGapDb: number; // low minus high
    lossBeforeDb: number; lossAfterDb: number;
  }[];
  leftOut: { id: string; sameBandAs: string }[]; // not aligned, moved with the other one
  facingAway: { id: string; from: string }[]; // same band, turned away from each other
};

// evaluate_coverage
type A6 = {
  project: string | string[]; bands?: Band[]; bandwidth?: Bandwidth; zones?: string[]; set?: Changes;
};
type D6 = {
  results: {
    project: string; name: string; rows: CoverageRow[];
    savedRows?: CoverageRow[]; // the file as it is: one project, with a `set` that changes something
  }[];
};
type CoverageRow = {
  band: string;
  zone: string | null; // null: all audience zones together, the figures of the app
  points: number;
  meanDb: number | null; minDb: number | null; maxDb: number | null; stdDevDb: number | null;
  within3DbPercent: number | null; within6DbPercent: number | null;
  stageMeanDb: number | null; audienceMinusStageDb: number | null; // on the row with zone null
};

// evaluate_points: every enabled microphone when no point, line or microphone is given
type A7 = {
  project: string; mics?: string[]; points?: Point[]; line?: { from: Point; to: Point; count?: number };
  bands?: Band[]; bandwidth?: Bandwidth; perGroup?: boolean; arrivals?: boolean; set?: Changes;
};
type D7 = {
  points: {
    name: string; x: number; y: number; z: number;
    levels: Record<string /* band */, number | null>;
    savedLevels?: Record<string, number | null>; // the file as it is, with a `set` that changes something
    groups?: Record<string /* group ID */, Record<string, number | null>>; // each group alone
    inPhase?: Record<string, number | null>; // with `groups`: their sum if all arrived in phase
    arrivals?: { source: string; group: string; reflected: boolean; timeMs: number; levelDb: number;
      distanceM: number }[];
  }[];
};

// sweep
type A8 = {
  project: string;
  vary: Record<string, (number | string | boolean)[] | { from: number; to: number; step: number }>;
  follow?: Record<string, { of: string; times?: number; plus?: number }>; // value = times * of + plus
  align?: { at: Place; groups?: string[]; method?: 'phase' | 'arrival'; crossoverHz?: number };
  bands?: Band[]; bandwidth?: Bandwidth; zones?: string[]; quietAt?: Place[]; set?: Changes;
  rankBy?: 'within3' | 'within6' | 'evenness' | 'level' | 'stage' | 'quiet'; // 'within3' when absent
  maxDropDb?: number; top?: number; timeLimitS?: number;
};
type D8 = {
  combinations: number; evaluated: number;
  complete: boolean; // false: the time limit stopped the search, or the exact figures of the best ones
  current: SweepEntry; // the project with `set` alone
  saved?: SweepEntry; // the file as it is, with a `set` that changes something
  best: SweepEntry[]; // best first
  withoutEffect: string[]; atEnd: string[]; // full names of fields
};
type SweepEntry = {
  set: Changes; // full names of `set`, of the values tried and of the alignment, for `edit_project`
  score: number | null; // the figure used for the ranking, averaged over the bands; null: no level
  rows: CoverageRow[]; // zone null, or one row per zone and band when `zones` is given
  quietDb?: Record<string /* band */, number | null>; // average level at the quiet points
  warnings: string[]; // those of `describe_project` that the project does not have without this result
};

// render_view: also returns the picture
type A9 = {
  project: string; view?: 'plan' | 'section'; band?: Band; bandwidth?: Bandwidth; sliceY?: number;
  range?: { min: number; max: number }; heatmap?: boolean; width?: number; set?: Changes;
  mics?: boolean; // false: without the microphones and their labels
  saveAs?: string; overwrite?: boolean;
};
type D9 = {
  view: 'plan' | 'section'; band: string; widthPx: number; heightPx: number;
  minDb: number; maxDb: number; file: string | null;
};
```

- Labels of the bands in `data`: `63 Hz`, `1.25 kHz`, `40 Hz-100 Hz`, `dBA`, `dBC`, `dBZ`,
  `music dBA`, `music dBC`, `sub`.
- When absent: `bands` is `A` and the octaves from 63 Hz to 8 kHz, except in `sweep` where it is `A`
  alone; `line.count` is 11; `top` is 5; `timeLimitS` is 30, at most 600; `width` is 1200, from 200
  to 4000. A sweep has at most 100,000 combinations.
- `create_project` and `saveAs` give the new file a `scene.id` of its own, that starts with `proj-`: the
  library of the app keeps one project per ID.
- An "empty" project has one group, `main`, the ground, a venue of 25 by 16 m, and nothing else.
- Coordinates and sizes in the venue stay within 2,000 m: a value given in millimetres is refused.
- `evaluate_coverage` uses the fine grid of the app, so its rows with `zone: null` are the figures of
  the app. The row of a zone is what the app would show if this zone were alone: a place in two zones
  counts in both rows, and once, at the highest one, in the row with `zone: null`. A zone asked for in
  `zones` that contains no point of the grid is an error.
- In `evaluate_points`, `dBA`, `dBC` and `dBZ` are the readings of the app's microphones (241
  frequencies), the other bands are the value of the map at that point. `inPhase` is
  `20·log10(Σ 10^(L/20))` over the groups. `arrivals` is for 20 points at most.
- The points of a `line` go evenly from one end to the other. Without any height, each is at ear
  height; when one end has a height, the other one is at its ear height. The first and the last point
  take the names of the ends.
- `scene.bandSelection` accepts a band name, for example `"A"` or `63`: the band shown when the project
  is opened. Items of `eqBands` need `type` and `frequencyHz`; `id`, `enabled`, `gainDb` (0) and `q`
  (1) are filled in, any other field is refused. A list replaces the previous list.
- As in the app, `colormap.minSplDb` or `colormap.maxSplDb` without `colormap.rangeMode` also sets the
  latter to `manual`, and `changes` shows it.
- A new or moved zone that leaves the venue extends the venue, and the answer says so: the app ignores
  the part of a zone outside the venue.
- IDs of new objects: letters, digits, `-` and `_`, unique in the project, not `scene`, `colormap` or
  `venue`. A group or a loudspeaker in use cannot be removed, nor the last group, nor the ground: it can
  be disabled.
- `align_groups` orders the groups by the band their filters leave, or the loudspeaker where a filter is
  off. Two neighbours play the same band when they have more than two octaves in common, or more than
  half of the wider band, unless one starts and ends at least a third of an octave above the other
  (F28). Otherwise they have a crossover when at least one of the two filters facing
  each other is on; its frequency is the geometric mean of the filters that are on. Without a
  crossover, `phase` fails and explains what to pass. The quieter of two groups is the one with the
  lower level in the common band, at the point. A group whose loudspeaker is unknown is an error.
- `lossDb = 10·log10(Σ|A+B|² / Σ(|A|+|B|)²)` and `levelGapDb = 10·log10(Σ|A|² / Σ|B|²)`, with the complex
  pressures of the two groups at the point, ground included, on frequencies spaced regularly on a
  logarithmic scale over the octave centred on the crossover.
- Scores of `sweep`: `within3` and `within6` share of the audience, `evenness` standard deviation
  (lowest first), `level` mean level, `stage` audience minus stage, `quiet` audience minus the average
  level at `quietAt`. With `zones`, the average over these zones.
- `maxDropDb` leaves out the results in which the mean level of a row is lower than in `current` by more
  than this; `best` can then be empty.
- `withoutEffect`: fields of `vary`, with those that follow them, that change none of the figures
  (levels, evenness, shares, stage, quiet points), when all the combinations were tried. `best` then
  holds each result once, without these names, except those that the alignment sets. `atEnd`: fields of
  `vary` with at least three numbers, whose value in the first result is the smallest or the largest.
- `warnings` include: an audience zone where a box stands, lower than the ears and more than 0.5 m
  behind the front edge; a zone that contains no point of the map; two sources with a box in the same
  place, twins and the boxes of sub arrays included.

## Reference method

- Coverage and microphone figures: those the app displays for the same file, read in a browser.
- Pictures: the pixels of the app's own canvases for the same file, camera and size.
- Alignment: brute force search over delay and polarity with a separate complex sum.

## Acceptance criteria

- [x] AC1: over the real protocol, with the official client: tools are listed, each can be called,
      wrong arguments and failures come back as errors the assistant can act on, and nothing but the
      protocol is written to standard output.
- [x] AC2: a project created and filled only with the tools passes the validator, opens in the app, and
      shows there the same mean level, share within ±3 dB and microphone levels.
- [x] AC3: naming: exact names, shortened names, ambiguous and unknown names, IDs with dots, the same
      ID used by two kinds of object.
- [x] AC4: an edit with one mistake among several changes writes nothing. Unknown fields and embedded
      loudspeakers survive an edit byte for byte. No file is replaced without permission.
- [x] AC5: `arrival` equals the app's function for two groups. `phase` is within 0.1 dB of a brute
      force search, for two and three groups, and gives no negative delay.
- [x] AC6: `sweep` finds the best value that a direct loop over the engine finds; its final figures
      equal those of `evaluate_coverage`; it stops at the time limit, says so, and gives what it has.
- [x] AC7: `render_view` differs from the app's picture by less than 3 levels out of 255 on 99 % of
      the pixels of the map, for the plan and the section, with and without isolines.
- [x] AC8: speed on this machine: starting the server under 1 s, a statistics call with six bands under
      2 s, a picture under 2 s.
- [x] AC9: the instructions stay under 2,048 characters and each description under 4,096, the limits at
      which Claude Code cuts them.
- [x] AC10: an assistant that has never seen the server, given only the tool list, completes three
      realistic tasks. What confused it is fixed or noted.

## Out of scope

Driving an open browser tab. Remote access: the server runs on the user's machine, for one user.

## Cycle log

| Step        | Result                                                                                                    |
| ----------- | --------------------------------------------------------------------------------------------------------- |
| Spec        | Drawing without a browser proved first: both views of a demo venue in 1 s                                 |
| Oracle      | 119 reference tests in three rounds, and one browser test against the app. The last round found 2 defects |
| Build       | All tests passed; start 0.75 s, six bands 0.39 s, picture 0.48 s, with other agents at work               |
| Blind trial | An assistant that saw only the tool list: 89 calls, 6 refused, three requests answered, 14 remarks        |
| Review      | 21 defects, all corrected. One blocker: without F01, `bandwidth` did nothing                              |
| Cost        | About 16 units, the most expensive feature so far; the last round of tests took 0.3                       |

## Retrospective

Found after a green build:

- By the blind trial: words without a definition, a layout standing in the audience ranked first, a line
  "now" that was not the file. The answers were rewritten, and the likely mistakes now stand next to the
  result they spoil.
- By the review: an edit lost when another call imported a loudspeaker at the same moment; a range of
  frequencies without a 1/3-octave centre answered with the level at 1 kHz; a ranking decided by a zone
  that the grid had missed; zones that overlap shown without a level; misspelt filter fields accepted. Each
  has a reference test now. Learnings L07 and L08.
- The assistant acts on what it reads first. An answer that needs a remark to be understood carries the
  remark on the same line, not at the end.

- By the last round of tests: a venue of 16 km was accepted, and the administrator could replace a
  read-only file.

Accepted: real GLL and CLF files were not tried through the server, which hands them to the importer of
the app. Windows and macOS were not tried.
