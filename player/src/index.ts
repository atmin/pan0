// SPDX-License-Identifier: AGPL-3.0-or-later
import { PanOh } from './PanOh';
export { PanOh };
export type { PanOhEvents, TextureLoadedDetail, LoadingState } from './types';

declare global {
  interface HTMLElementTagNameMap {
    'pan-oh': PanOh;
  }
}
if (!customElements.get('pan-oh')) customElements.define('pan-oh', PanOh);
