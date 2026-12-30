// SPDX-License-Identifier: AGPL-3.0-or-later
import { defineConfig } from '@playwright/test';

const origin = 'http://127.0.0.1:49153';
export default defineConfig({
  testDir: './tests',
  workers: 2,
  use: { baseURL: origin, viewport: { width: 800, height: 480 } },
  webServer: {
    command: 'npx vite --host 127.0.0.1 --port 49153 --strictPort',
    url: origin + '/tests/',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        browserName: 'chromium',
        launchOptions: {
          args: ['--enable-unsafe-swiftshader'],
        },
      },
    },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
});
