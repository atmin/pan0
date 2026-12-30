// SPDX-License-Identifier: AGPL-3.0-or-later

// Keep the target camera settings intact. Only the displayed pose changes in flight.
export function animatePanorama(
  pitch: number,
  zoom: number,
  update: (pose?: { pitch: number; zoom: number }) => void,
) {
  const start = performance.now();
  let frame = 0;
  function step(now: number) {
    const t = Math.max(0, (now - start) / 2000);
    if (t >= 1) {
      update();
      return;
    }
    const k = t < 0.5 ? 4 * t * t * t : 1 - 4 * (1 - t) ** 3;
    // The centre ray has latitude −pitch. Start above the panorama looking down.
    update({ pitch: 89 + (pitch - 89) * k, zoom: 0.525 + (zoom - 0.525) * k });
    frame = requestAnimationFrame(step);
  }
  step(start);
  return () => cancelAnimationFrame(frame);
}
