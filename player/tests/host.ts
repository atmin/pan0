// SPDX-License-Identifier: AGPL-3.0-or-later
import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { test as base, expect } from '@playwright/test';

export { expect };
export const tiny = '../testdata/tiny.pano.zip';
export const partial = '../testdata/partial.pano.zip';

// Vite serves the viewer. This second origin exercises native browser CORS.
export const test = base.extend<{
  host: {
    url: string;
    path: string;
    requests: string[];
    stopped: boolean;
  };
}>({
  host: async ({ page }, use) => {
    const host = { url: '', path: partial, requests: [] as string[], stopped: false };
    const server = createServer((req, res) => {
      const match = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '');
      const mode = new URL(req.url!, 'http://localhost').searchParams.get('fault');
      host.requests.push(req.headers.range ?? 'full');
      const size = statSync(host.path).size;
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Access-Control-Allow-Origin', '*');
      if (mode !== 'cors')
        res.setHeader('Access-Control-Expose-Headers', 'Content-Range, ETag, Content-Encoding');
      if (mode === 'ignored' || mode === 'slow') {
        res.writeHead(mode === 'slow' ? 206 : 200, { 'Content-Range': 'bytes 0-63/' + size });
        res.write('x');
        const timer = setInterval(() => res.write('y'), 250);
        res.on('close', () => {
          clearInterval(timer);
          host.stopped = true;
        });
        return;
      }
      if (!match || mode === '416') {
        res.writeHead(416);
        res.end();
        return;
      }
      const start = Number(match[1]);
      const end = Math.min(size - 1, Number(match[2]));
      res.statusCode = 206;
      const changed = start > 0;
      res.setHeader('ETag', mode === 'tag' && changed ? '"two"' : '"one"');
      res.setHeader(
        'Content-Range',
        'bytes ' +
          (mode === 'wrong' ? 1 : start) +
          '-' +
          end +
          '/' +
          (mode === 'size' && changed ? size + 100 : size),
      );
      const delta = mode === 'extra' ? 1 : mode === 'short' ? -1 : 0;
      const body = createReadStream(host.path, { start, end: end + delta });
      body.on('error', () => res.destroy());
      res.on('close', () => body.destroy());
      body.pipe(res);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw Error('missing test address');
    host.url = 'http://127.0.0.1:' + addr.port + '/test.pano.zip';
    try {
      await page.goto('/tests/');
      await use(host);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  },
});
