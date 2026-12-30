// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from '@playwright/test';
import { selectTiles } from '../src/visibility';
import type { Index, Entry } from '../src/archive';
import type { View } from '../src/types';

const base: View = {
  yaw: 90,
  pitch: 0,
  zoom: 8,
  bounds: [-180, 180, -90, 90],
  crop: [0, 1, 0, 1],
  darken: 0.7,
  desaturate: 0.5,
};
function fake(w: number, h: number): Index {
  const index: Index = {
    version: 1,
    width: w,
    height: h,
    bounds: base.bounds,
    tileSize: 512,
    preview: { width: 257, height: 129, record: [41, 1024, 0] },
    levels: [],
  };
  for (;;) {
    index.levels.unshift({
      width: w,
      height: h,
      tiles: Array<Entry>(Math.ceil(w / 512) * Math.ceil(h / 512)).fill([41, 1024, 0]),
    });
    if (Math.max(w, h) <= 512) return index;
    w = Math.ceil(w / 2);
    h = Math.ceil(h / 2);
  }
}

test('seam and poles respect slot bounds', () => {
  const idx = fake(8192, 4096);
  const seam = selectTiles(idx, { ...base, yaw: 270 }, 960, 540, 16);
  expect(new Set(seam.map((t) => t.x))).toEqual(new Set([0, 15]));
  for (const pitch of [-89, 89]) {
    const tiles = selectTiles(idx, { ...base, pitch }, 960, 540, 16);
    expect(tiles.length).toBeGreaterThan(0);
    expect(tiles.length).toBeLessThanOrEqual(16);
    expect(new Set(tiles.map((t) => t.z)).size).toBe(1);
    expect(new Set(tiles.map((t) => t.x)).size).toBe(Math.ceil(idx.levels[tiles[0].z].width / 512));
  }
});

test('partial coverage and odd edge pixels', () => {
  const idx = fake(1025, 513);
  const partial: View = { ...base, bounds: [-140, 100, -50, 70], yaw: 230, pitch: 50 };
  const edge = selectTiles(idx, partial, 1600, 900, 16);
  expect(edge.some((t) => t.x === 2 && t.y === 1)).toBe(true);
  expect(selectTiles(idx, { ...partial, yaw: -65, pitch: 0 }, 1600, 900, 16)).toEqual([]);
});

test('a viewport with no detail gain keeps its preview', () => {
  const idx = fake(2048, 1024);
  idx.preview.width = idx.width;
  idx.preview.height = idx.height;
  expect(selectTiles(idx, base, 800, 400, 16)).toEqual([]);
});
