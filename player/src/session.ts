// SPDX-License-Identifier: AGPL-3.0-or-later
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

export interface SourceImage {
  image: HTMLImageElement | ImageBitmap;
  archive?: Archive;
}

export async function openSource(
  source: string | File,
  format: string | null,
  signal: AbortSignal,
): Promise<SourceImage> {
  const path =
    typeof source === 'string' ? new URL(source, document.baseURI).pathname : source.name;
  if (format !== 'pano' && !/\.pano\.zip$/i.test(path))
    return { image: await loadImage(source, signal) };
  const bytes = typeof source === 'string' ? new HttpSource(source) : new FileSource(source);
  const archive = await openArchive(bytes, signal);
  const preview = await archive.readPreview(signal);
  signal.throwIfAborted();
  const image = await createImageBitmap(new Blob([preview], { type: 'image/jpeg' }));
  return { image, archive };
}
