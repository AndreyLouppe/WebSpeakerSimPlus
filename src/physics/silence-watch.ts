// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Finds out that a calculation has stopped answering. Counts beats, not time: a page that slept, was in the
 * background or was busy itself has heard nothing either, and its timers come late.
 */

const BEAT_MS = 1000;
/** Silence of ten seconds. */
const MAX_SILENT_BEATS = 10;

const isInBackground = (): boolean => typeof document !== 'undefined' && document.hidden;

/** Calls `onSilence` once for each silence, between `start` and `stop`. */
export class SilenceWatch {
  private timer: ReturnType<typeof setInterval> | null = null;
  private silentBeats = 0;

  constructor(private readonly onSilence: () => void) {}

  public start(): void {
    this.stop();
    this.timer = setInterval(() => this.beat(), BEAT_MS);
  }

  /** Something came from the calculation. */
  public hear(): void {
    this.silentBeats = 0;
  }

  public stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.silentBeats = 0;
  }

  private beat(): void {
    if (isInBackground()) {
      this.silentBeats = 0;
      return;
    }
    this.silentBeats++;
    if (this.silentBeats === MAX_SILENT_BEATS) this.onSilence();
  }
}
