// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** The tool that draws a project. */

import path from 'node:path';
import * as z from 'zod/v4';
import { describePrecision } from '../../src/ui/topbar/precision-options.js';
import { describeSelection, parseBand } from '../lib/bands.js';
import { tryChanges } from '../lib/edit.js';
import { ToolError } from '../lib/errors.js';
import {
  assertCanCreate,
  resolvePath,
  resolveProjectPath,
  writeFileAtomically,
} from '../lib/files.js';
import { short } from '../lib/format.js';
import { meters } from '../lib/objects.js';
import { readProject } from '../lib/project-file.js';
import { chooseSection, describeSection, sectionData } from '../lib/section.js';
import { isBroadband } from '../lib/precision.js';
import { describeSummation } from '../lib/summation.js';
import { describeWhatIsOn, readWhatIsOn } from '../lib/switches.js';
import { defineTool, type ToolDefinition } from '../lib/tool.js';
import { convertToPng, drawPicture } from '../render/picture.js';
import { bandwidth, projectPath, trialSet } from './arguments.js';

const DEFAULT_WIDTH_PX = 1200;

/** Tools that draw. Relative paths start from `root`. */
export function createPictureTools(root: string): ToolDefinition[] {
  return [
    defineTool({
      name: 'render_view',
      title: 'Draw a view',
      description:
        'Picture of the project as the app draws it: from above ("plan") or from the side ("section", ' +
        'along x at sliceY, along an angle, or through an object), with the level of one band in colours, the zones, the loudspeakers and the ' +
        'microphones. Look at it after placing things, and to find what the statistics hide. Give the ' +
        'same "range" to pictures you compare: otherwise the colours follow the mean level.',
      inputSchema: z.strictObject({
        project: projectPath,
        view: z.enum(['plan', 'section']).default('plan'),
        band: z
          .union([z.string(), z.number()])
          .optional()
          .describe(
            'As in evaluate_coverage, one only; when absent, the band chosen in the project',
          ),
        bandwidth,
        sliceY: z
          .number()
          .optional()
          .describe('y of the section, in meters; alone, the section runs along x'),
        sectionX: meters.optional().describe('x of a point that the section goes through'),
        sectionAngle: z
          .number()
          .min(-360)
          .max(360)
          .optional()
          .describe('Direction of the section from above, as an azimuth: -12 toes in from y > 0'),
        sectionThrough: z
          .string()
          .optional()
          .describe(
            'ID of a loudspeaker, array, microphone or zone: the section goes through it, along its azimuth',
          ),
        range: z
          .strictObject({ min: z.number(), max: z.number() })
          .optional()
          .describe('Levels in dB at both ends of the colours'),
        heatmap: z.boolean().default(true).describe('false: the geometry alone'),
        mics: z
          .boolean()
          .default(true)
          .describe('false: without the microphones, whose labels can hide what is under them'),
        width: z.number().int().min(200).max(4000).default(DEFAULT_WIDTH_PX).describe('Pixels'),
        set: trialSet,
        saveAs: z.string().optional().describe('Also writes the picture: name.png or name.svg'),
        overwrite: z.boolean().optional().describe('Allows saveAs to replace a file'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true },
      async handler(args) {
        const { view, sliceY, range, heatmap, mics, width, saveAs, overwrite = false } = args;
        const tried = tryChanges(readProject(resolveProjectPath(root, args.project)), args.set);
        const scene = chooseSection(tried.scene, {
          y: sliceY,
          x: args.sectionX,
          angleDeg: args.sectionAngle,
          through: args.sectionThrough,
        });
        const opened = { ...tried, scene };
        const { bandSelection } = opened.scene;
        const band =
          args.band === undefined
            ? { label: describeSelection(bandSelection), selection: bandSelection }
            : parseBand(args.band, args.bandwidth);
        if (range && range.max - range.min < 2) {
          throw new ToolError('range: max must be at least 2 dB above min.');
        }

        const target = saveAs === undefined ? null : resolvePath(root, saveAs);
        const extension = target === null ? '.png' : path.extname(target).toLowerCase();
        if (extension !== '.png' && extension !== '.svg') {
          throw new ToolError('saveAs: the name must end in .png or .svg.');
        }
        if (target !== null) assertCanCreate(target, overwrite);

        const picture = await drawPicture(opened, {
          view,
          band,
          widthPx: width,
          range: range ? { minDb: range.min, maxDb: range.max } : null,
          heatmap,
          mics,
        });
        const png = await convertToPng(picture);
        if (target !== null) writeFileAtomically(target, extension === '.svg' ? picture.svg : png);

        const { minDb, maxDb, widthPx, heightPx, reading } = picture;
        const hasLabels = heatmap && mics && opened.scene.virtualMics.some((mic) => mic.enabled);
        const summation = describeSummation(opened.scene);
        const whatIsOn = readWhatIsOn(opened.scene);
        const on = describeWhatIsOn(whatIsOn);
        const text = [
          view === 'plan' ? 'Plan, from above' : `Section ${describeSection(scene)}`,
          heatmap
            ? `${band.label}, colours from ${short(minDb)} to ${short(maxDb)} dB`
            : 'geometry',
          ...(reading ? [reading] : []),
          ...(heatmap && isBroadband(band)
            ? [`precision ${describePrecision({ ...scene, bandSelection: band.selection })}`]
            : []),
          ...(heatmap && summation ? [summation] : []),
          ...(heatmap && on ? [on] : []),
          ...(hasLabels && band.label !== 'dBA' ? ['labels of the microphones in dBA'] : []),
          ...(target === null ? [] : [`written: ${target}`]),
        ].join('; ');
        return {
          text,
          data: {
            view,
            band: band.label,
            widthPx,
            heightPx,
            minDb,
            maxDb,
            file: target,
            ...(reading && { reading }),
            ...(view === 'section' && { section: sectionData(scene) }),
          },
          image: { mimeType: 'image/png', bytes: png },
        };
      },
    }),
  ];
}
