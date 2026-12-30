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
  await view.evaluate((v) => v.setAttribute('crop-left', '0.69'));
  // The new edge is in the green quadrant. The hidden red no longer contributes.
  const [red, green] = await pixel(page);
  expect(green).toBeGreaterThan(red + 50);
});

test('old background settings cannot black out a partial panorama', async ({ page }) => {
  await show(page, 'grid.jpg', {
    'lon-min': '-140',
    'lon-max': '140',
    'lat-min': '-39',
    'lat-max': '39',
    'background-darken': '0',
    'background-desaturate': '0',
    yaw: '270',
  });
  const behind = await pixel(page, 320, 180);
  expect(Math.max(...behind.slice(0, 3))).toBeGreaterThan(50);
  const exposed = await page.evaluate(() => {
    const view = document.querySelector('pan-oh')!;
    const controls = 'backgroundDarken' in view || 'backgroundDesaturate' in view;
    view.removeAttribute('background-darken');
    view.removeAttribute('background-desaturate');
    Object.assign(view, { backgroundDarken: 0, backgroundDesaturate: 1 });
    return controls;
  });
  expect(exposed).toBe(false);
  expect(await pixel(page, 320, 180)).toEqual(behind);
});

test('partial backgrounds join behind the viewer and converge at both poles', async ({ page }) => {
  await show(page, 'grid.jpg', {
    'lon-min': '-80',
    'lon-max': '80',
    'lat-min': '-30',
    'lat-max': '30',
    yaw: '270',
  });
  const view = page.locator('pan-oh');
  // The left and right edges of the photograph have different colours.
  const difference = (a: number[], b: number[]) =>
    Math.max(...a.map((value, i) => Math.abs(value - b[i])));
  const sky = await pixel(page, 319, 90);
  expect(difference(sky, await pixel(page, 321, 90))).toBeLessThan(6);
  expect(difference(sky, await pixel(page, 319, 270))).toBeGreaterThan(20);
  for (const pitch of [-89, 89]) {
    await view.evaluate((v, pitch) => v.setAttribute('pitch', String(pitch)), pitch);
    expect(difference(await pixel(page, 312, 180), await pixel(page, 328, 180))).toBeLessThan(6);
  }
});

test('only the missing ground progressively loses fine detail', async ({ page }) => {
  const stripes = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 240;
    const ctx = canvas.getContext('2d')!;
    ctx.fillRect(0, 0, 640, 240);
    ctx.fillStyle = 'white';
    for (let x = 0; x < 640; x += 64) ctx.fillRect(x, 0, 32, 240);
    return canvas.toDataURL();
  });
  await show(page, stripes, {
    'lon-min': '-80',
    'lon-max': '80',
    'lat-min': '-30',
    'lat-max': '30',
    pitch: '30',
  });
  // The bottom edge crosses the centre of the frame at y=180.
  const contrast = async (y: number) =>
    (await pixel(page, 339, y))[0] - (await pixel(page, 301, y))[0];
  expect(await contrast(170)).toBeGreaterThan(245);
  const near = await contrast(196);
  expect(near).toBeGreaterThan(80);
  expect(near).toBeLessThan(240);
  expect(Math.abs(await contrast(270))).toBeLessThan(15);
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
