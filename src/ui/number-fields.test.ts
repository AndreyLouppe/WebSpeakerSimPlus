// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT
// @vitest-environment happy-dom

import { html, render } from 'lit';
import { numVal } from 'stagebus/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installNumberFields } from './number-fields.js';

/** A field as the inspectors draw them: it stores what is typed, at least `min`, and is drawn again. */
function setUp(placeholder = '') {
  const app = {
    stored: 2,
    min: -Infinity,
    writes: [] as number[],
    put(value: number) {
      app.stored = Math.max(app.min, value);
      app.writes.push(app.stored);
      // Like Lit elements: drawn again after the handler, before the next task
      queueMicrotask(draw);
    },
  };
  const host = document.createElement('div');
  document.body.append(host);
  const draw = (): void => {
    render(
      html`<input
          type="number"
          placeholder=${placeholder}
          .value=${String(app.stored)}
          @input=${(ev: Event) => app.put(numVal(ev, app.stored))}
          @change=${(ev: Event) => app.put(numVal(ev, app.stored))}
        /><button></button>`,
      host,
    );
  };
  draw();
  const field = host.querySelector('input')!;
  const type = async (text: string) => {
    field.value = text;
    field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    await Promise.resolve();
  };
  /** What the user sees: what is typed goes around `value`, as in a browser. */
  const text = () =>
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.get!.call(
      field,
    ) as string;
  const userTypes = async (typed: string) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, typed);
    field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    await Promise.resolve();
  };
  const elsewhere = async (value: number) => {
    app.stored = value;
    draw();
  };
  return {
    app,
    field,
    type,
    userTypes,
    text,
    elsewhere,
    host,
  };
}

describe('the text of a number field', () => {
  let remove: () => void;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    remove = installNumberFields(window as unknown as Window);
  });
  afterEach(() => {
    remove();
    document.body.textContent = '';
    vi.useRealTimers();
  });

  it('keeps what is typed while the application stores it otherwise', async () => {
    const { app, field, userTypes, text } = setUp();
    field.focus();
    for (const typed of ['-0', '-0.5', '1.50']) {
      await userTypes(typed);
      vi.runAllTimers();
      expect(text()).toBe(typed);
    }
    expect(app.writes).toEqual([-0, -0.5, 1.5]);
  });

  it('shows the stored value when the field is left or Enter is pressed', async () => {
    const { app, field, userTypes, text } = setUp();
    app.min = 0.05;
    field.focus();
    await userTypes('0');
    expect([app.stored, text()]).toEqual([0.05, '0']);
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    vi.runAllTimers();
    expect(text()).toBe('0.05');
    await userTypes('0.010');
    vi.runAllTimers();
    field.blur();
    expect(text()).toBe('0.05');
  });

  it('shows what changes elsewhere while the field has the focus', async () => {
    const { field, userTypes, text, elsewhere } = setUp();
    field.focus();
    await userTypes('-0.5');
    vi.runAllTimers();
    await elsewhere(7);
    expect(text()).toBe('7');
  });

  it('hands no unfinished text to the application', async () => {
    const { app, field, userTypes, text } = setUp();
    field.focus();
    await userTypes('');
    field.dispatchEvent(new Event('change'));
    vi.runAllTimers();
    expect(app.writes).toEqual([]);
    expect(text()).toBe('2');
  });

  it('hands nothing to a field whose placeholder says what nothing means', async () => {
    const { app, field, userTypes } = setUp('crossover');
    field.focus();
    await userTypes('');
    expect(app.writes).toHaveLength(1);
  });

  it('ends the typing at a press elsewhere, and only there', async () => {
    const { field, userTypes, host } = setUp();
    field.focus();
    await userTypes('1.50');
    field.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
    expect(document.activeElement).toBe(field);
    host
      .querySelector('button')!
      .dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
    expect(document.activeElement).not.toBe(field);
    expect(field.value).toBe('1.5');
    // Let go: what the application writes is in the field at once again
    field.value = '3';
    expect(field.value).toBe('3');
  });
});
