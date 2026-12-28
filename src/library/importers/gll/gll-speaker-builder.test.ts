// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT
// Ported from gll-tools (https://github.com/cwBudde/gll-tools), Copyright (c) Christian-W. Budde (MIT)

import { describe, expect, it } from 'vitest';
import type { ProjectScene } from '../../../model/project-types.js';
import { createEmptyScene } from '../../../model/zone-test-scene.js';
import { sampleDirectivityBalloon } from '../../../physics/directivity-balloon.js';
import { expandSceneRadiators } from '../../../physics/radiator-expander.js';
import { evaluateVirtualMic } from '../../../physics/virtual-mic-solver.js';
import { resolveLineHeightM } from '../../../physics/waveguide.js';
import { deserializeSpeakerFromJson, serializeSpeakerToJson } from '../frd-importer.js';
import type {
  GllBoxType,
  GllContainer,
  GllFilterGroup,
  GllSourceDefinitionItem,
  GllSourceDrive,
} from './gll-container-parser.js';
import { GllSystemType } from './gll-container-parser.js';
import { GllSymmetryType } from './gll-spectrum-parser.js';
import { buildSpeakersFromGllContainer } from './gll-speaker-builder.js';

const RAD = Math.PI / 180;
const BANDS = 30;
const definition = { bandsPerOctave: 3, startFreqHz: 25, pointCount: BANDS };
const hzOf = (band: number) => 25 * 2 ** (band / 3);
const flat = (db: number, delaySec = 0) => ({
  definition,
  levelDb: new Float64Array(BANDS).fill(db),
  phaseRad: new Float64Array(BANDS),
  delaySec,
});

const DRIVE = {
  maxVoltage: 2.83,
  isLevelCompensated: true,
  isDelayCompensated: true,
  measuredVoltage: 2.83,
  measuredDistanceM: 1,
  measuredGainDb: 35,
};

/** −6 dB at `leftDeg` on meridian 0, `rightDeg` on 180, `verticalDeg` on 90 and 270. */
function makeSource(
  key: string,
  [leftDeg, rightDeg, verticalDeg]: readonly [number, number, number],
  more: Partial<GllSourceDefinitionItem> = {},
): GllSourceDefinitionItem {
  const responses = [];
  for (let mer = 0; mer < 360; mer += 10) {
    for (let par = 0; par <= 180; par += 5) {
      if (mer > 0 && (par === 0 || par === 180)) continue;
      const side = Math.cos(mer * RAD) >= 0 ? leftDeg : rightDeg;
      const halfDeg = side * Math.cos(mer * RAD) ** 2 + verticalDeg * Math.sin(mer * RAD) ** 2;
      responses.push(flat(Math.max(-40, -6 * (par / halfDeg) ** 2)));
    }
  }
  return {
    key,
    label: key,
    companyLabel: 'Maker',
    description: '',
    nominalBandwidthFromHz: 60,
    nominalBandwidthToHz: 18000,
    dataType: 1,
    balloonData: {
      flags: 0,
      angularResolution: {
        symmetry: GllSymmetryType.None,
        frontHalfOnly: false,
        meridianStepDeg: 10,
        parallelStepDeg: 5,
      },
      responseCount: responses.length,
      responseVersion: 1,
      responses,
    },
    onAxisLevelDb: 0,
    onAxisSpectrum: flat(100, 0.0125),
    drive: DRIVE,
    ...more,
  };
}

/** Sources at `[x, y, z, H, V]` of the file: x to the left, −y forward, angles in degrees. */
function makeBox(
  sourceDefKey: string,
  places: readonly (readonly [number, number, number, number, number])[],
  more: Partial<GllBoxType> = {},
): GllBoxType {
  return {
    label: 'Box',
    key: 'box',
    sourcePlacements: places.map(([x, y, z, h, v], i) => ({
      label: `S${i}`,
      key: `s${i}`,
      sourceDefKey,
      position: { x, y, z },
      anglesRad: { x: h * RAD, y: v * RAD, z: 0 },
    })),
    inputConfigs: [],
    caseGeometry: null,
    referencePoint: { x: 0, y: 0, z: 0 },
    weightKg: 50,
    horizontalOpeningDeg: 0,
    verticalOpeningDeg: 0,
    ...more,
  };
}

const makeContainer = (
  sourceDefinitions: readonly GllSourceDefinitionItem[],
  boxTypes: readonly GllBoxType[],
  filterGroups: readonly GllFilterGroup[] = [],
): GllContainer => ({
  formatVersion: 6,
  subVersion: 0,
  label: 'Series',
  key: 'series',
  systemType: GllSystemType.LineArray,
  company: 'Maker',
  infoText: '',
  copyrightText: '',
  websiteText: '',
  enableForSubArrays: false,
  boxTypes,
  connectors: [],
  sourceDefinitions,
  filterGroups,
});

const build = (...args: Parameters<typeof makeContainer>) =>
  buildSpeakersFromGllContainer(makeContainer(...args), 'series.gll');

/** The input of a box, through the filter `cut` to its source. */
const LINKED_TO_CUT: Partial<GllBoxType> = {
  inputConfigs: [
    {
      label: 'A',
      key: 'a',
      inputs: [
        {
          label: 'A',
          ratedImpedanceOhms: 8,
          sourceLinks: [{ sourceKey: 's0', filterGrpKey: 'cut' }],
        },
      ],
    },
  ],
};

const makeGainGroup = (gainDb: number): GllFilterGroup => ({
  label: 'cut',
  key: 'cut',
  filters: [
    {
      label: 'cut',
      key: 'cut',
      bank: {
        bypass: false,
        invertPolarity: false,
        muteInput: false,
        gainDb,
        delaySec: 0,
        filters: [],
      },
    },
  ],
});

const SLICES = [
  [0, -0.5, 0.31, 0, 3],
  [0, -0.5, 0.2, 0, 0],
  [0, -0.5, 0.09, 0, -3],
] as const;

describe('loudspeakers out of a GLL file', () => {
  it('keeps the wide side of a lopsided horn on the left and its height upright', () => {
    const [box] = build([makeSource('horn', [55, 35, 15])], [makeBox('horn', [[0, 0, 0, 0, 0]])]);
    const at = (polar: number, meridian: number) =>
      sampleDirectivityBalloon(box.balloon, polar, meridian, 2000).magnitudeDb -
      sampleDirectivityBalloon(box.balloon, 0, 0, 2000).magnitudeDb;
    expect(at(55, 0)).toBeCloseTo(-6, 1);
    expect(at(35, 180)).toBeCloseTo(-6, 1);
    expect(at(15, 90)).toBeCloseTo(-6, 1);
    expect(at(15, 270)).toBeCloseTo(-6, 1);
  });

  it('turns a source that points backwards or up', () => {
    const [back] = build(
      [makeSource('horn', [40, 40, 40])],
      [makeBox('horn', [[0, 0, 0, 180, 0]])],
    );
    const [up] = build([makeSource('horn', [40, 40, 40])], [makeBox('horn', [[0, 0, 0, 0, 30]])]);
    const level = (box: typeof back, polar: number, meridian: number) =>
      sampleDirectivityBalloon(box.balloon, polar, meridian, 2000).magnitudeDb;
    expect(level(back, 180, 0) - level(back, 0, 0)).toBeGreaterThan(30);
    expect(level(up, 30, 90) - level(up, 0, 0)).toBeCloseTo(3.4, 0);
    expect(level(up, 0, 0) - level(up, 30, 270)).toBeGreaterThan(8);
  });

  it('takes the maximum level from the file and says when there is none', () => {
    const place = [makeBox('horn', [[0, 0, 0, 0, 0]])];
    const [known] = build([makeSource('horn', [40, 40, 40])], place);
    const [unknown] = build([makeSource('horn', [40, 40, 40], { drive: null })], place);
    expect(known.maxContinuousSpl1mDb).toBeCloseTo(135, 1);
    expect(known.importNotes?.join()).not.toContain('maximum');
    expect(known.passbandHz).toEqual({ low3dB: 60, high3dB: 18000 });
    expect(unknown.importNotes).toContain('No maximum level in the file: estimated.');
  });

  it('leaves the voltage of the measurement aside when the file does not compensate the level', () => {
    const drive = { ...DRIVE, maxVoltage: 28.284, measuredVoltage: 1, measuredGainDb: 0 };
    const place = [makeBox('horn', [[0, 0, 0, 0, 0]])];
    const levelOf = (isLevelCompensated: boolean): number =>
      build(
        [makeSource('horn', [40, 40, 40], { drive: { ...drive, isLevelCompensated } })],
        place,
      )[0].maxContinuousSpl1mDb;
    expect(levelOf(true)).toBeCloseTo(100 + 29, 0);
    expect(levelOf(false)).toBeCloseTo(100 + 20, 0);
  });

  it('takes the level to 1 m, and lets the input rise by what a filter keeps from the source', () => {
    const levelOf = (more: Partial<GllSourceDrive>, groups: GllFilterGroup[] = []): number => {
      const box = makeBox('horn', [[0, 0, 0, 0, 0]], groups.length > 0 ? LINKED_TO_CUT : {});
      const horn = makeSource('horn', [40, 40, 40], { drive: { ...DRIVE, ...more } });
      return build([horn], [box], groups)[0].maxContinuousSpl1mDb;
    };
    const plain = levelOf({});
    expect(levelOf({ measuredDistanceM: 4 }) - plain).toBeCloseTo(12, 0);
    // A gain in the filter lowers the input as much as it lifts the sound: the maximum stays
    expect(levelOf({}, [makeGainGroup(10)])).toBeCloseTo(plain, 1);
    expect(levelOf({}, [makeGainGroup(-6)])).toBeCloseTo(plain, 1);
  });

  it('brings sources measured with different voltages to one balance', () => {
    const levelOf = (more: Partial<GllSourceDrive>): number => {
      const [near, far] = [
        makeSource('near', [40, 40, 40], { drive: DRIVE }),
        makeSource('far', [40, 40, 40], { drive: { ...DRIVE, ...more } }),
      ];
      const pair = makeBox('near', [
        [0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0],
      ]);
      const [first, second] = pair.sourcePlacements;
      const sourcePlacements = [first, { ...second, sourceDefKey: 'far' }];
      return build([near, far], [{ ...pair, sourcePlacements }])[0].maxContinuousSpl1mDb;
    };
    // Measured with 20 dB less gain, it adds a tenth; the limits are volts, the same for both
    const gain = (db: number) => ({ measuredGainDb: DRIVE.measuredGainDb + db });
    expect(levelOf(gain(-20)) - levelOf({})).toBeCloseTo(20 * Math.log10(1.1 / 2), 1);
    expect(levelOf(gain(6)) - levelOf({})).toBeCloseTo(20 * Math.log10((1 + 10 ** 0.3) / 2), 1);
  });

  it('keeps the whole delay when the file does not take the way to the microphone out', () => {
    const horn = makeSource('horn', [40, 40, 40], {
      drive: { ...DRIVE, isDelayCompensated: false },
    });
    const [box] = build([horn], [makeBox('horn', [[0, 0, 0, 0, 0]])]);
    expect(box.ownDelayMs).toBeCloseTo(12.5, 2);
  });

  it('keeps the delay of the processor and drops the way to the microphone', () => {
    const [box] = build([makeSource('horn', [40, 40, 40])], [makeBox('horn', [[0, 0, 0, 0, 0]])]);
    expect(box.ownDelayMs).toBeCloseTo(12.5 - 1000 / 343, 2);
  });

  it('sounds from its sources when it stands by itself, and by its place in an array', () => {
    const corners = [-0.3, 0.3].flatMap((x) =>
      [-0.2, 0.4].flatMap((y) => [0, 0.5].map((z) => ({ x, y, z }))),
    );
    const [rear] = build(
      [makeSource('horn', [40, 40, 40])],
      [
        makeBox('horn', [[0, 0.3, 0.1, 180, 0]], {
          caseGeometry: { vertices: corners, isSymmetric: false, symmetryAxis: 0 } as never,
        }),
      ],
    );
    // The middle of the box is at y 0.1 and z 0.25 of the file, and forward is -y
    expect(rear.soundOffsetM).toEqual({ x: -0.2, y: 0, z: -0.15 });
    expect(rear.dimensionsMeters).toEqual({ width: 0.6, depth: 0.6, height: 0.5 });
    expect(deserializeSpeakerFromJson(serializeSpeakerToJson(rear)).soundOffsetM).toEqual(
      rear.soundOffsetM,
    );
  });

  it('sounds from the driver that plays the highs, not from halfway to the woofer', () => {
    const woofer = makeSource('woofer', [40, 40, 40], {
      onAxisSpectrum: {
        ...flat(100, 0.0125),
        levelDb: Float64Array.from({ length: BANDS }, (_, band) => (hzOf(band) < 800 ? 100 : 40)),
      },
    });
    const corners = [-0.3, 0.3].flatMap((x) =>
      [-0.2, 0.2].flatMap((y) => [-0.25, 0.25].map((z) => ({ x, y, z }))),
    );
    const twoWay = makeBox(
      'horn',
      [
        [0, 0.8, 0.1, 0, 0],
        [0, 0, 0, 0, 0],
      ],
      { caseGeometry: { vertices: corners, isSymmetric: false, symmetryAxis: 0 } as never },
    );
    const boxes = [
      {
        ...twoWay,
        sourcePlacements: twoWay.sourcePlacements.map((place, i) =>
          i === 1 ? { ...place, sourceDefKey: 'woofer' } : place,
        ),
      },
    ];
    const [box] = build([makeSource('horn', [40, 40, 40]), woofer], boxes);
    expect(box.soundOffsetM?.x).toBeCloseTo(-0.8, 2);
    expect(box.soundOffsetM?.z).toBeCloseTo(0.1, 2);
  });

  it('shows the measured angle when the file states that of another horn', () => {
    const angleOf = (horizontalOpeningDeg: number) =>
      build(
        [makeSource('horn', [35, 35, 20])],
        [makeBox('horn', [[0, 0, 0, 0, 0]], { horizontalOpeningDeg })],
      )[0].nominalDispersionDeg.horizontal;
    expect([angleOf(75), angleOf(110)]).toEqual([75, 70]);
  });

  it('names a delay worth a word and a horn that throws to one side', () => {
    const place = [makeBox('horn', [[0, 0, 0, 0, 0]])];
    const [wide] = build([makeSource('horn', [55, 35, 40])], place);
    expect(wide.importNotes?.join()).toMatch(/wider to its left.*Its file holds a delay/s);
    const [even] = build([makeSource('horn', [40, 40, 40])], place);
    expect(even.importNotes?.join()).not.toContain('wider');
  });

  it('leaves out rigging frames, whose source is flat all around', () => {
    const frame = makeSource('bump', [1e6, 1e6, 1e6]);
    const horn = makeSource('horn', [40, 40, 40]);
    const boxes = [makeBox('bump', [[0, 0, 0, 0, 0]]), makeBox('horn', [[0, 0, 0, 0, 0]])];
    expect(build([frame, horn], boxes)).toHaveLength(1);
  });

  it('makes a loudspeaker for each way of driving a box, with its own filter', () => {
    const peak = (key: string, parametricGainDb: number): GllFilterGroup => ({
      label: key,
      key,
      filters: [0, 1].map((i) => ({
        label: `${i}`,
        key: `${i}`,
        bank: {
          bypass: false,
          invertPolarity: false,
          gainDb: 0,
          delaySec: 0.004,
          muteInput: false,
          filters: [
            {
              kind: 1,
              label: '',
              key: '',
              bypass: false,
              invertPolarity: false,
              gainDb: 0,
              delaySec: 0,
              logSpectrum: null,
              linearSpectrum: null,
              iirParams: {
                filterType: 3,
                filterShape: 0,
                order: 2,
                freqCritHz: 1000,
                alignment: 0,
                qFactor: 2,
                parametricGainDb,
              },
            },
          ],
        },
      })),
    });
    const config = (label: string, filterGrpKey: string) => ({
      label,
      key: label,
      inputs: [{ label, ratedImpedanceOhms: 8, sourceLinks: [{ sourceKey: 's0', filterGrpKey }] }],
    });
    const inputConfigs = [config('Near', 'a'), config('Far', 'b')];
    const boxes = build(
      [makeSource('horn', [40, 40, 40])],
      [makeBox('horn', [[0, 0, 0, 0, 0]], { inputConfigs })],
      [peak('a', 6), peak('b', -3)],
    );
    expect(boxes.map(({ name }) => name)).toEqual(['Series (Box), Near', 'Series (Box), Far']);
    expect(new Set(boxes.map(({ id }) => id)).size).toBe(2);
    const boost = boxes.map(({ balloon }) => {
      const level = (hz: number) => sampleDirectivityBalloon(balloon, 0, 0, hz).magnitudeDb;
      return level(1000) - level(8000);
    });
    expect(boost[0]).toBeCloseTo(6, 0);
    expect(boost[1]).toBeCloseTo(-3, 0);
    // 4 ms of the filters, out of the phases and added to that of the measurement
    expect(boxes[0].ownDelayMs).toBeCloseTo(4 + 12.5 - 1000 / 343, 2);
    const phaseAt = (hz: number) => sampleDirectivityBalloon(boxes[0].balloon, 0, 0, hz).phaseRad;
    expect(Math.abs(phaseAt(8000) - phaseAt(6300))).toBeLessThan(0.1);
  });
});

describe('a box with several equal sources above each other', () => {
  const [box] = build([makeSource('slice', [40, 40, 20])], [makeBox('slice', SLICES)]);

  it('keeps them one by one, around their middle', () => {
    expect(box.elements?.places).toEqual([
      { forwardM: 0, upM: 0.11, tiltDeg: 3 },
      { forwardM: 0, upM: 0, tiltDeg: 0 },
      { forwardM: 0, upM: -0.11, tiltDeg: -3 },
    ]);
    expect(resolveLineHeightM(box)).toBeCloseTo(0.33, 6);
  });

  it('comes back whole from its own file, and without sources from a damaged one', () => {
    const text = serializeSpeakerToJson(box);
    const read = deserializeSpeakerFromJson(text);
    expect(read.elements).toEqual(box.elements);
    expect(read.ownDelayMs).toBe(box.ownDelayMs);
    const raw = JSON.parse(text) as { elements: { places: unknown[] } };
    raw.elements.places[1] = { forwardM: 0, upM: null, tiltDeg: 0 };
    expect(deserializeSpeakerFromJson(JSON.stringify(raw)).elements).toBeUndefined();
    const far = JSON.parse(text) as { elements: { levelDb: number } };
    far.elements.levelDb = 1e6;
    expect(deserializeSpeakerFromJson(JSON.stringify(far)).elements).toBeUndefined();
  });

  it('stays one pattern without a believable level, which its sources would add up', () => {
    const quiet = { ...makeSource('horn', [40, 40, 40]) };
    const responses = quiet.balloonData!.responses.map((response) => ({
      ...response,
      levelDb: response.levelDb.map((db) => db - 90),
    }));
    const places = [0, 0.11, 0.22].map((z) => [0, 0, z, 0, 0] as const);
    const [made] = build(
      [
        {
          ...quiet,
          onAxisSpectrum: quiet.onAxisSpectrum && {
            ...quiet.onAxisSpectrum,
            levelDb: quiet.onAxisSpectrum.levelDb.map((db) => db - 90),
          },
          balloonData: { ...quiet.balloonData!, responses },
        },
      ],
      [makeBox('horn', places)],
    );
    expect(made.elements).toBeUndefined();
  });

  it('sounds in a project like the sum of its sources, and is one line among the arrivals', () => {
    const base = createEmptyScene();
    const scene: ProjectScene = {
      ...base,
      subArrays: [],
      reflectors: [],
      pointSources: [
        {
          id: 'top',
          name: 'Top',
          dspGroupId: base.dspGroups[0].id,
          trimGainDb: 0,
          trimDelayMs: 0,
          invertPolarity: false,
          muted: false,
          speakerId: box.id,
          position: { x: 0, y: 0, z: 4 },
          orientation: { azimuthDeg: 0, tiltDeg: -5, rollDeg: 0 },
          mirrorLeftRight: false,
        },
      ],
    };
    const listen = (speaker: typeof box) => {
      const speakers = new Map([[box.id, speaker]]);
      expect(expandSceneRadiators(scene, speakers)).toHaveLength(speaker.elements ? 3 : 1);
      const mic = {
        id: 'm',
        name: 'M',
        color: '#fff',
        enabled: true,
        position: { x: 100, y: 0, z: -4.7 },
      };
      return evaluateVirtualMic(mic, scene, speakers);
    };
    const split = listen(box);
    const whole = listen({ ...box, elements: undefined });
    expect(split.arrivals).toHaveLength(1);
    expect(split.arrivals[0].radiatorId).toBe(whole.arrivals[0].radiatorId);
    expect(split.arrivals[0].levelDbSpl).toBeCloseTo(whole.arrivals[0].levelDbSpl, 0);
    // On its axis and far away, both ways give the same up to where the slices come into step
    split.magnitudeDbSpl.forEach((db, i) => {
      if (split.frequenciesHz[i] < 60 || split.frequenciesHz[i] > 8000) return;
      expect(Math.abs(db - whole.magnitudeDbSpl[i])).toBeLessThan(0.7);
    });
  });
});

it('covers the audible range in its test files', () => {
  expect(hzOf(BANDS - 1)).toBeGreaterThan(18000);
});
