// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import {
  LABEL_RANK,
  addMapLabel,
  chooseBestRectPlacement,
  drawMapLabels,
  type LabelForm,
  type MapLabelQueue,
} from './map-labels.js';

const ctx = {
  globalAlpha: 1,
  save: () => undefined,
  restore: () => undefined,
} as unknown as CanvasRenderingContext2D;

describe('labels on the map', () => {
  const written: string[] = [];
  const form = (text: string, width: number, xs: readonly number[] = [0]): LabelForm => ({
    width,
    height: 10,
    places: xs.map((x) => ({ x, y: 0 })),
    draw: ({ x }) => written.push(`${text}@${x}`),
  });
  const drawAll = (
    labels: readonly (readonly [number, LabelForm, ...LabelForm[]])[],
  ): readonly string[] => {
    written.length = 0;
    const queue: MapLabelQueue = [];
    for (const [rank, ...forms] of labels) addMapLabel(ctx, undefined, { rank, forms }, queue);
    drawMapLabels(queue, []);
    return [...written];
  };

  it('gives the selected object its place first, whatever the order of drawing', () => {
    const drawn = drawAll([
      [LABEL_RANK.source, form('Fill', 50, [0, 60])],
      [LABEL_RANK.selected, form('Main', 50, [0, 60])],
    ]);
    expect(drawn).toEqual(['Main@0', 'Fill@60']);
  });

  it('leaves out a name without room, never a reading', () => {
    const drawn = drawAll([
      [LABEL_RANK.zone, form('Floor', 50)],
      [LABEL_RANK.source, form('Fill', 50)],
      [LABEL_RANK.reading, form('FOH 98.1 dBA', 50), form('98.1 dBA', 20)],
      [LABEL_RANK.selected, form('Main', 50)],
    ]);
    expect(drawn).toEqual(['Main@0', '98.1 dBA@0']);
  });

  it('leaves out no source in a picture, which cannot be zoomed', () => {
    written.length = 0;
    const queue: MapLabelQueue = [];
    for (const [rank, text] of [
      [LABEL_RANK.source, 'Sub 1'],
      [LABEL_RANK.source, 'Sub 2'],
      [LABEL_RANK.zone, 'Floor'],
    ] as const) {
      addMapLabel(ctx, undefined, { rank, forms: [form(text, 50)] }, queue);
    }
    drawMapLabels(queue, [], true);
    expect(written).toEqual(['Sub 1@0', 'Sub 2@0']);
  });

  it('shortens a reading only where its full form has no room', () => {
    const reading = [form('FOH 98.1 dBA', 50), form('98.1 dBA', 20, [55])] as const;
    expect(drawAll([[LABEL_RANK.reading, ...reading]])).toEqual(['FOH 98.1 dBA@0']);
    expect(
      drawAll([
        [LABEL_RANK.selected, form('Main', 50)],
        [LABEL_RANK.reading, ...reading],
      ]),
    ).toEqual(['Main@0', '98.1 dBA@55']);
  });

  it('takes the place that covers least when none is free', () => {
    const occupied = [
      { x: 0, y: 0, w: 50, h: 10 },
      { x: 60, y: 0, w: 5, h: 10 },
    ];
    const places = [
      { x: 0, y: 0 },
      { x: 60, y: 0 },
    ];
    expect(chooseBestRectPlacement(places, 50, 10, occupied)).toBe(places[1]);
  });
});
