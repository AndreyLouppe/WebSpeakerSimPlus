// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Expands scene point sources and line arrays (including L/R symmetric twins) and subwoofer arrays
 * into 3D radiators with precomputed orientation matrices, image-source poses, and compiled DSP chains.
 */

import { computeSpeedOfSoundMpS } from 'stagebus/acoustics';
import { DEFAULT_SOURCE_DSP_CONFIG, compileDspChain, type CompiledDspChain } from 'stagebus/dsp';
import type { SpeakerDefinition } from '../library/speaker-schema.js';
import { readLineArrays } from '../model/line-arrays.js';
import type { DspGroup, LineArrayInstance, ProjectScene } from '../model/project-types.js';
import type { DirectivityBalloon } from './directivity-balloon.js';
import { placeLineArrayBoxes } from './line-array.js';
import { expandSubwooferArray } from './sub-array-designer.js';
import {
  buildOrientationMatrix,
  localToWorldVec3,
  multiplyMat3,
  reflectPoseAcrossPlane,
  type Mat3,
  type PlanarReflector,
  type ReflectedPose,
  type Vec3,
} from './transform3d.js';
import { resolveWaveguideHeightM } from './waveguide.js';

/** Expanded 3D acoustic radiator with world pose, planar image-source poses, and compiled DSP chain. */
export interface ActiveRadiator {
  readonly id: string;
  /** Its cabinet: several radiators share one that has `elements`. */
  readonly boxId: string;
  /** Shared by all radiators that always add with their phase, such as the boxes of an array. */
  readonly sourceId: string;
  readonly label: string;
  readonly dspGroupId: string;
  readonly speaker: SpeakerDefinition;
  readonly balloon: DirectivityBalloon;
  /** World acoustic center position in meters. */
  readonly position: Vec3;
  readonly basis: Mat3;
  /** Pre-mirrored poses across all active planar reflectors. */
  readonly imagePoses: ReadonlyArray<{
    readonly reflectorId: string;
    readonly reflectionFactor: number;
    readonly pose: ReflectedPose;
  }>;
  /** Reference 1-meter nominal drive SPL in dB (`maxContinuousSpl1mDb + scene.driveOffsetDb`). */
  readonly drive1mDbSpl: number;
  readonly dspChain: CompiledDspChain;
  /** Height of the flat vertical line that multiplies the balloon by `waveguideFactor`; 0 without one. */
  readonly waveguideHeightM: number;
}

/** Derives the display label for a left/right mirrored counterpart of a point source. */
export function formatMirroredSourceLabel(name: string): string {
  const trimmed = name.trim();
  if (/\bLeft\b/i.test(trimmed)) {
    return trimmed.replace(/\bLeft\b/i, (m) => (m[0] === 'l' ? 'right' : 'Right'));
  }
  if (/\bRight\b/i.test(trimmed)) {
    return trimmed.replace(/\bRight\b/i, (m) => (m[0] === 'r' ? 'left' : 'Left'));
  }
  if (/(^|\s|[-_])L(\s*\(\d+\))?$/.test(trimmed)) {
    return trimmed.replace(/(^|\s|[-_])L(\s*\(\d+\))?$/, '$1R$2');
  }
  if (/(^|\s|[-_])R(\s*\(\d+\))?$/.test(trimmed)) {
    return trimmed.replace(/(^|\s|[-_])R(\s*\(\d+\))?$/, '$1L$2');
  }
  if (trimmed.endsWith(' (Mirror)')) return trimmed.slice(0, -' (Mirror)'.length);
  return `${trimmed} (Mirror)`;
}

/** The array itself and, for a symmetric pair off the centre line, its counterpart across Y = 0. */
export function listLineArrayTwins(array: LineArrayInstance): LineArrayInstance[] {
  if (!array.mirrorLeftRight || Math.abs(array.position.y) <= 1e-3) return [array];
  const { x, y, z } = array.position;
  return [
    array,
    {
      ...array,
      id: `${array.id}-mirror`,
      name: formatMirroredSourceLabel(array.name),
      position: { x, y: -y, z },
      azimuthDeg: -array.azimuthDeg,
    },
  ];
}

/** Expands all unmuted point sources and line arrays (plus L/R mirrors) and subwoofer arrays into active 3D radiators. */
export function expandSceneRadiators(
  scene: ProjectScene,
  speakerMap: ReadonlyMap<string, SpeakerDefinition>,
): ActiveRadiator[] {
  const c = computeSpeedOfSoundMpS(scene.atmosphere);
  const groupMap = new Map<string, DspGroup>();
  for (const g of scene.dspGroups) {
    groupMap.set(g.id, g);
  }

  const activeReflectors: PlanarReflector[] = scene.reflectors.filter(
    (r) => r.enabled && r.reflectionFactor > 1e-4,
  );

  const radiators: ActiveRadiator[] = [];

  const pushRadiator = (params: {
    id: string;
    sourceId: string;
    label: string;
    speakerId: string;
    dspGroupId: string;
    rawPosition: Vec3;
    azimuthDeg: number;
    tiltDeg: number;
    rollDeg: number;
    trimGainDb: number;
    trimDelayMs: number;
    invertPolarity: boolean;
    muted: boolean;
    /** True for a box whose position is the acoustic centre already. */
    isAtFront?: boolean;
    /** True for a box that stands by itself: its sound starts where its file says. */
    isAlone?: boolean;
  }): void => {
    if (params.muted) return;
    const speaker = speakerMap.get(params.speakerId);
    if (!speaker) return;

    const groupDsp = groupMap.get(params.dspGroupId)?.dsp ?? DEFAULT_SOURCE_DSP_CONFIG;
    const dspChain = compileDspChain(groupDsp, {
      gainDb: params.trimGainDb,
      delayMs: params.trimDelayMs + (speaker.ownDelayMs ?? 0),
      invertPolarity: params.invertPolarity,
      muted: params.muted,
    });
    if (dspChain.muted) return;

    const basis = buildOrientationMatrix({
      azimuthDeg: params.azimuthDeg,
      tiltDeg: params.tiltDeg,
      rollDeg: params.rollDeg,
    });
    const offsetWorld = localToWorldVec3(
      basis,
      (params.isAlone && speaker.soundOffsetM) || speaker.acousticCenterOffset,
    );
    const position: Vec3 = params.isAtFront
      ? params.rawPosition
      : {
          x: params.rawPosition.x + offsetWorld.x,
          y: params.rawPosition.y + offsetWorld.y,
          z: params.rawPosition.z + offsetWorld.z,
        };

    const push = (
      id: string,
      place: Vec3,
      turn: Mat3,
      balloon: DirectivityBalloon,
      levelDb: number,
    ) =>
      radiators.push({
        id,
        boxId: params.id,
        sourceId: params.sourceId,
        label: params.label,
        dspGroupId: params.dspGroupId,
        speaker,
        balloon,
        position: place,
        basis: turn,
        imagePoses: activeReflectors.map((ref) => ({
          reflectorId: ref.id,
          reflectionFactor: ref.reflectionFactor,
          pose: reflectPoseAcrossPlane(place, turn, ref),
        })),
        drive1mDbSpl: speaker.maxContinuousSpl1mDb + scene.driveOffsetDb + levelDb,
        dspChain,
        waveguideHeightM: resolveWaveguideHeightM(speaker),
      });

    const { elements } = speaker;
    if (!elements) {
      push(params.id, position, basis, speaker.balloon, 0);
      return;
    }
    elements.places.forEach(({ forwardM, upM, tiltDeg }, i) => {
      const offset = localToWorldVec3(basis, { x: forwardM, y: 0, z: upM });
      const place = {
        x: position.x + offset.x,
        y: position.y + offset.y,
        z: position.z + offset.z,
      };
      const turn = multiplyMat3(
        basis,
        buildOrientationMatrix({ azimuthDeg: 0, tiltDeg, rollDeg: 0 }),
      );
      push(`${params.id}:e${i + 1}`, place, turn, elements.balloon, elements.levelDb);
    });
  };

  for (const ps of scene.pointSources) {
    pushRadiator({
      id: ps.id,
      sourceId: ps.id,
      label: ps.name,
      speakerId: ps.speakerId,
      dspGroupId: ps.dspGroupId,
      rawPosition: ps.position,
      azimuthDeg: ps.orientation.azimuthDeg,
      tiltDeg: ps.orientation.tiltDeg,
      rollDeg: ps.orientation.rollDeg,
      trimGainDb: ps.trimGainDb,
      trimDelayMs: ps.trimDelayMs,
      invertPolarity: ps.invertPolarity,
      muted: ps.muted,
      isAlone: true,
    });

    if (ps.mirrorLeftRight && Math.abs(ps.position.y) > 1e-3) {
      pushRadiator({
        id: `${ps.id}:mirror`,
        sourceId: `${ps.id}:mirror`,
        label: formatMirroredSourceLabel(ps.name),
        speakerId: ps.speakerId,
        dspGroupId: ps.dspGroupId,
        rawPosition: { x: ps.position.x, y: -ps.position.y, z: ps.position.z },
        azimuthDeg: -ps.orientation.azimuthDeg,
        tiltDeg: ps.orientation.tiltDeg,
        rollDeg: -ps.orientation.rollDeg,
        trimGainDb: ps.trimGainDb,
        trimDelayMs: ps.trimDelayMs,
        invertPolarity: ps.invertPolarity,
        muted: ps.muted,
        isAlone: true,
      });
    }
  }

  for (const sa of scene.subArrays) {
    const cabs = expandSubwooferArray(sa, c, speakerMap.get(sa.speakerId)?.dimensionsMeters);
    for (const cab of cabs) {
      pushRadiator({
        id: cab.id,
        sourceId: sa.id,
        label: cab.label,
        speakerId: cab.speakerId,
        dspGroupId: cab.dspGroupId,
        rawPosition: cab.position,
        azimuthDeg: cab.orientation.azimuthDeg,
        tiltDeg: cab.orientation.tiltDeg,
        rollDeg: cab.orientation.rollDeg,
        trimGainDb: cab.trimGainDb,
        trimDelayMs: cab.trimDelayMs,
        invertPolarity: cab.invertPolarity,
        muted: cab.muted,
      });
    }
  }

  for (const lineArray of readLineArrays(scene)) {
    for (const twin of listLineArrayTwins(lineArray)) {
      placeLineArrayBoxes(twin, speakerMap).forEach((placed, i) => {
        const box = twin.boxes[i];
        pushRadiator({
          id: `${twin.id}:box-${i + 1}`,
          sourceId: twin.id,
          label: `${twin.name} · ${i + 1}`,
          speakerId: box.speakerId,
          dspGroupId: twin.dspGroupId,
          rawPosition: placed.position,
          azimuthDeg: placed.azimuthDeg,
          tiltDeg: placed.tiltDeg,
          rollDeg: 0,
          trimGainDb: twin.trimGainDb + (box.gainDb ?? 0),
          trimDelayMs: twin.trimDelayMs,
          invertPolarity: twin.invertPolarity,
          muted: twin.muted,
          isAtFront: true,
        });
      });
    }
  }

  return radiators;
}
