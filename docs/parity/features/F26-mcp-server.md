---
id: F26
title: MCP server
status: building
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
| `align_groups`      | Delays and polarities that bring groups in phase at a point; can write them                   |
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
`"music-C"`; `"sub"` (31.5 to 100 Hz, C); `"40-100"` (average of the 1/3-octave centres in the range).
Single frequencies are read as 1/3-octave bands (F01) unless `bandwidth` says otherwise.

### Alignment

For the groups listed, or for all groups that have a source: groups are ordered from low to high
frequency by their filters. The group whose sound arrives last keeps its delay. From that one outwards,
each group is set against its neighbour at their common crossover frequency:

- `arrival`: same first arrival, polarity from the phase of the filters. Same result as the
  "Auto-Align" button of the app for two groups.
- `phase` (default): starting from `arrival`, the delay within half a period and the polarity that
  give the highest level of the sum, over one octave around the crossover.

Delays are never negative: when one would be, all the groups listed are delayed by the same amount.
The answer gives, for each pair, how far the sum is below a perfect in-phase sum, before and after.

### Safety of files

- Only `.wss-project.json` files are written, plus `.png` or `.svg` for pictures. An existing file is
  replaced only by the tool that edits it, or with `overwrite: true`.
- A write goes to a temporary file, then replaces the old one. If anything in a call is wrong,
  nothing is written.
- Fields unknown to this version, and loudspeakers stored in the file, are kept.
- Error messages say what is wrong and what is possible; they never quote the content of a file that
  is not a project.
- Relative paths start from `WSS_MCP_ROOT`, otherwise from the project folder given by the client
  (`CLAUDE_PROJECT_DIR`), otherwise from the current folder.

## Data model

No change to the project format.

## Contract

- `mcp/tools.ts` exports `createTools(options): readonly ToolDefinition[]`; a tool has `name`,
  `title`, `description`, `inputSchema` (zod), `annotations` and
  `run(args, context): Promise<ToolResult>`, with
  `ToolResult = { text: string; data: unknown; image?: { mimeType: string; bytes: Uint8Array } }` and
  `context = { signal?: AbortSignal; onProgress?(done, total, message) }`.
- `mcp/main.ts`: without argument, the server; `tools [name]` prints the documentation;
  `call <tool> <json | @file | -> [--json]` runs one tool and prints its text, or its data as JSON.
  Exit code 1 and the message on standard error when a tool fails.
- `mcp/start.mjs` starts it from the repository; `npm run build:mcp` writes `dist-mcp/wss-mcp.mjs`, a
  single file that needs only Node.js 20 or later.
- `.mcp.json` declares the server for Claude Code.
- `src/physics/grid-steps.ts`: `resolveGridSteps(scene, quality)`, used by the app and the server.
- `src/viewport/software-heatmap.ts`: `renderHeatmapPixels(...)`, the map without a GPU, used by the
  server and by the app when WebGL2 is missing.

## Reference method

- Coverage and microphone figures: those the app displays for the same file, read in a browser.
- Pictures: the pixels of the app's own canvases for the same file, camera and size.
- Alignment: brute force search over delay and polarity with a separate complex sum.

## Acceptance criteria

- [ ] AC1: over the real protocol, with the official client: tools are listed, each can be called,
      wrong arguments and failures come back as errors the assistant can act on, and nothing but the
      protocol is written to standard output.
- [ ] AC2: a project created and filled only with the tools passes the validator, opens in the app, and
      shows there the same mean level, share within ±3 dB and microphone levels.
- [ ] AC3: naming: exact names, shortened names, ambiguous and unknown names, IDs with dots, the same
      ID used by two kinds of object.
- [ ] AC4: an edit with one mistake among several changes writes nothing. Unknown fields and embedded
      loudspeakers survive an edit byte for byte. No file is replaced without permission.
- [ ] AC5: `arrival` equals the app's function for two groups. `phase` is within 0.1 dB of a brute
      force search, for two and three groups, and gives no negative delay.
- [ ] AC6: `sweep` finds the best value that a direct loop over the engine finds; its final figures
      equal those of `evaluate_coverage`; it stops at the time limit, says so, and gives what it has.
- [ ] AC7: `render_view` differs from the app's picture by less than 3 levels out of 255 on 99 % of
      the pixels of the map, for the plan and the section, with and without isolines.
- [ ] AC8: speed on this machine: starting the server under 1 s, a statistics call with six bands under
      2 s, a picture under 2 s.
- [ ] AC9: the instructions stay under 2,048 characters and each description under 4,096, the limits at
      which Claude Code cuts them.
- [ ] AC10: an assistant that has never seen the server, given only the tool list, completes three
      realistic tasks. What confused it is fixed or noted.

## Out of scope

Driving an open browser tab. Remote access: the server runs on the user's machine, for one user.

## Cycle log

| Step | Result                                                                    |
| ---- | ------------------------------------------------------------------------- |
| Spec | Drawing without a browser proved first: both views of a demo venue in 1 s |

## Retrospective

To be written at the end of the cycle.
