// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Bounds } from './archive';
import { controls } from './controls';
import { Renderer } from './renderer';
import type { LoadingState, View } from './types';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi));
const sphere: Bounds = [-180, 180, -90, 90];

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

export class PanOh extends HTMLElement {
  static observedAttributes = [
    'src',
    'yaw',
    'pitch',
    'zoom',
    'lon-min',
    'lon-max',
    'lat-min',
    'lat-max',
    'crop-left',
    'crop-right',
    'crop-top',
    'crop-bottom',
    'background-darken',
    'background-desaturate',
  ];
  private canvas = document.createElement('canvas');
  private renderer?: Renderer;
  private observer = new ResizeObserver(() => {
    this.renderer?.resize();
    this.redraw();
  });
  private connection?: AbortController;
  private session?: AbortController;
  private frame = 0;
  private source?: string | File;
  private state: LoadingState = 'idle';
  private bounds = sphere;
  constructor() {
    super();
    const root = this.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent =
      ':host{display:block}canvas{width:100%;height:100%;display:block;touch-action:none;cursor:grab}canvas:active{cursor:grabbing}';
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute(
      'aria-label',
      'Panorama. Use arrow keys to look around and plus or minus to zoom.',
    );
    root.append(style, this.canvas);
  }

  get loadingState() {
    return this.state;
  }
  get gl() {
    return this.renderer?.gl ?? null;
  }
  get src() {
    return this.getAttribute('src') ?? '';
  }
  set src(value: string) {
    this.setAttribute('src', value);
  }
  private value(name: string, fallback: number, min = -Infinity, max = Infinity) {
    const raw = this.getAttribute(name);
    return raw?.trim() && Number.isFinite(+raw) ? clamp(+raw, min, max) : fallback;
  }
  get yaw() {
    return this.value('yaw', 90 - (this.lonMin + this.lonMax) / 2);
  }
  set yaw(n: number) {
    this.setAttribute('yaw', String(n % 360));
  }
  get pitch() {
    return this.value('pitch', clamp(-(this.latMin + this.latMax) / 2, -89, 89), -89, 89);
  }
  set pitch(n: number) {
    this.setAttribute('pitch', String(clamp(n, -89, 89)));
  }
  get zoom() {
    return this.value('zoom', 2, 0.525, 10);
  }
  set zoom(n: number) {
    this.setAttribute('zoom', String(clamp(n, 0.525, 10)));
  }
  get zoomFactor() {
    return 1 / this.zoom;
  }
  get lonMin() {
    return this.value('lon-min', this.bounds[0], -180, 180);
  }
  set lonMin(n: number) {
    this.setAttribute('lon-min', String(n));
  }
  get lonMax() {
    return this.value('lon-max', this.bounds[1], -180, 180);
  }
  set lonMax(n: number) {
    this.setAttribute('lon-max', String(n));
  }
  get latMin() {
    return this.value('lat-min', this.bounds[2], -90, 90);
  }
  set latMin(n: number) {
    this.setAttribute('lat-min', String(n));
  }
  get latMax() {
    return this.value('lat-max', this.bounds[3], -90, 90);
  }
  set latMax(n: number) {
    this.setAttribute('lat-max', String(n));
  }
  get cropLeft() {
    return this.value('crop-left', 0, 0, 1);
  }
  set cropLeft(n: number) {
    this.setAttribute('crop-left', String(n));
  }
  get cropRight() {
    return this.value('crop-right', 1, 0, 1);
  }
  set cropRight(n: number) {
    this.setAttribute('crop-right', String(n));
  }
  get cropTop() {
    return this.value('crop-top', 0, 0, 1);
  }
  set cropTop(n: number) {
    this.setAttribute('crop-top', String(n));
  }
  get cropBottom() {
    return this.value('crop-bottom', 1, 0, 1);
  }
  set cropBottom(n: number) {
    this.setAttribute('crop-bottom', String(n));
  }
  get backgroundDarken() {
    return this.value('background-darken', 0.7, 0, 1);
  }
  set backgroundDarken(n: number) {
    this.setAttribute('background-darken', String(n));
  }
  get backgroundDesaturate() {
    return this.value('background-desaturate', 0.5, 0, 1);
  }
  set backgroundDesaturate(n: number) {
    this.setAttribute('background-desaturate', String(n));
  }

  private get view(): View {
    const bounds: Bounds = [this.lonMin, this.lonMax, this.latMin, this.latMax];
    return {
      yaw: this.yaw,
      pitch: this.pitch,
      zoom: this.zoom,
      bounds: this.lonMin < this.lonMax && this.latMin < this.latMax ? bounds : this.bounds,
      crop: [
        this.cropLeft,
        Math.max(this.cropLeft, this.cropRight),
        this.cropTop,
        Math.max(this.cropTop, this.cropBottom),
      ],
      darken: this.backgroundDarken,
      desaturate: this.backgroundDesaturate,
    };
  }

  attributeChangedCallback(name: string, previous: string | null, next: string | null) {
    if (previous === next) return;
    if (name === 'src') {
      this.source = next || undefined;
      this.restart();
    } else this.redraw();
  }

  connectedCallback() {
    this.connection = new AbortController();
    const signal = this.connection.signal;
    this.observer.observe(this.canvas);
    controls(this.canvas, this, signal, () => {});
    this.canvas.addEventListener(
      'webglcontextlost',
      (event) => {
        event.preventDefault();
        this.close();
      },
      { signal },
    );
    this.canvas.addEventListener('webglcontextrestored', () => this.restart(), { signal });
    this.restart();
  }

  disconnectedCallback() {
    this.connection?.abort();
    this.observer.disconnect();
    this.close();
  }

  private close() {
    this.session?.abort();
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.renderer?.dispose();
    this.renderer = undefined;
    this.state = 'idle';
  }

  private restart() {
    if (!this.isConnected) return;
    if (this.source)
      void this.load(this.source).catch(() => {
        /* reported via loadError */
      });
    else this.close();
  }

  async open(file: File) {
    this.removeAttribute('src');
    this.source = file;
    if (this.isConnected) await this.load(file);
  }

  private async load(source: string | File) {
    this.close();
    const src = typeof source === 'string' ? source : source.name;
    this.session = new AbortController();
    const { signal } = this.session;
    this.state = 'loading';
    try {
      const image = await loadImage(source, signal);
      signal.throwIfAborted();
      const renderer = (this.renderer = new Renderer(this.canvas));
      renderer.resize();
      renderer.preview(image);
      this.state = 'loaded';
      renderer.draw(this.view);
      this.dispatchEvent(
        new CustomEvent('textureLoaded', {
          detail: { src, width: image.width, height: image.height },
        }),
      );
      if (!signal.aborted) this.dispatchEvent(new CustomEvent('rendered'));
    } catch (error) {
      if (signal.aborted) return;
      this.close();
      this.state = 'error';
      this.dispatchEvent(new CustomEvent('loadError', { detail: { src, error } }));
      throw error;
    }
  }

  private redraw() {
    if (this.frame || !this.renderer) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.renderer?.draw(this.view);
    });
  }

  async captureScreenshot(
    format: 'image/jpeg' | 'image/png' = 'image/jpeg',
    quality = 0.9,
  ): Promise<Blob> {
    if (!this.renderer) throw Error('No panorama loaded');
    this.renderer.draw(this.view);
    return new Promise((resolve, reject) =>
      this.canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(Error('Could not capture panorama'))),
        format,
        quality,
      ),
    );
  }
}
