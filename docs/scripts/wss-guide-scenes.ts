// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Captures the 9 WebSpeakerSim reference screenshots (`docs/images/01..09*.png`)
 * using Markdown-defined `[data-doc-region]` crops and zero `sleep()` timers.
 */

import type { Browser } from '@playwright/test';
import { createRetinaPage, type SceneCapturer } from 'stagebus/doc-tools';
import { WssPageDriver } from '../../tests/e2e/wss-page-driver.ts';

export const WSS_GUIDE_SCENE_IDS = [
  'wss-guide-01-workspace-overview',
  'wss-guide-02-mains-4khz-gap',
  'wss-guide-03-frontfills-histogram',
  'wss-guide-04-subs-broadside-63hz',
  'wss-guide-05-subs-cardioid-63hz',
  'wss-guide-06-virtual-mic-alignment',
  'wss-guide-07-speaker-spec-builder',
  'wss-guide-08-zone-and-env-inspectors',
  'wss-guide-09-speaker-file-import',
  'wss-guide-10-build-from-plan',
  'wss-guide-11-build-a-top',
] as const;

export interface CaptureWssGuideParams {
  readonly browser: Browser;
  readonly wssUrl: string;
  readonly capturer: SceneCapturer;
}

const SAMPLE_PLAN = {
  'plan-name': 'My 18 inch reflex',
  'plan-model': '18 inch, 8 ohm',
  'plan-fsHz': '35',
  'plan-reOhm': '5',
  'plan-sdCm2': '1225',
  'plan-blTm': '25.8',
  'plan-mmsG': '210',
  'plan-leMh': '1.35',
  'plan-powerW': '1200',
  'plan-ohm': '8',
  'plan-xmaxMm': '9.5',
  'plan-volume': '180',
  'plan-portArea': '12 x 42',
  'plan-portLength': '25',
  'plan-width': '60',
  'plan-height': '70',
  'plan-depth': '70',
  'plan-low-hz': '40',
  'plan-high-hz': '140',
} as const;

const SAMPLE_TOP = {
  'plan-name': 'My 12 inch top',
  'way0-model': '12 inch, 8 ohm',
  'way0-db': '97',
  'way0-from': '70',
  'way0-to': '3000',
  'way0-powerW': '400',
  'way0-ohm': '8',
  'way0-opening': 'ø26',
  'way0-height': '20',
  'way1-model': '1 inch on a 90° x 60° horn',
  'way1-db': '107',
  'way1-from': '1000',
  'way1-to': '18000',
  'way1-powerW': '80',
  'way1-ohm': '8',
  'way1-across': '90',
  'way1-up-down': '60',
  'way1-height': '48',
  'plan-crossover-0': '1600',
  'plan-width': '35',
  'plan-height': '60',
  'plan-depth': '35',
} as const;

const SAMPLE_CLF_TEXT = [
  '<CABINET> Touring 90x40 Constant-Directivity Horn',
  '<MANUFACTURER> Studio Acoustic Labs',
  '<SENSITIVITY> 99 100 100',
  '<MAXSPL> 134',
  '<FREQ> 500 2000 8000',
  '<HORIZONTAL>',
  '0 0 0 0',
  '45 -6 -6 -7',
  '90 -18 -20 -22',
  '<VERTICAL>',
  '0 0 0 0',
  '20 -6 -6 -7',
  '90 -20 -22 -24',
  '<END>',
].join('\n');

export async function captureWssGuideScenes({
  browser,
  wssUrl,
  capturer,
}: CaptureWssGuideParams): Promise<void> {
  console.log('Capturing WebSpeakerSim reference screenshots...');

  // 01..05 — Live Club venue workflow
  {
    const { context, page } = await createRetinaPage(browser);
    const wss = new WssPageDriver(page);
    await wss.goto(wssUrl);

    await wss.selectPointSource('ps-main-l');
    await wss.waitForUiSettled();
    await capturer.capture('wss-guide-01-workspace-overview', page);

    await wss.togglePointSourceMute('ps-fill-l');
    await wss.selectBand('hz-4000');
    await wss.setIsolineStep(0);
    await wss.toggleSteppedColormap();
    await wss.selectPointSource('ps-main-l');
    await wss.waitForUiSettled();
    await capturer.capture('wss-guide-02-mains-4khz-gap', page);

    await wss.togglePointSourceMute('ps-fill-l');
    await wss.toggleSteppedColormap();
    await wss.selectBand('pink-A');
    await wss.setColormapRange('auto-12');
    await wss.setIsolineStep(2);
    await wss.selectChartTab('histogram');
    await wss.waitForUiSettled();
    await capturer.capture('wss-guide-03-frontfills-histogram', page);

    await wss.setColormapRange('auto-36');
    await wss.setIsolineStep(3);
    await wss.selectChartTab('magnitude');
    await wss.selectBand('hz-63');
    await wss.selectSubArray('sa-center-cardioid');
    await wss.setSubArrayMode('broadside');
    await wss.waitForUiSettled();
    await capturer.capture('wss-guide-04-subs-broadside-63hz', page);

    await wss.setSubArrayMode('cardioid-csa');
    await wss.applyQuarterWaveSpacing();
    await wss.waitForUiSettled();
    await capturer.capture('wss-guide-05-subs-cardioid-63hz', page);

    await context.close();
  }

  // 06..09 — Raked Auditorium Alignment, Zone/Environment Inspectors, Spec Builder & Import Modal
  {
    const { context, page } = await createRetinaPage(browser);
    const wss = new WssPageDriver(page);
    await wss.goto(wssUrl);

    await wss.selectVenuePreset('theater-raked-balcony');
    await wss.selectVirtualMic('mic-balcony');
    await wss.selectChartTab('phase');
    await wss.applyAutoTimeAlignment({
      referenceGroupId: 'grp-proscenium',
      targetGroupId: 'grp-balcony-fills',
    });
    await wss.dismissToast();
    await wss.waitForUiSettled();
    await capturer.capture('wss-guide-06-virtual-mic-alignment', page);

    await wss.selectEnvironment();
    await wss.waitForUiSettled();
    await capturer.capture('wss-guide-08-zone-and-env-inspectors', page);

    await wss.openSpeakerLibraryModal();
    await wss.byTestId('tab-spec-builder').click();
    await wss.waitForUiSettled();
    await capturer.capture('wss-guide-07-speaker-spec-builder', page);

    await wss.byTestId('tab-plan').click();
    for (const [id, text] of Object.entries(SAMPLE_PLAN)) await wss.byTestId(id).fill(text);
    await wss.byTestId('plan-type').scrollIntoViewIfNeeded();
    await wss.waitForUiSettled();
    await capturer.capture('wss-guide-10-build-from-plan', page);

    await wss.byTestId('plan-kind').selectOption('top');
    for (const [id, text] of Object.entries(SAMPLE_TOP)) await wss.byTestId(id).fill(text);
    await wss.byTestId('way0').scrollIntoViewIfNeeded();
    await wss.waitForUiSettled();
    await capturer.capture('wss-guide-11-build-a-top', page);

    await wss.byTestId('tab-import-file').click();
    await wss.byTestId('speaker-file-input').setInputFiles({
      name: 'touring-90x40.clf',
      mimeType: 'text/plain',
      buffer: Buffer.from(SAMPLE_CLF_TEXT, 'utf8'),
    });
    await wss.waitForUiSettled();
    await capturer.capture('wss-guide-09-speaker-file-import', page);

    await context.close();
  }
}
