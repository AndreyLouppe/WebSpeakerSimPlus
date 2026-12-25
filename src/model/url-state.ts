// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * URL query-string serialization and parsing for WebSpeakerSim preset, analysis band, and viewport layout state.
 */

import type { FrequencyWeighting } from 'stagebus/acoustics';
import { formatQueryString, parseSearchParams, syncBrowserQueryString } from 'stagebus/state';
import {
  BANDWIDTH_OCTAVES,
  applyBandwidth,
  matchBandwidthKey,
  resolveBandwidthOctaves,
  type BandwidthKey,
} from '../physics/analysis-bands.js';
import type { AnalysisBandSelection } from './project-types.js';

/** Workspace viewport layout arrangement (`split`, `plan`, or `section`). */
export type ViewportLayoutMode = 'split' | 'plan' | 'section';

/** Subset of workspace view state synchronized with URL query parameters. */
export interface UrlViewState {
  readonly presetId?: string;
  readonly bandSelection?: AnalysisBandSelection;
  readonly layoutMode?: ViewportLayoutMode;
}

const VALID_LAYOUTS = new Set<ViewportLayoutMode>(['split', 'plan', 'section']);
const VALID_WEIGHTINGS = new Set<FrequencyWeighting>(['A', 'C', 'Z']);

/** Parses preset, analysis band, and layout mode parameters from a URL query string. */
export function parseUrlState(search: string): UrlViewState {
  const params = parseSearchParams(search);
  const presetRaw = params.get('preset')?.trim();
  const layoutRaw = params.get('layout')?.trim() as ViewportLayoutMode | undefined;
  const bandRaw = params.get('band')?.trim();
  const weightRaw = (params.get('weighting')?.trim().toUpperCase() ?? 'A') as FrequencyWeighting;
  const shapeRaw = params.get('shape')?.trim() === 'music' ? 'music' : 'pink';

  let bandSelection: AnalysisBandSelection | undefined;
  if (bandRaw) {
    if (bandRaw === 'broadband') {
      const weighting = VALID_WEIGHTINGS.has(weightRaw) ? weightRaw : 'A';
      bandSelection = {
        kind: 'band-average',
        label: `Broadband (${shapeRaw === 'music' ? 'Music' : 'Pink'} dB${weighting})`,
        minHz: 31.5,
        maxHz: 16000,
        weighting,
        spectrumShape: shapeRaw,
      };
    } else if (bandRaw === 'sub') {
      bandSelection = {
        kind: 'band-average',
        label: 'Subband (31.5–100 Hz dBC)',
        minHz: 31.5,
        maxHz: 100,
        weighting: 'C',
        spectrumShape: 'pink',
      };
    } else {
      const hz = Number(bandRaw);
      if (Number.isFinite(hz) && hz >= 20 && hz <= 20000) {
        // An unknown `bw` has no width here, which makes a pure tone
        const octaves = BANDWIDTH_OCTAVES[params.get('bw')?.trim() as BandwidthKey];
        bandSelection = applyBandwidth({ kind: 'single', frequencyHz: hz }, octaves);
      }
    }
  }

  return {
    presetId: presetRaw && presetRaw.length > 0 ? presetRaw : undefined,
    layoutMode: layoutRaw && VALID_LAYOUTS.has(layoutRaw) ? layoutRaw : undefined,
    bandSelection,
  };
}

/** Serializes `UrlViewState` into a URL query string without leading `?` when empty. */
export function serializeUrlState(state: UrlViewState): string {
  const params = new URLSearchParams();
  if (state.presetId) {
    params.set('preset', state.presetId);
  }
  if (state.bandSelection) {
    if (state.bandSelection.kind === 'single') {
      const bandwidthKey = matchBandwidthKey(resolveBandwidthOctaves(state.bandSelection));
      // Without a code for its width, a band stays out: the address would read as a pure tone
      if (bandwidthKey) params.set('band', String(state.bandSelection.frequencyHz));
      if (bandwidthKey && bandwidthKey !== 'tone') params.set('bw', bandwidthKey);
    } else if (state.bandSelection.maxHz <= 125) {
      params.set('band', 'sub');
    } else {
      params.set('band', 'broadband');
      params.set('weighting', state.bandSelection.weighting);
      if (state.bandSelection.spectrumShape === 'music') {
        params.set('shape', 'music');
      }
    }
  }
  if (state.layoutMode && state.layoutMode !== 'split') {
    params.set('layout', state.layoutMode);
  }
  return formatQueryString(params);
}

/** Replaces the current browser URL query string using `serializeUrlState(state)`. */
export function replaceBrowserUrlState(state: UrlViewState): void {
  syncBrowserQueryString(serializeUrlState(state), 'replace');
}
