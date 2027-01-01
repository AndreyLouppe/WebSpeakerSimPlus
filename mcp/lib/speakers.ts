// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Loudspeakers: read from files, built from data sheets, and described. */

import path from 'node:path';
import { getBuiltinSpeakerMap } from '../../src/library/builtin-speakers.js';
import { describeEstimates, resolveDataSources } from '../../src/library/data-sources.js';
import {
  CurveFileError,
  importSpeakerArrayBuffer,
  readCurveFile,
  readPlanFile,
  type FrdImportOptions,
} from '../../src/library/importers/index.js';
import { buildSpeakerFromSpec } from '../../src/library/spec-builder.js';
import type { SpeakerDataSources, SpeakerDefinition } from '../../src/library/speaker-schema.js';
import { sampleDirectivityBalloon } from '../../src/physics/directivity-balloon.js';
import { GENERIC_MODEL_NOTE, isGenericModel } from '../../src/library/builtin-speakers.js';
import {
  resolveLineHeightM,
  resolveMaxSplayDeg,
  resolveWaveguideHeightM,
} from '../../src/physics/waveguide.js';
import { ToolError, listForMessage } from './errors.js';
import { readFile, resolvePath } from './files.js';
import { cleanName, isPlain } from './format.js';
import { RESERVED_IDS } from './naming.js';
import type { Additions, CurveFactsInput } from './objects.js';

const EXTENSIONS = ['.json', '.gll', '.clf', '.tab', '.frd', '.csv', '.txt'];
const DETAIL_FREQUENCIES_HZ = [63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
/** Meridians of the horizontal and vertical planes, one on each side of the axis. */
const PLANES = { horizontal: [0, 180], vertical: [90, 270] } as const;

/** What the tools say about a loudspeaker. */
export interface SpeakerInfo {
  readonly id: string;
  readonly name: string;
  readonly manufacturer: string;
  readonly category: SpeakerDefinition['category'];
  /** In the project file, not built in. */
  readonly stored: boolean;
  readonly horizontalDeg: number;
  readonly verticalDeg: number;
  readonly low3dBHz: number;
  readonly high3dBHz: number;
  readonly maxContinuousSpl1mDb: number;
  readonly sensitivity1W1mDbSpl: number;
  readonly dimensionsMeters: SpeakerDefinition['dimensionsMeters'];
  /** Present for a box of a line array, with a waveguide or without. */
  readonly isLineArrayBox?: true;
  readonly waveguideHeightM?: number;
  readonly maxSplayDeg?: number;
  /** Delay of the maker's processing, already part of the sound. */
  readonly ownDelayMs?: number;
  /** Where response, coverage and maximum level come from; a part left out is not known. */
  readonly dataSources: SpeakerDataSources;
  /** "Generic model, not a product", or what its file left out. */
  readonly note?: string;
  readonly beamwidth?: readonly BeamwidthEntry[];
  readonly response?: readonly { readonly frequencyHz: number; readonly levelDb: number }[];
}

/** Angle over which the level stays within 6 dB of the axis. */
export interface BeamwidthEntry {
  readonly frequencyHz: number;
  readonly horizontalDeg: number;
  readonly verticalDeg: number;
}

/** Reads or builds the loudspeakers that an edit wants to store. */
export async function loadSpeakers(
  root: string,
  requests: NonNullable<Additions['speakers']>,
): Promise<SpeakerDefinition[]> {
  const speakers: SpeakerDefinition[] = [];
  for (const request of requests) {
    if ('spec' in request) speakers.push(buildSpeakerFromSpec(request.spec));
    else speakers.push(...(await readSpeakerFile(root, request)));
  }
  checkNewSpeakers(speakers);
  return speakers;
}

/** Refuses an ID that a project cannot store. */
export function checkNewSpeakers(speakers: readonly SpeakerDefinition[]): void {
  const builtIn = getBuiltinSpeakerMap();
  const seen = new Set<string>();
  for (const { id } of speakers) {
    if (builtIn.has(id)) throw new ToolError(`"${id}" is the ID of a built-in loudspeaker.`);
    if (RESERVED_IDS.has(id)) throw new ToolError(`"${id}" cannot be an ID: it has a meaning.`);
    if (!isPlain(id)) throw new ToolError(`The ID "${cleanName(id)}" has invisible characters.`);
    if (seen.has(id)) throw new ToolError(`Two of the new loudspeakers have the ID "${id}".`);
    seen.add(id);
  }
}

function toCurveOptions(facts: CurveFactsInput): Partial<FrdImportOptions> {
  const { sizeCm, horizontalDeg, verticalDeg, maxLevel, ...same } = facts;
  return {
    ...same,
    horizontalDispersionDeg: horizontalDeg,
    verticalDispersionDeg: verticalDeg,
    ...(sizeCm && {
      dimensionsMeters: {
        width: sizeCm.width / 100,
        height: sizeCm.height / 100,
        depth: sizeCm.depth / 100,
      },
    }),
    ...(maxLevel && {
      maxLevel:
        'watts' in maxLevel ? { from: 'power', ...maxLevel } : { from: 'datasheet', ...maxLevel },
    }),
  };
}

async function readSpeakerFile(
  root: string,
  request: {
    readonly file: string;
    readonly id?: string;
    readonly name?: string;
    readonly curve?: CurveFactsInput;
  },
): Promise<SpeakerDefinition[]> {
  const absolutePath = resolvePath(root, request.file);
  const fileName = path.basename(absolutePath);
  if (!EXTENSIONS.some((extension) => fileName.toLowerCase().endsWith(extension))) {
    throw new ToolError(`"${fileName}": expected one of ${EXTENSIONS.join(', ')}.`);
  }
  const bytes = readFile(absolutePath);
  let speakers: SpeakerDefinition[];
  try {
    const buffer = new Uint8Array(bytes).buffer;
    if (
      request.curve &&
      (readPlanFile(fileName, buffer).recipes.length > 0 || !readCurveFile(fileName, buffer))
    ) {
      throw new ToolError(`"${fileName}" says all about its box itself: leave out "curve".`);
    }
    speakers = await importSpeakerArrayBuffer(
      fileName,
      buffer,
      toCurveOptions(request.curve ?? {}),
    );
  } catch (error) {
    if (error instanceof ToolError) throw error;
    // Its message is written by the reader, and quotes nothing
    if (error instanceof CurveFileError) throw new ToolError(`"${fileName}": ${error.message}`);
    // The parsers may quote the file in their message, which must not reach the caller.
    throw new ToolError(`"${fileName}" cannot be read as a loudspeaker file.`);
  }
  if (speakers.length === 0) throw new ToolError(`"${fileName}" holds no loudspeaker.`);

  const { id, name } = request;
  if (id === undefined && name === undefined) return speakers;
  if (speakers.length > 1) {
    const names = speakers.map((speaker) => cleanName(speaker.name));
    throw new ToolError(
      `"${fileName}" holds ${speakers.length} loudspeakers (${listForMessage(names, 10)}): leave out id and name.`,
    );
  }
  return [{ ...speakers[0], id: id ?? speakers[0].id, name: name ?? speakers[0].name }];
}

/** Facts about a loudspeaker; with `detailed`, its beam width and its response as well. */
export function describeSpeaker(
  speaker: SpeakerDefinition,
  stored: boolean,
  detailed: boolean = false,
): SpeakerInfo {
  const { balloon } = speaker;
  const estimates = describeEstimates(speaker);
  const notes = [
    ...(estimates ? [`${estimates}.`] : []),
    ...(speaker.importNotes ?? []).map((note) => cleanName(note, 400)),
  ];
  const waveguideHeightM = resolveWaveguideHeightM(speaker);
  const maxSplayDeg = resolveMaxSplayDeg(speaker);
  return {
    id: speaker.id,
    name: cleanName(speaker.name),
    manufacturer: cleanName(speaker.manufacturer),
    category: speaker.category,
    stored,
    horizontalDeg: speaker.nominalDispersionDeg.horizontal,
    verticalDeg: speaker.nominalDispersionDeg.vertical,
    low3dBHz: speaker.passbandHz.low3dB,
    high3dBHz: speaker.passbandHz.high3dB,
    maxContinuousSpl1mDb: speaker.maxContinuousSpl1mDb,
    sensitivity1W1mDbSpl: speaker.sensitivity1W1mDbSpl,
    dimensionsMeters: speaker.dimensionsMeters,
    ...(resolveLineHeightM(speaker) > 0 && { isLineArrayBox: true }),
    ...(waveguideHeightM > 0 && { waveguideHeightM }),
    ...(maxSplayDeg !== null && { maxSplayDeg }),
    ...(speaker.ownDelayMs && { ownDelayMs: speaker.ownDelayMs }),
    dataSources: resolveDataSources(speaker),
    ...(isGenericModel(speaker) && { note: GENERIC_MODEL_NOTE }),
    ...(notes.length > 0 && { note: notes.join(' ').replace(/\.$/, '') }),
    ...(detailed && {
      beamwidth: DETAIL_FREQUENCIES_HZ.map((frequencyHz) => ({
        frequencyHz,
        horizontalDeg: measureBeamwidth(balloon, PLANES.horizontal, frequencyHz),
        verticalDeg: measureBeamwidth(balloon, PLANES.vertical, frequencyHz),
      })),
      response: DETAIL_FREQUENCIES_HZ.map((frequencyHz) => ({
        frequencyHz,
        levelDb: sampleDirectivityBalloon(balloon, 0, 0, frequencyHz).magnitudeDb,
      })),
    }),
  };
}

function measureBeamwidth(
  balloon: SpeakerDefinition['balloon'],
  meridians: readonly number[],
  frequencyHz: number,
): number {
  const axisDb = sampleDirectivityBalloon(balloon, 0, 0, frequencyHz).magnitudeDb;
  return meridians
    .map((meridian) => {
      for (let polar = 1; polar <= 180; polar++) {
        const levelDb = sampleDirectivityBalloon(balloon, polar, meridian, frequencyHz).magnitudeDb;
        if (levelDb < axisDb - 6) return polar - 0.5;
      }
      return 180;
    })
    .reduce((sum, angle) => sum + angle, 0);
}
