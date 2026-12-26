// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * The text of a number field belongs to the user while the field has the focus.
 *
 * Most fields store each number as it is typed, and are then written again with what was stored: the
 * `-0` on the way to `-0.5` came back as `0`, and the minus was lost. One listener on the window holds
 * for every number field, also those that `stagebus` draws:
 *
 * - what the application writes into the focused field in answer to a key is kept back until the field
 *   is left or Enter is pressed; what it writes at any other time (undo, a drag, another object) shows;
 * - an unfinished text, such as `-` or nothing, reaches no handler, which would store 0 for it;
 * - a press anywhere else ends the typing, also where the browser would leave the focus.
 */
export function installNumberFields(target: Window): () => void {
  let held: HTMLInputElement | null = null;
  let release = () => {};

  const take = (ev: Event) => {
    const field = ev.composedPath()[0] as HTMLInputElement;
    if (field?.tagName !== 'INPUT' || field.type !== 'number' || field === held) return;
    release();
    held = field;
    release = hold(target, field, () => (held = null));
  };
  // Not the focus alone: from one field of a shadow tree to the next, no focus event leaves the tree
  const events = ['focusin', 'keydown', 'beforeinput', 'pointerdown'];
  for (const type of events) target.addEventListener(type, take, { capture: true });

  return () => {
    release();
    for (const type of events) target.removeEventListener(type, take, { capture: true });
  };
}

/** Holds one focused field. The returned function lets it go, with the value of the application. */
function hold(target: Window, field: HTMLInputElement, onLetGo: () => void): () => void {
  const native = findValueProperty(field);
  const read = (): string => native.get!.call(field) as string;
  const write = (value: string): void => native.set!.call(field, value);

  /** What the application holds, as it last wrote it. */
  let stored = read();
  /** From a key to the end of its task, in which every view of the application is drawn again. */
  let isAnswering = false;
  let answered: ReturnType<typeof setTimeout> | undefined;
  let shown: ReturnType<typeof setTimeout> | undefined;
  const listening = new AbortController();
  const { signal } = listening;

  Object.defineProperty(field, 'value', {
    configurable: true,
    get: read,
    set(value: unknown) {
      stored = String(value);
      if (!isAnswering) write(stored);
    },
  });

  // Nothing is a value only where the field says what it stands for
  const isUnfinished = () => field.validity.badInput || (read() === '' && !field.placeholder);
  const stopUnfinished = (ev: Event) => {
    if (isUnfinished()) ev.stopImmediatePropagation();
  };
  const show = () => {
    isAnswering = false;
    if (read() !== stored || field.validity.badInput) write(stored);
  };
  const showSoon = () => {
    clearTimeout(shown);
    shown = setTimeout(show);
  };

  // Capture listeners of the field itself run before those of the application
  field.addEventListener(
    'input',
    (ev) => {
      stopUnfinished(ev);
      isAnswering = true;
      clearTimeout(answered);
      answered = setTimeout(() => {
        isAnswering = false;
      });
    },
    { capture: true, signal },
  );
  field.addEventListener(
    'change',
    (ev) => {
      stopUnfinished(ev);
      showSoon();
    },
    { capture: true, signal },
  );
  field.addEventListener(
    'keydown',
    (ev) => {
      if (ev.key === 'Enter') showSoon();
    },
    { signal },
  );
  target.addEventListener(
    'pointerdown',
    (ev) => {
      if (ev.composedPath()[0] !== field) field.blur();
    },
    { capture: true, signal },
  );

  const letGo = () => {
    listening.abort();
    clearTimeout(answered);
    clearTimeout(shown);
    delete (field as { value?: unknown }).value;
    show();
    onLetGo();
  };
  field.addEventListener('focusout', letGo, { signal });
  return letGo;
}

/** The `value` of the field as the browser reads and writes it. */
function findValueProperty(field: HTMLInputElement): PropertyDescriptor {
  let prototype = Object.getPrototypeOf(field) as object | null;
  while (prototype) {
    const found = Object.getOwnPropertyDescriptor(prototype, 'value');
    if (found) return found;
    prototype = Object.getPrototypeOf(prototype) as object | null;
  }
  throw new Error('Input without value');
}
