// SPDX-License-Identifier: AGPL-3.0-or-later
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test, expect, partial, tiny } from './host';

for (const path of [tiny, partial]) {
  test(
    'file reads make no requests and match the ZIP directory ' + path,
    async ({ page, host }) => {
      await page.locator('input').setInputFiles(path);
      const sizes = await page.evaluate(async () => {
        const { openArchive } = await import('../src/archive.ts');
        const { FileSource } = await import('../src/bytes.ts');
        const a = await openArchive(new FileSource(document.querySelector('input')!.files![0]));
        const results = [Array.from(await a.readPreview())];
        for (const [level, l] of a.index.levels.entries()) {
          const cols = Math.ceil(l.width / a.index.tileSize);
          for (let i = 0; i < l.tiles.length; i++) {
            results.push(Array.from(await a.readTile(level, i % cols, Math.floor(i / cols))));
          }
        }
        return results;
      });
      const extracted = execFileSync('unzip', ['-p', path, '*.jpg']);
      expect(Buffer.concat(sizes.map((chunk) => Buffer.from(chunk))).equals(extracted)).toBe(true);
      expect(host.requests).toEqual([]);
    },
  );
}

test('uses only front ranges including a long index', async ({ page, host }, info) => {
  host.path = info.outputPath('wide.zip');
  execFileSync('python3', ['../testdata/make.py', '--wide', host.path]);
  const indexLength = execFileSync('unzip', ['-p', host.path, 'panorama.json']).length;
  const n = await page.evaluate(async (url) => {
    const { openArchive } = await import('../src/archive.ts');
    const { HttpSource } = await import('../src/bytes.ts');
    const archive = await openArchive(new HttpSource(url));
    await archive.readPreview();
    return archive.index.width;
  }, host.url);
  expect(n).toBe(16384);
  expect(host.requests.slice(0, 2)).toEqual(['bytes=0-16383', 'bytes=16384-' + (42 + indexLength)]);
  expect(host.requests).toHaveLength(3);
});

test('rejects bad headers, offsets and CRCs', async ({ page }) => {
  await page.goto('/tests/');
  const accepted = await page.evaluate(
    async (raw) => {
      const { openArchive, crc32 } = await import('../src/archive.ts');
      const { FileSource } = await import('../src/bytes.ts');
      const invalid = [];
      for (const key of [
        'signature',
        'compression',
        'timestamp',
        'crc',
        'offset',
        'version',
        'tiles',
        'preview',
      ]) {
        const bytes = Uint8Array.from(raw);
        const view = new DataView(bytes.buffer);
        const end = 43 + view.getUint32(18, true);
        if (key === 'signature') bytes[0] = 0;
        if (key === 'timestamp') bytes[12] = 0;
        if (key === 'compression') bytes[8] = 8;
        if (key === 'crc') bytes[14] ^= 1;
        if (key === 'preview') bytes[end + 41] ^= 1;
        if (['version', 'offset', 'tiles'].includes(key)) {
          const index = JSON.parse(new TextDecoder().decode(bytes.subarray(43, end)));
          if (key === 'offset') index.preview.record[0] = 42;
          if (key === 'version') index.version = 2;
          if (key === 'tiles') index.levels[0].height++;
          bytes.set(new TextEncoder().encode(JSON.stringify(index)), 43);
          view.setUint32(14, crc32(bytes.subarray(43, end)), true);
        }
        try {
          const archive = await openArchive(new FileSource(new Blob([bytes])));
          await archive.readPreview();
          invalid.push(key);
        } catch {
          /* expected */
        }
      }
      return invalid;
    },
    Array.from(readFileSync(tiny)),
  );
  expect(accepted).toEqual([]);
});

test('rejects oversized JPEGs before decoding', async ({ page }) => {
  await page.goto('/tests/');
  const result = await page.evaluate(
    async (raw) => {
      const { checkJPEG } = await import('../src/archive.ts');
      const bytes = Uint8Array.from(raw);
      checkJPEG(bytes, 13, 9);
      const frame = bytes.findIndex((v, i) => v === 255 && bytes[i + 1] === 192);
      const scan = bytes.findIndex((v, i) => v === 255 && bytes[i + 1] === 218);
      for (const pos of [frame + 5, frame + 9, 6, scan + 5, scan + 11, scan + 12, scan + 13]) {
        const bad = bytes.slice();
        bad[pos] = 255;
        try {
          checkJPEG(bad, 13, 9);
          return false;
        } catch {
          /* expected */
        }
      }
      bytes[frame + 5] = 255;
      try {
        checkJPEG(bytes, 13, 9);
        return false;
      } catch {
        return true;
      }
    },
    Array.from(execFileSync('unzip', ['-p', tiny, 'preview.jpg'])),
  );
  expect(result).toBe(true);
});

test('rejects unknown index fields', async ({ page }) => {
  await page.goto('/tests/');
  const accepted = await page.evaluate(
    async (raw) => {
      const { openArchive, crc32 } = await import('../src/archive.ts');
      const { FileSource } = await import('../src/bytes.ts');
      const bytes = Uint8Array.from(raw);
      const base = 43 + new DataView(bytes.buffer).getUint32(18, true);
      for (const field of ['root', 'preview', 'level']) {
        const index = JSON.parse(new TextDecoder().decode(bytes.subarray(43, base)));
        const obj =
          field === 'root' ? index : field === 'preview' ? index.preview : index.levels[0];
        obj.unexpected = 1;
        const json = new TextEncoder().encode(JSON.stringify(index));
        const data = new Uint8Array(43 + json.length + bytes.length - base);
        data.set(bytes.subarray(0, 43));
        data.set(json, 43);
        data.set(bytes.subarray(base), 43 + json.length);
        const view = new DataView(data.buffer);
        view.setUint32(14, crc32(json), true);
        view.setUint32(18, json.length, true);
        view.setUint32(22, json.length, true);
        try {
          await openArchive(new FileSource(new Blob([data])));
          return field;
        } catch {
          /* expected */
        }
      }
      return '';
    },
    Array.from(readFileSync(tiny)),
  );
  expect(accepted).toBe('');
});
