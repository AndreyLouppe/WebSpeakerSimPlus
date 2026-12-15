// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

import {
  CROSS_ORIGIN_ISOLATION_HEADERS,
  sbusLocalDevPlugin,
  sbusPwaPlugin,
} from 'stagebus/pwa/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    sbusLocalDevPlugin(),
    sbusPwaPlugin({
      cachePrefix: 'wss-precache-',
      cacheVersion: 'v3',
      crossOriginIsolation: true,
      staticPaths: [
        '/index.html',
        '/manifest.webmanifest',
        '/icons/icon.svg',
        '/icons/icon-192.png',
        '/icons/icon-512.png',
        '/screenshots/01-plan-and-section-spl-prediction.png',
        '/screenshots/02-cardioid-subwoofer-array-63hz.png',
        '/screenshots/03-virtual-mic-alignment-and-library.png',
      ],
    }),
  ],
  optimizeDeps: {
    entries: ['index.html'],
  },
  server: {
    headers: CROSS_ORIGIN_ISOLATION_HEADERS,
  },
  preview: {
    headers: CROSS_ORIGIN_ISOLATION_HEADERS,
  },
  worker: {
    format: 'es',
  },
});
