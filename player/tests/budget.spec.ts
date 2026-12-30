// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from './host';
import { setup, show, pixel } from './viewer';

test('low shader precision leaves the preview usable', async ({ page, host }) => {
  await setup(page);
  await page.evaluate(() => {
    const p = WebGLRenderingContext.prototype;
    const original = p.getShaderPrecisionFormat;
    p.getShaderPrecisionFormat = function (t, p) {
      return p === this.HIGH_FLOAT ? null : original.call(this, t, p);
    };
  });
  await show(page, host.url, { zoom: '8' });
  await page.waitForLoadState('networkidle');
  expect(host.requests).toEqual(['bytes=0-16383']);
  expect((await pixel(page))[0]).toBeGreaterThan(180);
});

test('stalled decoder stays bounded across a source replacement', async ({ page }) => {
  await page.goto('/tests/');
  const counts = await page.evaluate(async () => {
    const { ImageBudget } = await import('../src/budget.ts');
    const budget = new ImageBudget();
    const results = [];
    for (const size of [512, 1024]) {
      const frames = [new AbortController(), new AbortController()];
      let decoded = 0,
        active = 0,
        peakBytes = 0,
        peakReads = 0,
        peakDecodes = 0;
      const length = size * size * 4;
      let go!: () => void;
      const wait = new Promise<void>((resolve) => {
        go = resolve;
      });
      const original = window.createImageBitmap;
      window.createImageBitmap = (async () => {
        peakDecodes = Math.max(peakDecodes, ++decoded);
        await wait;
        return {
          close() {
            decoded--;
          },
        } as ImageBitmap;
      }) as typeof createImageBitmap;
      const tasks = frames.map(async (controller, i) => {
        if (i === 1) {
          while (decoded < 2) await new Promise((r) => setTimeout(r, 5));
          frames[0].abort();
          setTimeout(go, 50);
        }
        await Promise.all(
          Array.from({ length: 12 }, async () => {
            try {
              await budget.withImage(
                length,
                controller.signal,
                async () => {
                  peakReads = Math.max(peakReads, ++active);
                  peakBytes = Math.max(peakBytes, budget.reservedBytes);
                  await new Promise((resolve) => setTimeout(resolve, 2));
                  active--;
                  return new Uint8Array(1);
                },
                () => {},
              );
            } catch (e) {
              if (!controller.signal.aborted) throw e;
            }
          }),
        );
      });
      await Promise.all(tasks);
      window.createImageBitmap = original;
      results.push({ peakReads, peakDecodes, peakBytes, held: budget.reservedBytes });
    }
    return results;
  });
  for (const r of counts) {
    expect(r.peakReads).toBeLessThanOrEqual(4);
    expect(r.peakDecodes).toBe(2);
    expect(r.peakBytes).toBe(16 * 1024 ** 2);
    expect(r.held).toBe(0);
  }
});
