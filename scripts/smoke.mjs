// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
import { join } from 'node:path';

const { chromium, webkit } = createRequire(new URL('../player/package.json', import.meta.url))('@playwright/test');
const root = process.argv[2];
const server = spawn('bin/testhost', ['-dir', root, '-port', '0'], { stdio: ['ignore', 'pipe', 'inherit'] });

// Compare the actual rendered canvas region, including on WebGL implementations
// that clear the drawing buffer between frames.
async function contrast(page) {
  const shot = await page.screenshot({clip: {x: 400, y: 240, width: 160, height: 120}});
  return page.evaluate(async data => {
    const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
    const pixels = await createImageBitmap(new Blob([bytes], {type: 'image/png'}));
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    ctx.drawImage(pixels, 0, 0);
    const rgba = ctx.getImageData(0, 0, 160, 120).data;
    let delta = 0;
    for (let i = 4; i < rgba.length; i += 4) delta += Math.abs(rgba[i] - rgba[i-4]);
    return delta / (160*120);
  }, shot.toString('base64'));
}

async function check(engine, url) {
  const browser = await engine.launch(engine === chromium ? {args: ['--enable-unsafe-swiftshader']} : {});
  try {
    const page = await browser.newPage({viewport: {width: 960, height: 600}, reducedMotion: 'reduce'});
    page.setDefaultTimeout(20000);
    const errors = [];
    const ranges = [];
    const requests = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => requests.push(r.url()));
    page.on('response', r => {
      if (r.url().endsWith('.pano.zip')) {
        ranges.push([r.url().split('/').pop(), r.request().headers().range, r.status(), r.headers()['content-range']]);
      }
    });
    await page.addInitScript(() => {
      window.ready = window.details = 0;
      document.addEventListener('rendered', () => window.ready++, true);
      document.addEventListener('tileLoaded', () => window.details++, true);
    });
    await page.goto(url);
    await page.waitForFunction(() => window.ready === 1);
    assert.equal(ranges[0][1], 'bytes=0-16383');
    await page.locator('#zoom-in').click();
    await page.waitForFunction(() => document.querySelector('pan-oh').zoom > 2.75);
    await page.locator('#reset').click();
    await page.waitForFunction(() => document.querySelector('pan-oh').zoom === 2.75);
    assert.ok(requests.every(path => path.startsWith(url)));

    const grid = await readFile(join(root, 'grid.pano.zip'));
    const base = 43 + grid.readUInt32LE(18);
    const index = JSON.parse(grid.subarray(43, base));
    const [offset, length] = index.preview.record;
    const previewEnd = base + offset + length;
    const expected = new Set(index.levels.flatMap(level => level.tiles)
      .map(([start, size]) => `bytes=${base + start}-${base + start + size - 1}`));
    expected.add('bytes=0-16383');
    expected.add(`bytes=16384-${previewEnd - 1}`);
    let unblock;
    const hold = new Promise(resolve => { unblock = resolve; });
    await page.route('**/grid.pano.zip', async route => {
      const first = Number(route.request().headers().range?.match(/^bytes=(\d+)-/)?.[1]);
      if (first >= previewEnd) await hold;
      await route.continue();
    });
    await page.evaluate(() => {
      window.details = 0;
      const view = document.querySelector('pan-oh');
      view.setAttribute('src', './grid.pano.zip');
    });
    await page.waitForFunction(() => window.ready === 2);
    await page.evaluate(() => { document.querySelector('pan-oh').zoom = 8; });
    const painted = () => page.evaluate(() => new Promise(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await painted();
    const preview = await contrast(page);
    unblock();
    await page.waitForFunction(() => window.details >= 4);
    await page.waitForLoadState('networkidle');
    const detailed = await contrast(page);
    assert.ok(detailed > preview + 2, `expected finer detail, preview=${preview} tiled=${detailed}`);
    const camera = () => page.locator('pan-oh').evaluate(view => [view.yaw, view.pitch, view.zoom]);
    const pose = await camera();
    await page.locator('pan-oh').evaluate(view => { window.details = 0; view.yaw += 100; });
    await page.waitForFunction(() => window.details > 0);
    await page.waitForLoadState('networkidle');
    // Returning to a warm view should draw from the resident atlas with no new requests.
    const warm = requests.length;
    await page.locator('pan-oh').evaluate((view, yaw) => { view.yaw = yaw; }, pose[0]);
    await painted();
    assert.equal(requests.length, warm);
    await page.waitForLoadState('networkidle');
    assert.deepEqual(await camera(), pose);
    assert.ok(Math.abs((await contrast(page)) - detailed) < 1, 'detail changed when returning to the same pose');
    for (const [file, range, status, contentRange] of ranges) {
      assert.equal(status, 206);
      assert.match(range, /^bytes=\d+-\d+$/);
      assert.match(contentRange, /^bytes \d+-\d+\/\d+$/);
      if (file === 'grid.pano.zip') assert.ok(expected.has(range), 'unindexed range: ' + range);
    }
    await writeFile(`bin/ranges-${engine.name()}.json`, JSON.stringify(ranges, null, 2));
    await page.context().setOffline(true);
    const before = requests.length;
    await page.evaluate(() => { window.details = 0; });
    await page.locator('#open-file').setInputFiles({name: 'renamed.zip', mimeType: 'application/zip', buffer: grid});
    await page.waitForFunction(() => window.ready === 3);
    await page.evaluate(() => { document.querySelector('pan-oh').zoom = 8; });
    await page.waitForFunction(() => window.details > 0);
    await page.locator('#open-file').setInputFiles('testdata/partial.pano.zip');
    await page.waitForFunction(() => window.ready === 4);
    assert.deepEqual(await camera(), [110, -10, 2]);
    await page.locator('pan-oh').evaluate(view => { view.yaw = 175; view.pitch = 12; });
    await page.locator('#reset').click();
    assert.deepEqual(await camera(), [110, -10, 2]);
    await page.locator('#open-file').setInputFiles(join(root, 'grid.jpg'));
    await page.waitForFunction(() => window.ready === 5);
    assert.deepEqual(requests.slice(before).filter(path => !path.startsWith('blob:')), [], 'a local file triggered a request');
    assert.deepEqual(errors, []);
    console.log(`${engine.name()}: ${ranges.length} ranges, detail ${preview.toFixed(1)} → ${detailed.toFixed(1)}, local file offline`);
  } finally {
    await browser.close();
  }
}

try {
  const first = await createInterface({input: server.stdout})[Symbol.asyncIterator]().next();
  assert.ok(first.value?.startsWith('http://127.0.0.1:'));
  for (const engine of [chromium, webkit]) await check(engine, first.value);
} finally {
  server.kill();
}
