// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import * as fc from 'fast-check';
import {
  DEFAULT_SOURCE_DSP_CONFIG,
  compileDspChain,
  evaluateCompiledDspAtFrequency,
  type CrossoverTopology,
} from 'stagebus/dsp';
import { describe, expect, it } from 'vitest';
import { getDemoPresetById } from '../library/demo-presets.js';
import {
  XGFB_NOTE,
  exportFilter,
  exportFilterResponse,
  formatFilterText,
  listTextLimits,
  parseFilterFile,
  planFilterImport,
  readFilterSettings,
  withFilterSettings,
  type FilterFile,
  type FilterOwner,
  type FilterSettings,
} from './filter-files.js';
import type { ProjectScene } from './project-types.js';

const { muted: _muted, ...FLAT_DSP } = DEFAULT_SOURCE_DSP_CONFIG;
const FLAT: FilterSettings = { ...FLAT_DSP, bypassed: false };
const TOPOLOGIES: readonly CrossoverTopology[] = [
  ...(['off', 'butterworth-12', 'butterworth-18', 'butterworth-24', 'butterworth-48'] as const),
  ...(['linkwitz-riley-12', 'linkwitz-riley-24', 'linkwitz-riley-48'] as const),
];

type ReadFile = Extract<FilterFile, { isRead: true }>;
function read(text: string, name?: string): ReadFile {
  const file = parseFilterFile(text, name);
  if (!file.isRead) throw new Error(file.reason);
  return file;
}
function refusal(text: string, name?: string): string {
  const file = parseFilterFile(text, name);
  if (file.isRead) throw new Error('was read');
  return file.reason;
}
/** `type hz gain q`, with `-` before a band that is off. */
const bandsOf = ({ patch }: ReadFile): string[] =>
  (patch.eqBands ?? []).map(({ enabled, type, frequencyHz, gainDb, q }) =>
    [`${enabled ? '' : '-'}${type}`, frequencyHz, gainDb, Number(q.toFixed(3))].join(' '),
  );
const levelsOf = (settings: Partial<FilterSettings>): number[] => {
  const chain = compileDspChain({ ...DEFAULT_SOURCE_DSP_CONFIG, ...settings, delayMs: 0 });
  return [25, 63, 160, 400, 1000, 2500, 6300, 16000].map((hz) => {
    const { re, im } = evaluateCompiledDspAtFrequency(chain, hz);
    return 20 * Math.log10(Math.hypot(re, im));
  });
};

/** As Room EQ Wizard writes it, with places that hold no filter. */
const REW = `Filter Settings file

Room EQ V5.20.13
Dated: 10 Mar 2024 12:00:00

Notes: Filter of the left side

Equaliser: Generic
Average 1
Filter  1: ON  PK       Fc   63.0 Hz  Gain  -5.0 dB  Q  4.00
Filter  2: ON  PK       Fc   1,250 Hz  Gain  -3.5 dB  Q  8.00
Filter  3: OFF PK       Fc   125 Hz   Gain   2.0 dB  Q  1.41
Filter  4: ON  LS       Fc   80.0 Hz  Gain   3.0 dB
Filter  5: ON  None
Filter  6: ON  Modal    Fc   45.0 Hz  Gain  -6.0 dB  Q  5.0  T60 target 300 ms
Filter  7: ON  None
`;
/** As Equalizer APO and AutoEq write it. */
const APO = [
  '# a comment',
  'Preamp: -6.2 dB',
  'Filter 1: ON LSC Fc 105 Hz Gain 5.5 dB Q 0.70',
  'Filter: ON PK Fc 2.5 kHz Gain -3 dB BW Oct 1',
  'Filter 3: ON HSC 12 dB Fc 10000 Hz Gain \u22122 dB',
  'Filter 4: ON HP Fc 30 Hz',
  'Filter 5: ON NO Fc 50 Hz',
  'Filter 6: ON LS 6dB Fc 300 Hz Gain 5 dB',
  'Filter 7: ON AP Fc 900 Hz Q 0.707',
  'Delay: 3 ms',
].join('\r\n');
/** A processor with a German keyboard: no word `Filter`, decimal comma, points for thousands. */
const COMMA = [
  '1: ON PEQ Fc 63,5 Hz Gain -4,5 dB Q 4,32',
  '2: OFF PEQ Fc 1.250 Hz Gain 3,0 dB Q 2,0',
  '3: ON HPQ Fc 90,0 Hz Q 0,7071',
  '4: ON HPQ Fc 90,0 Hz Q 0,7071',
].join('\r');

describe('texts of other programs', () => {
  it('reads a room measurement program, and names the line that it cannot read', () => {
    const file = read(REW);
    expect(bandsOf(file)).toEqual([
      'peaking 63 -5 4',
      'peaking 1250 -3.5 8',
      '-peaking 125 2 1.41',
      'lowshelf 80 3 0.707',
    ]);
    expect(file.filterCount).toBe(4);
    expect(file.leftOut).toHaveLength(1);
    expect(file.leftOut[0]).toContain('Modal');
    expect(file.notes.join()).toContain('0.71');
    expect(Object.keys(file.patch)).toEqual(['eqBands']);
  });

  it('reads an equaliser with a gain, widths in octaves and Windows line ends', () => {
    const file = read(APO);
    expect(bandsOf(file)).toEqual([
      'lowshelf 105 5.5 0.7',
      'peaking 2500 -3 1.414',
      'highshelf 10000 -2 0.707',
      'notch 50 0 30',
      'allpass 900 0 0.707',
    ]);
    expect(file.patch.gainDb).toBe(-6.2);
    expect(file.patch.highPass).toEqual({ topology: 'butterworth-12', frequencyHz: 30 });
    expect(file.leftOut).toEqual(['Filter 6: ON LS 6dB Fc 300 Hz Gain 5 dB', 'Delay: 3 ms']);
  });

  it('turns the corner of a shelf of 12 dB per octave into the middle of its slope', () => {
    const file = read(
      'Filter 1: ON LS 12dB Fc 100 Hz Gain -12 dB\nFilter 2: ON HS 12dB Fc 5000 Hz Gain 8 dB',
    );
    const [low, high] = file.patch.eqBands!;
    expect(low.frequencyHz).toBeCloseTo(141.25, 1);
    expect(high.frequencyHz).toBeCloseTo(3971.6, 1);
    expect(file.notes.join()).toContain('100 → 141.3 Hz');
  });

  it('takes the gain of the channel that has the filters, and no two devices at once', () => {
    const text =
      'Preamp: -1 dB\nChannel: L\nPreamp: -3 dB\nChannel: R\nPreamp: -6 dB\nFilter: ON PK Fc 63 Hz Gain -5 dB Q 2';
    const file = read(text);
    expect(file.patch.gainDb).toBe(-7);
    expect(file.leftOut).toEqual(['Preamp: -3 dB']);
    const line = 'Filter: ON PK Fc 63 Hz Gain -5 dB Q 2';
    expect(parseFilterFile(`Device: One\n${line}\nDevice: Two\n${line}`).isRead).toBe(false);
  });

  it('reads decimal commas, bare lines and two equal filters as one slope', () => {
    const file = read(COMMA);
    expect(bandsOf(file)).toEqual(['peaking 63.5 -4.5 4.32', '-peaking 1250 3 2']);
    expect(file.patch.highPass).toEqual({ topology: 'linkwitz-riley-24', frequencyHz: 90 });
    expect(file.filterCount).toBe(4);
  });

  it('takes a comma for thousands only where the file has points for decimals', () => {
    const fc_ = (text: string): number => read(text).patch.eqBands![0].frequencyHz;
    expect(fc_('Filter 1: ON PK Fc 12,500 Hz Gain -5.0 dB Q 4.00')).toBe(12500);
    expect(fc_('Filter 1: ON PK Fc 12,500 Hz Gain -5,0 dB Q 4,00')).toBe(12.5);
    expect(fc_('Filter 1: ON PK Fc 12.500 Hz Gain -5,0 dB Q 4,00')).toBe(12500);
    expect(fc_('Filter 1: ON PK Fc 63,5 Hz Gain -5 dB Q 4')).toBe(63.5);
  });

  it('refuses filters of two channels, which would act on top of each other', () => {
    const line = 'Filter: ON PK Fc 63 Hz Gain -5 dB Q 4';
    expect(refusal(`Channel: L\n${line}\nChannel: R\n${line}`)).toContain('several channels');
    expect(read(`Channel: L\n${line}\n${line}\nChannel: R`).filterCount).toBe(2);
  });

  it('leaves out lines with values that make no sense, and says so', () => {
    for (const line of [
      'Filter 1: ON PK Fc 63 Hz Gain dB Q 4',
      'Filter 1: ON PK Fc 63 Hz Gain -5 dB',
      'Filter 1: ON PK Fc 63 Hz Gain -5 dB Q x',
      'Filter 1: ON PK Fc 0 Hz Gain -5 dB Q 4',
      'Filter 1: ON PK Fc 63 Hz Gain -500 dB Q 4',
      'Filter 1: ON PK Fc 63 Hz Gain -5 dB Q 0',
      'Filter 1: ON PK Fc 63 Hz Gain -5 dB BW/60 20',
      'Filter 1: ON HP1 Fc 63 Hz',
      'Filter 1: ON constructor Fc 63 Hz',
    ]) {
      expect(refusal(line)).toContain('No filter of this file can be read');
      const file = read(`${line}\nFilter 2: ON PK Fc 80 Hz Gain 1 dB Q 1`);
      expect(file.leftOut).toEqual([line]);
      expect(file.filterCount).toBe(1);
    }
  });

  it('takes the first 8 of 500 filters, and says how many have no place', () => {
    const lines = Array.from(
      { length: 500 },
      (_, i) => `Filter ${i + 1}: ON PK Fc ${100 + i} Hz Gain -1.0 dB Q 4.00`,
    );
    const file = read(lines.join('\r\n'));
    expect(file.patch.eqBands).toHaveLength(8);
    expect(file.surplus).toHaveLength(492);
    const { lines: said } = planFilterImport(club(), null, file)!;
    expect(said[0]).toContain('8 filters. No room for 492 more');
    expect(said[0].length).toBeLessThan(250);
  });

  it('refuses what is no filter file, and never throws', async () => {
    expect(refusal('')).toContain('empty');
    expect(refusal(' \n\t')).toContain('empty');
    expect(refusal('Dear reader,\nFilter coffee: on sale')).toContain('No filter found');
    expect(refusal('anything', 'Tops.XGFB')).toBe(XGFB_NOTE);
    expect(refusal('x'.repeat(1_000_001))).toContain('too large');
    expect(refusal('{"format":"wss-project-v1"}')).toContain('whole project');
    expect(refusal('{"format":"other"}')).toContain('not a filter file');
    expect(refusal('{"format":')).toContain('damaged');
    await fc.assert(
      fc.property(
        fc.oneof(
          fc.string(),
          fc.json().map((s) => `{"format":"wss-filter-v1","eqBands":${s}}`),
        ),
        (text) => {
          expect(typeof parseFilterFile(text).isRead).toBe('boolean');
        },
      ),
    );
  });
});

const club = (): ProjectScene => getDemoPresetById('club-cardioid-pa').createScene();
const FULL: FilterSettings = {
  ...{ gainDb: -2.5, delayMs: 3.25, invertPolarity: true, bypassed: true },
  highPass: { topology: 'butterworth-18', frequencyHz: 92.5 },
  lowPass: { topology: 'linkwitz-riley-48', frequencyHz: 15000 },
  eqBands: [
    { id: 'x', enabled: true, type: 'peaking', frequencyHz: 63, gainDb: -5, q: 4 },
    { id: 'y', enabled: false, type: 'allpass', frequencyHz: 125.25, gainDb: 0, q: 0.707 },
    { id: 'z', enabled: true, type: 'bandpass', frequencyHz: 500, gainDb: 0, q: 0.3 },
  ],
};

describe('files of our own', () => {
  it('come back as they were, all but the mute switch', () => {
    const file = read(exportFilter('Tops', FULL));
    const eqBands = FULL.eqBands.map((band, i) => ({ ...band, id: `eq-${i + 1}` }));
    expect(file.patch).toEqual({ ...FULL, eqBands });
    expect(exportFilter('Tops', FULL)).not.toContain('muted');
    const scene = club();
    const [{ id }] = scene.dspGroups;
    const after = withFilterSettings(scene, id, file.patch);
    expect(readFilterSettings(after, id)!.settings).toEqual({ ...FULL, eqBands });
    expect(after.dspGroups[0].dsp.muted).toBe(scene.dspGroups[0].dsp.muted);
    expect(after.dspGroups.slice(1)).toEqual(scene.dspGroups.slice(1));
  });

  it('are refused as a whole when one value is wrong', () => {
    const good = JSON.parse(exportFilter('Tops', FULL)) as Record<string, unknown>;
    const wrong: Record<string, unknown>[] = [
      { gainDb: '3' },
      { gainDb: undefined },
      { delayMs: -1 },
      { invertPolarity: 1 },
      { highPass: { topology: 'x', frequencyHz: 80 } },
      { lowPass: null },
      { eqBands: {} },
      { eqBands: [...FULL.eqBands, null] },
      { eqBands: [{ ...FULL.eqBands[0], q: 0 }] },
      { bypassed: 'no' },
    ];
    for (const patch of wrong) {
      expect(refusal(JSON.stringify({ ...good, ...patch }))).toBe('This filter file is damaged.');
    }
  });

  it('as text give the same sound for every slope, and the slope itself', () => {
    for (const topology of TOPOLOGIES) {
      const settings: FilterSettings = {
        ...FULL,
        highPass: { topology, frequencyHz: 120 },
        lowPass: { topology, frequencyHz: 5000.5 },
      };
      const { patch, leftOut } = read(formatFilterText(settings));
      expect(leftOut).toEqual([]);
      if (topology !== 'off') {
        expect([patch.highPass, patch.lowPass]).toEqual([settings.highPass, settings.lowPass]);
      }
      levelsOf(patch).forEach((level, i) => expect(level).toBeCloseTo(levelsOf(settings)[i], 1));
    }
  });

  it('as text have the words of the usual programs', () => {
    const lowPass = { topology: 'linkwitz-riley-24', frequencyHz: 90 } as const;
    const text = formatFilterText({ ...FLAT, gainDb: -3, lowPass, eqBands: FULL.eqBands });
    expect(text.split('\n')).toEqual([
      'Preamp: -3.0 dB',
      'Filter 1: ON LPQ Fc 90.0 Hz Q 0.7071',
      'Filter 2: ON LPQ Fc 90.0 Hz Q 0.7071',
      'Filter 3: ON PK Fc 63.0 Hz Gain -5.0 dB Q 4.00',
      'Filter 4: OFF AP Fc 125.25 Hz Q 0.707',
      'Filter 5: ON BP Fc 500.0 Hz Q 0.30',
      '',
    ]);
    expect(formatFilterText(FLAT)).toBe('');
    expect(listTextLimits(FULL, 'tops').join(' ')).toMatch(/delay and polarity.*first order/);
    expect(listTextLimits(FLAT, 'tops')).toEqual([]);
  });

  it('as response hold the filters alone: no delay, no polarity, the gain of the global filter only', () => {
    const rows = (owner: FilterOwner): number[][] =>
      exportFilterResponse('Tops\nx', FULL, owner)
        .split('\n')
        .filter((line) => /^\d/.test(line))
        .map((line) => line.split('\t').map(Number));
    const group = rows('tops');
    expect([group[0][0], group.at(-1)![0], group.length]).toEqual([20, 20000, 480]);
    expect(group[48][0]).toBe(40);
    const chain = compileDspChain({
      ...FULL,
      muted: false,
      gainDb: 0,
      delayMs: 0,
      invertPolarity: false,
    });
    const { re, im } = evaluateCompiledDspAtFrequency(chain, 40);
    expect(group[48][1]).toBeCloseTo(20 * Math.log10(Math.hypot(re, im)), 2);
    expect(group[48][2]).toBeCloseTo((Math.atan2(im, re) * 180) / Math.PI, 1);
    expect(rows(null)[48][1]).toBeCloseTo(group[48][1] - 2.5, 2);
    const notch = {
      ...FLAT,
      eqBands: [{ ...FULL.eqBands[0], type: 'notch' as const, frequencyHz: 40 }],
    };
    expect(exportFilterResponse('n', notch, null)).not.toMatch(/Infinity|NaN/);
  });
});

describe('what an import does', () => {
  it('replaces the equaliser alone with a text of bands, and says what stays', () => {
    const scene = club();
    const [group] = scene.dspGroups;
    const file = read(REW);
    const plan = planFilterImport(scene, group.id, file)!;
    expect(plan.lines[0]).toMatch(/^4 filters\. 1 line left out: "Filter 6: ON Modal .*"\.$/);
    expect(plan.lines[1]).toContain(
      '4 EQ bands. As they are: gain, delay, polarity, high-pass, low-pass.',
    );
    const after = withFilterSettings(scene, group.id, plan.patch).dspGroups[0];
    expect(after).toEqual({ ...group, dsp: { ...group.dsp, eqBands: file.patch.eqBands } });
  });

  it('sets no delay and no polarity on the global filter, and says so', () => {
    const plan = planFilterImport(club(), null, read(exportFilter('Tops', FULL)))!;
    expect(plan.lines[1]).not.toMatch(/delay|polarity/);
    expect(plan.lines[2]).toContain('delay and polarity are left out');
    const { globalFilter } = withFilterSettings(club(), null, plan.patch);
    expect(Object.keys(globalFilter!).sort()).toEqual([
      'bypassed',
      'eqBands',
      'gainDb',
      'highPass',
      'lowPass',
    ]);
  });

  it('warns when the same correction would act twice', () => {
    const file = read(REW);
    const [group] = club().dspGroups;
    const scene = withFilterSettings(club(), group.id, file.patch);
    // The one that is off does not act
    expect(planFilterImport(scene, null, file)!.lines.at(-1)).toBe(
      `"${group.name}" already has 3 of them: they would act twice.`,
    );
    expect(planFilterImport(scene, group.id, file)!.lines.join()).not.toContain('twice');
    const global = withFilterSettings(club(), null, file.patch);
    expect(planFilterImport(global, group.id, file)!.lines.at(-1)).toContain('"Global Filter"');
  });

  it('leaves a bypass on when the file says nothing about it, and sets the one of a file', () => {
    const [{ id }] = club().dspGroups;
    const bypassed = withFilterSettings(club(), id, { bypassed: true });
    expect(withFilterSettings(bypassed, id, read(REW).patch).dspGroups[0].bypassed).toBe(true);
    const plain = read(exportFilter('Flat', FLAT));
    expect(planFilterImport(bypassed, id, plain)?.lines.join()).toContain('bypass off');
    expect('bypassed' in withFilterSettings(bypassed, id, plain.patch).dspGroups[0]).toBe(false);
    const global = withFilterSettings(club(), null, { bypassed: true });
    expect(withFilterSettings(global, null, read(REW).patch).globalFilter?.bypassed).toBe(true);
  });

  it('knows no group that is gone', () => {
    expect(planFilterImport(club(), 'gone', read(REW))).toBeNull();
    expect(readFilterSettings(club(), 'gone')).toBeNull();
  });
});
