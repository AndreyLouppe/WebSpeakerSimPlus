// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { ProjectStore } from '../../model/project-store.js';
import { formatAnalysisButtonLabel } from './analysis-popover.js';

describe('formatAnalysisButtonLabel', () => {
  it('adds the summation between sources to the width, except the default', () => {
    const store = new ProjectStore();
    expect(formatAnalysisButtonLabel(store)).toBe('Wide');
    store.setSummation({ mode: 'power' });
    expect(formatAnalysisButtonLabel(store)).toBe('Wide · Power');
    store.setBroadbandPrecision(4);
    expect(formatAnalysisButtonLabel(store)).toBe('Wide · Draft · Power');
    // A single band has no precision to name
    store.setBandSelection({ kind: 'single', frequencyHz: 1000 });
    expect(formatAnalysisButtonLabel(store)).toBe('Tone · Power');
    store.setAnalysisBandwidth(1 / 3);
    store.setSummation({ mode: 'hybrid' });
    expect(formatAnalysisButtonLabel(store)).toBe('1/3 oct · Hybrid');
    store.setSummation({ mode: 'coherent' });
    expect(formatAnalysisButtonLabel(store)).toBe('1/3 oct');
  });
});
