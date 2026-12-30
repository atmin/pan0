// SPDX-License-Identifier: AGPL-3.0-or-later
import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    lib: { entry: 'src/index.ts', formats: ['es'], fileName: () => 'pan-oh.js' },
    target: 'es2022',
    rollupOptions: {
      output: {
        banner:
          '/*! pan-oh | AGPL-3.0-or-later | Includes TWGL (MIT). See THIRD_PARTY_NOTICES.md */',
      },
    },
  },
});
