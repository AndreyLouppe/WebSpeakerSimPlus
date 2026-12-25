// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Help dialog summary, attribution, external resource links, and keyboard shortcut catalog.
 */

import type { HelpResourceLink, HelpShortcutItem } from 'stagebus/ui';

/** Canonical GitHub repository URL for WebSpeakerSim. */
export const WSS_GITHUB_REPO_URL = 'https://github.com/mkruisselbrink/WebSpeakerSim';

/** GitHub issue tracker URL for reporting WebSpeakerSim bugs and feature requests. */
export const WSS_GITHUB_ISSUES_URL = `${WSS_GITHUB_REPO_URL}/issues`;

/** URL of the WebSpeakerSim user and inspector guide on GitHub. */
export const WSS_USER_GUIDE_URL = `${WSS_GITHUB_REPO_URL}/blob/main/docs/user-guide.md`;

/** URL of the WebSpeakerSim tutorial index on GitHub. */
export const WSS_TUTORIALS_URL = `${WSS_GITHUB_REPO_URL}/blob/main/docs/tutorials/README.md`;

/** Short overview displayed at the top of the Help dialog. */
export const WSS_HELP_SUMMARY =
  'Synchronized 2D Plan & Side Section venue simulator over a 3D direct-field + ground-reflection acoustic solver, point-source & cardioid/end-fire/arc subwoofer modeling, .gll/.clf/.frd importers, and Virtual Mic .frd target export.';

/** Runtime and privacy note displayed in the Help dialog footer. */
export const WSS_HELP_FOOTER_NOTE =
  'Runs 100% locally in your browser — venue projects never leave your device.';

/** Third-party attribution text shown in the Help dialog. */
export const WSS_HELP_ATTRIBUTION =
  'GLL binary container importer adapted from gll-tools (MIT) by Christian-W. Budde.';

/** External documentation and repository links shown in the Help dialog. */
export const WSS_HELP_RESOURCES: readonly HelpResourceLink[] = [
  {
    title: 'User & Inspector Guide',
    description:
      'Complete reference for 3D venue coordinates, colormaps, CAD gestures, sub-array modes, and loudspeaker importers.',
    href: WSS_USER_GUIDE_URL,
  },
  {
    title: 'Step-by-Step FOH Tutorials',
    description:
      'Illustrated walkthroughs for club/balcony/festival prediction, cardioid & end-fire sub arrays, and Predict-to-Measure.',
    href: WSS_TUTORIALS_URL,
  },
  {
    title: 'Report a Bug / Request Feature',
    description:
      'File an issue, report loudspeaker file import quirks, or suggest features on GitHub Issues.',
    href: WSS_GITHUB_ISSUES_URL,
    testId: 'help-link-issues',
  },
  {
    title: 'GitHub Source Repository',
    description: 'Browse, fork, or self-host the WebSpeakerSim TypeScript repository (MIT).',
    href: WSS_GITHUB_REPO_URL,
    testId: 'help-link-source',
  },
];

/** Keyboard shortcut reference items rendered in the Help dialog. */
export const WSS_HELP_SHORTCUTS: readonly HelpShortcutItem[] = [
  { keys: 'P', action: 'Add Point-Source Loudspeaker (+ Top)' },
  { keys: 'S', action: 'Add Subwoofer Array (+ Sub)' },
  { keys: 'M', action: 'Add Virtual Measurement Microphone (+ Mic)' },
  { keys: 'G', action: 'Toggle 1st-Order Ground Reflection' },
  { keys: 'Cmd / Ctrl + Click', action: 'Add an object to the selection or take it away' },
  { keys: '← / → / ↑ / ↓', action: 'Move the selected objects along X / Y by one step' },
  { keys: 'Page Up / Page Down', action: 'Move the selected objects up / down by one step' },
  { keys: 'R / Shift + R', action: 'Turn the selected objects counter-clockwise / clockwise' },
  { keys: 'Cmd / Ctrl + C / V / D', action: 'Copy / Paste / Duplicate the selected objects' },
  {
    keys: 'Delete / Backspace',
    action: 'Delete the selected objects (a layout picture: Delete only)',
  },
  { keys: 'L', action: 'Open Loudspeaker Library, Spec Builder & Importer' },
  { keys: '1 / 2 / 3', action: 'Switch Viewport Layout (Split / Plan / Section)' },
  { keys: 'Cmd / Ctrl + S', action: 'Save project directly to .wss-project.json file' },
  { keys: 'Cmd / Ctrl + Z', action: 'Undo last scene or colormap edit' },
  { keys: 'Cmd / Ctrl + Shift + Z', action: 'Redo scene or colormap edit' },
  { keys: '?', action: 'Open or close this Help & Shortcuts dialog' },
  { keys: 'Escape', action: 'Close open modal or clear active selection' },
];
