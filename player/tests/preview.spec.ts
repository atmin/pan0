// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect, partial } from './host';
import { setup, show, pixel } from './viewer';

test('file and HTTP render the same pose', async ({ page, host }) => {
  await setup(page);
  await show(page, host.url + '?signed=1');
  const pose = () =>
    page.evaluate(() => {
      const v = document.querySelector('pan-oh')!;
      return [v.yaw, v.pitch, v.zoom, v.lonMin, v.lonMax, v.latMin, v.latMax];
    });
  const expected = [110, -10, 2, -140, 100, -50, 70];
  expect(await pose()).toEqual(expected);
  expect(host.requests[0]).toBe('bytes=0-16383');
  const color = await pixel(page);
  expect(color[0]).toBeGreaterThan(180);
  await page.context().setOffline(true);
  await page.locator('input').setInputFiles(partial);
  await page.evaluate(() =>
    document.querySelector('pan-oh')!.open(document.querySelector('input')!.files![0]),
  );
  expect(await pose()).toEqual(expected);
  expect((await pixel(page))[0]).toBeGreaterThan(180);
});

test('landing starts with the ground at the centre of the map', async ({ page }) => {
  await setup(page);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(1000);
  await show(page, 'grid.jpg', { landing: '' });
  // Sample just left of the central ray to avoid the white cross on the grid.
  // The lower left quadrant is blue and the upper left quadrant is red.
  const [red, , blue] = await pixel(page, 316, 180);
  expect(blue).toBeGreaterThan(180);
  expect(red).toBeLessThan(80);
});

test('one landing completes with requested pose', async ({ page, host }) => {
  await setup(page);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(() => {
    for (const name of ['rendered', 'textureLoaded', 'landingEnd']) {
      document.addEventListener(
        name,
        () => {
          document.body.dataset[name] = String(Number(document.body.dataset[name] ?? 0) + 1);
        },
        true,
      );
    }
  });
  await show(page, host.url, { landing: '', yaw: '33', pitch: '-4', zoom: '3' });
  await expect(page.locator('body')).toHaveAttribute('data-landing-end', '1');
  expect(
    await page.evaluate(() => {
      const v = document.querySelector('pan-oh')!;
      return [
        v.yaw,
        v.pitch,
        v.zoom,
        document.body.dataset.rendered,
        document.body.dataset.textureLoaded,
      ];
    }),
  ).toEqual([33, -4, 3, '1', '1']);
});

test('drag cancels landing', async ({ page, host }) => {
  await setup(page);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await show(page, host.url, { landing: '' });
  await page.mouse.move(120, 100);
  await page.mouse.down();
  await page.mouse.move(142, 115);
  // Hold before releasing so this is a drag, not a flick.
  await page.waitForTimeout(140);
  await page.mouse.up();
  const pose = () =>
    page.evaluate(() => {
      const v = document.querySelector('pan-oh')!;
      return [v.pitch, v.zoom];
    });
  const initial = await pose();
  expect(initial[1]).toBeLessThan(2);
  await page.waitForTimeout(120);
  expect(await pose()).toEqual(initial);
});

test('format override and reduced motion', async ({ page, host }) => {
  await setup(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await show(page, host.url.replace('test.pano.zip', 'opaque'), { format: 'pano', landing: '' });
  await expect(page.locator('pan-oh')).toHaveJSProperty('zoom', 2);
  await expect(page.locator('pan-oh')).toHaveJSProperty('pitch', -10);
});

test('upgrading static HTML reads the prefix once', async ({ page, host }) => {
  const probes: string[] = [];
  page.on('request', (req) => {
    if (req.url() === host.url && req.headers().range === 'bytes=0-16383') probes.push(req.url());
  });
  await page.evaluate(async (url) => {
    document.body.innerHTML = '<pan-oh src="' + url + '" landing></pan-oh>';
    await import('../src/index.ts');
  }, host.url);
  await expect(page.locator('pan-oh')).toHaveJSProperty('loadingState', 'loaded');
  expect(probes).toHaveLength(1);
});

test('landing displays the preview alone and requests detail after arrival', async ({
  page,
  host,
}) => {
  await setup(page);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(() => {
    let landed = false;
    const fetchRange = window.fetch;
    window.fetch = (url, init) => {
      // The preview fits inside the prefix in this fixture.
      const range = new Headers(init?.headers).get('range');
      if (!landed && range && range !== 'bytes=0-16383') document.body.dataset.early = range;
      return fetchRange(url, init);
    };
    document.addEventListener('landingEnd', () => (landed = true), true);
    document.addEventListener(
      'tileLoaded',
      () => (document.body.dataset.detail = landed ? 'landed' : 'early'),
      true,
    );
  });
  await show(page, host.url, { landing: '', zoom: '8' });
  await expect(page.locator('body')).toHaveAttribute('data-detail', 'landed');
  expect(await page.locator('body').getAttribute('data-early')).toBeNull();
  expect(host.requests.length).toBeGreaterThan(1);
});
