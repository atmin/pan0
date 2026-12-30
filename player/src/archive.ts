// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ByteSource } from './bytes';

export type Entry = [offset: number, length: number, checksum: number];
export type Bounds = [west: number, east: number, south: number, north: number];
export interface Size {
  width: number;
  height: number;
}
export interface Level extends Size {
  tiles: Entry[];
}
export interface Index extends Size {
  version: 1;
  tileSize: 512 | 1024;
  bounds: Bounds;
  preview: Size & { record: Entry };
  levels: Level[];
}
const table = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let b = 0; b < 8; b++) i = (i >>> 1) ^ (i & 1 ? 0xedb88320 : 0);
  return i;
});

export function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = table[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function check(ok: unknown, detail: string): asserts ok {
  if (!ok) throw Error('Invalid panorama ' + detail);
}

// Inspect the baseline frame before handing untrusted dimensions to the image decoder.
export function checkJPEG(data: Uint8Array, width: number, height: number) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const end = data.length - 2;
  check(data.length >= 4 && view.getUint16(0) === 0xffd8 && view.getUint16(end) === 0xffd9, 'JPEG');
  let components = 0;
  const ids = new Set<number>();
  for (let pos = 2; pos + 4 < end; ) {
    check(data[pos++] === 255, 'JPEG marker');
    const marker = data[pos++];
    const length = view.getUint16(pos);
    check(length >= 2 && pos + length <= end, 'JPEG segment');
    if (marker === 0xe0) {
      const jfif = [74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
      check(pos === 4 && length === 16 && jfif.every((b, i) => data[pos + 2 + i] === b), 'JFIF');
    } else if (marker === 0xc0) {
      const count = data[pos + 7];
      check(
        !components &&
          (count === 1 || count === 3) &&
          length === 8 + 3 * count &&
          data[pos + 2] === 8 &&
          view.getUint16(pos + 3) === height &&
          view.getUint16(pos + 5) === width,
        'JPEG frame',
      );
      components = count;
      for (let i = 0; i < count; i++) ids.add(data[pos + 8 + i * 3]);
      check(ids.size === count, 'JPEG component ids');
    } else if (marker === 0xda) {
      check(
        components &&
          data[pos + 2] === components &&
          length === 6 + 2 * components &&
          pos + length < end,
        'JPEG scan',
      );
      for (let i = 0; i < components; i++)
        check(ids.delete(data[pos + 3 + 2 * i]), 'JPEG component selection');
      check(
        data[pos + length - 3] === 0 &&
          data[pos + length - 2] === 63 &&
          data[pos + length - 1] === 0,
        'baseline scan',
      );
      for (let i = pos + length; i < end; i++) {
        if (data[i] === 255) check(data[++i] === 0, 'JPEG scan marker');
      }
      return;
    } else {
      check(marker === 0xdb || marker === 0xc4, 'JPEG encoding');
    }
    pos += length;
  }
  throw Error('Missing JPEG scan');
}

function validate(index: Index, available: number) {
  const { width, height, bounds, tileSize, levels, preview } = index;
  check(Object.keys(index).length === 7 && Object.keys(preview).length === 3, 'index fields');
  const dimension = (n: number) => Number.isInteger(n) && n > 0 && n <= 65535;
  check(index.version === 1 && dimension(width) && dimension(height), 'version or dimensions');
  check(tileSize === 512 || tileSize === 1024, 'tile size');
  check(
    Array.isArray(bounds) &&
      bounds.length === 4 &&
      bounds.every(Number.isFinite) &&
      bounds[0] >= -180 &&
      bounds[0] < bounds[1] &&
      bounds[1] <= 180 &&
      bounds[2] >= -90 &&
      bounds[2] < bounds[3] &&
      bounds[3] <= 90,
    'bounds',
  );
  check(
    dimension(preview.width) &&
      dimension(preview.height) &&
      preview.width <= width &&
      preview.height <= height &&
      Math.max(preview.width, preview.height) <= 2048,
    'preview',
  );
  const shapes: Size[] = [];
  let w = width,
    h = height;
  for (;;) {
    shapes.unshift({ width: w, height: h });
    if (Math.max(w, h) <= tileSize) break;
    w = Math.ceil(w / 2);
    h = Math.ceil(h / 2);
  }
  check(Array.isArray(levels) && levels.length === shapes.length, 'levels');
  let offset = 0;
  let count = 0;
  function record(entry: Entry, name: string) {
    offset += 30 + name.length;
    check(
      Array.isArray(entry) &&
        entry.length === 3 &&
        entry.every(Number.isSafeInteger) &&
        entry[0] === offset &&
        entry[1] > 0 &&
        entry[1] <= 8 * 1024 ** 2 &&
        entry[2] >= 0 &&
        entry[2] <= 0xffffffff,
      'entry ' + name,
    );
    offset += entry[1];
    check(offset <= available, 'entry outside file');
  }
  record(preview.record, 'preview.jpg');
  for (const [z, level] of levels.entries()) {
    const cols = Math.ceil(level.width / tileSize);
    const rows = Math.ceil(level.height / tileSize);
    count += cols * rows;
    check(
      Object.keys(level).length === 3 &&
        level.width === shapes[z].width &&
        level.height === shapes[z].height &&
        Array.isArray(level.tiles) &&
        level.tiles.length === cols * rows &&
        count <= 65536,
      'tile grid',
    );
    level.tiles.forEach((entry, i) =>
      record(entry, `tiles/${z}/${i % cols}_${Math.floor(i / cols)}.jpg`),
    );
  }
}

export type Archive = Awaited<ReturnType<typeof openArchive>>;

export async function openArchive(source: ByteSource, signal?: AbortSignal) {
  const prefix = await source.read(0, 16384, signal);
  const view = new DataView(prefix.buffer, prefix.byteOffset, prefix.length);
  const text = new TextDecoder('utf-8', { fatal: true });
  const first = 43;
  check(
    prefix.length >= first &&
      view.getUint32(0, true) === 0x04034b50 &&
      view.getUint32(6, true) === 0 &&
      view.getUint16(10, true) === 0 &&
      view.getUint16(12, true) === 33 &&
      view.getUint16(26, true) === 13 &&
      view.getUint16(28, true) === 0 &&
      text.decode(prefix.subarray(30, first)) === 'panorama.json',
    'ZIP prefix',
  );
  const length = view.getUint32(18, true);
  const base = first + length;
  check(
    length > 0 &&
      length <= 4 * 1024 ** 2 &&
      length === view.getUint32(22, true) &&
      source.size !== undefined &&
      base < source.size,
    'index size',
  );

  async function bytes(start: number, length: number, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (start >= prefix.length) return source.read(start, length, signal);
    if (start + length <= prefix.length) return prefix.subarray(start, start + length);
    const cached = prefix.subarray(start);
    const joined = new Uint8Array(length);
    joined.set(cached);
    joined.set(await source.read(prefix.length, length - cached.length, signal), cached.length);
    return joined;
  }

  const json = await bytes(first, length, signal);
  check(crc32(json) === view.getUint32(14, true), 'index checksum');
  const index: Index = JSON.parse(text.decode(json));
  validate(index, source.size - base);

  async function read(
    [offset, length, crc]: Entry,
    width: number,
    height: number,
    signal?: AbortSignal,
  ) {
    const data = await bytes(base + offset, length, signal);
    check(data.length === length && crc32(data) === crc, 'JPEG checksum');
    checkJPEG(data, width, height);
    return data;
  }

  return {
    index,
    readPreview(signal?: AbortSignal) {
      const { record, width, height } = index.preview;
      return read(record, width, height, signal);
    },
    readTile(z: number, x: number, y: number, signal?: AbortSignal) {
      const l = index.levels[z],
        s = index.tileSize;
      check(
        l &&
          Number.isInteger(x) &&
          Number.isInteger(y) &&
          x >= 0 &&
          x * s < l.width &&
          y >= 0 &&
          y * s < l.height,
        'tile coordinate',
      );
      return read(
        l.tiles[y * Math.ceil(l.width / s) + x],
        Math.min(s, l.width - x * s),
        Math.min(s, l.height - y * s),
        signal,
      );
    },
  };
}
