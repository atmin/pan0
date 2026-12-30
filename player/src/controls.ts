// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Camera } from './types';

// Pointer events keep mouse, pen and multi-touch input in one coordinate system.
export function controls(
  canvas: HTMLCanvasElement,
  view: Camera,
  signal: AbortSignal,
  interrupt: () => void,
) {
  const points = new Map<number, PointerEvent>();
  const span = () => {
    const [a, b] = points.values();
    return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  };
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 0) return;
      interrupt();
      canvas.focus({ preventScroll: true });
      if (e.isTrusted) canvas.setPointerCapture(e.pointerId);
      points.set(e.pointerId, e);
    },
    { signal },
  );
  canvas.addEventListener(
    'pointermove',
    (e) => {
      const last = points.get(e.pointerId);
      if (!last) return;
      const oldSpan = points.size > 1 ? span() : 0;
      points.set(e.pointerId, e);
      if (points.size > 1) {
        if (oldSpan) view.zoom *= span() / oldSpan;
      } else {
        const rate =
          115 / (Math.max(canvas.clientWidth, canvas.clientHeight, 1) * Math.max(1, view.zoom - 1));
        view.yaw -= (e.clientX - last.clientX) * rate;
        view.pitch -= (e.clientY - last.clientY) * rate;
      }
    },
    { signal },
  );
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    canvas.addEventListener(name, (e) => points.delete(e.pointerId), { signal });
  }
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      interrupt();
      const scale = e.deltaMode === 0 ? 1 : e.deltaMode === 1 ? 16 : canvas.clientHeight;
      view.zoom *= Math.exp(-e.deltaY * scale * 0.0015);
    },
    { passive: false, signal },
  );
  canvas.addEventListener(
    'keydown',
    (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const action: Record<string, () => void> = {
        ArrowLeft: () => (view.yaw -= 6 / view.zoom),
        ArrowRight: () => (view.yaw += 6 / view.zoom),
        ArrowUp: () => (view.pitch -= 6 / view.zoom),
        ArrowDown: () => (view.pitch += 6 / view.zoom),
        '+': () => (view.zoom *= 1.15),
        '=': () => (view.zoom *= 1.15),
        '-': () => (view.zoom /= 1.15),
      };
      if (Object.hasOwn(action, e.key)) {
        e.preventDefault();
        interrupt();
        action[e.key]();
      }
    },
    { signal },
  );
}
