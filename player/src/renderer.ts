// SPDX-License-Identifier: AGPL-3.0-or-later
import * as twgl from 'twgl.js';
import fragment from './spherical-projection.glsl?raw';
import vertex from './vertex.glsl?raw';
import { background, thumbnail } from './background';
import type { Scheduler } from './scheduler';
import type { View } from './types';

const radians = Math.PI / 180;

export class Renderer {
  readonly gl: WebGLRenderingContext;
  private readonly program: twgl.ProgramInfo;
  private readonly quad: twgl.BufferInfo;
  scheduler?: Scheduler;
  private readonly texture: WebGLTexture;
  private source!: HTMLCanvasElement;
  private fill?: WebGLTexture;
  private coverage?: View;
  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl', { antialias: false, depth: false, alpha: false });
    if (!gl) throw Error('WebGL is unavailable');
    this.gl = gl;
    this.program = twgl.createProgramInfo(gl, [vertex, fragment]);
    if (!this.program) throw Error('Cannot initialize panorama shader');
    this.quad = twgl.createBufferInfoFromArrays(gl, {
      position: { numComponents: 2, data: [-1, -1, 1, -1, -1, 1, 1, 1] },
    });
    const texture = gl.createTexture();
    if (!texture) throw Error('Cannot allocate panorama texture');
    this.texture = texture;
  }

  preview(image: HTMLImageElement | ImageBitmap) {
    const gl = this.gl;
    const size = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    if (Math.max(image.width, image.height) > size)
      throw Error('Image exceeds the GPU texture limit');
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    if (gl.getError() !== gl.NO_ERROR) throw Error('Unable to upload the panorama preview');
    this.source = thumbnail(image);
    this.coverage = undefined;
  }

  private backdrop(view: View) {
    const { bounds, crop } = view;
    const previous = this.coverage;
    if (previous && bounds.every((b, i) => b === previous.bounds[i] && crop[i] === previous.crop[i]))
      return this.fill ?? this.texture;
    this.coverage = view;
    if (
      bounds[1] - bounds[0] === 360 && bounds[3] - bounds[2] === 180 &&
      crop[1] - crop[0] === 1 && crop[3] - crop[2] === 1
    ) {
      if (this.fill) this.gl.deleteTexture(this.fill);
      this.fill = undefined;
      return this.texture;
    }
    const gl = this.gl;
    const fill = this.fill ?? gl.createTexture();
    if (!fill) throw Error('Cannot allocate panorama background');
    this.fill = fill;
    gl.bindTexture(gl.TEXTURE_2D, fill);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const pixels = background(this.source, view);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    if (gl.getError() !== gl.NO_ERROR) throw Error('Unable to upload the panorama background');
    return fill;
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    const ratio = Math.min(devicePixelRatio, 4096 / Math.max(w, h), Math.sqrt(4_194_304 / (w * h)));
    twgl.resizeCanvasToDisplaySize(this.canvas, ratio);
  }

  draw(view: View, refine: boolean) {
    const { gl, program, quad } = this;
    // The preview is sufficient throughout the moving landing shot.
    if (refine) this.scheduler?.updateView(view, this.canvas.width, this.canvas.height);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(program.program);
    twgl.setBuffersAndAttributes(gl, program, quad);
    twgl.setUniforms(program, {
      viewport: [this.canvas.width, this.canvas.height],
      camera: [view.yaw * radians, view.pitch * radians, view.zoom],
      bounds: view.bounds.map((n) => n * radians),
      crop: view.crop,
      background: [view.darken, view.desaturate],
      preview: this.texture,
      backdrop: this.backdrop(view),
      ...(this.scheduler?.uniforms() ?? {
        tiled: false,
        atlas: this.texture,
        lookup: this.texture,
        geometry: [1, 1, 1, 1],
      }),
    });
    twgl.drawBufferInfo(gl, quad, gl.TRIANGLE_STRIP);
  }

  dispose() {
    const gl = this.gl;
    this.scheduler?.dispose();
    gl.deleteTexture(this.texture);
    if (this.fill) gl.deleteTexture(this.fill);
    gl.deleteBuffer(this.quad.attribs!.position.buffer!);
    gl.deleteProgram(this.program.program);
  }
}
