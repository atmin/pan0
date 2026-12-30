// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Camera } from './types';

const panDamping = 0.985;
const zoomDamping = 0.6;

// Pointer events keep mouse, pen and multi-touch input in one coordinate system.
export function controls(
  canvas: HTMLCanvasElement,
  view: Camera,
  signal: AbortSignal,
  interrupt: () => void,
) {
  const points = new Map<number, PointerEvent>();
  const samples: { x: number; y: number; zoom: number; time: number }[] = [];
  const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  let frame = 0;
  let wheelTarget: number | undefined;

  function stop() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    wheelTarget = undefined;
  }

  function settle() {
    if (wheelTarget !== undefined) view.zoom = wheelTarget;
    stop();
  }

  // Integrate the original 60 Hz damping over elapsed time, including on 120 Hz screens.
  function coast(yaw: number, pitch: number, zoom = 0) {
    if (frame) stop();
    if (reducedMotion()) return;
    const damping = zoom ? zoomDamping : panDamping;
    let last = performance.now();
    function advance(now: number) {
      frame = 0;
      const elapsed = Math.max(0, now - last);
      if (elapsed > 250) return settle();
      last = Math.max(last, now);
      const decay = damping ** (elapsed * 60 / 1000);
      const distance = (1 - decay) / (1 - damping);
      if (yaw) view.yaw += yaw * distance;
      if (pitch) view.pitch += pitch * distance;
      if (zoom) view.zoom += zoom * distance;
      yaw *= decay;
      pitch *= decay;
      zoom *= decay;
      if (Math.abs(view.pitch) === 89) pitch = 0;
      if (Math.max(Math.abs(yaw), Math.abs(pitch), Math.abs(zoom)) > 0.001) {
        frame = requestAnimationFrame(advance);
      } else settle();
    }
    frame = requestAnimationFrame(advance);
  }

  function sample(e: PointerEvent) {
    const time = performance.now();
    while (samples.length && (samples.length >= 5 || time - samples[0].time > 100)) samples.shift();
    samples.push({ x: e.clientX, y: e.clientY, zoom: view.zoom, time });
  }

  function release(e: PointerEvent) {
    // A normal pointerup is followed by lostpointercapture for the same pointer.
    if (!points.delete(e.pointerId)) return;
    const recent = samples.splice(0);
    if (e.type !== 'pointerup' || recent.length < 2) return;
    const first = recent[0];
    const last = recent[recent.length - 1];
    const now = performance.now();
    if (now - last.time > 80) return;
    const seconds = Math.max(8, now - first.time) / 1000;
    if (points.size === 1) {
      const speed = (last.zoom - first.zoom) / seconds;
      if (Math.abs(speed) > 0.5) coast(0, 0, speed * zoomDamping / 60);
    } else if (!points.size) {
      const vx = (last.x - first.x) / seconds;
      const vy = (last.y - first.y) / seconds;
      if (Math.hypot(vx, vy) > 500) {
        const scale = -0.002 / view.zoom;
        coast(vx * scale, vy * scale);
      }
    }
  }

  const span = () => {
    const [a, b] = points.values();
    return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  };
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 0) return;
      stop();
      interrupt();
      canvas.focus({ preventScroll: true });
      if (e.isTrusted) canvas.setPointerCapture(e.pointerId);
      points.set(e.pointerId, e);
      samples.length = 0;
      sample(e);
    },
    { signal },
  );
  canvas.addEventListener(
    'pointermove',
    (e) => {
      const last = points.get(e.pointerId);
      if (!last) return;
      stop();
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
      sample(e);
    },
    { signal },
  );
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    canvas.addEventListener(name, release, { signal });
  }
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      interrupt();
      const scale = e.deltaMode === 0 ? 1 : e.deltaMode === 1 ? 16 : canvas.clientHeight;
      const factor = Math.exp(-e.deltaY * scale * 0.0015);
      const target = Math.max(0.525, Math.min(10, (wheelTarget ?? view.zoom) * factor));
      stop();
      if (reducedMotion()) view.zoom = target;
      else {
        const step = (target - view.zoom) * (1 - zoomDamping);
        view.zoom += step;
        wheelTarget = target;
        coast(0, 0, step * zoomDamping);
      }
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
        stop();
        interrupt();
        action[e.key]();
      }
    },
    { signal },
  );
  return {
    stopMotion() {
      // The pending frame is cleared while advance writes the camera properties.
      if (frame) stop();
    },
    reset() {
      stop();
      points.clear();
      samples.length = 0;
    },
  };
}
