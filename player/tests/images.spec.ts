// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from './host';
import { setup, show, pixel } from './viewer';

test.beforeEach(async ({ page }) => setup(page));

test('ordinary images need no ZIP probe', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('grid.jpg')) requests.push(r.headers().range ?? 'image');
  });
  await show(page);
  expect(requests).toEqual(['image']);
  expect((await pixel(page))[0]).toBeGreaterThan(180);
  expect((await pixel(page, 480, 90))[1]).toBeGreaterThan(180);
  expect((await pixel(page, 160, 270))[2]).toBeGreaterThan(180);
});

test('bounds and crop', async ({ page }) => {
  await show(page, 'grid.jpg', {
    'lon-min': '-50',
    'lon-max': '130',
    'lat-min': '-60',
    'lat-max': '30',
  });
  const view = page.locator('pan-oh');
  await expect(view).toHaveJSProperty('yaw', 50);
  await expect(view).toHaveJSProperty('pitch', 15);
  expect((await pixel(page))[0]).toBeGreaterThan(180);
  await view.evaluate((v) => {
    v.setAttribute('crop-left', '0.69');
    v.setAttribute('background-darken', '0.18');
  });
  expect((await pixel(page))[0]).toBeLessThan(80);
});

// Synthetic fixture: convert the partial ZIP preview with sips -s format avif.
test('AVIF preview', async ({ page }) => {
  await show(page, 'grid.avif');
  expect((await pixel(page))[0]).toBeGreaterThan(140);
});

test('invalid images fail once', async ({ page }) => {
  await page.route('**/bad.jpg', (route) =>
    route.fulfill({ body: 'broken', contentType: 'image/jpeg' }),
  );
  const result = await page.evaluate(async () => {
    const view = document.createElement('pan-oh');
    let failures = 0;
    view.addEventListener('loadError', () => failures++);
    const failed = new Promise((resolve) =>
      view.addEventListener('loadError', resolve, { once: true }),
    );
    document.body.append(view);
    view.src = 'bad.jpg';
    await failed;
    return [view.loadingState, failures];
  });
  expect(result).toEqual(['error', 1]);
});
