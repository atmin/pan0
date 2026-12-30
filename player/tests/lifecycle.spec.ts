// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect, partial } from './host';
import { setup, show } from './viewer';
import { readFileSync, writeFileSync } from 'node:fs';

test('switch during decode ignores the stale completion', async ({ page, host }) => {
  await setup(page);
  const counts = await page.evaluate(async (url) => {
    const v = document.createElement('pan-oh');
    let ready = 0,
      errors = 0;
    document.body.append(v);
    v.addEventListener('loadError', () => errors++);
    v.addEventListener('rendered', () => ready++);
    const original = window.createImageBitmap.bind(window);
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const entered = new Promise<void>((resolve) => {
      window.createImageBitmap = (async (blob: Blob) => {
        const bitmap = await original(blob);
        resolve();
        await hold;
        return bitmap;
      }) as typeof createImageBitmap;
    });
    v.src = url;
    await entered;
    v.src = 'grid.jpg';
    await new Promise((resolve) => v.addEventListener('rendered', resolve, { once: true }));
    release();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    return [v.src, ready, errors];
  }, host.url);
  expect(counts).toEqual(['grid.jpg', 1, 0]);
});

test('restore without restart retains the local file and camera', async ({ page }) => {
  await setup(page);
  await page.locator('input').setInputFiles(partial);
  const pose = await page.evaluate(async () => {
    const v = document.createElement('pan-oh');
    document.body.append(v);
    let ready = 0;
    v.addEventListener('rendered', () => ready++);
    await v.open(document.querySelector('input')!.files![0]);
    v.pitch = 23;
    v.yaw = 143;
    v.zoom = 4;
    const canvas = v.shadowRoot!.querySelector('canvas')!;
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    while (v.loadingState === 'loading')
      await new Promise((resolve) => requestAnimationFrame(resolve));
    return [v.loadingState, v.pitch, v.yaw, v.zoom, ready];
  });
  expect(pose).toEqual(['loaded', 23, 143, 4, 1]);
});

test('invalid preview produces a single error', async ({ page, host }, info) => {
  await setup(page);
  const bytes = readFileSync(partial);
  bytes[43 + bytes.readUInt32LE(18) + 41] ^= 1;
  host.path = info.outputPath('bad.pano.zip');
  writeFileSync(host.path, bytes);
  await expect(show(page, host.url)).rejects.toThrow(/checksum/);
  await expect(page.locator('pan-oh')).toHaveJSProperty('loadingState', 'error');
  expect(host.requests).toEqual(['bytes=0-16383']);
});
