// SPDX-License-Identifier: AGPL-3.0-or-later
export interface ByteSource {
  readonly size?: number;
  read(start: number, length: number, signal?: AbortSignal): Promise<Uint8Array>;
}

function lastByte(start: number, length: number) {
  if (
    !Number.isSafeInteger(start) ||
    start < 0 ||
    !Number.isSafeInteger(length) ||
    length < 1 ||
    length > 8 * 1024 ** 2 ||
    !Number.isSafeInteger(start + length)
  ) {
    throw new RangeError('Invalid byte range');
  }
  return start + length - 1;
}

export class FileSource implements ByteSource {
  constructor(private readonly file: Blob) {}
  get size() {
    return this.file.size;
  }

  async read(start: number, length: number, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const end = lastByte(start, length);
    const buffer = await this.file.slice(start, end + 1).arrayBuffer();
    signal?.throwIfAborted();
    return new Uint8Array(buffer);
  }
}

export class HttpSource implements ByteSource {
  size?: number;
  private etag?: string | null;

  constructor(private readonly url: string) {}

  async read(start: number, length: number, signal?: AbortSignal) {
    const end = lastByte(start, length);
    const response = await fetch(this.url, {
      signal,
      headers: { Range: `bytes=${start}-${end}` },
    });
    const body = response.body?.getReader();
    try {
      if (response.status !== 206 || !body) {
        throw Error(
          `Panorama host must return HTTP 206 for byte ranges (received ${response.status})`,
        );
      }
      const h = response.headers;
      const match = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(h.get('Content-Range') ?? '');
      if (!match) throw Error('Missing or invalid Content-Range. Expose it in the CORS response.');
      const size = Number(match[3]);
      const count = Math.min(length, size - start);
      if (
        !Number.isSafeInteger(size) ||
        count <= 0 ||
        Number(match[1]) !== start ||
        Number(match[2]) !== start + count - 1 ||
        (h.has('Content-Length') && Number(h.get('Content-Length')) !== count) ||
        (h.has('Content-Encoding') && h.get('Content-Encoding') !== 'identity') ||
        /^multipart\//i.test(h.get('Content-Type') ?? '')
      ) {
        throw Error('Unexpected panorama range response');
      }
      const etag = h.get('ETag');
      if (this.size !== undefined && (this.size !== size || this.etag !== etag)) {
        throw Error('Panorama changed during playback');
      }
      this.size = size;
      this.etag = etag;

      // A server can omit or misstate Content-Length. Never call arrayBuffer on a response.
      const bytes = new Uint8Array(count);
      let offset = 0;
      for (;;) {
        const { value, done } = await body.read();
        if (done) break;
        if (offset + value.length > count) throw Error('Excess panorama bytes');
        bytes.set(value, offset);
        offset += value.length;
      }
      if (offset !== count) throw Error('Truncated panorama range');
      return bytes;
    } catch (error) {
      void body?.cancel().catch(() => {});
      throw error;
    } finally {
      body?.releaseLock();
    }
  }
}
