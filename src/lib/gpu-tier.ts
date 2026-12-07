import * as THREE from 'three';

export interface GpuTier {
  readonly isTouch: boolean;
  readonly isLegacy: boolean;
  readonly glassSamples: number;
}

type NavigatorHints = Navigator & {
  readonly deviceMemory?: number;
};

/** Classify rendering headroom without user-agent sniffing so Retina phones stay crisp
 *  while older 1-2 GB RAM devices (e.g. legacy iOS/Android) stay smooth and memory-safe. */
export function detectGpuTier(): GpuTier {
  const isTouch = matchMedia('(hover: none) and (pointer: coarse)').matches;
  const nav = navigator as NavigatorHints;
  const memory = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : 0;
  const cores = typeof navigator.hardwareConcurrency === 'number' ? navigator.hardwareConcurrency : 0;
  const dpr = window.devicePixelRatio || 1;
  const shortSide = Math.min(window.screen?.width || innerWidth, window.screen?.height || innerHeight);
  const isLegacy =
    (memory > 0 && memory <= 2) ||
    (cores > 0 && cores <= 2) ||
    (isTouch && cores > 0 && cores <= 4 && dpr <= 2 && shortSide <= 414);
  return {
    isTouch,
    isLegacy,
    glassSamples: isLegacy ? 4 : 8,
  };
}

/** Pick a crisp DPR (up to 2x on Retina phones & desktop) bounded by safe fill-rate pixel budgets. */
export function computeOptimalDpr(width: number, height: number, isLegacy: boolean): number {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const nativeDpr = Math.max(1, window.devicePixelRatio || 1);
  const maxDpr = isLegacy ? 1.5 : 2;
  const maxPixels = isLegacy ? 980_000 : safeW <= 820 ? 2_100_000 : 2_650_000;
  const pixelBoundDpr = Math.sqrt(maxPixels / (safeW * safeH));
  return Math.max(1, Number(Math.min(nativeDpr, maxDpr, pixelBoundDpr).toFixed(2)));
}

/** Aspect-matched offscreen refraction size so portrait phones keep full vertical sharpness. */
export function computeRefractionSize(
  renderWidth: number,
  renderHeight: number,
  isLegacy: boolean,
): { width: number; height: number } {
  const safeW = Math.max(1, renderWidth);
  const safeH = Math.max(1, renderHeight);
  const scale = isLegacy ? 0.52 : 0.68;
  const maxLongEdge = isLegacy ? 640 : 960;
  let w = safeW * scale;
  let h = safeH * scale;
  const longEdge = Math.max(w, h);
  if (longEdge > maxLongEdge) {
    const k = maxLongEdge / longEdge;
    w *= k;
    h *= k;
  }
  return {
    width: Math.max(64, Math.round(w)),
    height: Math.max(64, Math.round(h)),
  };
}

function hashLattice(ix: number, iy: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function periodicGradNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const ix0 = ((x0 % period) + period) % period;
  const iy0 = ((y0 % period) + period) % period;
  const ix1 = (ix0 + 1) % period;
  const iy1 = (iy0 + 1) % period;

  const grad = (gx: number, gy: number, dx: number, dy: number) => {
    const a = hashLattice(gx, gy, seed) * Math.PI * 2;
    return Math.cos(a) * dx + Math.sin(a) * dy;
  };

  const n00 = grad(ix0, iy0, fx, fy);
  const n10 = grad(ix1, iy0, fx - 1, fy);
  const n01 = grad(ix0, iy1, fx, fy - 1);
  const n11 = grad(ix1, iy1, fx - 1, fy - 1);
  const sx = fade(fx);
  const sy = fade(fy);
  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return Math.max(0, Math.min(1, 0.5 + (nx0 + (nx1 - nx0) * sy) * 0.72));
}

/** Generate a seamlessly tileable 128x128 RGBA periodic gradient-noise texture once (~2ms).
 *  Replaces expensive per-pixel 3D simplex noise ALU in glass refraction shaders. */
export function createSeamlessNoiseTexture(size = 128): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    const v = y / size;
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const offset = (y * size + x) * 4;
      const r = periodicGradNoise(u, v, 4, 11) * 0.7 + periodicGradNoise(u, v, 8, 29) * 0.3;
      const g = periodicGradNoise(u, v, 4, 53) * 0.7 + periodicGradNoise(u, v, 8, 71) * 0.3;
      const b = periodicGradNoise(u, v, 3, 97) * 0.65 + periodicGradNoise(u, v, 6, 131) * 0.35;
      const a = periodicGradNoise(u, v, 4, 173) * 0.6 + periodicGradNoise(u, v, 8, 211) * 0.4;
      data[offset] = Math.round(r * 255);
      data[offset + 1] = Math.round(g * 255);
      data[offset + 2] = Math.round(b * 255);
      data[offset + 3] = Math.round(a * 255);
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** Yield back to the browser compositor so paints and input stay responsive between heavy steps. */
export function yieldToFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

/** Yield strictly after the browser commits a paint frame (prevents WebGL init from blocking FCP). */
export function yieldAfterPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      window.setTimeout(resolve, 0);
    });
  });
}

/** Run non-critical background pre-warming during browser idle time with a guaranteed fallback. */
export function waitForIdle(timeout = 1200): Promise<void> {
  return new Promise((resolve) => {
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    };
    if (typeof win.requestIdleCallback === 'function') {
      win.requestIdleCallback(() => resolve(), { timeout });
    } else {
      window.setTimeout(resolve, Math.min(220, timeout));
    }
  });
}
