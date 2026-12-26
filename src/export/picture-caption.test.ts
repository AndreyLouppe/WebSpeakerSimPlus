// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Unit tests of `docs/parity/features/F11-picture-export.md`: AC1, AC2 and AC3. */

import { beforeAll, describe, expect, it } from 'vitest';
import { SvgCanvas } from '../../mcp/render/svg-canvas.js';
import { getDemoPresetById } from '../library/demo-presets.js';
import { DEFAULT_COLORMAP_CONFIG } from '../model/colormap-config.js';
import { activateMembers, saveCurrentSet } from '../model/object-sets.js';
import { ProjectStore } from '../model/project-store.js';
import type { AnalysisBandSelection, ProjectScene } from '../model/project-types.js';
import { resolveGridSteps } from '../physics/grid-steps.js';
import type { SimulationSnapshot } from '../physics/sim-controller.js';
import { evaluatePlanGrid, expandSceneRadiators } from '../physics/summation-solver.js';
import { evaluateVirtualMicFromRadiators } from '../physics/virtual-mic-solver.js';
import { ANALYSIS_BAND_OPTIONS } from '../ui/topbar/analysis-band-options.js';
import {
  buildPictureCaption,
  formatBandText,
  formatPictureDate,
  paintPictureCaption,
  pictureCaptionHeight,
  pictureFileName,
  scaleTicksDb,
  type PictureCaption,
  type PictureContent,
  type PictureViewId,
} from './picture-caption.js';

const CHARTS = ['magnitude', 'phase', 'group-delay', 'arrivals'] as const;
const BAND = 'Broadband Pink (A-Weighted), as before (1 tone)';
let club: PictureContent;

beforeAll(() => {
  const store = new ProjectStore({
    ...getDemoPresetById('club-cardioid-pa').createScene(),
    broadbandPrecision: 1,
  });
  const { scene } = store;
  const speakers = store.getSpeakerMap();
  const radiators = expandSceneRadiators(scene, speakers);
  const snapshot: SimulationSnapshot = {
    planGrid: evaluatePlanGrid(scene, speakers, resolveGridSteps(scene, 'fine').planStepM),
    sectionGrid: null,
    virtualMics: scene.virtualMics.map((mic) =>
      evaluateVirtualMicFromRadiators(mic, scene, radiators),
    ),
    computeTimeMs: 0,
    isRefining: false,
  };
  const now = new Date(2026, 11, 24, 15, 4);
  club = { scene, snapshot, colormap: DEFAULT_COLORMAP_CONFIG, now };
});

/** Texts drawn with 6 px per character, with their ends in CSS pixels of the view. */
function recordTexts(
  caption: PictureCaption,
  cssWidth: number,
): { text: string; left: number; right: number; y: number }[] {
  const texts: { text: string; left: number; right: number; y: number }[] = [];
  const metrics = { ascent: 0.9, descent: 0.2, measure: (text: string) => text.length };
  const face = { family: 'test', regular: metrics, bold: metrics };
  class Recorder extends SvgCanvas {
    private scaling = 1;
    override scale(x: number, y: number): void {
      this.scaling *= x;
      super.scale(x, y);
    }
    override measureText(text: string): TextMetrics {
      return { width: 6 * Array.from(text).length } as TextMetrics;
    }
    override fillText(text: string, x: number, y: number): void {
      const width = this.measureText(text).width;
      const share = { left: 0, center: 0.5, right: 1, start: 0, end: 1 }[this.textAlign];
      const left = (x - share * width) * this.scaling;
      texts.push({ text, left, right: left + width * this.scaling, y: y * this.scaling });
    }
  }
  // The canvas of the MCP server, which knows only the calls that the painters need
  const canvas = new Recorder({ sans: face, mono: face } as never);
  paintPictureCaption(canvas.asContext(), caption, cssWidth);
  return texts;
}

function expectNoCollision(texts: ReturnType<typeof recordTexts>, cssWidth: number): void {
  for (const a of texts) {
    expect(a.left, a.text).toBeGreaterThanOrEqual(0);
    expect(a.right, a.text).toBeLessThanOrEqual(cssWidth + 1e-6);
    for (const b of texts) {
      const apart = a === b || a.y !== b.y || a.right <= b.left || b.right <= a.left;
      expect(apart, `${a.text} | ${b.text}`).toBe(true);
    }
  }
}

describe('AC1: texts, ticks, names and heights', () => {
  it.each([
    [91, 112, 3, [93, 96, 99, 102, 105, 108]],
    [91, 112, 0, [93, 96, 99, 102, 105, 108]],
    [76, 112, 3, [84, 90, 96, 102, 108]],
    [101.5, 107.5, 1, [102, 103, 104, 105, 106, 107]],
    [100, 100, 3, []],
  ])('ticks from %d to %d dB, step %d', (min, max, step, ticks) => {
    expect(scaleTicksDb(min, max, step)).toEqual(ticks);
  });

  it.each([
    [{ kind: 'single', frequencyHz: 63 }, '63 Hz, pure tone'],
    [{ kind: 'single', frequencyHz: 1250, bandwidthOctaves: 1 / 3 }, '1.25 kHz, 1/3 octave'],
    [{ kind: 'single', frequencyHz: 1000, bandwidthOctaves: 1 }, '1 kHz, 1 octave'],
    [{ kind: 'single', frequencyHz: 1000, bandwidthOctaves: 3 }, '1 kHz, 3 octaves'],
    [ANALYSIS_BAND_OPTIONS[0].selection, BAND],
  ] as [AnalysisBandSelection, string][])('band %o', (bandSelection, text) => {
    const scene: ProjectScene = { ...club.scene, bandSelection };
    expect(formatBandText(scene)).toBe(text);
    const withSummation = (summation: ProjectScene['summation']): string =>
      formatBandText({ ...scene, summation });
    expect(withSummation({ mode: 'coherent', transitionHz: 250 })).toBe(text);
    expect(withSummation({ mode: 'hybrid', transitionHz: 250 })).toBe(
      `${text}, phase up to 250 Hz`,
    );
    expect(withSummation({ mode: 'power', transitionHz: 250 })).toBe(`${text}, power sum`);
  });

  it('writes the local date with two digits everywhere', () => {
    expect(formatPictureDate(new Date(2026, 11, 24, 15, 4))).toBe('2026-12-24 15:04');
    expect(formatPictureDate(new Date(2027, 0, 2, 3, 0))).toBe('2027-01-02 03:00');
  });

  it('names a precision other than the default, for a broadband band only', () => {
    const textOf = (patch: Partial<ProjectScene>): string =>
      formatBandText({ ...club.scene, ...patch });
    const NAME = 'Broadband Pink (A-Weighted)';
    expect(textOf({ broadbandPrecision: undefined })).toBe(NAME);
    expect(textOf({ broadbandPrecision: 4 })).toBe(`${NAME}, draft precision`);
    expect(
      textOf({ broadbandPrecision: 32, summation: { mode: 'power', transitionHz: 250 } }),
    ).toBe(`${NAME}, very high precision, power sum`);
    const bandSelection = { kind: 'single', frequencyHz: 1000 } as const;
    expect(textOf({ broadbandPrecision: 4, bandSelection })).toBe('1 kHz, pure tone');
  });

  it('names the file after the project, the view and the band', () => {
    expect(pictureFileName(club.scene.name, 'plan', BAND)).toBe(
      'live-club-12-mains-cardioid-subs-front-fills-plan-broadband-pink-a-weighted-as-before-1-tone.png',
    );
    expect(pictureFileName('日本', 'phase', null)).toBe('project-phase.png');
    expect(pictureFileName('日本', 'section', '日本')).toBe('project-section.png');
  });

  it('gives the height of the strip, scaled down under a narrow view', () => {
    const plan = buildPictureCaption(club, 'plan');
    const magnitude = buildPictureCaption(club, 'magnitude');
    const histogram = buildPictureCaption(club, 'histogram');
    expect(pictureCaptionHeight(plan, 461)).toBeCloseTo((91 * 461) / 480, 9);
    expect(pictureCaptionHeight(plan, 1500)).toBe(91);
    expect(pictureCaptionHeight(magnitude, 926)).toBe(78);
    expect(pictureCaptionHeight(magnitude, 700)).toBe(93);
    expect(pictureCaptionHeight(magnitude, 480)).toBe(108);
    expect(pictureCaptionHeight(magnitude, 240)).toBe(54);
    expect(pictureCaptionHeight(histogram, 926)).toBe(63);
  });
});

describe('AC2: caption of the club demo', () => {
  it('has the scale of the map and no microphone on the plan and the section', () => {
    const plan = buildPictureCaption(club, 'plan');
    expect(plan).toEqual({
      projectName: club.scene.name,
      activeTexts: [],
      viewTitle: 'Plan view',
      bandText: BAND,
      dateText: '2026-12-24 15:04',
      scale: {
        minDb: 91,
        maxDb: 112,
        unit: 'dBA',
        ticksDb: [93, 96, 99, 102, 105, 108],
        colormap: DEFAULT_COLORMAP_CONFIG,
      },
      legend: [],
      note: 'One line every 3 dB',
    });
    const section = buildPictureCaption(club, 'section');
    expect(section).toEqual({ ...plan, viewTitle: 'Side section at Y = 0.0 m' });
  });

  it('has one entry per microphone on the charts, and a band on the histogram alone', () => {
    const magnitude = buildPictureCaption(club, 'magnitude');
    expect(magnitude.viewTitle).toBe('Magnitude (dB SPL)');
    expect(magnitude.legend).toHaveLength(3);
    expect(magnitude.legend[0]).toEqual({
      color: club.scene.virtualMics[0].color,
      name: 'FOH Mix Position',
      detail: '(108.0 dBA · t₀ 36.8 ms)',
    });
    for (const view of CHARTS) {
      expect(buildPictureCaption(club, view)).toMatchObject({ bandText: null, scale: null });
      expect(buildPictureCaption(club, view).legend).toHaveLength(3);
    }
    expect(buildPictureCaption(club, 'histogram')).toMatchObject({
      bandText: BAND,
      scale: null,
      legend: [],
    });
  });

  it('follows the band with its unit', () => {
    const unitOf = (bandSelection: AnalysisBandSelection): string | undefined =>
      buildPictureCaption({ ...club, scene: { ...club.scene, bandSelection } }, 'plan').scale?.unit;
    expect(unitOf({ kind: 'single', frequencyHz: 63 })).toBe('dB');
    expect(unitOf(ANALYSIS_BAND_OPTIONS[1].selection)).toBe('dBC');
    expect(unitOf(ANALYSIS_BAND_OPTIONS[2].selection)).toBe('dBZ');
  });
});

describe('note for a reader who does not know the application', () => {
  const noteOf = (view: PictureViewId, patch: Partial<ProjectScene> = {}): string =>
    buildPictureCaption({ ...club, scene: { ...club.scene, ...patch } }, view).note;
  const bass = { bandSelection: { kind: 'single', frequencyHz: 63 } } as const;

  it('says that the microphone labels of a single band show another level', () => {
    const note = 'One line every 3 dB · microphone labels: all bands, in dBA';
    expect(noteOf('plan', bass)).toBe(note);
    expect(noteOf('section', bass)).toBe(note);
    expect(noteOf('plan', { ...bass, virtualMics: [] })).toBe('One line every 3 dB');
  });

  it('names the axes, the first arrival, the reflections and the average', () => {
    expect(noteOf('phase')).toBe('Frequency in Hz · t₀: first arrival');
    expect(noteOf('arrivals')).toBe('Level in dB, time in ms · dashed: reflections');
    expect(noteOf('histogram')).toMatch(
      /^Audience area in % · green: ±3 dB around the average, 10\d\.\d dBA$/,
    );
  });

  it('names the peak that the zoom of the magnitudes leaves out on a line of its own', () => {
    const zoomed = { ...club, magSpanMode: 'auto-30' } as const;
    const wide = { ...club, magSpanMode: 'auto-60' } as const;
    // The bass of the front row is 14 dB above its mids
    const caption = buildPictureCaption(zoomed, 'magnitude');
    expect(caption.reading).toMatch(/^Above the window: up to 13\d\.\d dB at \d+ Hz$/);
    expect(caption.legend).toEqual(buildPictureCaption(wide, 'magnitude').legend);
    expect(buildPictureCaption(wide, 'magnitude').reading).toBeUndefined();
    expect(buildPictureCaption(zoomed, 'phase').reading).toBeUndefined();
    expect(pictureCaptionHeight(caption, 900)).toBeGreaterThan(
      pictureCaptionHeight(buildPictureCaption(wide, 'magnitude'), 900),
    );
  });

  it('says how sources add up, for the curves or for the levels in the legend', () => {
    const summation = { mode: 'hybrid', transitionHz: 250 } as const;
    expect(noteOf('magnitude', { summation })).toContain('sources: phase up to 250 Hz');
    expect(noteOf('phase', { summation })).toContain('dBA: phase up to 250 Hz');
    expect(noteOf('arrivals', { summation })).toContain('dBA: phase up to 250 Hz');
  });
});

describe('AC3: texts of the strip', () => {
  const ALL: readonly PictureViewId[] = ['plan', 'section', ...CHARTS, 'histogram'];

  it.each(ALL)('shows every text in full under a view of 333 px: %s', (view) => {
    const caption = buildPictureCaption(club, view);
    const texts = recordTexts(caption, 333);
    const { projectName, viewTitle, bandText, dateText, legend, scale, note } = caption;
    expect(texts.map(({ text }) => text).sort()).toEqual(
      [
        projectName,
        dateText,
        note,
        bandText === null ? viewTitle : `${viewTitle} · ${bandText}`,
        ...legend.map(({ name, detail }) => `${name} ${detail}`),
        ...(scale ? ['91', '112 dBA', '93', '96', '99', '102', '105', '108'] : []),
      ].sort(),
    );
    expectNoCollision(texts, 333);
    const height = pictureCaptionHeight(caption, 333);
    for (const { text, y } of texts) {
      expect(y, text).toBeGreaterThan(5);
      expect(y, text).toBeLessThan(height - 5);
    }
  });

  it.each([333, 480])('cuts a project name of 120 characters alone, %d px', (cssWidth) => {
    const scene = { ...club.scene, name: 'Venue name '.repeat(11).slice(0, 120) };
    const texts = recordTexts(buildPictureCaption({ ...club, scene }, 'plan'), cssWidth);
    const cut = texts.filter(({ text }) => text.includes('…'));
    expect(cut).toHaveLength(1);
    expect(cut[0].text).toMatch(/^Venue name Venue.*…$/);
    expectNoCollision(texts, cssWidth);
  });

  it('says which sources and areas are on, on a line of its own', () => {
    const name = 'x'.repeat(60);
    const { pointSources, surfaces } = club.scene;
    const extra = Array.from({ length: 3 }, (_, i) => ({ ...surfaces[0], id: `extra-${i}` }));
    const partial = (setName: string): ProjectScene => {
      const wide = { ...club.scene, surfaces: [...surfaces, ...extra] };
      const less = activateMembers(wide, 'area', [surfaces[0].id]);
      return saveCurrentSet(
        activateMembers(less, 'source', [pointSources[0].id]),
        'source',
        setName,
      );
    };
    const caption = buildPictureCaption({ ...club, scene: partial('Tops') }, 'plan');
    expect(caption.activeTexts).toEqual(['Sources: Tops (1 of 3)', 'Areas: 1 of 4']);
    expect(buildPictureCaption(club, 'plan').activeTexts).toEqual([]);
    expect(pictureFileName('Club', 'plan', '1 kHz', caption.activeTexts)).toBe(
      'club-plan-1-khz-sources-tops-1-of-3-areas-1-of-4.png',
    );

    for (const view of ['plan', 'phase'] as const) {
      const before = pictureCaptionHeight(buildPictureCaption(club, view), 480);
      for (const cssWidth of [333, 480]) {
        const long = buildPictureCaption({ ...club, scene: partial(name) }, view);
        const texts = recordTexts(long, cssWidth);
        expect(texts.map(({ text }) => text)).toContainEqual(
          expect.stringMatching(/^Sources: x+… \(1 of 3\) · Areas: 1 of 4$/),
        );
        expectNoCollision(texts, cssWidth);
        const height = pictureCaptionHeight(long, cssWidth);
        expect(height).toBeGreaterThan((before * Math.min(480, cssWidth)) / 480);
        expect(Math.max(...texts.map(({ y }) => y))).toBeLessThan(height - 5);
      }
    }

    const twoLong = {
      ...caption,
      activeTexts: [`Sources: ${name} (1 of 2)`, `Areas: ${name} (1 of 4)`],
    };
    const texts = recordTexts(twoLong, 480);
    expect(texts.map(({ text }) => text)).toContainEqual(
      expect.stringMatching(/^Sources: x+… \(1 of 2\) · Areas: x+… \(1 of 4\)$/),
    );
    expectNoCollision(texts, 480);
  });

  it('cuts the names of a band and of a microphone, never their figures', () => {
    const scene: ProjectScene = {
      ...club.scene,
      bandSelection: { ...ANALYSIS_BAND_OPTIONS[0].selection, label: 'x'.repeat(90) } as never,
      summation: { mode: 'hybrid', transitionHz: 250 },
    };
    const section = recordTexts(buildPictureCaption({ ...club, scene }, 'section'), 333);
    expect(section.map(({ text }) => text)).toContainEqual(
      expect.stringMatching(
        /^Side section at Y = 0\.0 m · x+…, as before \(1 tone\), phase up to 250 Hz$/,
      ),
    );
    expectNoCollision(section, 333);

    const virtualMics = club.snapshot.virtualMics.map((r) => ({ ...r, micName: 'é'.repeat(80) }));
    const snapshot = { ...club.snapshot, virtualMics };
    for (const cssWidth of [333, 640, 926]) {
      const phase = recordTexts(buildPictureCaption({ ...club, snapshot }, 'phase'), cssWidth);
      const entries = phase.map(({ text }) => text).filter((text) => text.startsWith('é'));
      expect(entries).toHaveLength(3);
      for (const entry of entries) {
        expect(entry).toMatch(/^é+… \(\d+\.\d dBA · t₀ \d+\.\d ms\)$/);
      }
      expectNoCollision(phase, cssWidth);
    }
  });

  it('names the angle and the object of the section, and no X for what is not X', () => {
    const captionsOf = (scene: ProjectScene) =>
      (['section', 'level-distance'] as const).map((view) => {
        const { viewTitle, note } = buildPictureCaption({ ...club, scene }, view);
        return [viewTitle, note];
      });
    const store = new ProjectStore(club.scene);
    const [section, levels] = captionsOf(store.scene);
    expect(section[0]).toBe('Side section at Y = 0.0 m');
    expect(section[1]).not.toContain('D:');
    expect(levels[1]).toContain('distance X in m');

    store.attachSection({ kind: 'source', id: 'ps-main-l' });
    const [angled, along] = captionsOf(store.scene);
    expect(angled[0]).toBe('Side section at −12° through Main L');
    expect(angled[1]).toContain('D: distance along the section');
    expect(along[0]).toBe('Level along the section at −12° through Main L');
    expect(along[1]).toContain('distance along the section in m');
    expect(along.join()).not.toContain('X');
  });

  it('names shape and direction of a zone in the plan, and its breaks in the section', () => {
    const [floor, ...others] = club.scene.surfaces;
    const zone = { ...floor, orientationDeg: -15, breaks: [{ d: 6, z: 1 }] };
    const content = { ...club, scene: { ...club.scene, surfaces: [zone, ...others] } };
    const noteOf = (from: PictureContent, view: PictureViewId) =>
      buildPictureCaption(from, view).note;
    expect(noteOf(content, 'plan')).toBe(
      `${noteOf(club, 'plan')} · ${floor.name}: Trapezoid, turned to −15°`,
    );
    expect(noteOf(content, 'section')).toMatch(/: 16.7 % up for 6 m, then 9.1 % down for 11 m$/);
  });
});
