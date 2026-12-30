// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Index } from './archive';
import type { View } from './types';

export interface Tile {
  z: number;
  x: number;
  y: number;
  key: string;
  length: number;
}
const radians = Math.PI / 180;

export function selectTiles(
  index: Index,
  view: View,
  width: number,
  height: number,
  slots: number,
): Tile[] {
  const { zoom, pitch, yaw, bounds, crop } = view;
  if (!width || !height || zoom < 1.6 || !slots) return [];
  const [west, east, south, north] = bounds.map((x) => x * radians);
  const sx = east - west,
    sy = north - south;
  const size = Math.max(width, height);
  const focal = (size / 2) * Math.max(1, zoom - 1);
  const { levels, preview, tileSize } = index;
  if (preview.width >= focal * sx && preview.height >= focal * sy) return [];
  let z = levels.findIndex((l) => l.width >= focal * sx && l.height >= focal * sy);
  if (z < 0) z = levels.length - 1;

  // Mirror the projection shader. An evenly spaced screen grid avoids a
  // longitude bounding box that selects the entire sphere at the wrap.
  const cy = Math.cos(yaw * radians),
    syaw = Math.sin(yaw * radians);
  const cp = Math.cos(pitch * radians),
    sp = Math.sin(pitch * radians);
  const k = Math.min(1, (zoom - 1.6) / 0.8);
  const blend = k * k * (3 - 2 * k);
  const nx = Math.max(16, 2 * Math.ceil(width / 48));
  const ny = Math.max(16, 2 * Math.ceil(height / 48));
  const visible: { u: number; v: number; d: number }[] = [];
  for (let j = 0; j <= ny; j++) {
    const py = ((1 - (2 * j) / ny) * height) / size;
    for (let i = 0; i <= nx; i++) {
      const px = (((2 * i) / nx - 1) * width) / size;
      const scale = (2 * zoom) / (1 + px * px + py * py);
      const a = (1 - blend) * scale + blend;
      const dx = px * a,
        dy = py * a,
        dz = (1 - blend) * (scale - 1) + blend * (zoom - 1);
      const y = cp * dy - sp * dz,
        zc = sp * dy + cp * dz;
      const lon = Math.atan2(cy * zc - syaw * dx, cy * dx + syaw * zc);
      const lat = Math.atan2(y, Math.hypot(dx, zc));
      const u = (east - lon) / sx,
        v = (north - lat) / sy;
      if (u < crop[0] || u > crop[1] || v < crop[2] || v > crop[3]) continue;
      visible.push({ u, v, d: px * px + py * py });
    }
  }
  for (; z >= 0; z--) {
    const l = levels[z];
    if (l.width <= preview.width && l.height <= preview.height) return [];
    const cols = Math.ceil(l.width / tileSize);
    const candidates = new Map<number, Tile & { d: number }>();
    for (const { u, v, d } of visible) {
      const x = Math.floor(Math.min(l.width - 1, u * l.width) / tileSize);
      const y = Math.floor(Math.min(l.height - 1, v * l.height) / tileSize);
      const n = y * cols + x;
      const known = candidates.get(n);
      if (!known || known.d > d)
        candidates.set(n, { x, y, z, key: z + '/' + n, d, length: l.tiles[n][1] });
      if (candidates.size > slots) break;
    }
    if (candidates.size <= slots) return [...candidates.values()].sort((a, b) => a.d - b.d);
  }
  return [];
}
