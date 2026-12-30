// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from './host';
import { setup, show, pixel } from './viewer';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

test('ZIP detail leaves the same background as its whole preview', async ({ page, host }) => {
  await setup(page);
  // Look across the western edge with both the photo and the gap visible.
  await show(page, 'grid.jpg', {
    'lon-min': '-140',
    'lon-max': '100',
    'lat-min': '-50',
    'lat-max': '70',
    yaw: '230',
    pitch: '-10',
    zoom: '8',
  });
  const outside = await pixel(page, 540, 130);
  await page.evaluate(async (src) => {
    const view = document.querySelector('pan-oh')!;
    const tile = new Promise((resolve) => view.addEventListener('tileLoaded', resolve, { once: true }));
    view.src = src;
    await tile;
  }, host.url);
  const detailed = await pixel(page, 540, 130);
  detailed.forEach((value, i) => expect(Math.abs(value - outside[i])).toBeLessThan(3));
});

test('idle convergence and rapid reversal preserve pose', async ({ page, host }) => {
  await setup(page);
  await page.evaluate(() => {
    document.body.dataset.tiles = '0';
    document.addEventListener(
      'tileLoaded',
      () => (document.body.dataset.tiles = String(Number(document.body.dataset.tiles) + 1)),
      true,
    );
  });
  await show(page, host.url, { zoom: '8' });
  await expect
    .poll(() => page.evaluate(() => Number(document.body.dataset.tiles)))
    .toBeGreaterThan(0);
  await page.evaluate(() => {
    const v = document.querySelector('pan-oh')!;
    v.yaw = 9;
    v.zoom = 6;
    requestAnimationFrame(() => {
      v.yaw = 110;
      v.zoom = 8;
    });
  });
  await expect(page.locator('pan-oh')).toHaveJSProperty('yaw', 110);
  await page.waitForLoadState('networkidle');
  const idle = host.requests.length;
  await page.waitForTimeout(140);
  expect(host.requests.length).toBe(idle);
  expect((await pixel(page))[0]).toBeGreaterThan(180);
  await expect(page.locator('pan-oh')).toHaveJSProperty('loadingState', 'loaded');
});

test('late failure leaves the preview visible', async ({ page, host }) => {
  await setup(page);
  let failed = 0;
  await page.route('**/*.pano.zip', (route) => {
    if (route.request().headers().range?.startsWith('bytes=0-')) return route.continue();
    failed++;
    return route.fulfill({ status: 503, headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await show(page, host.url, { zoom: '8' });
  await expect.poll(() => failed).toBeGreaterThan(0);
  await page.waitForLoadState('networkidle');
  expect(failed).toBeLessThanOrEqual(6);
  await expect(page.locator('pan-oh')).toHaveJSProperty('loadingState', 'loaded');
  expect((await pixel(page))[0]).toBeGreaterThan(180);
});

test('adjacent pixels at high zoom in a generated 20K panorama', async ({ page, host }, info) => {
  test.setTimeout(120000);
  const input = info.outputPath('detail.jpg');
  host.path = info.outputPath('detail.pano.zip');
  const run = (cmd: string, ...args: string[]) =>
    execFileSync('go', ['run', './' + cmd, ...args], {
      cwd: '..',
      env: { ...process.env, CGO_ENABLED: '0' },
    });
  run('internal/testgrid', '-output', input);
  run('cmd/pan0', 'pack', input, host.path);
  const zip = readFileSync(host.path);
  const base = 43 + zip.readUInt32LE(18);
  const index = JSON.parse(zip.toString('utf8', 43, base));
  const starts = index.levels.at(-1).tiles.map((entry: number[]) => base + entry[0]);
  await setup(page);
  await page.evaluate(() =>
    document.addEventListener('tileLoaded', () => (document.body.dataset.ready = 'true'), true),
  );
  await show(page, host.url, { zoom: '10', style: 'width:1600px;height:900px' });
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.waitForLoadState('networkidle');
  expect(host.requests.some((r) => starts.includes(Number(r.slice(6).split('-')[0])))).toBe(true);
  expect(host.requests.length).toBeLessThan(20);
  const contrast = await page.evaluate(async () => {
    const v = document.querySelector('pan-oh')!;
    const b = await createImageBitmap(await v.captureScreenshot('image/png'));
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(b, 720, 450, 160, 1, 0, 0, 160, 1);
    b.close();
    const pix = ctx.getImageData(0, 0, 160, 1).data;
    let delta = 0;
    for (let i = 4; i < pix.length; i += 4) delta += Math.abs(pix[i] - pix[i - 4]);
    return delta / 159;
  });
  expect(contrast).toBeGreaterThan(20);
});

test('revisiting a resident tile reuses its slot', async ({ page, host }) => {
  await setup(page);
  await page.evaluate(() => {
    document.body.dataset.tiles = '0';
    document.addEventListener(
      'tileLoaded',
      () => (document.body.dataset.tiles = String(Number(document.body.dataset.tiles) + 1)),
      true,
    );
  });
  await show(page, host.url, { yaw: '40', zoom: '8' });
  const pan = async (yaw: number) => {
    await page.evaluate((v) => {
      document.querySelector('pan-oh')!.yaw = v;
    }, yaw);
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
  };
  await expect(page.locator('body')).toHaveAttribute('data-tiles', '1');
  await pan(180);
  await expect(page.locator('body')).toHaveAttribute('data-tiles', '2');
  const seen = host.requests.length;
  await pan(40);
  await page.waitForLoadState('networkidle');
  await expect(page.locator('body')).toHaveAttribute('data-tiles', '2');
  expect(host.requests).toHaveLength(seen);
});
