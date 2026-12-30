// SPDX-License-Identifier: AGPL-3.0-or-later
import type { View } from './types';

// A periodic equirectangular texture, independent of the camera and tile level.
// Power-of-two dimensions allow horizontal repeat in WebGL 1.
const width = 1024;
const height = width / 2;
const row = width * 4;
const scale = width / 360;

// The decoder releases the preview after upload. Keep a reduced copy for
// later crop changes, including changes to a ZIP already showing tiles.
export function thumbnail(image: HTMLImageElement | ImageBitmap) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.min(image.width, width);
  canvas.height = Math.min(image.height, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// Each step filters the previous line, so variance accumulates. Increasing
// the tap spacing as sqrt(distance) grows the blur radius roughly linearly.
function extend(
  pixels: Uint8ClampedArray,
  edge: 'right' | 'left' | 'top' | 'bottom',
  start: number,
  length: number,
  distance: number,
) {
  if (!distance) return;
  const cap = edge === 'top' || edge === 'bottom';
  const stride = cap ? 4 : row;
  const step = { right: 4, left: -4, top: -row, bottom: row }[edge];
  // The left edge extends backwards from the far end of the texture.
  const origin = edge === 'left' ? start + row : start;
  let line = new Float32Array(length * 3);
  let next = new Float32Array(line.length);
  const mean = [0, 0, 0];
  for (let i = 0; i < length; i++) {
    for (let c = 0; c < 3; c++) {
      const value = pixels[start + i * stride + c];
      line[3 * i + c] = value;
      mean[c] += value / length;
    }
  }

  for (let d = 1; d <= distance; d++) {
    // Diffuse more slowly across the sides to preserve a faint horizon.
    const spacing = (cap ? 1.65 : 0.55) * Math.sqrt(d);
    const radius = Math.min(length, Math.max(1, Math.round(spacing)));
    const t = d / (cap ? distance : distance + 1);
    const blend = t * t * (3 - 2 * t);
    for (let i = 0; i < length; i++) {
      // Reflect at the ends of a side, wrap around a cap.
      let left = i - radius;
      let right = i + radius;
      if (left < 0) left = cap ? left + length : -left - 1;
      if (right >= length) right = cap ? right - length : 2 * length - right - 1;
      const out = origin + d * step + i * stride;
      for (let c = 0; c < 3; c++) {
        const k = 3 * i + c;
        const value = (line[3 * left + c] + 2 * line[k] + line[3 * right + c]) * 0.25;
        next[k] = value;
        // Blend the two sides across the gap. At each pole, converge
        // to the mean of the ring so all longitudes agree.
        if (cap) pixels[out + c] = value + (mean[c] - value) * blend;
        else if (edge === 'left') pixels[out + c] = value + (pixels[out + c] - value) * blend;
        else pixels[out + c] = value;
      }
      pixels[out + 3] = 255;
    }
    const previous = line;
    line = next;
    next = previous;
  }
}

export function background(image: HTMLCanvasElement, { bounds, crop }: View) {
  const [west, east, south, north] = bounds;
  const [left, right, top, bottom] = crop;
  const w = Math.max(1, Math.round((east - west) * (right - left) * scale));
  const y = Math.min(height - 1, Math.round((90 - north + top * (north - south)) * scale));
  const h = Math.max(1, Math.round((90 - north + bottom * (north - south)) * scale) - y);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const sx = Math.min(image.width - 1, Math.ceil(left * image.width));
  const sy = Math.min(image.height - 1, Math.ceil(top * image.height));
  const sw = Math.max(1, Math.floor(right * image.width) - sx);
  const sh = Math.max(1, Math.floor(bottom * image.height) - sy);
  ctx.drawImage(image, sx, sy, sw, sh, 0, y, w, h);
  const data = ctx.getImageData(0, 0, width, height);

  // Close the horizontal gap first. The resulting rings already include
  // both corners, so the caps never extrapolate a single corner pixel.
  extend(data.data, 'right', y * row + (w - 1) * 4, h, width - w);
  extend(data.data, 'left', y * row, h, width - w);
  extend(data.data, 'top', y * row, width, y);
  extend(data.data, 'bottom', (y + h - 1) * row, width, height - y - h);
  return data;
}
