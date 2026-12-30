// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ImageBudget } from './budget';
import { openArchive, type Archive } from './archive';
import { HttpSource, FileSource } from './bytes';

async function loadImage(source: string | File, signal: AbortSignal) {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  const url = typeof source === 'string' ? source : URL.createObjectURL(source);
  const abort = () => image.removeAttribute('src');
  signal.addEventListener('abort', abort, { once: true });
  try {
    image.src = url;
    await image.decode();
    signal.throwIfAborted();
    return image;
  } finally {
    signal.removeEventListener('abort', abort);
    if (typeof source !== 'string') URL.revokeObjectURL(url);
  }
}

export async function openSource(
  source: string | File,
  format: string | null,
  signal: AbortSignal,
  budget: ImageBudget,
  ready: (image: HTMLImageElement | ImageBitmap, archive?: Archive) => void,
) {
  const path =
    typeof source === 'string' ? new URL(source, document.baseURI).pathname : source.name;
  if (format !== 'pano' && !/\.pano\.zip$/i.test(path)) {
    const image = await loadImage(source, signal);
    signal.throwIfAborted();
    ready(image);
    return;
  }
  const bytes = typeof source === 'string' ? new HttpSource(source) : new FileSource(source);
  const archive = await budget.read(signal, () => openArchive(bytes, signal));
  await budget.withImage(
    archive.index.preview.record[1],
    signal,
    () => archive.readPreview(signal),
    (image) => ready(image, archive),
  );
}
