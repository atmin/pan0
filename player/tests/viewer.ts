// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { partial } from './host';

export async function setup(page: Page) {
  await page.goto('/tests/');
  const jpg = execFileSync('unzip', ['-p', partial, 'preview.jpg']);
  await page.route('**/grid.jpg', (route) =>
    route.fulfill({ body: jpg, contentType: 'image/jpeg' }),
  );
  await page.evaluate(async () => {
    await import('../src/index.ts');
  });
}

export async function show(page: Page, src = 'grid.jpg', attrs: Record<string, string> = {}) {
  await page.evaluate(
    ({ src, attrs }) => {
      const v = document.createElement('pan-oh');
      for (const [name, value] of Object.entries(attrs)) v.setAttribute(name, value);
      v.src = src;
      document.body.append(v);
      return new Promise<void>((resolve, reject) => {
        v.addEventListener('rendered', () => resolve(), { once: true });
        v.addEventListener('loadError', (e) => reject((e as CustomEvent).detail.error), {
          once: true,
        });
      });
    },
    { src, attrs },
  );
}

export async function pixel(page: Page, x = 160, y = 90) {
  return page.evaluate(
    async ({ x, y }) => {
      const v = document.querySelector('pan-oh')!;
      const bitmap = await createImageBitmap(await v.captureScreenshot('image/png'));
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(bitmap, x, y, 1, 1, 0, 0, 1, 1);
      bitmap.close();
      return Array.from(ctx.getImageData(0, 0, 1, 1).data);
    },
    { x, y },
  );
}
