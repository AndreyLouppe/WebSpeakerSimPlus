// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * WebSpeakerSim application entry point that mounts the root shell and registers the offline service worker.
 */

import { registerOfflineServiceWorker, requestPersistentStorage } from 'stagebus/pwa/client';
import './src/ui/app-shell.js';
import { installNumberFields } from './src/ui/number-fields.js';

installNumberFields(window);

void registerOfflineServiceWorker();
void requestPersistentStorage();
