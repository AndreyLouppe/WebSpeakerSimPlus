// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * WebSpeakerSim application entry point that mounts the root shell and registers the offline service worker.
 */

import { registerOfflineServiceWorker, requestPersistentStorage } from 'stagebus/pwa/client';
import './src/ui/app-shell.js';

void registerOfflineServiceWorker();
void requestPersistentStorage();
