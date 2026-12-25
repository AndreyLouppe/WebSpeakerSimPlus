// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Closes the popovers open below `root`, shadow trees included. False when there was none. */
export function closeOpenPopovers(root: ParentNode): boolean {
  let hasClosed = false;
  for (const element of root.querySelectorAll<HTMLElement>('*')) {
    // Not `data-open`: it is set a little later, by the `toggle` event
    if (element.matches('[popover]:popover-open')) {
      element.hidePopover();
      hasClosed = true;
    }
    if (element.shadowRoot && closeOpenPopovers(element.shadowRoot)) hasClosed = true;
  }
  return hasClosed;
}
