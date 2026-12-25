// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it, vi } from 'vitest';
import {
  dispatchAppShortcut,
  worksBehindDialog,
  type AppShortcutHandlers,
  type AppKeyEvent,
} from './keyboard-shortcuts.js';

function createHandlers(): AppShortcutHandlers {
  return {
    undo: vi.fn(),
    redo: vi.fn(),
    addPointSource: vi.fn(),
    addSubArray: vi.fn(),
    addVirtualMic: vi.fn(),
    toggleGroundReflection: vi.fn(),
    setLayoutMode: vi.fn(),
    openSpeakerLibrary: vi.fn(),
    openHelp: vi.fn(),
    onEscape: vi.fn(),
  };
}

describe('Keyboard Shortcuts Dispatcher', () => {
  it('handles Undo, Redo, entity creation, ground toggle, and layout switching outside inputs', () => {
    const h = createHandlers();
    const fire = (
      key: string,
      opts: { metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean } = {},
    ) =>
      dispatchAppShortcut(
        {
          key,
          metaKey: opts.metaKey ?? false,
          ctrlKey: opts.ctrlKey ?? false,
          shiftKey: opts.shiftKey ?? false,
          altKey: false,
          preventDefault: vi.fn(),
        },
        h,
      );

    expect(fire('z', { metaKey: true })).toBe(true);
    expect(h.undo).toHaveBeenCalledTimes(1);

    expect(fire('z', { metaKey: true, shiftKey: true })).toBe(true);
    expect(fire('y', { ctrlKey: true })).toBe(true);
    expect(h.redo).toHaveBeenCalledTimes(2);

    expect(fire('p')).toBe(true);
    expect(h.addPointSource).toHaveBeenCalledTimes(1);

    expect(fire('s')).toBe(true);
    expect(h.addSubArray).toHaveBeenCalledTimes(1);

    expect(fire('m')).toBe(true);
    expect(h.addVirtualMic).toHaveBeenCalledTimes(1);

    expect(fire('g')).toBe(true);
    expect(h.toggleGroundReflection).toHaveBeenCalledTimes(1);

    expect(fire('2')).toBe(true);
    expect(h.setLayoutMode).toHaveBeenCalledWith('plan');

    expect(fire('?', { shiftKey: true })).toBe(true);
    expect(h.openHelp).toHaveBeenCalledTimes(1);
  });

  it('ignores single-key shortcuts when composedPath includes a Shadow DOM input element', () => {
    const h = createHandlers();
    const handled = dispatchAppShortcut(
      {
        key: 'p',
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        composedPath: () => [{ tagName: 'INPUT' } as unknown as EventTarget],
        preventDefault: vi.fn(),
      },
      h,
    );
    expect(handled).toBe(false);
    expect(h.addPointSource).not.toHaveBeenCalled();
  });
});

describe('keys of the selected objects', () => {
  function press(
    init: Partial<AppKeyEvent>,
    handlers: Partial<AppShortcutHandlers> = {},
  ): { handled: boolean; prevented: boolean; calls: [string, unknown[]][] } {
    const calls: [string, unknown[]][] = [];
    const spy =
      (name: string) =>
      (...args: unknown[]): void =>
        void calls.push([name, args]);
    const preventDefault = vi.fn();
    const handled = dispatchAppShortcut(
      { ...init, preventDefault },
      {
        ...createHandlers(),
        moveSelection: spy('move'),
        rotateSelection: spy('rotate'),
        copySelection: spy('copy'),
        pasteCopies: spy('paste'),
        duplicateSelection: spy('duplicate'),
        deleteSelection: spy('delete'),
        ...handlers,
      },
    );
    return { handled, prevented: preventDefault.mock.calls.length > 0, calls };
  }

  it.each<[Partial<AppKeyEvent>, string, unknown[]]>([
    [{ key: 'ArrowRight' }, 'move', ['x', 1]],
    [{ key: 'ArrowLeft' }, 'move', ['x', -1]],
    [{ key: 'ArrowUp' }, 'move', ['y', 1]],
    [{ key: 'ArrowDown' }, 'move', ['y', -1]],
    [{ key: 'PageUp' }, 'move', ['z', 1]],
    [{ key: 'PageDown' }, 'move', ['z', -1]],
    [{ key: 'r' }, 'rotate', [1]],
    [{ key: 'R', shiftKey: true }, 'rotate', [-1]],
    [{ key: 'v', ctrlKey: true }, 'paste', []],
    [{ key: 'v', metaKey: true }, 'paste', []],
    [{ key: 'd', ctrlKey: true }, 'duplicate', []],
    [{ key: 'Delete' }, 'delete', []],
    [{ key: 'Backspace' }, 'delete', []],
  ])('%o: %s %o', (init, name, args) => {
    expect(press(init)).toEqual({ handled: true, prevented: true, calls: [[name, args]] });
  });

  it('copies without taking Ctrl+C from the text selected in the page', () => {
    expect(press({ key: 'c', ctrlKey: true })).toEqual({
      handled: true,
      prevented: false,
      calls: [['copy', []]],
    });
  });

  it.each<[string, Partial<AppKeyEvent>]>([
    ['Ctrl+arrow', { key: 'ArrowRight', ctrlKey: true }],
    ['Alt+arrow, the history of the browser', { key: 'ArrowLeft', altKey: true }],
    ['Shift+arrow, a selection of text', { key: 'ArrowLeft', shiftKey: true }],
    ['Ctrl+R, reload', { key: 'r', ctrlKey: true }],
    ['Ctrl+Shift+C, the tools of the browser', { key: 'C', ctrlKey: true, shiftKey: true }],
    ['Ctrl+Delete', { key: 'Delete', ctrlKey: true }],
    ['a key already used', { key: 'Delete', defaultPrevented: true }],
    ['an unknown key', { key: 'toString' }],
  ])('leaves %s to the browser', (_name, init) => {
    expect(press(init)).toEqual({ handled: false, prevented: false, calls: [] });
  });

  it('makes one copy when the key is held down, and moves on', () => {
    for (const key of ['d', 'v']) {
      const held = press({ key, ctrlKey: true, repeat: true });
      expect(held).toEqual({ handled: true, prevented: true, calls: [] });
    }
    expect(press({ key: 'ArrowUp', repeat: true }).calls).toHaveLength(1);
  });

  it('has no effect in a text field, nor on a tab but for the copies', () => {
    const inside = (node: object): Partial<AppKeyEvent> => ({ composedPath: () => [node] });
    const field = inside({ tagName: 'INPUT' });
    for (const key of ['ArrowUp', 'PageUp', 'r', 'Delete', 'Backspace']) {
      expect(press({ key, ...field }).handled, key).toBe(false);
    }
    for (const key of ['c', 'v', 'd']) {
      expect(press({ key, ctrlKey: true, ...field }).handled, `Ctrl+${key}`).toBe(false);
    }
    const tab = inside({ tagName: 'BUTTON', getAttribute: () => 'tab' });
    for (const key of ['ArrowRight', 'r', 'Delete', 'Backspace']) {
      expect(press({ key, ...tab }).handled, key).toBe(false);
    }
    expect(press({ key: 'd', ctrlKey: true, ...tab }).handled).toBe(true);
  });

  it('leaves a key without a handler to the browser', () => {
    const none = {
      moveSelection: undefined,
      rotateSelection: undefined,
      copySelection: undefined,
      pasteCopies: undefined,
      duplicateSelection: undefined,
      deleteSelection: undefined,
    };
    for (const key of ['ArrowUp', 'PageDown', 'r', 'Delete', 'Backspace']) {
      expect(press({ key }, none)).toEqual({ handled: false, prevented: false, calls: [] });
    }
    for (const key of ['c', 'v', 'd']) {
      expect(press({ key, ctrlKey: true }, none).handled, `Ctrl+${key}`).toBe(false);
    }
  });

  it('keeps Escape, help and save behind a dialog, and nothing else', () => {
    expect(worksBehindDialog({ key: 'Escape' })).toBe(true);
    expect(worksBehindDialog({ key: '?', shiftKey: true })).toBe(true);
    expect(worksBehindDialog({ key: 's', ctrlKey: true })).toBe(true);
    for (const key of ['s', 'p', 'Delete', 'ArrowUp']) {
      expect(worksBehindDialog({ key }), key).toBe(false);
    }
    expect(worksBehindDialog({ key: 'z', ctrlKey: true })).toBe(false);
  });
});
