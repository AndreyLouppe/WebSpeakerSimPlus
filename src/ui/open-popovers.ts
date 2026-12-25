// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** What is open above the page: dialogs and menus. */

/** Matches an open dialog, for `hasOpenOverlay`. */
export const OPEN_DIALOG = 'dialog[open]';
const OPEN_OVERLAY = `${OPEN_DIALOG}, [popover='auto']:popover-open`;

/** Whether a dialog or a menu is open below `root`, shadow trees included. A message is neither. */
export function hasOpenOverlay(root: ParentNode, selector = OPEN_OVERLAY): boolean {
  return [...root.querySelectorAll('*')].some(
    (element) =>
      element.matches(selector) ||
      (element.shadowRoot !== null && hasOpenOverlay(element.shadowRoot, selector)),
  );
}

/** Closes the menus open below `root`, shadow trees included. False when there was none. */
export function closeOpenPopovers(root: ParentNode): boolean {
  let hasClosed = false;
  for (const element of root.querySelectorAll<HTMLElement>('*')) {
    // Not `data-open`: it is set a little later, by the `toggle` event
    if (element.matches("[popover='auto']:popover-open")) {
      element.hidePopover();
      hasClosed = true;
    }
    if (element.shadowRoot && closeOpenPopovers(element.shadowRoot)) hasClosed = true;
  }
  return hasClosed;
}
