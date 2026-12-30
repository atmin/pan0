// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Archive } from './archive';
import { Atlas } from './atlas';
import { selectTiles, type Tile } from './visibility';
import type { ImageBudget } from './budget';
import type { View } from './types';

export class Scheduler {
  private previous = '';
  private atlas?: Atlas;
  private pending = new Map<string, AbortController>();
  private failed = new Set<string>();
  private blocked = false;

  constructor(
    private gl: WebGLRenderingContext,
    private archive: Archive,
    private budget: ImageBudget,
    private notify: (t: Tile) => void,
  ) {
    const precision = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
    this.blocked = !precision || precision.precision < 20;
  }

  updateView(view: View, width: number, height: number) {
    if (this.blocked) return;
    const pose = [
      view.yaw,
      view.pitch,
      view.zoom,
      width,
      height,
      ...view.bounds,
      ...view.crop,
    ].join(',');
    if (this.previous === pose) return;
    this.previous = pose;
    const { index } = this.archive;
    const edge = Math.min(
      this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE),
      Math.max(width, height) <= 800 ? 3072 : 4096,
    );
    const slots = this.atlas?.capacity ?? Math.floor(edge / index.tileSize) ** 2;
    const tiles = selectTiles(index, view, width, height, slots);
    if (!this.atlas && tiles.length) {
      try {
        this.atlas = new Atlas(this.gl, index, edge);
      } catch {
        this.blocked = true;
        return;
      }
    }
    const wanted = new Set(tiles.map((t) => t.key));
    for (const [key, job] of this.pending) {
      if (!wanted.has(key)) {
        job.abort();
        this.pending.delete(key);
      }
    }
    for (const key of this.failed) if (!wanted.has(key)) this.failed.delete(key);
    this.atlas?.prepare(tiles);
    for (const t of tiles) {
      if (this.pending.has(t.key) || this.atlas?.has(t) || this.failed.has(t.key)) continue;
      this.schedule(t);
    }
  }

  private schedule(t: Tile) {
    const job = new AbortController();
    const { signal } = job;
    this.pending.set(t.key, job);
    void this.budget
      .withImage(
        t.length,
        signal,
        () => this.archive.readTile(t.z, t.x, t.y, signal),
        (bitmap) => {
          this.atlas!.upload(t, bitmap);
          this.notify(t);
        },
      )
      .catch(() => {
        // One attempt per visible interval. A failed tile leaves the preview intact.
        if (!signal.aborted) this.failed.add(t.key);
      })
      .finally(() => {
        if (this.pending.get(t.key) === job) this.pending.delete(t.key);
      });
  }

  uniforms() {
    return this.atlas?.uniforms();
  }

  dispose() {
    for (const job of this.pending.values()) job.abort();
    this.pending.clear();
    this.atlas?.dispose();
  }
}
