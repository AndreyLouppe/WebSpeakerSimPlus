// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * State of the panel `Auto splay…` of a line array, kept by the application: choices, the run that goes on,
 * and its result as long as it is true.
 */

import { readActiveGlobalFilter, readGroupDsp } from '../model/filter-chain.js';
import { readLineArrays } from '../model/line-arrays.js';
import type { ProjectStore } from '../model/project-store.js';
import type { AudienceSurface, LineArrayInstance } from '../model/project-types.js';
import { AutoSplayRunner } from '../physics/auto-splay-runner.js';
import { listSplayPlaces, type SplayProposal, type SplayStrategy } from '../physics/auto-splay.js';
import { findSplayObstacle, listSplayRemarks } from '../physics/splay-texts.js';

/** What the lower part of the panel shows. */
export type SplayPhase =
  /** `note`: what became of the last run or result, '' for nothing. */
  | { readonly kind: 'ready'; readonly note: string }
  | { readonly kind: 'running'; readonly percent: number }
  | {
      readonly kind: 'done';
      readonly present: LineArrayInstance;
      readonly proposal: SplayProposal;
      readonly remarks: readonly string[];
    };

/** What the user can choose. */
export interface SplayChoice {
  readonly strategy: SplayStrategy;
  readonly keepTilt: boolean;
  /** Zones without a tick, of this array in this project: a zone that is added later has one. */
  readonly leftOutZoneIds: readonly string[];
}

/** Steps of the progress that are shown: each one renders the inspector again. */
const PERCENT_STEP = 5;
const READY: SplayPhase = { kind: 'ready', note: '' };
const APPLIED =
  'Applied, one step to undo. Now look at the map: 1, 2, 4 and 8 kHz, then 100 to 500 Hz, each in 1/3 octave.';

/** One panel at a time, for one array. */
export class AutoSplaySession {
  public choice: SplayChoice = { strategy: 'free', keepTilt: false, leftOutZoneIds: [] };

  private openId: string | null = null;
  /** The project and array that the areas without a tick were chosen for. */
  private choiceFor = '';
  private state: SplayPhase = READY;
  /** What the run, the result or the note after `Apply` is based on. */
  private basis: readonly Basis[] = [];

  /** `onChange` is called when the panel has to be shown again. */
  constructor(
    private readonly store: ProjectStore,
    private readonly onChange: () => void,
    private readonly runner: AutoSplayRunner = new AutoSplayRunner(),
  ) {}

  public get phase(): SplayPhase {
    return this.state;
  }

  public isOpenFor(arrayId: string): boolean {
    return this.openId === arrayId;
  }

  public open(arrayId: string): void {
    this.runner.stop();
    this.openId = arrayId;
    this.startChoiceFor(arrayId);
    this.show(READY);
  }

  /** Stops a run and forgets a result. */
  public close(): void {
    this.runner.stop();
    this.openId = null;
    this.show(READY);
  }

  /** A result belongs to the choice that it was calculated with. */
  public choose(patch: Partial<SplayChoice>): void {
    this.choice = { ...this.choice, ...patch };
    this.runner.stop();
    this.show(this.state.kind === 'done' ? ready('Changed: calculate again.') : READY);
  }

  public stop(): void {
    this.runner.stop();
    this.show(ready('Stopped. Nothing is changed.'));
  }

  public discard(): void {
    this.show(READY);
  }

  /** The zones that the axis of `array` crosses. */
  public listZones(array: LineArrayInstance): AudienceSurface[] {
    const { scene } = this.store;
    return scene.surfaces.filter(({ id }) => listSplayPlaces(scene, array, [id]).length > 0);
  }

  /** Why `Calculate` would find nothing, null when it can. */
  public findObstacle(array: LineArrayInstance): string | null {
    const zoneIds = this.chosenZoneIds(array);
    if (zoneIds.length === 0 && this.listZones(array).length > 0) return 'Tick a zone';
    const { scene } = this.store;
    return findSplayObstacle(scene, array, this.store.getSpeakerMap(), {
      ...this.choice,
      zoneIds,
    });
  }

  public async calculate(): Promise<void> {
    const present = this.findArray();
    if (!present || this.findObstacle(present) !== null) return;
    const { scene } = this.store;
    const speakers = this.store.getSpeakerMap();
    this.basis = this.readBasis(present);
    this.show({ kind: 'running', percent: 0 });
    const options = { ...this.choice, zoneIds: this.chosenZoneIds(present) };
    const outcome = await this.runner.run(scene, present, speakers, options, (share) => {
      const percent = PERCENT_STEP * Math.floor((100 * share) / PERCENT_STEP);
      if (this.state.kind === 'running' && percent > this.state.percent) {
        this.show({ kind: 'running', percent });
      }
    });
    // Who stopped the run has said what is shown now
    if (outcome.kind === 'stopped') return;
    if (outcome.kind === 'failed') {
      this.show(ready(`Not calculated: ${outcome.message}`));
      return;
    }
    const { proposal } = outcome;
    this.show(
      proposal
        ? {
            kind: 'done',
            present,
            proposal,
            remarks: listSplayRemarks(scene, present, speakers, proposal, options),
          }
        : ready('No audience zone on the axis of this array'),
    );
  }

  /** Tilt and angles only, on the array as it is now: it may have been muted or renamed meanwhile. */
  public apply(): void {
    this.checkBasis();
    const { state } = this;
    const array = this.findArray();
    if (state.kind !== 'done' || !array) return;
    const { tiltDeg, boxes } = state.proposal.array;
    this.basis = [];
    this.show(ready(APPLIED));
    this.store.updateLineArray(array.id, {
      tiltDeg,
      boxes: array.boxes.map((box, i) => ({ ...box, splayDeg: boxes[i].splayDeg })),
    });
    const applied = this.findArray();
    if (applied) this.basis = this.readBasis(applied);
  }

  /** To be called at every change of the store: stops a run, and drops a result, that no longer count. */
  public check(): void {
    if (this.openId === null) return;
    this.startChoiceFor(this.openId);
    if (!this.findArray()) {
      this.close();
      return;
    }
    const { selectedEntity, selectedObjects } = this.store;
    const isSelected =
      selectedEntity?.kind === 'line-array' &&
      selectedEntity.id === this.openId &&
      selectedObjects.length === 1;
    if (!isSelected && this.state.kind === 'running') {
      this.runner.stop();
      this.show(ready('Stopped: something else was selected.'));
      return;
    }
    this.checkBasis();
  }

  private checkBasis(): void {
    const array = this.findArray();
    const { state } = this;
    if (!array || (state.kind === 'ready' && state.note !== APPLIED)) return;
    const now = this.readBasis(array);
    const changed = this.basis.find(({ json }, i) => json !== now[i].json);
    if (!changed) return;
    if (state.kind === 'ready') {
      // Undone, or adjusted by hand
      this.show(READY);
      return;
    }
    this.runner.stop();
    this.show(ready(`${changed.name} changed: calculate again.`));
  }

  /** All areas are on for another array, and in another project, whose areas may have the same ids. */
  private startChoiceFor(arrayId: string): void {
    const key = `${this.store.projectKey}/${arrayId}`;
    if (key === this.choiceFor) return;
    this.choiceFor = key;
    this.choice = { ...this.choice, leftOutZoneIds: [] };
  }

  private show(state: SplayPhase): void {
    this.state = state;
    this.onChange();
  }

  private findArray(): LineArrayInstance | undefined {
    return readLineArrays(this.store.scene).find(({ id }) => id === this.openId);
  }

  private chosenZoneIds(array: LineArrayInstance): string[] {
    const { leftOutZoneIds } = this.choice;
    return this.listZones(array)
      .map(({ id }) => id)
      .filter((id) => !leftOutZoneIds.includes(id));
  }

  /** Everything that the figures depend on, by the name under which it is reported. */
  private readBasis(array: LineArrayInstance): Basis[] {
    const { scene } = this.store;
    const { position, azimuthDeg, tiltDeg, setup, boxes, trimGainDb, dspGroupId } = array;
    const group = scene.dspGroups.find(({ id }) => id === dspGroupId);
    const speakers = this.store.getSpeakerMap();
    const zones = scene.surfaces.filter(({ role, enabled }) => enabled && role === 'audience');
    const used = [...new Set(boxes.map(({ speakerId }) => speakerId))];
    return [
      ['The array', [position, azimuthDeg, tiltDeg, setup, boxes, trimGainDb]],
      ['An audience zone', zones.map((zone) => ({ ...zone, name: '' }))],
      ['The DSP group', [dspGroupId, group && readGroupDsp(group)]],
      ['The global filter', readActiveGlobalFilter(scene)],
      ['The air or the drive level', [scene.atmosphere, scene.driveOffsetDb]],
      ['A loudspeaker', used.map((id) => identify(speakers.get(id)))],
    ].map(([name, value]) => ({ name: String(name), json: JSON.stringify(value) }));
  }
}

interface Basis {
  readonly name: string;
  readonly json: string;
}

function ready(note: string): SplayPhase {
  return { kind: 'ready', note };
}

const identities = new WeakMap<object, number>();
let identityCount = 0;

/** A loudspeaker never changes, it is replaced: its data would make a text of megabytes. */
function identify(speaker: object | undefined): number {
  if (!speaker) return 0;
  const known = identities.get(speaker) ?? ++identityCount;
  identities.set(speaker, known);
  return known;
}
