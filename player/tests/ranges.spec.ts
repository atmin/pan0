// SPDX-License-Identifier: AGPL-3.0-or-later
import { execFileSync } from 'node:child_process';
import { test, expect } from './host';

test('rejects bad status, ranges, CORS, body lengths and revision changes', async ({
  page,
  host,
}) => {
  const accepted = await page.evaluate(async (url) => {
    const { HttpSource } = await import('../src/bytes.ts');
    const result = [];
    for (const mode of ['wrong', 'cors', '416', 'extra', 'short']) {
      const src = new HttpSource(url + '?fault=' + mode);
      try {
        await src.read(0, 64);
        result.push(mode);
      } catch {
        /* expected */
      }
    }
    return result;
  }, host.url);
  expect(accepted).toEqual([]);
  for (const mode of ['size', 'tag']) {
    host.requests.length = 0;
    await expect(
      page.evaluate(
        async (url) => {
          const { HttpSource } = await import('../src/bytes.ts');
          const src = new HttpSource(url);
          await src.read(0, 32);
          await src.read(32, 32);
        },
        host.url + '?fault=' + mode,
      ),
    ).rejects.toThrow();
  }
});

test('cancels a full response', async ({ page, host }) => {
  await expect(
    page.evaluate(async (url) => {
      const { HttpSource } = await import('../src/bytes.ts');
      await new HttpSource(url + '?fault=ignored').read(0, 64);
    }, host.url),
  ).rejects.toThrow(/206/);
  await expect.poll(() => host.stopped).toBe(true);
});

test('abort interrupts an active stream', async ({ page, host }) => {
  const job = page.evaluate(async (url) => {
    const { HttpSource } = await import('../src/bytes.ts');
    const controller = new AbortController();
    document.addEventListener('stop', () => controller.abort());
    try {
      await new HttpSource(url + '?fault=slow').read(0, 64, controller.signal);
      return false;
    } catch {
      return controller.signal.aborted;
    }
  }, host.url);
  await expect.poll(() => host.requests.length).toBe(1);
  await page.evaluate(() => document.dispatchEvent(new Event('stop')));
  expect(await job).toBe(true);
});

test('large offsets survive HTTP and File', async ({ page, host }, info) => {
  host.path = info.outputPath('sparse.zip');
  const start = Number(execFileSync('python3', ['../testdata/make.py', '--sparse', host.path]));
  // The path goes straight to the browser. Never read this sparse file into a Buffer.
  await page.locator('input').setInputFiles(host.path);
  const bytes = await page.evaluate(
    async ({ start, url }) => {
      const { HttpSource, FileSource } = await import('../src/bytes.ts');
      const file = new FileSource(document.querySelector('input')!.files![0]);
      const http = new HttpSource(url);
      return Promise.all([http, file].map(async (src) => Array.from(await src.read(start, 16))));
    },
    { start, url: host.url },
  );
  expect(bytes[0].slice(0, 2)).toEqual([255, 216]);
  expect(bytes[1]).toEqual(bytes[0]);
  expect(host.requests).toEqual(['bytes=' + start + '-' + (start + 15)]);
});
