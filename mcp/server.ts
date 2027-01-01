// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** The tools offered over the Model Context Protocol. */

import { McpServer } from '@modelcontextprotocol/server';
import { version } from '../package.json';
import { ToolError } from './lib/errors.js';
import type { ToolDefinition, ToolResult } from './lib/tool.js';

/** What an assistant should know before it uses the tools. Claude Code cuts it at 2,048 characters. */
export const INSTRUCTIONS = `WebSpeakerSim predicts the levels of a loudspeaker system on audience zones: it places, filters, aligns and compares. Every tool takes the path of a .wss-project.json file, the file that the user opens in the WebSpeakerSim app. Nothing is kept between two calls.

Usual order: list_speakers (build_speaker makes a box of the user's own from its plan); create_project; edit_project to add zones, groups (one per processor output, with its filters), loudspeakers and microphones; read the "To check" list; render_view to look; align_groups; evaluate_coverage, evaluate_points and sweep to compare; edit_project to keep the best settings. The app does not reload a file: tell the user to open it again, since saving in the app would undo your changes.

Meters, degrees, milliseconds, dB SPL. x goes from the stage to the audience, y to stage left, z up; the zones say where the listeners are. tiltDeg below 0 aims down. azimuthDeg below 0 turns a loudspeaker at y > 0 towards the axis y = 0. mirrorLeftRight adds a twin at -y. position is the centre of the cabinet, not its base.

A value is named "<id>.<field>", as in the file: "tops.position.z", "subs.dsp.delayMs", "venue.xMax", "scene.driveOffsetDb". describe_project shows all IDs. The calculations take "set" to try values without writing them.

Levels are those of every loudspeaker at its continuous maximum, lowered by gains and by scene.driveOffsetDb: compare them, do not promise them. Single frequencies are 1/3-octave bands. The answers say how precise broadband levels are; "scene.broadbandPrecision" sets it: 8 by default, 1 to compare with a report from before December 2026. The model has direct sound, ground reflection and air absorption; it has no walls, no obstacles and no wind. Below 63 Hz and near obstacles, measure on site.

Prefer few loudspeakers and few groups. To judge evenness use "2000-8000" (one band) for full-range loudspeakers and "sub" for subwoofers; a narrow high band always looks uneven. Tell the user which values you assumed.`;

/** Builds a server that offers `tools`. */
export function createServer(tools: readonly ToolDefinition[]): McpServer {
  const server = new McpServer({ name: 'webspeakersim', version }, { instructions: INSTRUCTIONS });
  for (const tool of tools) {
    const { name, title, description, inputSchema, annotations } = tool;
    server.registerTool(
      name,
      {
        title,
        description,
        inputSchema,
        annotations: { ...annotations, openWorldHint: false },
      },
      async (args, { mcpReq }) => {
        const token = mcpReq._meta?.progressToken;
        const result = await tool.run(args, {
          signal: mcpReq.signal,
          onProgress(progress, total, message) {
            if (token === undefined) return;
            void mcpReq
              .notify({
                method: 'notifications/progress',
                params: { progressToken: token, progress, total, message },
              })
              .catch(() => {
                // The client has left: the answer will fail as well.
              });
          },
        });
        return { content: toContent(result) };
      },
    );
  }
  return server;
}

/** Text that a failure shows to the caller, without the inner workings of the server. */
export function describeFailure(error: unknown): string {
  if (error instanceof ToolError) return error.message;
  const message = error instanceof Error ? error.message : String(error);
  return `Unexpected error in the server: ${message}`;
}

/** Longer answers would fill the memory of the assistant with figures. */
const MAX_TEXT_LENGTH = 40_000;

function toContent({
  text,
  image,
}: ToolResult): (
  { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
)[] {
  return [
    { type: 'text', text: text.length > MAX_TEXT_LENGTH ? shorten(text) : text },
    ...(image
      ? [
          {
            type: 'image' as const,
            data: Buffer.from(image.bytes).toString('base64'),
            mimeType: image.mimeType,
          },
        ]
      : []),
  ];
}

/** Keeps whole lines from the start, and says that the rest is missing. */
function shorten(text: string): string {
  const kept = text.slice(0, text.lastIndexOf('\n', MAX_TEXT_LENGTH));
  const missing = text.slice(kept.length).split('\n').length - 1;
  return `${kept}\n\nCUT HERE: ${missing} more lines. Ask for fewer projects, zones, points or bands.`;
}
