# MCP server

Lets an AI assistant build, compute, compare and look at WebSpeakerSim projects. It speaks the
[Model Context Protocol](https://modelcontextprotocol.io) over standard input and output, runs on
your machine, needs no browser and no network, and works on the `.wss-project.json` files that you
open in the app.

## Connect it

**Claude Code, in this repository:** run `npm install` once, then start Claude Code at the root of the
repository. `.mcp.json` declares the server; Claude Code asks for your approval the first time.

**Claude Code, everywhere else:** build the single file, then register it. It needs Node.js 20 or
later and nothing else, so you can copy it where you want.

```bash
npm run build:mcp
claude mcp add --scope user webspeakersim -- node /path/to/dist-mcp/wss-mcp.mjs
```

**Claude Desktop:** add the file to `claude_desktop_config.json`, with the folder of your projects.

```json
{
  "mcpServers": {
    "webspeakersim": {
      "command": "node",
      "args": ["/path/to/dist-mcp/wss-mcp.mjs"],
      "env": { "WSS_MCP_ROOT": "/path/to/my/projects" }
    }
  }
}
```

Relative paths start from `WSS_MCP_ROOT`, otherwise from the folder of the Claude Code project,
otherwise from the current folder.

**Working on the same file as the app:** the app does not notice that a file has changed. After the
assistant has edited your project, open it again in the app. If you save in the app without doing so,
you replace the assistant's changes.

## Tools

| Tool                | What it does                                                                                                          |
| ------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `list_speakers`     | Loudspeakers built in or stored in a project, with beam widths                                                        |
| `build_speaker`     | Calculates a box or a top from a recipe, checks the recipe, saves the loudspeaker; without a recipe: how to write one |
| `create_project`    | New project: empty, from a demo venue, or a copy                                                                      |
| `describe_project`  | Everything in a project, with the IDs and the likely mistakes                                                         |
| `edit_project`      | Adds, changes, removes, activates a set; all or nothing; can write to another file                                    |
| `align_groups`      | Delays and polarities that bring groups in phase at one place                                                         |
| `auto_splay`        | Proposes the tilt and the angles of a line array, with figures per band; can apply                                    |
| `evaluate_coverage` | Level and evenness on the zones, per band, for one project or several                                                 |
| `evaluate_points`   | Levels at microphones, points, along a line or a section; each group alone; arrivals                                  |
| `sweep`             | Tries many settings, ranks them, and can align the groups again for each combination                                  |
| `render_view`       | Plan or section picture, as in the app                                                                                |

When a part of the sources or areas is off, every calculation and picture begins with what is on:
`Sources on: Subs only (2 of 5) / Areas on: 1 of 2`, `sourcesOn` and `areasOn` in the data.

The relative map of the app is `colormap.relativeToleranceDb` in `edit_project` (2, 3, 4 or 6, `null` for
off); `evaluate_coverage` takes `toleranceDb` for the shares within, above and below the average of all
audience zones, which the answer names (`rows[].tolerance.averageDb`), with their changes under `set`.

Broadband levels (`A`, `sub`, `40-400`) are the sum of several tones per 1/3 octave, and every answer with one
says how precise it is. `{"scene.broadbandPrecision": 16}` in `set` changes it, to try it or to keep it: 4 (draft),
8 (default), 16, 32 (about four times slower), or 1 for the figures from before December 2026, to compare with an
old report. The levels in dBA, dBC and dBZ of `evaluate_points` are those of a microphone and do not follow it.
`describe_project` says when a project is older than these levels.

A zone can turn, be curved and follow the ground. In `add.zones`, or with `set`: `orientationDeg` (from above,
like an azimuth, around the middle of the front at `xStart`, `yCenter`), `shape` (`trapezoid`,
`right-trapezoid` with `straightSide`, `sector` with `sweepDeg`, `ring` with `sweepDeg` and `innerRadiusM`), and
`breaks`, the floor between `zStart` and `zEnd`: `[{"d": 6, "z": 0}]`, `d` in meters from the front, two at one
`d` for a step. The depth is `xEnd − xStart`, also when the zone is turned. `describe_project` gives the
corners of such zones, and warns of two zones on the same ground.

A line array is one source. In `add.lineArrays`: `boxes` from top to bottom, each with `speakerId`, `splayDeg`
(angle to the box above, 0 to 45) and `gainDb`, a `position` (front top edge of the top box, or front bottom edge
of the lowest with `"setup": "stacked"`) and `tiltDeg`. `{"main.boxes.2.splayDeg": 4}` sets the angle between the
second and the third box, in `set` and in `sweep`; `{"main.boxes": […]}` replaces the list. `describe_project`
gives the tilt of each box and where its axis meets the ears. `list_speakers` with `"search": "line array"` shows
the boxes made for it; `add.speakers` takes `waveguideHeightM` and `maxSplayDeg` for one from a data sheet.
A waveguide height (`waveguideHeightM`) is in metres, 0.05 to 1. The built-in boxes are a generic model, not a
product, and `list_speakers` says so.

`auto_splay` proposes the tilt of a line array and the angles between its boxes, for an even level at ear
height along its axis: `strategy` is `free` (no angle smaller than the one above it, unless the box of a mixed array allows no more), `arcuate` (one angle) or `spiral` (growing evenly), `keepTilt` leaves
the tilt, `zones` limits the audience. The answer has mean, spread and weakest place at 1, 2, 4 and 8 kHz, before and
after, says what the array cannot do, and gives a `set` for `edit_project`; `"apply": true` writes it. After a trial with `set`, the `set` of the answer
holds the tried values too: pass it to `edit_project`. It judges
this array alone, without its twin, the ground and the other sources: a starting point.

The vertical section can lie anywhere: `render_view` takes `sectionThrough` (the ID of a loudspeaker,
array, microphone or zone), or `sliceY`, `sectionX` and `sectionAngle`; `sliceY` alone is the section along
x. The `section` of `evaluate_points` takes `through`, or `y`, `x` and `angleDeg`. Without them, both use
the section of the project, which `edit_project` sets:
`{"scene.sectionBounds.attachedTo": "main"}`, or `sliceYM`, `throughXM` and `angleDeg` there.

`{"scene.globalFilter.gainDb": -3}` filters every loudspeaker, `{"grp-subs.bypassed": true}` turns off the filters of a
group, and `{"scene.solo": ["grp-subs"]}` mutes the other groups; `[]` ends the solo and gives the switches back.

Only `create_project`, `edit_project`, `auto_splay` with `apply` and `render_view` with `saveAs` write files. A file is replaced
only by the edit you ask for, or with `overwrite: true`.

## From a terminal

The same tools work without an assistant, for scripts and tests:

```bash
node mcp/start.mjs tools                   # list
node mcp/start.mjs tools sweep             # documentation of one tool
node mcp/start.mjs call describe_project '{"project": "party"}'
node mcp/start.mjs call evaluate_coverage '{"project": "party"}' --json
```

## How it is made

- `tools/` holds one file per family of tools; `lib/` the work behind them; `render/` the pictures.
  `server.ts` offers the tools over the protocol, `main.ts` is the program.
- Levels come from `src/physics/`, pictures from the painters in `src/viewport/`: the server has no
  acoustic formula of its own. `align_groups` uses the calculation of the button "Auto Time-Alignment"
  of the app (`src/physics/group-alignment.ts`); `lib/alignment.ts` chains it over several groups.
  `auto_splay` uses `src/physics/auto-splay.ts`, the search of the app.
- `start.mjs` bundles the sources at each start, in a fraction of a second. `npm run build:mcp` writes
  the single file, with the fonts, the SVG renderer and their licenses. Both keep the scratch arrays of the solver
  `const`, which esbuild would turn into `var`: broadband levels would take a third longer.
- Contract and tests: `docs/parity/features/F26-mcp-server.md`, `tests/parity/F26-*.test.ts`.
