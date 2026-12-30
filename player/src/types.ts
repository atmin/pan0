// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Bounds } from './archive';
export type LoadingState = 'idle' | 'loading' | 'loaded' | 'error';
export interface Camera {
  yaw: number;
  pitch: number;
  zoom: number;
}
export interface View extends Camera {
  bounds: Bounds;
  crop: [left: number, right: number, top: number, bottom: number];
  darken: number;
  desaturate: number;
}
export interface TextureLoadedDetail {
  width: number;
  height: number;
  src: string;
}
export interface PanOhEvents {
  textureLoaded: CustomEvent<TextureLoadedDetail>;
  rendered: CustomEvent<void>;
  tileLoaded: CustomEvent<{ x: number; y: number; z: number }>;
  landingEnd: CustomEvent<void>;
  loadError: CustomEvent<{ src: string; error: Error }>;
}
