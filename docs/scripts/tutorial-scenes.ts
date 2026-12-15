// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Captures the 10 annotated step-by-step WebSpeakerSim tutorial screenshots across Tutorials 02 & 06
 * (`docs/tutorials/images/t02*.png` and `t06*.png`) using Markdown-embedded `[data-doc-region]`
 * crops, Top-Layer SVG callouts, and deterministic worker readiness gates.
 */

import { expect, type Browser } from '@playwright/test';
import { createRetinaPage, type SceneCapturer } from 'stagebus/doc-tools';
import { WssPageDriver } from '../../tests/e2e/wss-page-driver.ts';

export const TUTORIAL_SCENE_IDS = [
  't02-01-dsp-group-eq-handles',
  't02-02-club-mic-alignment',
  't02-03-csa-enclosure-schedule',
  't02-04-scene-file-save-popover',
  't02-05-main-aiming-and-heatmap',
  't06-01-custom-raked-balcony-zones',
  't06-02-outdoor-endfire-delay-ring',
  't06-03-acoustic-ruler-delay-check',
  't06-04-venue-bounds-and-slice',
  't06-05-delay-ring-handoff-alignment',
] as const;

export interface CaptureTutorialParams {
  readonly browser: Browser;
  readonly wssUrl: string;
  readonly capturer: SceneCapturer;
}

export async function captureTutorialScenes({
  browser,
  wssUrl,
  capturer,
}: CaptureTutorialParams): Promise<void> {
  console.log('Capturing 10 annotated step-by-step WebSpeakerSim tutorial screenshots...');

  // Tutorial 02 — Scene File Save Popover, Main Aiming + Heatmap Popover, CSA Schedule, Mic Alignment & EQ Handles
  {
    const { context, page } = await createRetinaPage(browser);
    const wss = new WssPageDriver(page);
    await wss.goto(wssUrl);

    // t02-04: Open Scene & Project File Popover (Cmd/Ctrl+S direct .json save, Open .json, Saved Projects)
    await wss.byTestId('btn-scene-popover').click();
    await expect(wss.byTestId('preset-select')).toBeVisible();
    await wss.waitForUiSettled();
    await capturer.capture('t02-04-scene-file-save-popover', page);
    await wss.byTestId('btn-scene-popover').click();
    await wss.waitForUiSettled();

    // t02-05: Main L Selected + SPL Heatmap & Contours Popover Open (Auto ±6 dB, 2 dB contours)
    await wss.selectPointSource('ps-main-l');
    await wss.setColormapRange('auto-12');
    await wss.setIsolineStep(2);
    await wss.byTestId('btn-heatmap-popover').click();
    await expect(wss.byTestId('colormap-range-select')).toBeVisible();
    await wss.waitForUiSettled();
    await capturer.capture('t02-05-main-aiming-and-heatmap', page);
    await wss.byTestId('btn-heatmap-popover').click();
    await wss.waitForUiSettled();

    // t02-03: CSA Subwoofer Array Designer + Generated Enclosure Schedule
    await wss.setColormapRange('auto-36');
    await wss.setIsolineStep(3);
    await wss.selectBand('hz-63');
    await wss.selectSubArray('sa-center-cardioid');
    await wss.setSubArrayMode('cardioid-csa');
    await wss.applyQuarterWaveSpacing();
    await wss.waitForUiSettled();
    await capturer.capture('t02-03-csa-enclosure-schedule', page);

    // t02-02: Live Club Virtual Mic Phase & Auto Time-Alignment
    await wss.selectBand('pink-A');
    await wss.setColormapRange('auto-21');
    await wss.selectVirtualMic('mic-foh');
    await wss.selectChartTab('phase');
    await wss.applyAutoTimeAlignment({
      referenceGroupId: 'grp-subs',
      targetGroupId: 'grp-mains',
    });
    await wss.dismissToast();
    await wss.waitForUiSettled();
    await capturer.capture('t02-02-club-mic-alignment', page);

    // t02-01: Chart + DSP Group Inspector with 3 interactive EQ handles
    await wss.selectChartTab('magnitude');
    await wss.selectFirstDspGroup();
    await wss.addEqBand();
    await wss.addEqBand();
    await wss.addEqBand();
    await wss.waitForUiSettled();
    await capturer.capture('t02-01-dsp-group-eq-handles', page);

    await context.close();
  }

  // Tutorial 06 — Venue Bounds, Multi-Zone Balcony, Outdoor End-Fire, Acoustic Ruler & Delay-Ring Handoff
  {
    const { context, page } = await createRetinaPage(browser);
    const wss = new WssPageDriver(page);
    await wss.goto(wssUrl);

    await wss.selectVenuePreset('theater-raked-balcony');
    await wss.dismissToast();
    await wss.selectEnvironment();
    await wss.waitForUiSettled();
    await capturer.capture('t06-04-venue-bounds-and-slice', page);

    await wss.selectSurface('surf-balcony');
    await wss.waitForUiSettled();
    await capturer.capture('t06-01-custom-raked-balcony-zones', page);

    await wss.selectVenuePreset('festival-endfire-delays');
    await wss.dismissToast();
    await wss.selectSubArray('sa-endfire-c');
    await wss.waitForUiSettled();
    await capturer.capture('t06-02-outdoor-endfire-delay-ring', page);

    await wss.setViewportLayout('plan');
    await wss.waitForUiSettled();
    await wss.dragAcousticRulerOnPlan({ x: 0.36, y: 0.4 }, { x: 0.52, y: 0.38 });
    await wss.waitForUiSettled();
    await capturer.capture('t06-03-acoustic-ruler-delay-check', page);
    await wss.releaseAcousticRuler();

    // t06-05: Delay Ring Handoff Virtual Mic Arrivals Stem Plot + Auto Time-Alignment
    await wss.setViewportLayout('split');
    await wss.selectVirtualMic('mic-rear');
    await wss.selectChartTab('arrivals');
    await wss.applyAutoTimeAlignment({
      referenceGroupId: 'grp-mains',
      targetGroupId: 'grp-delays',
    });
    await wss.dismissToast();
    await wss.waitForUiSettled();
    await capturer.capture('t06-05-delay-ring-handoff-alignment', page);

    await context.close();
  }
}
