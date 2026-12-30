// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from './host';
import { setup, show, pixel } from './viewer';
import type { Page } from '@playwright/test';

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

async function freeze(page: Page) {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(1000);
}

function pose(page: Page) {
  return page.evaluate(() => {
    const v = document.querySelector('pan-oh')!;
    return [v.yaw, v.pitch, v.zoom];
  });
}

async function swipe(page: Page, end: 'pointerup' | 'pointercancel' | null = 'pointerup', hold = 0) {
  const c = page.locator('canvas');
  const p = { pointerType: 'touch', pointerId: 7 };
  await c.dispatchEvent('pointerdown', { ...p, clientX: 100, clientY: 100 });
  await page.clock.runFor(40);
  const to = { ...p, clientX: 140, clientY: 120 };
  await c.dispatchEvent('pointermove', to);
  if (!end) return;
  if (hold) await page.clock.runFor(hold);
  await c.dispatchEvent(end, to);
  await c.dispatchEvent('lostpointercapture', to);
}

test('a touch flick coasts in the drag direction, slows and stops on contact', async ({ page }) => {
  await freeze(page);
  await swipe(page);
  const released = await pose(page);
  await page.clock.runFor(96);
  const first = await pose(page);
  await page.clock.runFor(96);
  const second = await pose(page);
  for (const axis of [0, 1]) {
    expect(first[axis]).toBeLessThan(released[axis]);
    expect(second[axis]).toBeLessThan(first[axis]);
    expect(first[axis] - second[axis]).toBeLessThan(released[axis] - first[axis]);
  }
  await page.locator('canvas').dispatchEvent('pointerdown', { pointerId: 8, pointerType: 'touch' });
  await page.clock.runFor(96);
  expect(await pose(page)).toEqual(second);
});

test('mouse flick coasts until the camera is reset', async ({ page }) => {
  await freeze(page);
  await page.mouse.move(160, 100);
  await page.mouse.down();
  await page.clock.runFor(40);
  await page.mouse.move(100, 100);
  await page.mouse.up();
  const released = await pose(page);
  await page.clock.runFor(96);
  expect((await pose(page))[0]).toBeGreaterThan(released[0]);
  await page.evaluate(() => {
    document.querySelector('pan-oh')!.yaw = 90;
  });
  await page.clock.runFor(96);
  expect((await pose(page))[0]).toBe(90);
});

test('holding, cancellation and reduced motion suppress momentum', async ({ page }) => {
  await freeze(page);
  for (const end of ['held', 'cancel', 'reduce']) {
    if (end === 'reduce') await page.emulateMedia({ reducedMotion: 'reduce' });
    await swipe(page, end === 'cancel' ? 'pointercancel' : 'pointerup', end === 'held' ? 140 : 0);
    const released = await pose(page);
    await page.clock.runFor(96);
    expect(await pose(page)).toEqual(released);
  }
});

test('a pinch coasts in zoom only and the wheel settles at its target', async ({ page }) => {
  await freeze(page);
  const c = page.locator('canvas');
  const first = { pointerType: 'touch', pointerId: 1, clientX: 100, clientY: 100 };
  const second = { ...first, pointerId: 2, clientX: 200 };
  await c.dispatchEvent('pointerdown', first);
  await c.dispatchEvent('pointerdown', second);
  await page.clock.runFor(64);
  await c.dispatchEvent('pointermove', { ...second, clientX: 230 });
  await c.dispatchEvent('pointerup', { ...second, clientX: 230 });
  await c.dispatchEvent('pointerup', first);
  const released = await pose(page);
  await page.clock.runFor(96);
  const zoomed = await pose(page);
  expect(zoomed.slice(0, 2)).toEqual(released.slice(0, 2));
  expect(zoomed[2]).toBeGreaterThan(released[2]);
  await c.dispatchEvent('wheel', { deltaY: 100 });
  const start = await pose(page);
  await page.clock.runFor(96);
  expect((await pose(page))[2]).toBeLessThan(start[2]);
  await page.clock.runFor(500);
  const settled = await pose(page);
  expect(settled[2]).toBeCloseTo(zoomed[2] * Math.exp(-0.15), 2);
  await page.clock.runFor(96);
  expect(await pose(page)).toEqual(settled);
});

test('a late frame preserves the wheel target', async ({ page }) => {
  await freeze(page);
  await page.locator('canvas').dispatchEvent('wheel', { deltaY: -100 });
  await page.clock.fastForward(500);
  expect((await pose(page))[2]).toBeCloseTo(2 * Math.exp(0.15), 5);
});

for (const state of ['dragging', 'coasting']) {
  test(`changing the source while ${state} clears motion`, async ({ page }) => {
    await freeze(page);
    await swipe(page, state === 'dragging' ? null : 'pointerup');
    await page.clock.runFor(32);
    await page.evaluate(async () => {
      const view = document.querySelector('pan-oh')!;
      const image = await fetch('grid.jpg');
      await view.open(new File([await image.blob()], 'next.jpg'));
    });
    const loaded = await pose(page);
    if (state === 'dragging') {
      await page.locator('canvas').dispatchEvent('pointerup', { pointerType: 'touch', pointerId: 7 });
    }
    await page.clock.runFor(96);
    expect(await pose(page)).toEqual(loaded);
  });
}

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
