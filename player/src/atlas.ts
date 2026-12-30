// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Index } from './archive';
import type { Tile } from './visibility';

function texture(gl: WebGLRenderingContext, filter: number) {
  const id = gl.createTexture();
  if (!id) throw Error('Cannot create panorama texture');
  gl.bindTexture(gl.TEXTURE_2D, id);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  return id;
}

export class Atlas {
  readonly capacity: number;
  private image: WebGLTexture;
  private map: WebGLTexture;
  private data = new Uint8Array();
  private slots = new Map<string, number>();
  private visible = new Set<string>();
  private level = -1;
  private cols: number;
  private dirty = false;

  constructor(
    private gl: WebGLRenderingContext,
    private index: Index,
    private edge: number,
  ) {
    this.cols = Math.floor(edge / index.tileSize);
    this.capacity = this.cols * this.cols;
    this.map = texture(gl, gl.NEAREST);
    this.image = texture(gl, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, edge, edge, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    if (gl.getError() !== gl.NO_ERROR) {
      this.dispose();
      throw Error('Cannot allocate a tile atlas');
    }
  }

  prepare(tiles: Tile[]) {
    const next = tiles[0]?.z ?? -1;
    this.visible = new Set(tiles.map((t) => t.key));
    this.level = next;
    if (next < 0) return;
    const count = this.index.levels[next].tiles.length;
    if (this.data.length !== count * 4) this.data = new Uint8Array(count * 4);
    else this.data.fill(0);
    for (const tile of tiles) {
      const slot = this.slots.get(tile.key);
      if (slot !== undefined) {
        // Map insertion order puts recently used slots at the end.
        this.slots.delete(tile.key);
        this.slots.set(tile.key, slot);
        this.record(tile, slot);
      }
    }
    this.dirty = true;
  }

  private record(tile: Tile, slot: number) {
    const l = this.index.levels[tile.z];
    const cols = Math.ceil(l.width / this.index.tileSize);
    const pos = (tile.y * cols + tile.x) * 4;
    this.data[pos] = slot % this.cols;
    this.data[pos + 1] = Math.floor(slot / this.cols);
    this.data[pos + 2] = 255;
    this.dirty = true;
  }

  has(tile: Tile) {
    return this.slots.has(tile.key);
  }

  upload(tile: Tile, bitmap: ImageBitmap) {
    const gl = this.gl,
      s = this.index.tileSize;
    if (!this.visible.has(tile.key)) throw Error('Stale panorama tile');
    if (this.slots.size === this.capacity) {
      for (const key of this.slots.keys()) {
        if (!this.visible.has(key)) {
          this.slots.delete(key);
          break;
        }
      }
    }
    const used = new Set(this.slots.values());
    let slot = 0;
    while (used.has(slot)) slot++;
    if (tile.z !== this.level || slot >= this.capacity) throw Error('Stale panorama tile');
    gl.bindTexture(gl.TEXTURE_2D, this.image);
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      (slot % this.cols) * s,
      Math.floor(slot / this.cols) * s,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      bitmap,
    );
    if (gl.getError() !== gl.NO_ERROR) throw Error('Unable to upload a tile');
    this.slots.set(tile.key, slot);
    this.record(tile, slot);
  }

  uniforms() {
    if (this.level < 0) return;
    const gl = this.gl,
      { width, height } = this.index.levels[this.level],
      s = this.index.tileSize;
    if (this.dirty) {
      gl.bindTexture(gl.TEXTURE_2D, this.map);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        Math.ceil(width / s),
        Math.ceil(height / s),
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        this.data,
      );
      this.dirty = false;
    }
    return {
      tiled: true,
      atlas: this.image,
      lookup: this.map,
      geometry: [width, height, s, this.edge],
    };
  }

  dispose() {
    this.gl.deleteTexture(this.map);
    this.gl.deleteTexture(this.image);
  }
}
