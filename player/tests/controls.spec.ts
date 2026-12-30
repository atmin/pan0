// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from './host';
import { setup, show, pixel } from './viewer';

test.beforeEach(async ({ page }) => {
  await setup(page);
  await show(page);
});

test('drag and pinch', async ({ page }) => {
  const v = page.locator('pan-oh');
  await page.mouse.move(100, 100);
  await page.mouse.down();
  await page.mouse.move(190, 130);
  await page.mouse.up();
  expect(await v.evaluate((e) => (e as HTMLElementTagNameMap['pan-oh']).yaw)).not.toBe(90);
  const c = v.locator('canvas');
  for (const [type, id, x] of [
    ['pointerdown', 1, 100],
    ['pointerdown', 2, 170],
    ['pointermove', 2, 260],
  ] as const) {
    await c.dispatchEvent(type, { pointerType: 'touch', pointerId: id, clientX: x, clientY: 100 });
  }
  expect(await page.evaluate(() => document.querySelector('pan-oh')!.zoom)).toBeGreaterThan(2);
});

test('multiple viewers have independent keyboard input', async ({ page }) => {
  await show(page);
  await page.locator('canvas').first().focus();
  await page.keyboard.press('ArrowLeft');
  const angles = await page.evaluate(() =>
    [...document.querySelectorAll('pan-oh')].map((e) => e.yaw),
  );
  expect(angles[0]).not.toBe(90);
  expect(angles[1]).toBe(90);
});

test('disconnect and reconnect', async ({ page }) => {
  await page.evaluate(() => {
    const v = document.querySelector('pan-oh')!;
    v.remove();
    document.body.append(v);
  });
  await expect(page.locator('pan-oh')).toHaveJSProperty('loadingState', 'loaded');
  expect((await pixel(page))[0]).toBeGreaterThan(180);
});
