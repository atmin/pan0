// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Bounds } from './archive';
import { ImageBudget } from './budget';
import { Scheduler } from './scheduler';
import { openSource } from './session';
import { animatePanorama } from './animation';
import { controls } from './controls';
import { Renderer } from './renderer';
import type { LoadingState, View } from './types';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi));
const sphere: Bounds = [-180, 180, -90, 90];

export class PanOh extends HTMLElement {
  static observedAttributes = [
    'src',
    'format',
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
  private budget = new ImageBudget();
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
  private rendered = false;
  private flight?: { pitch: number; zoom: number };
  private stopFlight?: () => void;
  private gestures?: ReturnType<typeof controls>;

  private interrupt() {
    if (!this.flight) return;
    const { pitch, zoom } = this.flight;
    this.stopFlight?.();
    this.flight = undefined;
    this.pitch = pitch;
    this.zoom = zoom;
  }

  private land() {
    if (!this.hasAttribute('landing') || matchMedia('(prefers-reduced-motion: reduce)').matches)
      return;
    this.stopFlight = animatePanorama(this.pitch, this.zoom, (pose) => {
      this.flight = pose;
      this.redraw();
      if (!pose) {
        this.stopFlight = undefined;
        this.dispatchEvent(new CustomEvent('landingEnd'));
      }
    });
  }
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
    return (
      this.flight?.pitch ??
      this.value('pitch', clamp(-(this.latMin + this.latMax) / 2, -89, 89), -89, 89)
    );
  }
  set pitch(n: number) {
    this.setAttribute('pitch', String(clamp(n, -89, 89)));
  }
  get zoom() {
    return this.flight?.zoom ?? this.value('zoom', 2, 0.525, 10);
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
    if (name === 'src' || name === 'format') {
      this.rendered = false;
      if (name === 'src') this.source = next || undefined;
      this.restart();
    } else {
      if (['yaw', 'pitch', 'zoom'].includes(name)) {
        this.gestures?.stopMotion();
        this.stopFlight?.();
        this.stopFlight = undefined;
        this.flight = undefined;
      }
      this.redraw();
    }
  }

  connectedCallback() {
    this.connection = new AbortController();
    const signal = this.connection.signal;
    this.observer.observe(this.canvas);
    this.gestures = controls(this.canvas, this, signal, () => this.interrupt());
    this.canvas.addEventListener(
      'webglcontextlost',
      (event) => {
        event.preventDefault();
        this.interrupt();
        this.close();
      },
      { signal },
    );
    this.canvas.addEventListener('webglcontextrestored', () => this.restart(), { signal });
    this.restart();
  }

  disconnectedCallback() {
    this.connection?.abort();
    this.connection = undefined;
    this.observer.disconnect();
    this.close();
    this.gestures = undefined;
  }

  private close() {
    this.session?.abort();
    this.gestures?.reset();
    this.stopFlight?.();
    this.stopFlight = undefined;
    this.flight = undefined;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.renderer?.dispose();
    this.renderer = undefined;
    this.state = 'idle';
  }

  private restart() {
    // During upgrade the parser can set attributes before connectedCallback.
    if (!this.isConnected || !this.connection) return;
    if (this.source)
      void this.load(this.source).catch(() => {
        /* reported via loadError */
      });
    else this.close();
  }

  async open(file: File) {
    this.removeAttribute('src');
    this.source = file;
    this.rendered = false;
    if (this.isConnected) await this.load(file);
  }

  private async load(source: string | File) {
    this.close();
    const src = typeof source === 'string' ? source : source.name;
    this.session = new AbortController();
    const { signal } = this.session;
    this.state = 'loading';
    try {
      await openSource(
        source,
        this.getAttribute('format'),
        signal,
        this.budget,
        (image, archive) => {
          const { width, height } = image;
          this.bounds = archive?.index.bounds ?? sphere;
          const renderer = (this.renderer = new Renderer(this.canvas));
          renderer.resize();
          renderer.preview(image);
          if (archive) {
            renderer.scheduler = new Scheduler(renderer.gl, archive, this.budget, ({ x, y, z }) => {
              this.redraw();
              this.dispatchEvent(new CustomEvent('tileLoaded', { detail: { x, y, z } }));
            });
          }
          this.state = 'loaded';
          if (!this.rendered) this.land();
          renderer.draw(this.view, !this.flight);
          if (!this.rendered) {
            this.rendered = true;
            this.dispatchEvent(
              new CustomEvent('textureLoaded', { detail: { src, width, height } }),
            );
            if (!signal.aborted) this.dispatchEvent(new CustomEvent('rendered'));
          }
        },
      );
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
      this.renderer?.draw(this.view, !this.flight);
    });
  }

  async captureScreenshot(
    format: 'image/jpeg' | 'image/png' = 'image/jpeg',
    quality = 0.9,
  ): Promise<Blob> {
    if (!this.renderer) throw Error('No panorama loaded');
    this.renderer.draw(this.view, !this.flight);
    return new Promise((resolve, reject) =>
      this.canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(Error('Could not capture panorama'))),
        format,
        quality,
      ),
    );
  }
}
