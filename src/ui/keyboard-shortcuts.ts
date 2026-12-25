// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Application keyboard shortcut bindings for WebSpeakerSim.
 */

import {
  dispatchKeyboardShortcut,
  isEditableShortcutTarget,
  type ShortcutEventLike,
} from 'stagebus/ui';
import type { ViewportLayoutMode } from '../model/url-state.js';

/** Action callbacks invoked by global keyboard shortcuts in WebSpeakerSim. */
export interface AppShortcutHandlers {
  readonly undo: () => void;
  readonly redo: () => void;
  readonly save?: () => void;
  readonly addPointSource: () => void;
  readonly addSubArray: () => void;
  readonly addVirtualMic: () => void;
  readonly toggleGroundReflection: () => void;
  readonly setLayoutMode: (mode: ViewportLayoutMode) => void;
  readonly openSpeakerLibrary: () => void;
  readonly openHelp?: () => void;
  readonly onEscape: () => void;
  readonly moveSelection?: (axis: 'x' | 'y' | 'z', direction: 1 | -1) => void;
  /** 1 is counter-clockwise seen from above. */
  readonly rotateSelection?: (direction: 1 | -1) => void;
  readonly copySelection?: () => void;
  readonly pasteCopies?: () => void;
  readonly duplicateSelection?: () => void;
  readonly deleteSelection?: () => void;
  /** `Backspace`, typed to correct a number after its field has closed, deletes nothing then. */
  readonly needsDeleteKey?: boolean;
}

/** Minimal keyboard event shape accepted by shortcut dispatchers. */
export type KeyboardEventLike = ShortcutEventLike;

/** Returns whether the event originates inside an editable text or form control. */
export function isEditableEventTarget(ev: KeyboardEventLike): boolean {
  return isEditableShortcutTarget(ev);
}

const MOVE_KEYS: Readonly<Record<string, readonly ['x' | 'y' | 'z', 1 | -1] | undefined>> = {
  ArrowRight: ['x', 1],
  ArrowLeft: ['x', -1],
  ArrowUp: ['y', 1],
  ArrowDown: ['y', -1],
  PageUp: ['z', 1],
  PageDown: ['z', -1],
};

/** Arrows pressed there choose the next tab, and still reach the window as unused. */
function isOnTab(ev: KeyboardEventLike): boolean {
  const path = (ev.composedPath?.() ?? []) as Partial<Element>[];
  return path.some((node) => node?.getAttribute?.('role') === 'tab');
}

/** A key press, with what a key held down adds. */
export type AppKeyEvent = KeyboardEventLike & { readonly repeat?: boolean };

/** The action of a key on the selected objects. Undefined when there is none, or nothing to do. */
function findSelectionAction(
  ev: KeyboardEventLike,
  handlers: AppShortcutHandlers,
): (() => void) | undefined {
  const { key = '', shiftKey, altKey } = ev;
  const { moveSelection, rotateSelection } = handlers;
  const letter = key.toLowerCase();
  if (altKey) return undefined;
  if (ev.ctrlKey || ev.metaKey) {
    if (shiftKey) return undefined;
    if (letter === 'c') return handlers.copySelection;
    if (letter === 'v') return handlers.pasteCopies;
    return letter === 'd' ? handlers.duplicateSelection : undefined;
  }
  // There, keys belong to the list of tabs
  if (isOnTab(ev)) return undefined;
  if (letter === 'r') return rotateSelection && (() => rotateSelection(shiftKey ? -1 : 1));
  if (shiftKey) return undefined;
  if (key === 'Backspace' && handlers.needsDeleteKey) return undefined;
  if (key === 'Delete' || key === 'Backspace') return handlers.deleteSelection;
  const move = Object.hasOwn(MOVE_KEYS, key) ? MOVE_KEYS[key] : undefined;
  if (!move || !moveSelection) return undefined;
  return () => moveSelection(...move);
}

function dispatchSelectionShortcut(ev: AppKeyEvent, handlers: AppShortcutHandlers): boolean {
  if (ev.defaultPrevented || isEditableEventTarget(ev)) return false;
  const action = findSelectionAction(ev, handlers);
  if (!action) return false;
  // Ctrl+C also stays with the browser, for the text that may be selected in the page
  if (action !== handlers.copySelection) ev.preventDefault?.();
  // A key held down moves and turns on, but makes one copy
  if (!(ev.repeat && (ev.ctrlKey || ev.metaKey))) action();
  return true;
}

/** Whether a key keeps its effect behind an open dialog: nobody would see what the others do. */
export function worksBehindDialog(ev: KeyboardEventLike): boolean {
  const isSave = (ev.ctrlKey || ev.metaKey) && ev.key?.toLowerCase() === 's';
  return ev.key === 'Escape' || ev.key === '?' || Boolean(isSave);
}

/** Dispatches global WebSpeakerSim keyboard shortcuts to `handlers`. */
export function dispatchAppShortcut(ev: AppKeyEvent, handlers: AppShortcutHandlers): boolean {
  const isHandled = dispatchKeyboardShortcut(ev, {
    onEscape: handlers.onEscape,
    onUndo: handlers.undo,
    onRedo: handlers.redo,
    onSave: handlers.save,
    bindings: {
      p: handlers.addPointSource,
      s: handlers.addSubArray,
      m: handlers.addVirtualMic,
      g: handlers.toggleGroundReflection,
      l: handlers.openSpeakerLibrary,
      '1': () => handlers.setLayoutMode('split'),
      '2': () => handlers.setLayoutMode('plan'),
      '3': () => handlers.setLayoutMode('section'),
      '?': handlers.openHelp,
    },
  });
  return isHandled || dispatchSelectionShortcut(ev, handlers);
}
